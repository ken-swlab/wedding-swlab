/**
 * LINE ログイン（LIFF）の純粋な部分（Issue #352）。画面とつなぐのは hooks/useLiffAuth.ts。
 *
 * ★LIFF ブラウザの外では、ID トークンの期限が切れても SDK は取り直さない★
 *   LINE アプリ内のブラウザ・Safari・Chrome では、SDK がログインの結果を端末（localStorage）に残す。
 *   liff.isLoggedIn() はアクセストークン（30日）があるかだけを見て、ID トークン（約1時間）は
 *   保存済みのものが無いときだけ書く（@line/liff 2.32.0 の @liff/init）。期限切れのまま送ると
 *   LINE の確認（/api/auth/line の verify）に断られ続けるので、送る前にここで期限を確かめる。
 * ★このファイルは `@/` で値を import しない★（tests/ が Node でそのまま読み込む）
 */

/**
 * LINE のログイン画面から戻ってきたときに、LIFF が URL に付けるクエリ（liff.login の戻り）。
 *   LIFF の SDK は付けたまま消さない。付いたまま liff.login の戻り先にすると、次の戻りで二重になる。
 *   ★state は LIFF の戻りのもの★（このサイトでは使っていない）。to・liff.state（リッチメニューの行き先。Issue #303）は残す。
 */
export const LINE_CALLBACK_PARAMS = [
  "code",
  "state",
  "liffClientId",
  "liffRedirectUri",
  "error",
  "error_description",
  "liffOAuth2Error",
  "liffIsEscapedFromApp",
] as const;

/** LINE のログイン画面からの戻り: 無い（none）・ログインした（code）・キャンセルなどで戻った（error） */
export type LineCallback = "none" | "code" | "error";

function params(search: string): URLSearchParams {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
}

/** location.search から、LINE のログイン画面からの戻りかどうかを読む */
export function lineCallback(search: string): LineCallback {
  const q = params(search);
  if (q.has("error")) return "error";
  if (q.has("code") && q.has("liffClientId")) return "code";
  return "none";
}

/** href から LINE のログインの戻りのクエリを外した URL。外すものが無ければ href をそのまま返す */
export function withoutLineCallback(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  let removed = false;
  for (const key of LINE_CALLBACK_PARAMS) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      removed = true;
    }
  }
  return removed ? url.toString() : href;
}

/**
 * ID トークン（JWT）の exp（UNIX 秒）。読めなければ null。
 * ★署名は確かめない★ ログインし直すかどうかを決めるためだけに使う。本人確認はサーバーの verify だけ。
 */
export function idTokenExpSec(idToken: string): number | null {
  const part = idToken.split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const bin = atob(b64);
    // 名前（name）に日本語が入るので、UTF-8 として読む
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === "number" && Number.isFinite(exp) ? exp : null;
  } catch {
    return null;
  }
}

/**
 * ID トークンを取り直すべきか（期限が切れている、または残りが marginSec 秒を切っている）。
 * exp が読めないときは false（そのまま送り、サーバーの判定に任せる）。
 */
export function idTokenNeedsRefresh(idToken: string, nowMs: number, marginSec: number): boolean {
  const exp = idTokenExpSec(idToken);
  if (exp === null) return false;
  return exp * 1000 - nowMs < marginSec * 1000;
}
