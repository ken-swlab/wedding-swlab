"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { INVITATION_COLORS } from "@/config/invitation";
import { CALL_LINE_Y, MONO, OPENING_COLORS, OPENING_TIMING, REHEARSAL_BUTTON_GAP_PX, REHEARSAL_RESULTS } from "@/config/opening";
import { formatReaction } from "@/lib/opening-names";
import { rehearsalResult, type RehearsalResult } from "@/lib/opening-rehearsal";
import { RULE_WIDTH_PX } from "./CallScene";
import { HAND_PATH, StartScene } from "./StartScene";
import { createTimeline } from "./timeline";

/**
 * 親族用のオープニングの前に足す3つの場面（Issue #357）。ルール説明 → 練習 → いよいよ本番。
 * 1人で読んで進めるので、★どの場面も自動では先へ進めない★（ボタンを押すまで待つ）。
 * ★文字は --inv-scale、ボタンの高さは --inv-tap に従う★ 舞台（Opening）は .inv-scaled の外なので、text-sm などは使わない。
 */

/** 場面の枠。★背の低い画面では縦に送れるようにする★ 舞台は touch-action: none なので、ここで pan-y を許す */
function Page({ dark = false, children }: { dark?: boolean; children: ReactNode }) {
  return (
    <section
      className="absolute inset-0 touch-pan-y overflow-y-auto overscroll-contain"
      style={dark ? { background: "#000", color: OPENING_COLORS.ink } : { background: OPENING_COLORS.calm, color: OPENING_COLORS.calmInk }}
    >
      <div
        className="mx-auto flex min-h-full w-full max-w-[26rem] flex-col justify-center px-5 text-center"
        style={{ paddingTop: "max(1.25rem, env(safe-area-inset-top))", paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
      >
        {children}
      </div>
    </section>
  );
}

const TITLE = "font-serif font-semibold leading-snug text-[length:calc(22px*var(--inv-scale))]";
/** 添える文（ルール説明の補足） */
const BODY = "leading-[1.8] text-[length:calc(14.5px*var(--inv-scale))]";
/** ★一番読んでほしい文は大きく★ 練習の一言・いよいよ本番の説明（親族用の倍率で約 20px） */
const LEAD = "leading-[1.7] text-[length:calc(18px*var(--inv-scale))]";

function SceneButton({ primary, dark = false, onClick, children }: { primary: boolean; dark?: boolean; onClick: () => void; children: ReactNode }) {
  const ink = dark ? OPENING_COLORS.ink : OPENING_COLORS.calmInk;
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-[max(3rem,var(--inv-tap))] w-full touch-manipulation rounded-full border px-6 py-2 text-[length:calc(16px*var(--inv-scale))] font-semibold tracking-[0.08em]"
      style={
        primary
          ? dark
            ? { background: ink, borderColor: ink, color: "#000" }
            : { background: INVITATION_COLORS.button, borderColor: INVITATION_COLORS.button, color: "#fff" }
          : { borderColor: `${ink}66`, color: ink }
      }
    >
      {children}
    </button>
  );
}

/** 縦に並べた2つのボタン。上が目立つほう。★間を広く空ける★（押し間違いを防ぐ） */
function TwoButtons({ dark, first, second }: { dark?: boolean; first: { label: string; onClick: () => void }; second: { label: string; onClick: () => void } }) {
  return (
    <div className="mx-auto flex w-full max-w-[20rem] flex-col" style={{ gap: REHEARSAL_BUTTON_GAP_PX }}>
      <SceneButton primary dark={dark} onClick={first.onClick}>
        {first.label}
      </SceneButton>
      <SceneButton primary={false} dark={dark} onClick={second.onClick}>
        {second.label}
      </SceneButton>
    </div>
  );
}

/** 1要素 = 1行。★折り返すなら「、」のあとで★ 幅の狭い画面で「さい。」だけが次の行に残らないように（1区切りが幅を超えたら、均等に折る） */
function Lines({ lines }: { lines: readonly string[] }) {
  return lines.map((l) => (
    <span key={l} className="block">
      {(l.match(/[^、]+、?/g) ?? [l]).map((part) => (
        <span key={part} className="inline-block text-balance">
          {part}
        </span>
      ))}
    </span>
  ));
}

/**
 * ルール説明。地の色はパスコード・招集と同じ（OPENING_COLORS.calm）。
 * ★intro="passcode" のときは、枠が縮んだ線を最初の描画から同じ位置に置き、消しながら説明を出す★ 線が急に消えて見えないように。
 */
export function RulesScene({ intro, onStart }: { intro?: "passcode"; onStart: () => void }) {
  const line = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = createTimeline();
    // 透明度だけなので、動きを減らす設定でもそのまま出す
    void t.play(line.current, [{ opacity: 0.45 }, { opacity: 0 }], { duration: OPENING_TIMING.rulesFade, fill: "forwards" });
    void t.play(body.current, [{ opacity: 0 }, { opacity: 1 }], { duration: OPENING_TIMING.rulesFade, delay: OPENING_TIMING.rulesFade, fill: "both" });
    return () => t.cancel();
  }, []);

  return (
    <>
      <Page>
        <div ref={body}>
          <h2 className={TITLE}>招待状の前に、ひと勝負</h2>
          <p className={`mt-2 ${BODY}`}>スタートの合図への速さを競います</p>
          <ol className="mx-auto mt-6 flex w-fit flex-col gap-4 text-left">
            <Step n={1} art={<HoldArt />}>
              丸を押したまま待つ
            </Step>
            <Step n={2} art={<FlashArt />}>
              画面が白く光り
              <br />
              START と出たら
            </Step>
            <Step n={3} art={<ReleaseArt />}>
              すばやく指を離す
            </Step>
          </ol>
          <p className={`mt-6 ${BODY}`}>
            まずは練習です。
            <br />
            記録には残りません。
          </p>
          <div className="mx-auto mt-4 w-full max-w-[20rem]">
            <SceneButton primary onClick={onStart}>
              練習する
            </SceneButton>
          </div>
        </div>
      </Page>
      {intro === "passcode" && (
        <div
          ref={line}
          aria-hidden
          className="pointer-events-none absolute left-1/2 h-px"
          style={{ top: `${CALL_LINE_Y * 100}%`, width: RULE_WIDTH_PX, marginLeft: -RULE_WIDTH_PX / 2, background: OPENING_COLORS.calmInk, opacity: 0.45 }}
        />
      )}
    </>
  );
}

