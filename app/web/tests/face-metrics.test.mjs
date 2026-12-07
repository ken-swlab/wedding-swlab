// 顔ごとの写りの値と、記録との突き合わせ（Issue #342）。実行: cd app/web && npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { boxIoU, buildMetrics, matchByIoU, nextFaceNumber, worthRecording } from "../src/lib/face-metrics.ts";

const box = (Left, Top, Width, Height) => ({ Left, Top, Width, Height });

test("一番大きい顔との比と幅（px）", () => {
  const m = buildMetrics([
    { box: box(0.1, 0.1, 0.2, 0.2), confidence: 99.9, sharpness: 80, yaw: 5 },
    { box: box(0.6, 0.1, 0.05, 0.05), confidence: 95 },
  ], 1000);
  assert.equal(m[0].relativeSize, 1);
  assert.equal(m[0].widthPx, 200);
  assert.equal(m[0].sharpness, 80);
  assert.equal(m[1].relativeSize, 0.25);
  assert.equal(m[1].widthPx, 50);
  assert.equal(m[1].sharpness, null);
});

test("記録を作るのは信頼度90以上・幅40px以上", () => {
  assert.equal(worthRecording({ confidence: 90, widthPx: 40 }), true);
  assert.equal(worthRecording({ confidence: 89.9, widthPx: 100 }), false);
  assert.equal(worthRecording({ confidence: 99, widthPx: 39 }), false);
});

test("枠の重なり", () => {
  assert.equal(boxIoU(box(0, 0, 1, 1), box(0, 0, 1, 1)), 1);
  assert.equal(boxIoU(box(0, 0, 0.1, 0.1), box(0.5, 0.5, 0.1, 0.1)), 0);
  assert.ok(Math.abs(boxIoU(box(0, 0, 0.2, 0.2), box(0.1, 0, 0.2, 0.2)) - 1 / 3) < 1e-9);
});

test("突き合わせは重なりの大きい順に1対1", () => {
  const existing = [{ id: "p_0_0", box: box(0.1, 0.1, 0.2, 0.2) }, { id: "p_0_1", box: box(0.5, 0.5, 0.2, 0.2) }];
  const detected = [box(0.51, 0.5, 0.2, 0.2), box(0.1, 0.11, 0.2, 0.2), box(0.8, 0.8, 0.1, 0.1)];
  const m = matchByIoU(existing, detected);
  assert.equal(m.get(0), "p_0_1");
  assert.equal(m.get(1), "p_0_0");
  assert.equal(m.has(2), false);
});

test("次の番号は同じ写真の最大の番号 + 1", () => {
  assert.equal(nextFaceNumber([], "abc", 0), 0);
  assert.equal(nextFaceNumber(["abc_0_0", "abc_0_3", "abc_1_9", "abcd_0_7"], "abc", 0), 4);
});
