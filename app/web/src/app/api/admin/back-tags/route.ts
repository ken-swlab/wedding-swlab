import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { readBackTags } from "@/lib/back-tags-server";
import { MAX_BACK_TAGS } from "@/config/back-tags";
import { MAX_TAG_LABEL, isCustomTagId } from "@/config/tags";
import { withGuard } from "@/lib/route-guard";
import { safeMessage } from "@/lib/public-error";
import type { BackTagWithCount } from "@/types/back-tags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 裏のタグ（config/back-tags.ts）の一覧・作成・変更。
 * ★backTags は Rules に書いていない★ 管理画面もクライアントからは読めないので、ここを通す（管理者だけ）。
 * ★名前（label）をログ・エラーの本文に出さない★ 監査ログに残るのは本文のキー名だけ（withGuard）。
 * 消す・隠すは作らない（名前は直せる）。人に付けるのは /api/admin/update-guest の backTags。
 */

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, message }, { status });
}

type Guard =
  | { ok: true; db: Firestore; uid: string }
  | { ok: false; res: NextResponse };

async function guard(req: Request): Promise<Guard> {
  const { auth, db } = admin();
  const header = req.headers.get("authorization") ?? "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!idToken) return { ok: false, res: fail("認証情報がありません", 401) };
  try {
    const decoded = await auth.verifyIdToken(idToken, true);
    if (decoded.admin !== true) return { ok: false, res: fail("管理者権限が必要です", 403) };
    return { ok: true, db, uid: decoded.uid };
  } catch {
    return { ok: false, res: fail("ログインし直してください", 401) };
  }
}

/** GET: 裏のタグを並び順に、付いている人数（guestAdmin.backTags）つきで */
async function _GET(req: Request) {
  try {
    const g = await guard(req);
    if (!g.ok) return g.res;
    const tags = await readBackTags(g.db);
    // 人数は数えるだけ（count の集計。ゲストのドキュメントは読まない）
    const counts = await Promise.all(
      tags.map((t) => g.db.collection("guestAdmin").where("backTags", "array-contains", t.id).count().get()),
    );
    const out: BackTagWithCount[] = tags.map((t, i) => ({ ...t, count: counts[i].data().count }));
    return NextResponse.json({ ok: true, tags: out }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[back-tags] GET", e);
    return fail(safeMessage(e), 500);
  }
}

/** 名前の確認（1〜16 文字・ほかの裏のタグと重ならない）。だめなら文言 */
function labelProblem(label: string, others: readonly { id: string; label: string }[], selfId: string | null): string | null {
  if (!label || label.length > MAX_TAG_LABEL) return `タグ名は1〜${MAX_TAG_LABEL}文字です`;
  if (others.some((t) => t.id !== selfId && t.label === label)) return "同じ名前の裏のタグがあります";
  return null;
}

/** POST: 裏のタグを作る（並び順の最後） */
async function _POST(req: Request) {
  try {
    const g = await guard(req);
    if (!g.ok) return g.res;

    let body: { label?: unknown };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return fail("リクエストが不正です", 400);
    }
    const label = typeof body.label === "string" ? body.label.trim() : "";
    const all = await readBackTags(g.db);
    const problem = labelProblem(label, all, null);
    if (problem) return fail(problem, 400);
    if (all.length >= MAX_BACK_TAGS) return fail(`裏のタグは${MAX_BACK_TAGS}個までです`, 400);

    const order = all.reduce((m, t) => Math.max(m, t.order + 1), 0);
    const doc = { label, order, createdAt: Date.now(), createdBy: g.uid };

    /**
     * ★ID は tags（ふつうのタグ）とも重ならないようにする★ 承認後の写真の設定（config/welcome の byTag）は
     *   ふつうのタグと裏のタグを同じキーの並びで持つため。create() は既存の ID なら必ず失敗する。
     */
    let id = "";
    let lastErr: unknown = null;
    for (let i = 0; i < 5 && !id; i += 1) {
      const candidate = `c_${randomBytes(4).toString("hex")}`;
      try {
        if ((await g.db.collection("tags").doc(candidate).get()).exists) continue;
        await g.db.collection("backTags").doc(candidate).create(doc);
        id = candidate;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!id) {
      console.error("[back-tags] 採番に失敗", lastErr);
      return fail("裏のタグの作成に失敗しました。もう一度お試しください", 500);
    }
    return NextResponse.json({ ok: true, tag: { id, label, order } });
  } catch (e) {
    console.error("[back-tags] POST", e);
    return fail(safeMessage(e), 500);
  }
}

/** PATCH: 名前・並び順を変える */
async function _PATCH(req: Request) {
  try {
    const g = await guard(req);
    if (!g.ok) return g.res;

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return fail("リクエストが不正です", 400);
    }
    const id = typeof body.id === "string" ? body.id : "";
    if (!isCustomTagId(id)) return fail("その裏のタグは存在しません", 404);
    const ref = g.db.collection("backTags").doc(id);
    if (!(await ref.get()).exists) return fail("その裏のタグは存在しません", 404);

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (typeof body.label === "string") {
      const label = body.label.trim();
      const problem = labelProblem(label, await readBackTags(g.db), id);
      if (problem) return fail(problem, 400);
      patch.label = label;
    }
    if (typeof body.order === "number" && Number.isInteger(body.order) && body.order >= 0 && body.order < 1000) patch.order = body.order;
    await ref.set(patch, { merge: true });
    return NextResponse.json({ ok: true, id });
  } catch (e) {
    console.error("[back-tags] PATCH", e);
    return fail(safeMessage(e), 500);
  }
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _GET/_POST/_PATCH の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const GET = withGuard({ name: "admin.backTags.list", auth: "admin", rateLimit: { key: "uid", limit: 120, windowSec: 60 } }, _GET);
export const POST = withGuard({ name: "admin.backTags.create", auth: "admin", rateLimit: { key: "uid", limit: 30, windowSec: 60 }, audit: { action: "backTag.create" } }, _POST);
export const PATCH = withGuard({ name: "admin.backTags.update", auth: "admin", rateLimit: { key: "uid", limit: 60, windowSec: 60 }, audit: { action: "backTag.update", target: (b) => b.id } }, _PATCH);
