"use client";

import { useBootMark } from "@/hooks/useBootMark";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PasscodeStep } from "@/components/guestbook/PasscodeStep";
import { InvitationView } from "@/components/guestbook/InvitationView";
import { SplashScreen } from "@/components/SplashScreen";
import { Opening, type OpeningResult } from "@/components/opening/Opening";
import { EntryFinish } from "@/components/opening/EntryFinish";
import { openingCast } from "@/lib/opening-names";
import { prefersReducedMotion } from "@/components/opening/timeline";
import { ScreenFade } from "@/components/ScreenFade";
import { ProgramStrip } from "@/components/guestbook/ProgramList";
import { Envelope } from "@/components/guestbook/Envelope";
import { PaperSheet, type PaperRect } from "@/components/guestbook/PaperSheet";
import { ENTRY_BAR_DELAY_MS, INVITATION_COLORS } from "@/config/invitation";
import { hasReadInvitation, markInvitationRead } from "@/lib/invitation-read";
import { useSeenOnce } from "@/hooks/useSeenOnce";
import { useInView } from "@/hooks/useInView";
import { OPENING_COLORS, OPENING_TIMING } from "@/config/opening";
import type { InvitationContent, OpeningContent } from "@/types/invitation";
import type { InvitationKind } from "@/types/admin";

/**
 * 招待状の画面の段階。親（/invitation・/admin/invitation_test）が持ち、ここは見た目だけを描く。
 *   entrance … 入り口と LINE ログイン（個人の情報なし）
 *   passcode … パスコード入力（個人の情報なし）
 *   opening  … パスコードを通った直後のオープニング演出「招集」（全画面。Issue #131）
 *   open     … 招待状の本文。「エントリーする」で、出欠の回答フォーム（エントリー画面）に切り替わる（Issue #166）
 *   preparing … 招待状の中身がまだ用意できていない（config/invitation が未設定）
 *   finish   … 初めて回答を送った直後の「エントリー完了」（全画面。Issue #149）。2.2 秒かタップで承認待ちへ（Issue #156・#200）
 */
export type InvitationStep =
  | { kind: "entrance"; busy: boolean; message: string | null }
  | { kind: "loading" }
  | { kind: "passcode" }
  | {
      kind: "opening";
      opening: OpeningContent;
      displayName: string | null | undefined;
      note: string;
      /** 招待状の中身。あれば飛び込みの水の下に置き、水が引くと現れる（Issue #165） */
      invitation?: InvitationContent;
      /** テスト画面だけ: 飛び込みの場面から始める（そのときのタイム） */
      testDive?: { reactionMs: number };
      /** 招集の前に、ルール説明と練習を足す（親族用で、まだ記録が無い人。Issue #357） */
      rehearsal?: boolean;
    }
  | { kind: "preparing" }
  | { kind: "open"; invitation: InvitationContent; opening: OpeningContent }
  | { kind: "finish"; guestName: string }
  | { kind: "error"; message: string };

export type InvitationFlowProps = {
  step: InvitationStep;
  /** 「LINE でログイン」 */
  onLogin: () => void;
  /**
   * パスコードの送信。通らなければ Error を投げる（message を画面に出す）。
   * ★通ったら、次の画面の中身まで読み込んでから resolve する★ 画面はまだ切り替えない（枠が線になる演出の途中）。
   */
  onPasscodeSubmit: (passcode: string) => Promise<void>;
  /** パスコードを通り、枠が線になる演出が終わった。ここで次の画面（オープニング）へ切り替える（Issue #165） */
  onPasscodeCleared: () => void;
  /** オープニングで有効なリアクションタイムが出た（保存するかは親が決める） */
  onOpeningReaction?: (reactionMs: number) => void;
  /** オープニングが終わった・スキップされた */
  onOpeningEnd: (result: OpeningResult) => void;
  /** open の段階のエントリー画面に出す出欠の回答フォーム（送信の処理は親が持つ） */
  rsvp: ReactNode;
  /** エラー画面・準備中の画面の「もう一度読み込む」 */
  onRetry: () => void;
  /** 送信完了（finish）から承認待ちへ進む（自動・タップ。Issue #156） */
  onEntryNext?: () => void;
  /** 友人用か親族用か（Issue #240）。親族用は文字とボタンを約 1.12 倍にする（globals.css の .inv-family） */
  kind?: InvitationKind;
};

