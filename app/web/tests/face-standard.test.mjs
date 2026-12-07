// 顔の基準と続きの位置（Issue #320）。実行: cd app/web && npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeCursor, encodeCursor, faceStandardIssue } from "../src/lib/face-standard.ts";

const ok = { boxWidth: 0.05, imageWidth: 1920, confidence: 99.95 }; // 96px

test("50px 以上は確度と向きだけ。シャープさ・比は問わない", () => {
  assert.equal(faceStandardIssue(ok), null);
  assert.equal(faceStandardIssue({ ...ok, yaw: -45, sharpness: 3, relativeSize: 0.1 }), null);
  assert.equal(faceStandardIssue({ ...ok, boxWidth: 50 / 1920 }), null);
});

test("40px 未満は small", () => {
  assert.equal(faceStandardIssue({ ...ok, boxWidth: 39 / 1920, sharpness: 90, relativeSize: 1 }), "small");
  assert.equal(faceStandardIssue({ ...ok, imageWidth: 0 }), "small");
});

test("確度 99.9 未満は low_confidence。横顔は pose", () => {
  assert.equal(faceStandardIssue({ ...ok, confidence: 99.89 }), "low_confidence");
  assert.equal(faceStandardIssue({ ...ok, yaw: 46 }), "pose");
  assert.equal(faceStandardIssue({ ...ok, yaw: null }), null);
});

test("40〜49px は比 0.5 以上・シャープさ 20 以上のときだけ", () => {
  const small = { ...ok, boxWidth: 45 / 1920 };
  assert.equal(faceStandardIssue({ ...small, relativeSize: 0.5, sharpness: 20 }), null);
  assert.equal(faceStandardIssue({ ...small, relativeSize: 0.49, sharpness: 80 }), "background");
  assert.equal(faceStandardIssue({ ...small, relativeSize: 0.9, sharpness: 19.9 }), "blurry");
  assert.equal(faceStandardIssue({ ...small, relativeSize: null, sharpness: 50 }), "unmeasured");
  assert.equal(faceStandardIssue(small), "unmeasured");
});

test("続きの位置は往復できる。不正な値は null", () => {
  const c = { seconds: 1765000000, nanoseconds: 123456000, id: "abc_0_1" };
  assert.deepEqual(decodeCursor(encodeCursor(c)), c);
  assert.equal(decodeCursor(""), null);
  assert.equal(decodeCursor("1.2"), null);
  assert.equal(decodeCursor("1.2.a/b"), null);
  assert.equal(decodeCursor(123), null);
});
