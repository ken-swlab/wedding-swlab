import { NextResponse } from "next/server";
import { admin } from "@/lib/firebase-admin";
import { withGuard } from "@/lib/route-guard";
import { safeMessage } from "@/lib/public-error";
import { deliverOutbox, enqueueNotification, outboxOutcome } from "@/lib/line-notify-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Messaging API を呼ぶ（通数の確認と送信）
export const maxDuration = 60;

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, message }, { status });
}

async function _POST(req: Request) {
  try {
    return await handle(req);
  } catch (e) {
    console.error("[admin/notify/test] 未捕捉の例外", e);
    return fail(safeMessage(e), 500);
  }
}

/**
 * 公式 LINE の通知の「自分にテスト送信」。承認を外さずに、トークン・モード・ボタンの行き先を確かめる。
 *
 * ★宛先は押した管理者本人（トークンの uid）だけ★ 宛先をリクエストで受け取らない
 *   （受け取ると、管理画面から任意のゲストに通知を送れてしまう）。本文は読まない。
 * ★モード（config/runtime の lineNotify）・トークンの有無・通数の残りは、ふつうの通知と同じく送信係が確かめる★
 *   off なら送らない（skipped: off を返す）。adminsOnly・on なら届く。
 * ★何度でも送れる★ 重複防止のキーは毎回ちがう（outboxKey の test）。連打はレート制限で止める（1分に3回）。
 *   アウトボックスに1件残り、送信の操作は監査ログに残る（ふつうの通知と同じ）。
 */
async function handle(req: Request) {
  const { auth } = admin();
  const header = req.headers.get("authorization") ?? "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!idToken) return fail("認証情報がありません", 401);
  let uid: string;
  try {
    const decoded = await auth.verifyIdToken(idToken, true);
    if (decoded.admin !== true) return fail("管理者権限が必要です", 403);
    uid = decoded.uid;
  } catch {
    return fail("ログインし直してください", 401);
  }

  const key = await enqueueNotification({ type: "uid", uid }, "test");
  if (!key) return fail("テスト送信を準備できませんでした。もう一度押してください", 500);
  await deliverOutbox(key, uid);
  const { status, skipReason, lastErrorCode } = await outboxOutcome(key);
  return NextResponse.json({ ok: true, status, skipReason, lastErrorCode });
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _POST の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const POST = withGuard({ name: "admin.notify.test", auth: "admin", rateLimit: { key: "uid", limit: 3, windowSec: 60 }, audit: { action: "notify.test" } }, _POST);
