import "server-only";
import { usingEmulator } from "@/lib/emulator";
import { memo } from "@/lib/server-memo";
import { normalizeKey, parseBotInfo, type LineAccount } from "@/lib/line-friend";
import { LINE_API_BASE, LINE_API_TIMEOUT_MS } from "@/config/line-notify";
import { LINE_BOT_INFO_TTL_MS } from "@/config/line-friend";

/**
 * 公式 LINE の友だち追加のページ（/line/<鍵>）で使う、サーバーだけの部分。
 *
 * ★名前・トプ画・ID は、ページを開いたときに LINE（GET /v2/bot/info）から読む★
 *   リポジトリにも Firestore にも置かない（名前にお名前と日付が入るため。CLAUDE.md ルール 4a）。
 *   トプ画を LINE で変えれば、このページのプレビューも自動でそろう。
 * ★鍵が合わなければ LINE を呼ばない★ 呼ぶのは page.tsx が鍵を確かめたあとだけ（知らない人に LINE を叩かせない）。
 * ★トークンは通知と同じ LINE_CHANNEL_ACCESS_TOKEN★（Production だけ。Preview・開発・エミュレーターでは無いので、
 *   ページは「表示できません」になる）。このファイルは読むだけで、送らない。
 */

/** URL の鍵（Vercel の環境変数 LINE_FRIEND_PAGE_KEY）。無い・形が違えば null（どの URL でも 404） */
export function lineFriendKey(): string | null {
  return normalizeKey(process.env.LINE_FRIEND_PAGE_KEY);
}

/**
 * 公式アカウントの名前・トプ画・友だち追加の URL。読めなければ null。
 * ★LINE_BOT_INFO_TTL_MS のあいだ使い回す★（プレビューの取得やゲストが続けて開いても、LINE を毎回呼ばない）。
 *   失敗は使い回さない（次に開いたときに読み直す）。
 */
export async function lineOfficialAccount(): Promise<LineAccount | null> {
  const token = usingEmulator ? null : process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim() || null;
  if (!token) return null;
  try {
    return await memo("line-bot-info", LINE_BOT_INFO_TTL_MS, () => fetchBotInfo(token));
  } catch (e) {
    // 投げるのは http_<状態コード>・bad_response・タイムアウトなど（LINE の応答本文は入れていない）
    console.error("[line-friend] 公式アカウントの情報を読めませんでした", e);
    return null;
  }
}

async function fetchBotInfo(token: string): Promise<LineAccount> {
  const res = await fetch(`${LINE_API_BASE}/v2/bot/info`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(LINE_API_TIMEOUT_MS),
    redirect: "error",
    cache: "no-store",
  });
  // ★応答の本文はログに出さない★（状態コードだけ）
  if (!res.ok) throw new Error(`http_${res.status}`);
  const parsed = parseBotInfo(await res.json());
  if (!parsed) throw new Error("bad_response");
  if (parsed.badHost) console.error(`[line-friend] トプ画のホストが想定外です（${parsed.badHost}）。画像なしで出します`);
  return parsed.account;
}
