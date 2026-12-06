// 顔の基準と続きの位置（Issue #320）。実行: cd app/web && npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeCursor, encodeCursor, faceStandardIssue } from "../src/lib/face-standard.ts";

const ok = { boxWidth: 0.05, imageWidth: 1920, confidence: 99 };

test("基準に合う顔は null", () => {
  assert.equal(faceStandardIssue(ok), null);
  assert.equal(faceStandardIssue({ ...ok, yaw: -45, sharpness: 10 }), null);
});

test("顔の幅が 80px 未満は small", () => {
  assert.equal(faceStandardIssue({ ...ok, boxWidth: 0.04 }), "small"); // 76.8px
  assert.equal(faceStandardIssue({ ...ok, imageWidth: 0 }), "small");
  assert.equal(faceStandardIssue({ ...ok, boxWidth: 80 / 1920 }), null);
});

test("信頼度 95 未満は low_confidence", () => {
  assert.equal(faceStandardIssue({ ...ok, confidence: 94.9 }), "low_confidence");
});

test("横顔とぼやけ。分からないときは問わない", () => {
  assert.equal(faceStandardIssue({ ...ok, yaw: 46 }), "pose");
  assert.equal(faceStandardIssue({ ...ok, yaw: -60 }), "pose");
  assert.equal(faceStandardIssue({ ...ok, sharpness: 9.9 }), "blurry");
  assert.equal(faceStandardIssue({ ...ok, yaw: null, sharpness: undefined }), null);
});

test("続きの位置は往復できる。不正な値は null", () => {
  const c = { seconds: 1765000000, nanoseconds: 123456000, id: "abc_0_1" };
  assert.deepEqual(decodeCursor(encodeCursor(c)), c);
  assert.equal(decodeCursor(""), null);
  assert.equal(decodeCursor("1.2"), null);
  assert.equal(decodeCursor("1.2.a/b"), null);
  assert.equal(decodeCursor(123), null);
});
