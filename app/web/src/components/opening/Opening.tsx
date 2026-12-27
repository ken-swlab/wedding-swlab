"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { OPENING_COLORS } from "@/config/opening";
import { CallScene } from "./CallScene";
import { LaneScene } from "./LaneScene";
import { StartScene } from "./StartScene";
import { DiveScene } from "./DiveScene";
import { ReadyScene, RehearsalScene, RulesScene } from "./Rehearsal";

export type OpeningResult = {
  /** 計測できたタイム (ms)。スキップ・反応なしなら null */
  reactionMs: number | null;
  /** スキップで終わったか */
  skipped: boolean;
};

type Scene = "rules" | "rehearsal" | "ready" | "call" | "lanes" | "start" | "dive";

/**
 * オープニング演出「招集」（Issue #131）。合言葉を通った直後に全画面で流す。音は使わない。
 *   招集 → レーン発表 → 長押しで構える → 案内 → Take your marks → スタート（リアクションタイム）→ 飛び込み
 * 親族用（rehearsal）は、この前に ルール説明 → 練習（何度でも）→ いよいよ本番 を足す（Issue #357。Rehearsal.tsx）。
 * 場面ごとに部品を分けてある（Rehearsal / CallScene / LaneScene / StartScene / DiveScene）。タイミングは config/opening.ts。
 *
 * ★ここは見た目と計測だけ★ API は呼ばない。タイムを保存するか（一発勝負か、見返しか）は親が決める。
 *   onReaction … 有効なタイムが出た瞬間に1回（飛び込みの演出を待たずに保存を始められる）
 *   onFinish   … 終わったときに1回（飛び込みのあと・反応なし・スキップ）
 * ★新郎新婦の名前・日付・会場は props でだけ受け取る★ 定数として書かない（公開リポジトリ）。
 * ★長押しで iOS の選択・コピーのメニューを出さない★
 *   舞台全体で user-select と touch-callout を切り、contextmenu を止め、touch-action: none にする。
 * ★document.body へ Portal で出し、表示中は body を overflow: hidden にする★
 *   ゲストブックの中から開いたとき、引っ張って更新（PullToRefresh）が動かないようにする。
 */
export function Opening({
  couple,
  guestName,
  date,
  venue,
  note,
  intro,
  under,
  testDive,
  family = false,
  skippable = true,
  rehearsal = false,
  onReaction,
  onFinish,
}: {
  /** [新郎, 新婦]。ゲストの LINE 名の書き方に合わせた表記（lib/opening-names.ts） */
  couple: readonly [string, string];
  guestName: string;
  date: string;
  venue: string;
  /** タイムの下に添える一言 */
  note: string;
  /** passcode … パスコードの枠が縮んだ線から「招集」を始める（Issue #165）。無ければ線を中央から伸ばす（見返し） */
  intro?: "passcode";
  /** 飛び込みの水の下に置くもの（招待状）。あれば水が下へ引いて現れる（Issue #165）。無ければ水が満ちて終わる（見返し） */
  under?: ReactNode;
  /** テスト画面だけ: 飛び込みの場面から始める（/admin/invitation_test。Issue #165 の切り替わりの確認用） */
  testDive?: { reactionMs: number };
  /**
   * 親族用の招待状（Issue #240）。案内の文字（StartScene）と水の下の招待状を約 1.12 倍にする（globals.css の .inv-family）。
   * ★body へ Portal で出すので、招待状の外側の .inv-family は届かない★ ここで付け直す。
   */
  family?: boolean;
  /**
   * 右上の「スキップ」を出すか。既定は出す（コミュニティの見返し・一発勝負）。
   * ★招待状は、友人用も親族用も false★（親族用は Issue #357 で決めた）全員がランキングに載るよう、スキップを出さない（約 15 秒で終わる）。
   *   逃げ道は StartScene の「うまく反応しないときはこちら」（一度も指を置かないまま idleEscape）だけ。
   */
  skippable?: boolean;
  /**
   * 招集の前に、ルール説明 → 練習 → いよいよ本番 を足す（親族用で、まだ記録が無い人。Issue #357）。
   * ★練習では onReaction を呼ばない★ 練習のタイムは、どこにも渡さない（記録は本番の1回だけ）。
   */
  rehearsal?: boolean;
  onReaction?: (reactionMs: number) => void;
  onFinish: (result: OpeningResult) => void;
}) {
  const [scene, setScene] = useState<Scene>(testDive ? "dive" : rehearsal ? "rules" : "call");
  const [reactionMs, setReactionMs] = useState<number | null>(testDive?.reactionMs ?? null);
  const measured = useRef<number | null>(testDive?.reactionMs ?? null);
  const finished = useRef(false);
  const handlers = useRef({ onReaction, onFinish });
  useEffect(() => {
    handlers.current = { onReaction, onFinish };
  }, [onReaction, onFinish]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const finish = useCallback((skipped: boolean) => {
    if (finished.current) return;
    finished.current = true;
    handlers.current.onFinish({ reactionMs: measured.current, skipped });
  }, []);

  const onResult = useCallback((ms: number | null) => {
    measured.current = ms;
    setReactionMs(ms);
    if (ms !== null) handlers.current.onReaction?.(ms);
    setScene("dive");
  }, []);

  if (typeof document === "undefined") return null;

  const calm = scene === "call" || scene === "rules" || scene === "ready";
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="オープニング"
      onContextMenu={(e) => e.preventDefault()}
      className={`fixed inset-0 z-[100] touch-none select-none overflow-hidden ${family ? "inv-family" : ""}`}
      style={{ background: calm ? OPENING_COLORS.calm : "#000", WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
    >
      {scene === "rules" && <RulesScene intro={intro} onStart={() => setScene("rehearsal")} />}
      {scene === "rehearsal" && <RehearsalScene onRace={() => setScene("ready")} onEscape={() => finish(true)} />}
      {scene === "ready" && <ReadyScene onRace={() => setScene("call")} onAgain={() => setScene("rehearsal")} />}
      {/* ★練習のあとは、パスコードの線がもう無い★ 見返しと同じく、線を中央から伸ばして始める */}
      {scene === "call" && <CallScene date={date} venue={venue} intro={rehearsal ? undefined : intro} onDone={() => setScene("lanes")} />}
      {scene === "lanes" && <LaneScene couple={couple} guestName={guestName} onDone={() => setScene("start")} />}
      {scene === "start" && <StartScene onResult={onResult} onSkip={() => finish(true)} skippable={skippable} />}
      {scene === "dive" && <DiveScene reactionMs={reactionMs} note={note} under={under} onDone={() => finish(false)} />}

      {/* スキップは右上に出す（skippable のときだけ）。押すと記録なしで先へ進む（すでにタイムが出ていれば、そのタイムは残る） */}
      {skippable && (
        <button
          type="button"
          onClick={() => finish(true)}
          className="absolute right-3 z-50 min-h-11 touch-manipulation rounded-full px-4 text-xs"
          style={{
            top: "calc(0.5rem + env(safe-area-inset-top))",
            color: calm ? "rgba(0,0,0,0.55)" : "rgba(255,255,255,0.75)",
            background: calm ? "rgba(0,0,0,0.07)" : "rgba(255,255,255,0.12)",
          }}
        >
          スキップ
        </button>
      )}
    </div>,
    document.body,
  );
}
