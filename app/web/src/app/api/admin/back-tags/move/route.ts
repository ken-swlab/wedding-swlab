import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { applyGuestTags, readGuestClaims } from "@/lib/guests-server";
import { readBackTags } from "@/lib/back-tags-server";
import { BACK_TAG_MOVE_MEMBER_LIMIT, MAX_BACK_TAGS } from "@/config/back-tags";
import { AUDIT_COUNTS_HEADER } from "@/config/audit";
import { isCustomTagId } from "@/config/tags";
import { withGuard } from "@/lib/route-guard";
import { safeMessage } from "@/lib/public-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 今あるタグ（作ったタグ）を、裏のタグ（config/back-tags.ts）に移す。元に戻す機能は作らない。
 *
 * ★移せるのは作ったタグ（c_…）だけ★ 組み込みのタグは名前が公開リポジトリにあり、招待コード・名簿にも使っている。
 * ★公開範囲に使われているタグは移さない★（投稿・エピソードの visibleToTags、エピソードの targetTags）
 *   タグを外すと、付いている人からその投稿が見えなくなる。件数を返して断る（コメントの範囲は投稿と同じなので、投稿で数える）。
 * ★外すときはログインを失効させる★（絶対ルール 7 のまま。applyGuestTags が revokeRefreshTokens を呼ぶ）
 *
 * 途中で失敗しても、もう一度呼べば続きから終わる順に書く:
 *   1. backTags/{同じ ID} を作る（名前は元のタグ。並び順は裏のタグの最後）
 *   2. 付いている人ごとに guestAdmin.backTags に足してから、Claims と guests.tags から外す
 *   3. 最後に tags/{ID} の名前を消し、隠して movedToBack の印を付ける（物理削除はしない。ID は Claims に残っていないが、
 *      古い端末の表示などで ID を引かれても壊れないように残す）
 * ID は変えないので、承認後の写真の設定（config/welcome の byTag・messages）はそのまま使える。
 * ★名前（label）をログ・エラーの本文に出さない★
 */

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, message }, { status });
}

/** 本人確認（失効チェック付き）と管理者の確認 */
async function guard(req: Request): Promise<{ ok: true; db: Firestore; uid: string } | { ok: false; res: NextResponse }> {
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

/** 公開範囲に使われている件数（投稿・エピソード） */
async function usage(db: Firestore, id: string): Promise<{ posts: number; episodes: number }> {
  const [posts, epVisible, epTarget] = await Promise.all([
    db.collection("posts").where("visibleToTags", "array-contains", id).count().get(),
    db.collection("episodes").where("visibleToTags", "array-contains", id).count().get(),
    db.collection("episodes").where("targetTags", "array-contains", id).count().get(),
  ]);
  return { posts: posts.data().count, episodes: epVisible.data().count + epTarget.data().count };
}

async function _POST(req: Request) {
  try {
    const g = await guard(req);
    if (!g.ok) return g.res;
    const { db } = g;

    let body: { id?: unknown };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return fail("リクエストが不正です", 400);
    }
    const id = typeof body.id === "string" ? body.id : "";
    if (!isCustomTagId(id)) return fail("裏のタグに移せるのは、作ったタグだけです", 400);

    const tagRef = db.collection("tags").doc(id);
    const tagSnap = await tagRef.get();
    if (!tagSnap.exists) return fail("そのタグは存在しません", 404);
    // 3. まで終わっていれば何もしない（二度押し・やり直し）
    if (tagSnap.get("movedToBack") === true) return NextResponse.json({ ok: true, id, members: 0 });

    const label = typeof tagSnap.get("label") === "string" ? (tagSnap.get("label") as string).trim() : "";
    if (!label) return fail("名前の無いタグは移せません", 400);

    const used = await usage(db, id);
    if (used.posts > 0 || used.episodes > 0) {
      const parts = [used.posts > 0 ? `投稿 ${used.posts} 件` : "", used.episodes > 0 ? `エピソード ${used.episodes} 件` : ""].filter(Boolean);
      return fail(`このタグは公開範囲に使われているため（${parts.join("・")}）、裏のタグに移せません`, 409);
    }

    // 1. 裏のタグを作る（やり直しのときは、すでにある並び順を残す）
    const backRef = db.collection("backTags").doc(id);
    const [backSnap, backTags] = await Promise.all([backRef.get(), readBackTags(db)]);
    if (backTags.some((t) => t.id !== id && t.label === label)) return fail("同じ名前の裏のタグがあります。先に名前を変えてください", 400);
    if (!backSnap.exists) {
      if (backTags.length >= MAX_BACK_TAGS) return fail(`裏のタグは${MAX_BACK_TAGS}個までです`, 400);
      const order = backTags.reduce((m, t) => Math.max(m, t.order + 1), 0);
      await backRef.set({ label, order, createdAt: Date.now(), createdBy: g.uid, movedFromTags: true });
    }

    // 2. 付いている人を移す（guests.tags で探す。名簿だけの仮登録の行も含む）
    const members = await db.collection("guests").where("tags", "array-contains", id).limit(BACK_TAG_MOVE_MEMBER_LIMIT).get();
    for (const m of members.docs) {
      const uid = m.id;
      // 先に裏のタグへ足す（このあと失敗しても、付いていたことが消えない）。統合済み・アーカイブ済みの行は、外すだけ
      const retired = Boolean(m.get("mergedInto")) || m.get("isArchived") === true;
      if (!retired) {
        await db.collection("guestAdmin").doc(uid).set(
          { uid, backTags: FieldValue.arrayUnion(id), updatedAt: FieldValue.serverTimestamp() },
          { merge: true },
        );
      }
      // ★Claims は applyGuestTags で変える★ 外すので失効させる（絶対ルール 7）
      const current = await readGuestClaims(uid);
      const applied = await applyGuestTags(uid, current.tags.filter((t) => t !== id));
      const rawTags = m.get("tags");
      const nextTags = applied.claimsUpdated
        ? applied.tags
        : (Array.isArray(rawTags) ? rawTags : []).filter((t: unknown) => typeof t === "string" && t !== id).sort();
      const publicPatch: Record<string, unknown> = { tags: nextTags, updatedAt: FieldValue.serverTimestamp() };
      if (applied.claimsUpdated) publicPatch.claimsUpdatedAt = FieldValue.serverTimestamp();
      await db.collection("guests").doc(uid).set(publicPatch, { merge: true });
    }
    if (members.size >= BACK_TAG_MOVE_MEMBER_LIMIT) {
      // 上限まで読んだ＝残りがあるかもしれない。3. に進まず、もう一度押してもらう
      console.error("[back-tags/move] 付いている人が上限に届いたため、途中で止めました");
      return fail("付いている人が多いため途中まで移しました。もう一度押してください", 503);
    }

    // 3. 元のタグの名前を消して隠す（物理削除はしない）
    await tagRef.set({ label: "", archived: true, community: false, movedToBack: true, updatedAt: Date.now() }, { merge: true });

    return NextResponse.json(
      { ok: true, id, members: members.size },
      { headers: { [AUDIT_COUNTS_HEADER]: JSON.stringify({ members: members.size }) } },
    );
  } catch (e) {
    console.error("[back-tags/move] 未捕捉の例外", e);
    return fail(safeMessage(e), 500);
  }
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _POST の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const POST = withGuard(
  { name: "admin.backTags.move", auth: "admin", rateLimit: { key: "uid", limit: 10, windowSec: 60 }, audit: { action: "backTag.move", target: (b) => b.id } },
  _POST,
);