function Step({ n, art, children }: { n: number; art: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-4">
      <svg aria-hidden viewBox="0 0 64 64" className="h-16 w-16 shrink-0">
        {art}
      </svg>
      <span className="flex gap-2 text-[length:calc(16px*var(--inv-scale))] font-semibold leading-relaxed">
        <span className="tabular-nums">{n}.</span>
        <span>{children}</span>
      </span>
    </li>
  );
}

/** ①黒い画面の丸を、指で押さえている */
function HoldArt() {
  return (
    <>
      <rect width="64" height="64" rx="12" fill="#000" />
      <circle cx="28" cy="27" r="15" fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="1.5" />
      <circle cx="28" cy="27" r="8" fill="#fff" fillOpacity=".85" />
      <path d={HAND_PATH} transform="translate(20 24) rotate(-18 17 6) scale(.68)" fill="#fff" stroke="#000" strokeWidth="1.5" />
    </>
  );
}

/** ②画面が白く光り、START と出た */
function FlashArt() {
  return (
    <>
      <rect x=".75" y=".75" width="62.5" height="62.5" rx="11.25" fill="#fff" stroke={OPENING_COLORS.calmInk} strokeOpacity=".35" strokeWidth="1.5" />
      <text x="32" y="37" textAnchor="middle" fontSize="15" fontWeight="900" letterSpacing=".6" fill="#000">
        START
      </text>
    </>
  );
}

/** ③丸から指が離れた */
function ReleaseArt() {
  return (
    <>
      <rect width="64" height="64" rx="12" fill="#000" />
      <circle cx="22" cy="22" r="13" fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="1.5" />
      <path d="M31 32l5 5M36 26l6 2M25 38l2 6" stroke={OPENING_COLORS.led} strokeWidth="2" strokeLinecap="round" />
      <path d={HAND_PATH} transform="translate(31 29) rotate(-18 17 6) scale(.55)" fill="#fff" />
    </>
  );
}

/**
 * 練習。スタートの場面（StartScene）をそのまま使い、終わったら結果と一言を出す。
 * ★結果はボタンを押すまで残す★（自動では消さない）。★どの結果からでも本番へ進める★（練習で行き詰まらせない）。
 * ★タイムは親に渡さない★ ここで表示するだけ。
 */
export function RehearsalScene({ onRace, onEscape }: { onRace: () => void; onEscape: () => void }) {
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<RehearsalResult | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (!result) {
    return (
      <StartScene
        key={round}
        skippable={false}
        onSkip={onEscape}
        onRehearsal={(release) => {
          timer.current = setTimeout(() => setResult(rehearsalResult(release)), OPENING_TIMING.rehearsalResultDelay);
        }}
      />
    );
  }

  const { title, lines, next } = REHEARSAL_RESULTS[result.kind];
  const race = { label: "本番へ", onClick: onRace };
  const again = {
    label: "もう一度練習",
    onClick: () => {
      setResult(null);
      setRound((r) => r + 1);
    },
  };
  return (
    <Page dark>
      <div className="welcome-fade-in">
        <div role="alert">
          <h2 className={TITLE} style={{ color: result.kind === "good" ? OPENING_COLORS.ink : OPENING_COLORS.led }}>
            {title}
          </h2>
          {result.reactionMs !== null && (
            <p className="mt-4 text-[56px] font-extrabold leading-none tabular-nums" style={{ fontFamily: MONO }}>
              {formatReaction(result.reactionMs)}
              <span className="ml-1 text-[length:calc(16px*var(--inv-scale))] font-semibold">秒</span>
            </p>
          )}
          <p className={`mt-4 ${LEAD}`}>
            <Lines lines={lines} />
          </p>
        </div>
        <div className="mt-10">{next === "race" ? <TwoButtons dark first={race} second={again} /> : <TwoButtons dark first={again} second={race} />}</div>
      </div>
    </Page>
  );
}

/** いよいよ本番。「本番に進む」を押したら招集へ（練習には戻れない） */
export function ReadyScene({ onRace, onAgain }: { onRace: () => void; onAgain: () => void }) {
  return (
    <Page>
      <div className="welcome-fade-in">
        <h2 className={TITLE}>いよいよ本番</h2>
        <p className={`mt-4 ${LEAD}`}>
          <Lines lines={["本番に進むと、もう練習はできません。", "記録は1回だけです。"]} />
        </p>
        <div className="mt-10">
          <TwoButtons first={{ label: "本番に進む", onClick: onRace }} second={{ label: "もう一度練習", onClick: onAgain }} />
        </div>
      </div>
    </Page>
  );
}