/**
 * 招待状の見た目。ログイン・API・画面遷移は持たず、すべて props で受け取る。
 *
 * ★entrance と passcode の段階に新郎新婦の名前・写真・会場を出さない★
 *   招待状の URL は外に出回る前提。名前などは open の invitation と opening の opening（API がパスコードを
 *   通った人にだけ返す）からだけ描く。ここに定数として書かない。
 */
export function InvitationFlow({ kind = "friend", ...props }: InvitationFlowProps) {
  /**
   * ★文字の倍率はここで決める★（Issue #240。globals.css の .inv-family / .inv-scaled）
   *   オープニング（黒い画面）には .inv-scaled を付けない（案内の文字だけが StartScene で倍率に従う）。
   *   ★外側の div は段階が変わっても同じものを使う★ 付け外しで中身を作り直すと、段階の切り替わりの演出（prev）が消える。
   */
  const className = [kind === "family" ? "inv-family" : "", props.step.kind === "opening" ? "" : "inv-scaled"].filter(Boolean).join(" ");
  // 起動の計測: 最初の中身（入口・パスコードなど。読み込み中のスプラッシュ以外）が出た（Issue #277）
  useBootMark("first-content", props.step.kind !== "loading");
  return (
    <div className={className || undefined}>
      <FlowSteps {...props} family={kind === "family"} />
    </div>
  );
}

