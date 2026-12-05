/**
 * 公式 LINE の友だち追加のページ（/line/<鍵>）の決まりごと。ページは src/app/line/[key]/page.tsx。
 *
 * ★このファイルは `@/` で値を import しない★（tests/ が Node でそのまま読み込む src/lib/line-friend.ts から読むため）
 */

/**
 * URL の鍵の形。本物の鍵は Vercel の環境変数 LINE_FRIEND_PAGE_KEY にだけ置く（リポジトリに書かない）。
 * ★鍵を付ける理由★ リポジトリは公開なので、鍵の無い /line だと、リポジトリを見た人が開いて、
 *   公式アカウントの名前（お名前と日付を含む）とトプ画にたどり着けてしまう。招待状はパスコードを通った人にだけ
 *   お名前を見せる作りなので、それに合わせる。鍵は転送されれば開ける（lin.ee のリンクと同じ）。
 */
export const LINE_FRIEND_KEY_RE = /^[A-Za-z0-9_-]{6,64}$/;

/**
 * 公式アカウントの情報（名前・トプ画・ID）を LINE から読み直す間隔 (ms)。
 * トプ画を変えたら、この時間のうちにページへ届く（LINE のプレビューは LINE 側でも覚えている。PagePoker で消す）。
 */
export const LINE_BOT_INFO_TTL_MS = 10 * 60_000;

/**
 * トプ画の URL として受け付けるホスト。
 * ★src/lib/csp.ts の img-src にあるホストだけにする★ ほかのホストだと、このページの <img> が CSP で止まる。
 *   想定外のホストが来たら、画像なしで出して console.error に残す（ホストを足すときは csp.ts と一緒に）。
 */
export const LINE_PICTURE_HOSTS: readonly string[] = ["profile.line-scdn.net", "obs.line-scdn.net"];

/** 名前が読めなかったときの見出し（プレビューのタイトルにもなる） */
export const LINE_FRIEND_FALLBACK_TITLE = "LINE 公式アカウント";

/**
 * プレビューの説明と、ページの説明。★お名前・日付・会場を入れない★（リポジトリは公開）
 * ページでは1行ずつ折り返さない塊にする（「LINE でお／届けします」のような切れ方を防ぐ）。
 */
export const LINE_FRIEND_DESCRIPTION_LINES: readonly string[] = ["ふたりの結婚式のご案内やお知らせを、", "LINE でお届けします。"];
export const LINE_FRIEND_DESCRIPTION = LINE_FRIEND_DESCRIPTION_LINES.join("");
