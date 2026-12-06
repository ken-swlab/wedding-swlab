/**
 * 写真のタイルの並べ替え（Issue #318）の計算だけ。画面に触らない純粋な関数（tests/tile-reorder.test.mjs）。
 */

/** タイルの中心（画面の座標） */
export type SlotCenter = { x: number; y: number };

/** from 番目を to 番目へ移した新しい配列（元の配列は変えない） */
export function moveItem<T>(arr: readonly T[], from: number, to: number): T[] {
  const next = arr.slice();
  if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * from 番目を to 番目へ掴んでいる間、i 番目のタイルが見た目で何番目に来るか。
 * ★並べ替えの途中は DOM の順番を変えず、見た目（transform）だけ動かす★
 *   指で触っている要素を DOM の中で動かすと、iOS で指の動きを取りこぼすことがあるため。
 */
export function slotOf(i: number, from: number, to: number): number {
  if (i === from) return to;
  if (from < to && i > from && i <= to) return i - 1;
  if (from > to && i >= to && i < from) return i + 1;
  return i;
}

/** (x, y) にいちばん近いタイルの番号（無ければ -1）。折り返して2行になっても、距離だけで決める */
export function nearestSlot(slots: readonly SlotCenter[], x: number, y: number): number {
  let best = -1;
  let bestDist = Infinity;
  slots.forEach((s, i) => {
    const d = (s.x - x) ** 2 + (s.y - y) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}