function FlowSteps({ step, onLogin, onPasscodeSubmit, onPasscodeCleared, onOpeningReaction, onOpeningEnd, rsvp, onRetry, onEntryNext, family }: Omit<InvitationFlowProps, "kind"> & { family: boolean }) {
  // ひとつ前の段階を覚えておき、切り替わりの演出を選ぶ（Issue #157 B-5・#165）
  //   passcode → opening … 枠が縮んだ線から「招集」を始める（CallScene の intro）
  //   opening → open    … 水が引いて現れた招待状をそのまま出す。逃げ道（うまく反応しないときはこちら）で抜けたときだけ暗転から浮かび上がらせる
  const [prev, setPrev] = useState({ kind: step.kind, from: step.kind });
  if (prev.kind !== step.kind) setPrev({ kind: step.kind, from: prev.kind });
  const [openingSkipped, setOpeningSkipped] = useState(false);
  // 入口で紙を画面いっぱいに広げたか（このページの中でログインした）。広げたなら、そのあとの読み込み中は
  // 広げた紙と同じ地の色のまま出す。LINE の画面から戻ってきたとき（読み込み直し）は false で、これまでどおり
  const [paperUp, setPaperUp] = useState(false);
  const reveal: InvitationReveal = step.kind === "open" && prev.from === "opening" ? (openingSkipped ? "skipped" : "dive") : null;

  // 回答を送った端末には、次から画面下の「エントリーする」を最初から出す（Issue #178）
  useEffect(() => {
    if (step.kind === "finish") markInvitationRead();
  }, [step.kind]);

  switch (step.kind) {
    case "loading":
      // ★紙を広げたあとは、読み込み中も広げた紙と同じ地の色のまま★ 白いスプラッシュを挟むと、紙が消えて見える
      if (paperUp) return <main className="min-h-dvh" style={{ background: OPENING_COLORS.calm }} />;
      return <SplashScreen phase="booting" />;
    case "entrance":
      return <EntranceStep busy={step.busy} message={step.message} onLogin={onLogin} onPaperUp={setPaperUp} />;
    case "passcode":
      return (
        // ★地の色は招集と同じ★（Issue #165。パスコード → 招集で地の色を変えない）。広げた紙も最後はこの色になる
        <main className="min-h-dvh text-stone-800" style={{ background: OPENING_COLORS.calm }}>
          <div className="mx-auto flex min-h-dvh w-full max-w-[26rem] flex-col justify-center px-6 py-10">
            <PasscodeStep onSubmit={onPasscodeSubmit} onCleared={onPasscodeCleared} />
          </div>
        </main>
      );
    case "opening": {
      // 新郎新婦の表記は、ゲストの LINE 名の書き方に合わせる（lib/opening-names.ts）
      const cast = openingCast(step.displayName, step.opening.names);
      return (
        <Opening
          couple={cast.couple}
          guestName={cast.guestName}
          date={step.opening.date}
          venue={step.opening.venue}
          note={step.note}
          intro={prev.from === "passcode" ? "passcode" : undefined}
          under={step.invitation && <InvitationUnderWater invitation={step.invitation} opening={step.opening} family={family} />}
          testDive={step.testDive}
          family={family}
          rehearsal={step.rehearsal}
          // ★招待状はスキップなし★ 全員がランキングに載るよう。親族用も同じ（Issue #357）
          skippable={false}
          onReaction={onOpeningReaction}
          onFinish={(result) => {
            setOpeningSkipped(result.skipped);
            onOpeningEnd(result);
          }}
        />
      );
    }
    case "finish":
      return <EntryFinish guestName={step.guestName} onNext={() => onEntryNext?.()} />;
    case "preparing":
      return (
        <main className="min-h-dvh bg-[#faf9f7] text-stone-800">
          <div className="mx-auto flex min-h-dvh w-full max-w-[26rem] flex-col items-center justify-center px-6 text-center">
            <p className="font-serif text-lg text-stone-800">ただいま準備中です</p>
            <p className="mt-3 text-[length:calc(13.5px*var(--inv-scale))] leading-[1.9] text-stone-500">
              招待状を準備しています。
              <br />
              お手数ですが、しばらくしてからもう一度お試しください。
            </p>
            <button type="button" onClick={onRetry} className="mt-6 min-h-[var(--inv-tap)] touch-manipulation rounded-full bg-stone-900 px-6 py-2.5 text-sm font-medium text-white hover:bg-stone-700">
              もう一度読み込む
            </button>
          </div>
        </main>
      );
    case "error":
      return (
        <main className="min-h-dvh bg-[#faf9f7] text-stone-800">
          <div className="mx-auto flex min-h-dvh w-full max-w-[26rem] flex-col items-center justify-center px-6 text-center">
            <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-[length:calc(13px*var(--inv-scale))] leading-relaxed text-rose-700">{step.message}</p>
            <button type="button" onClick={onRetry} className="mt-5 min-h-[var(--inv-tap)] touch-manipulation rounded-full bg-stone-900 px-6 py-2.5 text-sm font-medium text-white hover:bg-stone-700">
              もう一度読み込む
            </button>
          </div>
        </main>
      );
    case "open":
      return <InvitationOpen invitation={step.invitation} opening={step.opening} reveal={reveal} rsvp={rsvp} family={family} />;
  }
}

