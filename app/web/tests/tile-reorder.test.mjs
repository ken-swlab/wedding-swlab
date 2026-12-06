// 写真のタイルの並べ替え（Issue #318）。実行: cd app/web && npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { moveItem, nearestSlot, slotOf } from "../src/lib/tile-reorder.ts";

test("moveItem: 後ろへ・前へ移す。元の配列は変えない", () => {
  const a = ["a", "b", "c", "d"];
  assert.deepEqual(moveItem(a, 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(moveItem(a, 3, 0), ["d", "a", "b", "c"]);
  assert.deepEqual(a, ["a", "b", "c", "d"]);
});

test("moveItem: 同じ位置・範囲の外はそのまま", () => {
  const a = ["a", "b"];
  assert.deepEqual(moveItem(a, 1, 1), ["a", "b"]);
  assert.deepEqual(moveItem(a, -1, 0), ["a", "b"]);
  assert.deepEqual(moveItem(a, 0, 5), ["a", "b"]);
});

test("slotOf: 見た目の位置が moveItem の結果と一致する", () => {
  const a = ["a", "b", "c", "d"];
  for (let from = 0; from < a.length; from++) {
    for (let to = 0; to < a.length; to++) {
      const moved = moveItem(a, from, to);
      a.forEach((x, i) => assert.equal(moved[slotOf(i, from, to)], x, `${from}→${to} の ${x}`));
    }
  }
});

test("nearestSlot: 折り返した2行目でも、いちばん近いタイルを選ぶ", () => {
  // 幅 320px で 3 枚 + 1 枚に折り返したときの中心
  const slots = [{ x: 56, y: 40 }, { x: 144, y: 40 }, { x: 232, y: 40 }, { x: 56, y: 128 }];
  assert.equal(nearestSlot(slots, 60, 120), 3);
  assert.equal(nearestSlot(slots, 200, 50), 2);
  assert.equal(nearestSlot(slots, 100, 45), 0);
  assert.equal(nearestSlot([], 0, 0), -1);
});
