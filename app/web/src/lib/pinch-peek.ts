/**
 * 写真のビューアのピンチ（Issue #348。Instagram と同じ「ピンチの間だけ拡大し、離すと戻る」）の計算だけ。
 * 画面に触らない純粋な関数（tests/pinch-peek.test.mjs）。
 */

export type Point = { x: number; y: number };

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * 指の間の広がり（今の距離 ÷ 始めの距離）から、写真の倍率を決める。
 * 1 より大きいときは max まで。1 より小さいとき（縮めたとき）は少しだけ縮め（minScale より小さくしない）、離すと戻る。
 */
export function peekScale(ratio: number, max: number, minScale: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  if (ratio >= 1) return Math.min(ratio, max);
  return Math.max(minScale, 1 - (1 - ratio) * 0.3);
}

/**
 * 写真の transform。transform-origin を始めの2本指の中心（写真の左上からの位置）に置いた上で使う。
 * ★指の下にあった場所が、指の中心について動く★ 始めの中心から今の中心への移動だけ、ずらす。
 */
export function peekTransform(start: Point, now: Point, scale: number): string {
  return `translate3d(${now.x - start.x}px, ${now.y - start.y}px, 0) scale(${scale})`;
}
