import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { rehost } from "@/lib/media-url";
import { withGuard } from "@/lib/route-guard";
import { safeMessage } from "@/lib/public-error";
import { FACE_PEOPLE_SAMPLES } from "@/config/faces";
import { IGNORED, type BoundingBox } from "@/types/faces";
import type { FacePeopleResponse, FacePerson, FaceSample } from "@/types/face-people";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, message }, { status });
}

async function _GET(req: Request) {
  try { return await handle(req); } catch (e) {
    console.error("[faces/people] 未捕捉の例外", e);
    return fail(safeMessage(e), 500);
  }
}

/**
 * 処理済みの顔の、人ごとのまとめ（Issue #326）。
 * ★紐付いた顔をサーバーで全件読む★ 画面から読むと Rules の上限（faces は 300 件）で切れ、
 *   matchedGuestId の順に並ぶので、1人あたりの件数が多いと先頭の十数人しか出なかった。
 *   読み取りは紐付いた顔の件数分（2,000 件なら 2,000 回）かかるが、管理者が「処理済み」を開いたときだけなのでよい。
 * ★名前・本名は返さない★ 画面が名簿（useAdminGuests）と uid で突き合わせる。
 */
async function handle(req: Request) {
  const { auth, db } = admin();
  const header = req.headers.get("authorization") ?? "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!idToken) return fail("認証情報がありません", 401);
  try {
    const decoded = await auth.verifyIdToken(idToken, true);
    if (decoded.admin !== true) return fail("管理者権限が必要です", 403);
  } catch { return fail("ログインし直してください", 401); }

  const faces = db.collection("faces");
  const [matched, ignored, autoIgnored] = await Promise.all([
    // not-in は null と項目の無いもの（未処理）も除く
    faces.where("matchedGuestId", "not-in", [IGNORED])
      .select("matchedGuestId", "autoMatched", "similarity", "imageUrl", "boundingBox", "createdAt")
      .get(),
    faces.where("matchedGuestId", "==", IGNORED).count().get(),
    faces.where("matchedGuestId", "==", IGNORED).where("autoIgnored", "==", true).count().get(),
  ]);

  type Row = FaceSample & { at: number };
  const byUid = new Map<string, Row[]>();
  for (const d of matched.docs) {
    const uid = d.get("matchedGuestId");
    const box = d.get("boundingBox") as BoundingBox | undefined;
    if (typeof uid !== "string" || !uid || !box) continue;
    const t = d.get("createdAt");
    const row: Row = {
      id: d.id,
      imageUrl: rehost((d.get("imageUrl") as string) ?? ""),
      boundingBox: box,
      autoMatched: d.get("autoMatched") === true,
      similarity: Number(d.get("similarity") ?? 0),
      at: t instanceof Timestamp ? t.toMillis() : 0,
    };
    const list = byUid.get(uid);
    if (list) list.push(row); else byUid.set(uid, [row]);
  }

  const people: FacePerson[] = [];
  let autoTotal = 0;
  for (const [uid, list] of byUid) {
    list.sort((a, b) => b.at - a.at);
    const autoCount = list.filter((r) => r.autoMatched).length;
    autoTotal += autoCount;
    people.push({
      uid,
      count: list.length,
      autoCount,
      samples: list.slice(0, FACE_PEOPLE_SAMPLES).map((r) => ({
        id: r.id, imageUrl: r.imageUrl, boundingBox: r.boundingBox, autoMatched: r.autoMatched, similarity: r.similarity,
      })),
    });
  }

  const body: FacePeopleResponse = {
    people,
    matchedTotal: matched.size,
    autoTotal,
    ignoredCount: ignored.data().count,
    autoIgnoredCount: autoIgnored.data().count,
  };
  return NextResponse.json({ ok: true, ...body });
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _GET の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const GET = withGuard({ name: "admin.faces.people", auth: "admin", rateLimit: { key: "uid", limit: 30, windowSec: 60 } }, _GET);
