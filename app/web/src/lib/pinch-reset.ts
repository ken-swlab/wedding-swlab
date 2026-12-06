/**
 * ブラウザのピンチ拡大を等倍に戻す（Issue #325）。
 *
 * ★正式な方法は無い★ ページのプログラムからブラウザ自体の拡大を戻す API は無いので、
 *   viewport の meta に一瞬だけ「等倍まで」（minimum-scale=1, maximum-scale=1）を足し、すぐ元の内容に戻す。
 *   上限を守るブラウザ（LINE の iOS のアプリ内ブラウザ＝WKWebView の初期値など）では、そのとき等倍に戻る。
 *   守らないブラウザ（iOS の Safari はアクセシビリティのため無視する）では何も起きない（今と同じくピンチで戻す）。
 * ★上限は必ず元に戻す★ layout.tsx の「拡大は禁止しない」を守る。戻したあとも、また拡大できる。
 */

/** 等倍に固めた viewport の内容。元の内容から拡大に関わる項目を外し、等倍の上限・下限を足す（tests/pinch-reset.test.mjs） */
export function lockedViewportContent(original: string): string {
  const keep = original
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !/^(maximum-scale|minimum-scale|user-scalable)\s*=/i.test(s));
  return [...keep, "minimum-scale=1", "maximum-scale=1", "user-scalable=no"].join(", ");
}

let restoring: ReturnType<typeof setTimeout> | null = null;

/** 拡大を等倍に戻そうとする。restoreMs のあと、meta を元の内容に戻す（続けて呼ばれても、元の内容は1回目のものを使う） */
export function resetPinchZoom(restoreMs: number): void {
  if (typeof document === "undefined" || restoring) return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const original = meta.getAttribute("content") ?? "";
  meta.setAttribute("content", lockedViewportContent(original));
  restoring = setTimeout(() => {
    restoring = null;
    meta.setAttribute("content", original);
  }, restoreMs);
}
