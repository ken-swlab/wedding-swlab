import { REACTION_MAX_MS, REACTION_MIN_MS, REHEARSAL_GOOD_UNDER_MS } from "../config/opening.ts";

/**
 * 親族用の練習（Issue #357）の結果の振り分け。離した時点とタイムから、5つのどれかを返す純粋な関数（tests/opening-rehearsal.test.mjs）。
 * ★判定の境目は本番（StartScene）と同じ★ REACTION_MIN_MS 未満はフライング、noReaction のあいだ離さなければ反応なし。
 */

/**
 * 練習で指を離した時点。
 *   stance … Take your marks が出る前（案内中・案内のあとの余白）
 *   marks  … Take your marks から、START が描かれる前まで
 *   start  … START が描かれたあと（elapsedMs は、そこからの時間）
 *   held   … noReaction のあいだ離さなかった
 */
export type RehearsalRelease = { at: "stance" } | { at: "marks" } | { at: "start"; elapsedMs: number } | { at: "held" };

export type RehearsalResultKind = "early" | "foul" | "good" | "slow" | "held";

/** reactionMs は good・slow のときだけ（本番と同じく、ミリ秒の整数・切り捨て） */
export type RehearsalResult = { kind: RehearsalResultKind; reactionMs: number | null };

export function rehearsalResult(release: RehearsalRelease): RehearsalResult {
  switch (release.at) {
    case "stance":
      return { kind: "early", reactionMs: null };
    case "marks":
      return { kind: "foul", reactionMs: null };
    case "held":
      return { kind: "held", reactionMs: null };
    case "start": {
      if (release.elapsedMs < REACTION_MIN_MS) return { kind: "foul", reactionMs: null };
      const reactionMs = Math.min(REACTION_MAX_MS, Math.floor(release.elapsedMs));
      return { kind: reactionMs < REHEARSAL_GOOD_UNDER_MS ? "good" : "slow", reactionMs };
    }
  }
}