/**
 * 招待状（読む場所）とエントリー画面（判断する場所）。画面を分ける（Issue #166）。
 *   招待状 … InvitationView。画面下に固定の「エントリーする」、ページの一番下にも同じボタン。
 *     ★初めての人には、読んでから固定のボタンを出す★（Issue #178）開いた時点では出さず、「当日のおたのしみ」
 *       （無ければ PROGRAM）が画面に入ったら下からふわっと出す。一度出したら、上に戻っても出したまま。
 *       開いてすぐ押されて下を読まれない・シルエットの足元にかぶる、を避けるため。
 *     2回目以降（この端末で回答した・最後まで読んだ）は、表示されてから ENTRY_BAR_DELAY_MS 後に出す。
 *     ★一番下のボタンが画面に入っている間は、固定のボタンを隠す★（Issue #187）2つが上下に並んで、押す場所が
 *       2つあるように見えたため。一番下まで来ると、固定のボタンが一番下のボタンに入れ替わるように見せる。
 *       上に戻って一番下のボタンが画面から出たら、また出す（barOn は一度 true になったら true のまま）。
 *   エントリー画面 … 上部に当日の流れ（ProgramStrip）を固定し、その下に出欠の回答フォーム。
 * ★回答フォームは招待状に戻っても消さない★ hidden で隠すだけにして、入力中の内容を残す。
 * ★切り替えたら一番上へ★ 招待状の下のほうから移っても、フォームの最初（1/4 お名前）から見せる。
 */
function InvitationOpen({
  invitation,
  opening,
  reveal,
  rsvp,
  family,
}: {
  invitation: InvitationContent;
  opening: OpeningContent;
  reveal: InvitationReveal;
  rsvp: ReactNode;
  family: boolean;
}) {
  const [entry, setEntry] = useState(false);
  const [barOn, setBarOn] = useState(false);
  const [readBefore] = useState(hasReadInvitation);
  // 水が引いて現れたときは、引ききってから entryBarAfterReveal 後に出す（Issue #165）
  const [barDelay] = useState(() => (prefersReducedMotion() ? 0 : reveal === "dive" ? OPENING_TIMING.entryBarAfterReveal : ENTRY_BAR_DELAY_MS));
  useEffect(() => {
    if (!readBefore) return;
    const t = setTimeout(() => setBarOn(true), barDelay);
    return () => clearTimeout(t);
  }, [barDelay, readBefore]);
  const showBar = useCallback(() => setBarOn(true), []);
  // ページの一番下のボタンまで来たら「最後まで読んだ」
  const endRef = useSeenOnce<HTMLDivElement>(markInvitationRead);
  // 一番下のボタンが少しでも画面に入っているか（Issue #187）。既読の判定（endRef）とは別に見張る
  const [footerRef, footerInView] = useInView<HTMLDivElement>();
  const barShown = barOn && !footerInView;

  const go = (next: boolean) => {
    setEntry(next);
    window.scrollTo({ top: 0 });
  };

  return (
    <main className="min-h-dvh text-stone-800" style={{ background: INVITATION_COLORS.paper }}>
      <ScreenFade from={reveal === "skipped" ? "dark" : null} />
      <div hidden={entry} className="mx-auto w-full max-w-[26rem]" style={{ paddingBottom: "calc(8rem + env(safe-area-inset-bottom))" }}>
        {/* ★水が引いて現れたときは、ふわっと出す動きを繰り返さない★ 水の下の招待状（InvitationUnderWater）がもう出しきっている */}
        <InvitationView
          invitation={invitation}
          opening={opening}
          rise={reveal !== "dive"}
          family={family}
          onCueSeen={readBefore ? undefined : showBar}
          footer={
            <div ref={endRef}>
              <div ref={footerRef}>
                <EntryButton onClick={() => go(true)} />
              </div>
            </div>
          }
        />
      </div>
      {!entry && (
        <div
          className={`fixed inset-x-0 bottom-0 z-20 px-[18px] pt-3 transition-[opacity,transform] duration-[400ms] ease-out motion-reduce:transition-none ${
            barShown ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-5 opacity-0"
          }`}
          style={{
            paddingBottom: "calc(14px + env(safe-area-inset-bottom))",
            background: `linear-gradient(180deg, ${INVITATION_COLORS.paper}00, ${INVITATION_COLORS.paper} 35%)`,
          }}
        >
          <EntryButton onClick={() => go(true)} hidden={!barShown} />
        </div>
      )}
      <div hidden={!entry} className={entry ? "invitation-entry-lift" : ""}>
        <ProgramStrip
          program={invitation.program}
          date={opening.date}
          venue={opening.venue}
          hideTbd={family}
          className="top-0"
          style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}
          action={
            <button type="button" onClick={() => go(false)} className="relative min-h-9 shrink-0 touch-manipulation rounded-full border border-stone-200 bg-white px-3 text-[length:max(calc(11px*var(--inv-scale)),var(--inv-min))] text-stone-500 after:absolute after:-inset-y-1 after:inset-x-0 after:content-['']">
              招待状を見る
            </button>
          }
        />
        <div className="mx-auto w-full max-w-[26rem] px-4 pt-5" style={{ paddingBottom: "max(3rem, env(safe-area-inset-bottom))" }}>
          {rsvp}
        </div>
      </div>
    </main>
  );
}

