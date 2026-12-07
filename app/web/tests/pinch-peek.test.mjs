// 写真のビューアのピンチ（Issue #348）。実行: cd app/web && npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { distance, midpoint, peekScale, peekTransform } from "../src/lib/pinch-peek.ts";

test("distance・midpoint", () => {
  assert.equal(distance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.deepEqual(midpoint({ x: 0, y: 10 }, { x: 20, y: 30 }), { x: 10, y: 20 });
});

test("peekScale: 広げた分だけ大きく、上限で止まる", () => {
  assert.equal(peekScale(1, 4, 0.85), 1);
  assert.equal(peekScale(2.5, 4, 0.85), 2.5);
  assert.equal(peekScale(9, 4, 0.85), 4);
});

test("peekScale: 縮めたときは少しだけ縮み、下限より小さくしない", () => {
  assert.equal(peekScale(0.5, 4, 0.85), 0.85);
  assert.ok(Math.abs(peekScale(0.9, 4, 0.85) - 0.97) < 1e-9);
});

test("peekScale: おかしな値は等倍", () => {
  assert.equal(peekScale(0, 4, 0.85), 1);
  assert.equal(peekScale(Number.NaN, 4, 0.85), 1);
  assert.equal(peekScale(Infinity, 4, 0.85), 1);
});

test("peekTransform: 中心の移動だけずらし、倍率を掛ける", () => {
  assert.equal(peekTransform({ x: 100, y: 200 }, { x: 130, y: 180 }, 2), "translate3d(30px, -20px, 0) scale(2)");
});
