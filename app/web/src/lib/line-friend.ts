import { createHash, timingSafeEqual } from "node:crypto";
import { LINE_FRIEND_KEY_RE, LINE_PICTURE_HOSTS } from "../config/line-friend.ts";

/**
 * 公式 LINE の友だち追加のページ（/line/<鍵>）の、純粋な部分。LINE を呼ぶのは line-friend-server.ts。
 *
 * ★このファイルは `@/` で値を import しない★（tests/ が Node でそのまま読み込む）
 */

export type LineAccount = {
  /** 公式アカウントの名前（LINE に出ている名前そのもの） */
  displayName: string;
  /** トプ画の URL。無い・想定外のホストなら null */
  pictureUrl: string | null;
  /** 友だち追加の URL（https://line.me/R/ti/p/%40…） */
  addFriendUrl: string;
};

/** LINE の ID（ベーシック ID。@ から始まる）の形 */
const BASIC_ID_RE = /^@[0-9a-z._-]{1,32}$/i;

/** 名前の長さの上限（LINE の上限より十分長い。変な応答で画面が崩れないように切る） */
const DISPLAY_NAME_MAX = 100;

/**
 * 環境変数の鍵を形で確かめる。形が違えば null（＝どの URL でも 404）。
 * ★鍵が無いときは開けない側に倒す★ 登録を忘れても、鍵の無い URL で開けるようにはしない。
 */
export function normalizeKey(raw: string | undefined | null): string | null {
  const key = raw?.trim() ?? "";
  return LINE_FRIEND_KEY_RE.test(key) ? key : null;
}

/** URL の鍵が合っているか。長さの違いも含めて、比べる時間を一定にする（ハッシュしてから比べる） */
export function keyMatches(given: string, expected: string | null): boolean {
  if (!expected || !LINE_FRIEND_KEY_RE.test(given)) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** 友だち追加の URL。LINE アプリの中で開くと、そのまま友だち追加の画面になる */
export function addFriendUrl(basicId: string): string {
  return `https://line.me/R/ti/p/${encodeURIComponent(basicId)}`;
}

/** トプ画の URL を確かめる。https で、受け付けるホストのものだけ */
export function safePictureUrl(raw: unknown): { url: string | null; badHost: string | null } {
  if (typeof raw !== "string" || raw === "") return { url: null, badHost: null };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { url: null, badHost: null };
  }
  if (u.protocol !== "https:") return { url: null, badHost: null };
  if (!LINE_PICTURE_HOSTS.includes(u.hostname)) return { url: null, badHost: u.hostname };
  return { url: u.toString(), badHost: null };
}

/**
 * GET /v2/bot/info の応答を読む。名前と ID が無ければ null（ページは「表示できません」になる）。
 * badHost は、トプ画が想定外のホストだったとき、そのホスト名（ログ用。URL そのものは返さない）。
 */
export function parseBotInfo(json: unknown): { account: LineAccount; badHost: string | null } | null {
  if (!json || typeof json !== "object") return null;
  const o = json as { displayName?: unknown; pictureUrl?: unknown; basicId?: unknown };
  // 切るのはコードポイント単位（slice だと絵文字の途中で切れて、壊れた文字が残る）
  const name = typeof o.displayName === "string" ? Array.from(o.displayName.trim()).slice(0, DISPLAY_NAME_MAX).join("") : "";
  const basicId = typeof o.basicId === "string" ? o.basicId.trim() : "";
  if (!name || !BASIC_ID_RE.test(basicId)) return null;
  const picture = safePictureUrl(o.pictureUrl);
  return {
    account: { displayName: name, pictureUrl: picture.url, addFriendUrl: addFriendUrl(basicId) },
    badHost: picture.badHost,
  };
}