/**
 * 「エントリーする」のボタン（画面下の固定とページの一番下で同じもの）。hidden の間はフォーカスを当てない。
 * 押すものなのでゴシック（Issue #189 の書体ルール）。地は stone-900 より一段やわらかい墨色（INVITATION_COLORS.button）。
 */
function EntryButton({ onClick, hidden = false }: { onClick: () => void; hidden?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      tabIndex={hidden ? -1 : 0}
      aria-hidden={hidden || undefined}
      className="mx-auto block min-h-[max(3rem,var(--inv-tap))] w-full max-w-[26rem] touch-manipulation rounded-full px-6 py-3.5 text-[length:calc(15px*var(--inv-scale))] font-semibold tracking-[0.08em] text-white hover:opacity-90"
      style={{ background: INVITATION_COLORS.button }}
    >
      エントリーする（出欠のご回答）
    </button>
  );
}

/** 招待状がどう現れたか。dive … 飛び込みの水が引いて現れた ／ skipped … オープニングをスキップした ／ null … それ以外 */
type InvitationReveal = "dive" | "skipped" | null;

/**
 * 飛び込みの水の下に置く招待状（Issue #165）。★見た目は InvitationOpen の招待状と同じ★
 *   水が引ききったら InvitationOpen に入れ替わる。同じ部品・同じ幅・同じ地の色で、ページの一番上なので、
 *   入れ替わっても見た目は変わらない（画面下の「エントリーする」だけが、そのあと出てくる）。
 */
function InvitationUnderWater({ invitation, opening, family }: { invitation: InvitationContent; opening: OpeningContent; family: boolean }) {
  return (
    // ★水の下の招待状にも倍率を付ける★ 入れ替わる InvitationOpen（.inv-scaled の中）と同じ大きさにする
    <div className="inv-scaled absolute inset-0 overflow-hidden text-stone-800" style={{ background: INVITATION_COLORS.paper }}>
      <div className="mx-auto w-full max-w-[26rem]">
        <InvitationView invitation={invitation} opening={opening} family={family} />
      </div>
    </div>
  );
}

/**
 * 封を開けて便せんが出きるまでの長さ (ms)。Issue #267 の封筒（シールが消える → ふたが開く → 便せんが飛び出す）の
 * 時間割（Envelope.tsx。便せんは 350 + 700 = 1050ms で出きる）。そのあと便せんを画面いっぱいに広げる（PaperSheet）
 */
const ENVELOPE_OPEN_MS = 1050;

/**
 * 入り口（Issue #157 B-1）。封筒を大きく出し、「LINE でログイン」は本文のすぐ下（画面の中ほど）に置く。
 * ★封を開け、便せんを画面いっぱいに広げてからログインを始める★ ボタンか封筒を押すと、封筒が開いて便せんが飛び出し
 *   （ENVELOPE_OPEN_MS）、便せんが広がって次の画面の地の色になる（PaperSheet の cover）。そこで onLogin。
 *   ★LINE の画面へ移るときも、広げきってから移る★ ログインの間は広げた紙で入口を覆ったまま（onPaperUp(true)。
 *   読み込み中・パスコードも同じ地の色で続く）。LINE の画面から戻ってきたあとは広げ直さない（これまでどおり進む）。
 *   ログインできずに入口に戻ったとき（busy が false に戻った）は、紙を外して、また押せるようにする。
 *   動きを減らす設定では待たずに onLogin。
 * ★ここに新郎新婦の名前・日付・会場を出さない★（CLAUDE.md ルール 4a。上の★参照）
 */
