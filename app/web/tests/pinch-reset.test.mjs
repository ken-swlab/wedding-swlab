// ピンチ拡大を等倍に戻すときの viewport の内容（Issue #325）。実行: cd app/web && npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { lockedViewportContent } from "../src/lib/pinch-reset.ts";

test("元の内容を残して、等倍の上限・下限を足す", () => {
  assert.equal(
    lockedViewportContent("width=device-width, initial-scale=1, viewport-fit=cover"),
    "width=device-width, initial-scale=1, viewport-fit=cover, minimum-scale=1, maximum-scale=1, user-scalable=no",
  );
});

test("もとから拡大の項目があれば置き換える（二重にしない）", () => {
  assert.equal(
    lockedViewportContent("width=device-width,maximum-scale=5, user-scalable=yes ,initial-scale=1"),
    "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no",
  );
});

test("空でも壊れない", () => {
  assert.equal(lockedViewportContent(""), "minimum-scale=1, maximum-scale=1, user-scalable=no");
});
