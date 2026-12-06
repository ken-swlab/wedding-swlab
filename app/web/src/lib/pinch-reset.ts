/**
 * ブラウザのピンチ拡大を等倍に戻す（Issue #325）。
 *
 * ★正式な方法は無い★ ページのプログラムからブラウザ自体の拡大を戻す API は無いので、
 *   viewport の meta に一時的に「等倍まで」（initial-scale=1, minimum-scale=1, maximum-scale=1）を足し、あとで元の内容に戻す。
 *   上限を守るブラウザでは、そのとき等倍に戻る。守らないブラウザ（iOS の Safari はアクセシビリティのため無視する）では何も起きない。
 * ★2回目の試し★（1回目は LINE で戻らなかった。350ms で上限を外すのが早すぎた可能性がある）
 *   1. 等倍に戻るまで（最大 maxMs）待ってから上限を外す（決め打ちの時間で外さない）
 *   2. nudgeMs たっても戻らなければ、width を数字（いまの幅）に変えて、viewport を読み直させる
 * ★上限は必ず元に戻す★ layout.tsx の「拡大は禁止しない」を守る。戻したあとも、また拡大できる。
 */

/**
 * 等倍に固めた viewport の内容（tests/pinch-reset.test.mjs）。元の内容から拡大に関わる項目を外し、等倍の指定を足す。
 * width を渡すと、width もその数字に置き換える（同じ内容のままだと読み直さないブラウザのため）。
 */
export function lockedViewportContent(original: string, width?: number): string {
  const keep = original
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !/^(initial-scale|maximum-scale|minimum-scale|user-scalable)\s*=/i.test(s))
    .map((s) => (width && /^width\s*=/i.test(s) ? `width=${Math.round(width)}` : s));
  return [...keep, "initial-scale=1", "minimum-scale=1", "maximum-scale=1", "user-scalable=no"].join(", ");
}

let busy = false;

/**
 * 拡大を等倍に戻そうとする。等倍に戻ったか maxMs たったら、meta を元の内容に戻す。
 * isZoomed … いま拡大しているか（visualViewport.scale を見る）。続けて呼ばれても、終わるまでは何もしない。
 */
export function resetPinchZoom({ isZoomed, nudgeMs, maxMs }: { isZoomed: () => boolean; nudgeMs: number; maxMs: number }): void {
  if (typeof document === "undefined" || busy) return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  busy = true;
  const original = meta.getAttribute("content") ?? "";
  const started = performance.now();
  let nudged = false;
  meta.setAttribute("content", lockedViewportContent(original));

  const restore = () => {
    meta.setAttribute("content", original);
    busy = false;
  };
  const check = () => {
    const elapsed = performance.now() - started;
    // 等倍に戻った・待ちきれない → 元に戻す。★戻ったあとも少し置く★ すぐ外すと、戻る途中の動きが止まることがある
    if (!isZoomed() || elapsed >= maxMs) {
      setTimeout(restore, 100);
      return;
    }
    if (!nudged && elapsed >= nudgeMs) {
      nudged = true;
      meta.setAttribute("content", lockedViewportContent(original, document.documentElement.clientWidth));
    }
    setTimeout(check, 50);
  };
  setTimeout(check, 50);
}
