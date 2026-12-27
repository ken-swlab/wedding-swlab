// 親族用の練習の結果の振り分け（Issue #357）。実行: cd app/web && npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { REACTION_MAX_MS, REHEARSAL_RESULTS } from "../src/config/opening.ts";
import { rehearsalResult } from "../src/lib/opening-rehearsal.ts";

const at = (elapsedMs) => rehearsalResult({ at: "start", elapsedMs });

test("Take your marks の前に離したら early、START の前なら foul", () => {
  assert.deepEqual(rehearsalResult({ at: "stance" }), { kind: "early", reactionMs: null });
  assert.deepEqual(rehearsalResult({ at: "marks" }), { kind: "foul", reactionMs: null });
});

test("START から 0.1 秒未満はフライング。ちょうど 0.1 秒からはタイムになる", () => {
  assert.deepEqual(at(0), { kind: "foul", reactionMs: null });
  assert.deepEqual(at(99.9), { kind: "foul", reactionMs: null });
  assert.deepEqual(at(100), { kind: "good", reactionMs: 100 });
});

test("離した時刻が START の描画より前（負の値）でもフライング", () => {
  assert.equal(at(-5).kind, "foul");
});

test("1 秒未満は good、1 秒以上は slow。タイムはミリ秒の切り捨て", () => {
  assert.deepEqual(at(258.7), { kind: "good", reactionMs: 258 });
  assert.deepEqual(at(999.9), { kind: "good", reactionMs: 999 });
  assert.deepEqual(at(1000), { kind: "slow", reactionMs: 1000 });
  assert.deepEqual(at(REACTION_MAX_MS + 20), { kind: "slow", reactionMs: REACTION_MAX_MS });
});

test("離さなければ held", () => {
  assert.deepEqual(rehearsalResult({ at: "held" }), { kind: "held", reactionMs: null });
});

test("「本番へ」を目立たせるのは good だけ", () => {
  assert.deepEqual(Object.entries(REHEARSAL_RESULTS).filter(([, r]) => r.next === "race").map(([k]) => k), ["good"]);
});