function EntranceStep({ busy, message, onLogin, onPaperUp }: { busy: boolean; message: string | null; onLogin: () => void; onPaperUp: (up: boolean) => void }) {
  const [stage, setStage] = useState<"idle" | "opening" | "paper" | "covered">("idle");
  const [paperFrom, setPaperFrom] = useState<PaperRect | null>(null);
  const letterRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  // ログインできずに入口へ戻った（busy が false に戻った）ら、紙を外して、また押せるようにする
  //   ★少し待ってから確かめる★ onLogin のあと busy が true になるまでの間に外さないように。ログインが始まらなかった
  //   （busy にならなかった）ときも、ここで外れる（覆ったまま止まらない）
  useEffect(() => {
    if (stage !== "covered" || busy) return;
    const t = setTimeout(() => {
      setStage("idle");
      setPaperFrom(null);
      onPaperUp(false);
    }, 200);
    return () => clearTimeout(t);
  }, [stage, busy, onPaperUp]);

  const open = () => {
    if (busy || stage !== "idle") return;
    if (prefersReducedMotion()) {
      onLogin();
      return;
    }
    setStage("opening");
    timer.current = setTimeout(() => {
      const r = letterRef.current?.getBoundingClientRect();
      setPaperFrom(r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null);
      setStage("paper");
    }, ENVELOPE_OPEN_MS);
  };
  const covered = useCallback(() => {
    setStage("covered");
    onPaperUp(true);
    onLogin();
  }, [onLogin, onPaperUp]);
  const isOpen = stage !== "idle" || busy;

  return (
    <main className="flex min-h-dvh flex-col justify-center px-6 text-stone-800" style={{ background: OPENING_COLORS.calm, paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))" }}>
      <div className="invitation-rise mx-auto flex w-full max-w-[24rem] flex-col items-center text-center">
        <button type="button" onClick={open} disabled={busy} aria-label="招待状を開く（LINE でログイン）" className="touch-manipulation rounded-2xl p-2">
          <Envelope open={isOpen} letterRef={letterRef} />
        </button>
        <p className="mt-6 text-[length:calc(11px*var(--inv-scale))] tracking-[0.35em] text-stone-500">INVITATION</p>
        <h1 className="mt-3 font-serif text-xl text-stone-800">招待状が届いています</h1>
        <p className="mt-4 text-[length:calc(13.5px*var(--inv-scale))] leading-[1.9] text-stone-600">
          招待状をご覧いただくには
          <br />
          LINE でログインしてください。
        </p>

        <div className="mt-8 w-full">
          {message && <p role="alert" className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-[length:calc(12px*var(--inv-scale))] leading-relaxed text-rose-700">{message}</p>}
          <button type="button" onClick={open} disabled={busy} className="flex h-14 w-full touch-manipulation items-center justify-center gap-2.5 rounded-2xl bg-[#06C755] text-[length:calc(15px*var(--inv-scale))] font-medium text-white shadow-sm transition active:brightness-95 disabled:opacity-60">
            {busy ? "LINE に接続しています…" : "LINE でログイン"}
          </button>
          {/* ★ポリシーのリンクは、ポリシーを公開するときに足す★（いまは未承認の草案。オーナーの判断） */}
          <p className="mt-3 text-[length:calc(12px*var(--inv-scale))] leading-relaxed text-stone-500">ログインには、LINE のお名前とアイコンを使います。</p>
        </div>
      </div>
      {(stage === "paper" || stage === "covered") && <PaperSheet from={paperFrom} onCovered={covered} />}
    </main>
  );
}

