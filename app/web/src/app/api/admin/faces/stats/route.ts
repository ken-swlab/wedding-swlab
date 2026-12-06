import { NextResponse } from "next/server";
import { admin } from "@/lib/firebase-admin";
import { withGuard } from "@/lib/route-guard";
import { safeMessage } from "@/lib/public-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, message }, { status });
}

async function _GET(req: Request) {
  try { return await handle(req); } catch (e) {
    console.error("[faces/stats] 未捕捉の例外", e);
    return fail(safeMessage(e), 500);
  }
}

/**
 * 未処理の顔の本当の件数（Issue #320）。
 * ★サーバーで数える★ 画面は未処理の顔を新しい順に 300 件だけ購読している（Rules の faces の limit の上限）。
 *   ブラウザから count() を投げると limit が付かないので Rules に拒否される。Rules は変えずにここで数える
 *   （count() は 1,000 件ごとに読み取り 1 回分）。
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

  const snap = await db.collection("faces").where("matchedGuestId", "==", null).count().get();
  return NextResponse.json({ ok: true, unmatched: snap.data().count });
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _GET の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const GET = withGuard({ name: "admin.faces.stats", auth: "admin", rateLimit: { key: "uid", limit: 60, windowSec: 60 } }, _GET);
