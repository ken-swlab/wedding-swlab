"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGuestSession } from "@/hooks/useGuestSession";
import { InvitationFlow, type InvitationStep } from "@/components/guestbook/InvitationFlow";
import { OnboardingForm, type OnboardingAnswer } from "@/components/guestbook/OnboardingForm";
import { PendingApproval } from "@/components/guestbook/PendingApproval";
import type { AnswerDraft } from "@/components/guestbook/AnswerFields";
import { useApprovalAdvance } from "@/hooks/useApprovalAdvance";
import { WelcomeMoment } from "@/components/guestbook/WelcomeMoment";
import { WelcomeCard, WelcomePinned } from "@/components/guestbook/WelcomeCard";
import { WELCOME_DEFAULT_MESSAGE } from "@/config/welcome";
import type { WelcomeContent } from "@/types/welcome";
import { SAMPLE_INVITATION, SAMPLE_INVITATION_FAMILY } from "@/config/wedding";
import type { InvitationKind } from "@/types/admin";
import { INVITATION_COLORS, OPENING_NOTE } from "@/config/invitation";
import { GALLERY_ENABLED, GUESTBOOK_LOGO } from "@/config/guestbook";
import { classifyDisplayName } from "@/lib/opening-names";
import { clearInvitationRead, hasReadInvitation } from "@/lib/invitation-read";
import { getJson } from "@/lib/api-client";
import { PasscodeError, passcodeFeedback } from "@/lib/passcode-feedback";
import { PASSCODE_HINT_FROM_DEFAULT } from "@/config/passcode";
import { ScreenFade } from "@/components/ScreenFade";
import { APPROVED_REVEAL_MS, OPENING_TIMING } from "@/config/opening";
import type { InvitationConfig, InvitationStatus } from "@/types/invitation";
import { CameraIcon, CommunityIcon, GalleryIcon, NotificationIcon, TimelineIcon, UserIcon } from "@/components/icons";

/**
 * 中身は「本番の値」と「見本」を切り替えられる。
 *
 * ★本番の値はコードに書かず、開いたときに GET /api/guest/invitation から受け取る★
 *   本物は Firestore の config/invitation にだけあり、リポジトリにもクライアントのバンドルにも入れない
 *   （管理者はパスコードを通った扱いなので、ゲストと同じ API で受け取れる）。
 *   未設定・読めないときは見本に切り替える。見本は架空の中身（src/config/invitation-sample.json）。
 */
type Source = "live" | "sample";
type LiveState = { kind: "loading" } | { kind: "ready"; config: InvitationConfig } | { kind: "unavailable"; message: string };

/** ダミーのパスコード判定でわざと間違いにする値。エラー表示の確認用 */
const WRONG_PASSCODE = "0000";

/** オープニングと出欠フォームに出す LINE の表示名（ダミー）の初期値。画面で書き換えて、名前の表記合わせを試せる */
const DUMMY_DISPLAY_NAME = "高橋 太郎";

/**
 * 回答フォームに最初から入れておくダミーの回答（Issue #156）。開いてすぐ「送信する」を押せる。書き換えも試せる。
 * ★架空の値だけ★ 名前は LINE 名のダミー（DUMMY_DISPLAY_NAME）にそろえる。本番の回答フォームには渡さない。
 */
const DUMMY_ANSWER: AnswerDraft = {
  lastName: "高橋",
  firstName: "太郎",
  lastKana: "たかはし",
  firstKana: "たろう",
  attendance: "both",
  ceremony: "ceremony",
  familyAttendance: "both",
  stayPrevNight: false,
  drinkLevel: 2,
  carFare: false,
  hasAllergy: false,
  allergy: "",
  note: "",
};

/**
 * テスト画面の段階。招待状の段階に、本番では別の画面（/pending）になる承認待ちを足したもの。
 * approval: 「承認されたことにする」を押したか。stuck なら、自動の取り直しを 1 回だけ失敗させる
 *   （「画面が切り替わらない場合はこちら」を確かめるため）。
 */
type TestApproval = null | { stuck: boolean };
type TestStep = InvitationStep | { kind: "pending"; approval: TestApproval } | { kind: "welcome"; run: number; curtain: boolean };

/** 「直接開く」の行き先 */
type JumpKind = "passcode" | "dive" | "finish" | "pending" | "welcome";
const JUMP_LABEL: Record<JumpKind, string> = {
  passcode: "パスコード → 招集",
  dive: "飛び込み → 招待状",
  finish: "6. 送信完了",
  pending: "7. 承認待ち",
  welcome: "8. 承認後の演出",
};

/** 承認待ち・飛び込みに出すダミーのリアクションタイム (ms)。承認待ちは、テストで走ったあとはそのタイムを出す */
const DUMMY_REACTION_MS = 210;

const STEP_LABEL: Record<TestStep["kind"], string> = {
  entrance: "1-2. 入り口・LINE ログイン",
  loading: "読み込み中",
  passcode: "3. パスコード",
  opening: "4. オープニング",
  preparing: "準備中",
  open: "5. 招待状・出欠の回答",
  finish: "6. 送信完了",
  pending: "7. 承認待ち",
  welcome: "8. 承認後の演出",
  error: "エラー",
};

/**
 * 招待状の画面遷移を試す管理者用のページ。
 *
 * ★LINE ログイン・保存をしない★ 呼ぶ API は中身を受け取る GET /api/guest/invitation だけ。
 *   InvitationFlow にダミーの処理を渡し、押すと console.log して次の段階へ進めるだけ。
 *   本番の登録状態に関係なく、何度でも最初から通せる。
 * ★友人用／親族用を切り替えられる★（Issue #240）親族用は config/invitation_family（見本は invitation-sample-family.json）・
 *   親族用の出欠フォーム・約 1.12 倍の文字。?kind=family で親族用から開く（小さい画面のスクショ用）。
 */
export default function InvitationTestPage() {
  const { user, isAdmin, loading } = useGuestSession();
  const [step, setStep] = useState<TestStep>({ kind: "entrance", busy: false, message: null });
  const [note, setNote] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState(DUMMY_DISPLAY_NAME);
  const [source, setSource] = useState<Source>("live");
  const [kind, setKind] = useState<InvitationKind>("friend");
  const [live, setLive] = useState<LiveState>({ kind: "loading" });
  const [liveAttempt, setLiveAttempt] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  /** 読んだ記録があるか。パネルを開くたびに読み直す（読み進めたり送信したりすると、途中で付くため） */
  const [readRecorded, setReadRecorded] = useState(false);
  /** このテストで走ったリアクションタイム（Issue #199）。承認待ちに出す。まだ走っていなければ null（ダミーを出す） */
  const [testRunMs, setTestRunMs] = useState<number | null>(null);
  /** パスコードを間違えた回数（Issue #181）。★テスト画面の中だけで数える★ 最初から・パスコードを直接開くと 0 に戻す */
  const wrongCount = useRef(0);

  // 本番の値を受け取る。サーバーは最大60秒キャッシュするので、set の直後は古いことがある
  useEffect(() => {
    if (!user || !isAdmin) return;
    let cancelled = false;
    getJson<InvitationStatus>(`/api/guest/invitation?kind=${kind}`)
      .then((s) => {
        if (cancelled) return;
        if (s.ready && s.invitation && s.opening) setLive({ kind: "ready", config: { ...s.invitation, opening: s.opening } });
        else setLive({ kind: "unavailable", message: `本番の config/${kind === "family" ? "invitation_family" : "invitation"} が未設定か、形が違います` });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLive({ kind: "unavailable", message: e instanceof Error ? e.message : "読み込みに失敗しました" });
      });
    return () => {
      cancelled = true;
    };
  }, [user, isAdmin, liveAttempt, kind]);

  const config = source === "live" && live.kind === "ready" ? live.config : kind === "family" ? SAMPLE_INVITATION_FAMILY : SAMPLE_INVITATION;
  const [currentOpening, currentInvitation] = useMemo(() => {
    const { opening, ...invitation } = config;
    return [opening, invitation] as const;
  }, [config]);

  const restart = useCallback(() => {
    console.log("[invitation_test] 最初から");
    setNote(null);
    setPanelOpen(false);
    wrongCount.current = 0;
    setStep({ kind: "entrance", busy: false, message: null });
  }, []);

  const onLogin = useCallback(() => {
    console.log("[invitation_test] LINE でログイン（ダミー）");
    setStep({ kind: "passcode" });
  }, []);

  const onPasscodeSubmit = useCallback(async (passcode: string) => {
    console.log("[invitation_test] パスコード送信（ダミー）", passcode.length, "桁");
    await new Promise((r) => setTimeout(r, 400));
    // 本番（api/guest/passcode）と同じ文言・ヒント・残りの回数。ヒントは中身の切り替え（本番の値・見本）に従う。ロックはしない
    if (passcode === WRONG_PASSCODE) {
      wrongCount.current += 1;
      throw new PasscodeError("パスコードが違います", passcodeFeedback(wrongCount.current, currentInvitation, "temporary"));
    }
  }, [currentInvitation]);

  // 枠が線になる演出のあと、オープニングへ（Issue #165。本番の /invitation と同じ順番）
  const onPasscodeCleared = useCallback(() => {
    setStep({ kind: "opening", opening: currentOpening, invitation: currentInvitation, displayName, note: OPENING_NOTE.test, rehearsal: kind === "family" });
  }, [currentOpening, currentInvitation, displayName, kind]);

  // ★記録しない★ /api/guest/reaction を呼ばない。タイムは画面と console に出すだけ
  const onOpeningEnd = useCallback((result: { reactionMs: number | null; skipped: boolean }) => {
    console.log("[invitation_test] オープニングが終了", result);
    setTestRunMs(result.reactionMs);
    setStep({ kind: "open", invitation: currentInvitation, opening: currentOpening });
  }, [currentInvitation, currentOpening]);

  // ★回答の中身（本名・アレルギー）をログに出さない★ ダミーでも本物を入れて試すことがあるため
  const onRsvpSubmit = useCallback(async (answer: OnboardingAnswer) => {
    console.log("[invitation_test] 出欠の回答を送信（ダミー）", answer.invitationKind, "attendance" in answer ? answer.attendance : answer.familyAttendance);
    await new Promise((r) => setTimeout(r, 400));
    window.scrollTo({ top: 0 });
    setStep({ kind: "finish", guestName: classifyDisplayName(displayName).guest });
  }, [displayName]);

  /**
   * 上部の段階表示から直接開く。passcode・dive は切り替わりの演出（Issue #165）の確認用:
   *   passcode … 3. パスコードから（通すと、枠が線になって招集へ）
   *   dive     … 飛び込みの場面から（ダミーのタイム。水が引いて招待状が現れる）
   */
  const jump = useCallback((kind: JumpKind) => {
    setNote(null);
    setPanelOpen(false);
    if (kind === "finish") setStep({ kind, guestName: classifyDisplayName(displayName).guest });
    else if (kind === "welcome") setStep({ kind, run: Date.now(), curtain: false });
    else if (kind === "passcode") {
      wrongCount.current = 0;
      setStep({ kind: "passcode" });
    }
    else if (kind === "dive") {
      setStep({
        kind: "opening",
        opening: currentOpening,
        invitation: currentInvitation,
        displayName,
        note: OPENING_NOTE.test,
        testDive: { reactionMs: DUMMY_REACTION_MS },
      });
    } else setStep({ kind, approval: null });
  }, [displayName, currentOpening, currentInvitation]);

  /**
   * ?step= で場面を指定して開く（画面の見本と撮影。Issue #230。/dev/preview・scripts/screens-capture.mjs）。
   * entrance・passcode・opening・dive・open・finish・pending・welcome。開いたときに1回だけ見る（あとは URL に関係なく動く）。
   */
  //   ?kind=family なら親族用に切り替えてから（中身が親族用になってから）場面を開く
  const urlRequest = useRef<{ step: string | null; kind: InvitationKind } | null | undefined>(undefined);
  useEffect(() => {
    if (urlRequest.current !== undefined || loading || !isAdmin) return;
    const params = new URLSearchParams(window.location.search);
    const want = { step: params.get("step"), kind: params.get("kind") === "family" ? ("family" as const) : ("friend" as const) };
    urlRequest.current = want.step || want.kind === "family" ? want : null;
    if (want.kind === "family") {
      // 描画の外で切り替える（effect の中で直接 setState しない）
      const t = setTimeout(() => setKind("family"), 0);
      return () => clearTimeout(t);
    }
  }, [loading, isAdmin]);
  useEffect(() => {
    const want = urlRequest.current;
    if (!want || want.kind !== kind || (source === "live" && live.kind === "loading")) return;
    const t = setTimeout(() => {
      // ★開いたら消す★ 中身が読み終わって作り直されても、もう一度開かない（タイマーが取り消されたら次の回で開く）
      urlRequest.current = null;
      if (want.step === "entrance") restart();
      else if (want.step === "opening") onPasscodeCleared();
      else if (want.step === "open") setStep({ kind: "open", invitation: currentInvitation, opening: currentOpening });
      else if (want.step === "passcode" || want.step === "dive" || want.step === "finish" || want.step === "pending" || want.step === "welcome") jump(want.step);
    }, 0);
    return () => clearTimeout(t);
  }, [kind, source, live.kind, restart, onPasscodeCleared, jump, currentInvitation, currentOpening]);

  if (loading) {
    return <main className="min-h-screen bg-stone-50 p-8"><div className="h-32 animate-pulse rounded-2xl bg-stone-200/60" /></main>;
  }
  if (!user || !isAdmin) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-stone-50 p-8">
        <p className="text-sm text-stone-600">管理者専用ページです</p>
      </main>
    );
  }

  return (
    <>
      {/*
        テスト用の操作パネル。★画面の右端の小さな「テスト」にたたみ、初期状態はたたむ★（Issue #167）
        たたんでいる間は、画面録画してもゲストと同じ見た目になる（ボタンだけ残る）。
        ★右端の下寄り、エントリーのボタンの帯（高さ約 5rem）のすぐ上に置く★（Issue #181）
          中ほど（Issue #178）はパスコードの4つの枠に重なった。左上はエントリー画面の「PROGRAM 日付」、右上は
          「招待状を見る」、一番下はエントリーのボタンとタブがある。パネルは右端を空けて開き、ボタンでたためるようにする。
        オープニング（z-[100]）・承認後の演出（z-[90]）より上に出し、演出の途中でも開けるようにする。
      */}
      <button
        type="button"
        onClick={() => {
          if (!panelOpen) setReadRecorded(hasReadInvitation());
          setPanelOpen((o) => !o);
        }}
        aria-expanded={panelOpen}
        aria-controls="invitation-test-panel"
        // 小さい画面のスクショ（Issue #230。scripts/screens-capture.mjs）では隠す（ゲストの画面には無い部品）
        data-preview-hide=""
        style={{ bottom: "calc(5.75rem + env(safe-area-inset-bottom))" }}
        className="fixed right-0 z-[201] min-h-11 touch-manipulation rounded-l-full bg-stone-900/55 pl-3 pr-2 text-[11px] text-white backdrop-blur"
      >
        テスト {panelOpen ? "▸" : "◂"}
      </button>
      {panelOpen && (
      <aside
        id="invitation-test-panel"
        className="fixed left-2.5 z-[200] max-h-[calc(100dvh-1.25rem)] w-[min(24rem,calc(100vw-4.5rem))] overflow-y-auto rounded-2xl border border-stone-200 bg-white/95 p-3 text-[12px] text-stone-600 shadow-lg backdrop-blur"
        style={{ top: "calc(0.625rem + env(safe-area-inset-top))" }}
      >
        <div className="flex items-center gap-2">
          <Link href="/admin" className="text-stone-400 hover:text-stone-700">← 管理</Link>
          <span className="flex-1 truncate font-medium text-stone-800">テスト: {STEP_LABEL[step.kind]}</span>
          <button type="button" onClick={restart} className="min-h-9 touch-manipulation rounded-full bg-stone-900 px-3 text-white hover:bg-stone-700">
            最初から
          </button>
        </div>
        {/*
          読んだ記録（lib/invitation-read.ts。Issue #178）。本番の /invitation と同じ記録なので、ここで最後まで読んだり送信したりすると、
          次から「エントリーする」が開いてすぐ出る（2回目以降の動き）。消すと初めての人の動き（読み進めてから出す）に戻る。
          ★パネルは開いたときだけ描く★ localStorage を読むので、サーバーの描画とずれない。
        */}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="shrink-0">読んだ記録: {readRecorded ? "あり（エントリーをすぐ出す）" : "なし（初回の動き）"}</span>
          {readRecorded && (
            <button
              type="button"
              onClick={() => {
                clearInvitationRead();
                setReadRecorded(false);
                restart();
              }}
              className="min-h-9 touch-manipulation rounded-full border border-stone-200 px-3 text-stone-700 hover:bg-stone-100"
            >
              初回に戻す
            </button>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="shrink-0">直接開く:</span>
          {(["passcode", "dive", "finish", "pending", "welcome"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => jump(k)}
              className="min-h-9 touch-manipulation rounded-full border border-stone-200 px-3 text-stone-700 hover:bg-stone-100"
            >
              {JUMP_LABEL[k]}
            </button>
          ))}
        </div>
        {step.kind === "pending" && step.approval === null && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setPanelOpen(false);
                setStep({ kind: "pending", approval: { stuck: false } });
              }}
              className="min-h-9 touch-manipulation rounded-full bg-emerald-700 px-3 text-white hover:bg-emerald-800"
            >
              承認されたことにする
            </button>
            <button
              type="button"
              onClick={() => {
                setPanelOpen(false);
                setStep({ kind: "pending", approval: { stuck: true } });
              }}
              className="min-h-9 touch-manipulation rounded-full border border-emerald-700 px-3 text-emerald-800 hover:bg-emerald-50"
            >
              承認されたことにする（自動で進めない場合）
            </button>
          </div>
        )}
        <p className="mt-1.5 leading-relaxed text-stone-500">
          ログイン・保存はしません。パスコードは {WRONG_PASSCODE} で失敗、それ以外は成功します（ヒント: {currentInvitation.passcodeHint
            ? `${currentInvitation.passcodeHintFrom ?? PASSCODE_HINT_FROM_DEFAULT}回目の失敗から`
            : "未設定"}。ロックはしません）。右端の「テスト」でこのパネルをたたむと、ゲストと同じ画面になります。
        </p>
        <label className="mt-1.5 flex items-center gap-2">
          <span className="shrink-0">LINE 名:</span>
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={40}
            aria-label="LINE の表示名（ダミー）"
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-stone-200 px-2 text-base text-stone-800"
          />
        </label>
        <p className="mt-1 text-stone-500">
          オープニングの名前の表記: {classifyDisplayName(displayName).style}
          {classifyDisplayName(displayName).matched ? "" : "（判定できないので既定）"}。パスコードを通るとオープニングが流れます（記録はしません）。
        </p>
        <div role="tablist" aria-label="招待状の種類" className="mt-1.5 flex items-center gap-1.5">
          <span className="shrink-0">種類:</span>
          {(["friend", "family"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              onClick={() => {
                setKind(k);
                setLive({ kind: "loading" });
                restart();
              }}
              className={`min-h-9 touch-manipulation rounded-full px-3 ${kind === k ? "bg-stone-900 text-white" : "border border-stone-200 text-stone-700 hover:bg-stone-100"}`}
            >
              {k === "family" ? "親族用（/invitation/family）" : "友人用"}
            </button>
          ))}
        </div>
        <div role="tablist" aria-label="招待状の中身" className="mt-1.5 flex items-center gap-1.5">
          <span className="shrink-0">中身:</span>
          {(["live", "sample"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={source === s}
              onClick={() => {
                setSource(s);
                restart();
              }}
              className={`min-h-9 touch-manipulation rounded-full px-3 ${source === s ? "bg-stone-900 text-white" : "border border-stone-200 text-stone-700 hover:bg-stone-100"}`}
            >
              {s === "live" ? "本番の値" : "見本"}
            </button>
          ))}
          {source === "live" && (
            <button
              type="button"
              onClick={() => {
                setLive({ kind: "loading" });
                setLiveAttempt((n) => n + 1);
                restart();
              }}
              className="min-h-9 touch-manipulation rounded-full border border-stone-200 px-3 text-stone-700 hover:bg-stone-100"
            >
              読み直す
            </button>
          )}
        </div>
        {source === "live" && live.kind === "loading" && <p className="mt-1 text-stone-500">本番の値を読み込んでいます…</p>}
        {source === "live" && live.kind === "ready" && (
          <p className="mt-1 text-stone-500">本番の config/{kind === "family" ? "invitation_family" : "invitation"} を表示しています。set の直後は、反映まで最大1分かかります（「読み直す」）。</p>
        )}
        {source === "live" && live.kind === "unavailable" && (
          <p role="alert" className="mt-1 rounded-xl bg-amber-50 px-3 py-2 text-amber-800">{live.message}。見本を表示しています。</p>
        )}
        {note && <p className="mt-1.5 rounded-xl bg-sky-50 px-3 py-2 text-sky-800">{note}</p>}
      </aside>
      )}
      {/* note はパネルをたたんでいても見えるように、画面の下にも出す（「回答を直す」の行き先など） */}
      {note && !panelOpen && (
        <p role="status" className="fixed inset-x-3 z-[200] rounded-xl bg-sky-50/95 px-3 py-2 text-[12px] text-sky-800 shadow" style={{ bottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}>
          {note}
        </p>
      )}

      {/* 本番の /invitation と同じ組み合わせ（招待状の「エントリーする」の先に OnboardingForm） */}
      {step.kind === "welcome" ? (
        // ★welcomeSeenAt を書かない・いいねも保存しない★ 何度でも最初から見られる（key で作り直す）
        <WelcomeTestStage key={step.run} curtain={step.curtain} />
      ) : step.kind === "pending" ? (
        <TestPending
          kind={kind}
          // 承認の押し方を変えたら作り直す（自動の流れを最初から見る）
          key={step.approval === null ? "waiting" : step.approval.stuck ? "stuck" : "approved"}
          approval={step.approval}
          reactionMs={testRunMs ?? DUMMY_REACTION_MS}
          // 本番は承認待ち → /guestbook で幕が開く（ScreenFade の approved）。テストでも幕から見せる
          onApproved={() => setStep({ kind: "welcome", run: Date.now(), curtain: true })}
          onEdit={() => {
            console.log("[invitation_test] 回答を直す（ダミー）");
            setNote("本番は /guide/questionnaire（回答の修正）を開きます");
            window.scrollTo({ top: 0 });
          }}
        />
      ) : (
        <InvitationFlow
          kind={kind}
          step={step}
          onLogin={onLogin}
          onPasscodeSubmit={onPasscodeSubmit}
          onPasscodeCleared={onPasscodeCleared}
          onOpeningEnd={onOpeningEnd}
          rsvp={
            <OnboardingForm
              // 種類を変えたら入力を作り直す（ダミーの回答から始める）
              key={kind}
              kind={kind}
              displayName={displayName}
              program={currentInvitation.program}
              initialDraft={DUMMY_ANSWER}
              onSubmit={onRsvpSubmit}
            />
          }
          onRetry={restart}
          onEntryNext={() => {
            console.log("[invitation_test] 送信完了 → 承認待ち");
            setStep({ kind: "pending", approval: null });
          }}
        />
      )}
    </>
  );
}

/** テストの「トークンの取り直し」にかける時間 (ms)。本番の取り直しに近い間を置く */
const DUMMY_REFRESH_MS = 800;

/**
 * 7. 承認待ち。本番の /pending と同じ部品と、同じ自動の流れ（useApprovalAdvance）。
 * ★取り直しはダミー★ 何も読み書きしない。成功したら 8. 承認後の演出へ進む（本番は layout が /guestbook へ移す）。
 *   stuck なら 1 回目は失敗させ、「画面が切り替わらない場合はこちら」を出す。押すと 2 回目で成功する。
 */
function TestPending({
  kind,
  approval,
  reactionMs,
  onApproved,
  onEdit,
}: {
  kind: InvitationKind;
  approval: TestApproval;
  /** 今回のテストのタイム（走っていなければダミー）。★管理者自身の本当の記録は出さない★（Issue #199） */
  reactionMs: number;
  onApproved: () => void;
  onEdit: () => void;
}) {
  const failNext = useRef(approval?.stuck === true);
  const refresh = useCallback(async () => {
    console.log("[invitation_test] 承認後のトークンの取り直し（ダミー）");
    await new Promise((r) => setTimeout(r, DUMMY_REFRESH_MS));
    if (failNext.current) {
      failNext.current = false;
      throw new Error("ダミーの失敗（自動で進めない場合の確認）");
    }
    onApproved();
  }, [onApproved]);
  const { stale, retry } = useApprovalAdvance({ approved: approval !== null, refresh, delayMs: APPROVED_REVEAL_MS });
  return (
    // 親族用は本番の /pending と同じく約 1.12 倍（Issue #240）
    <div className={kind === "family" ? "inv-family inv-scaled" : undefined}>
    <PendingApproval
      reactionMs={reactionMs}
      test
      approved={approval !== null}
      stale={stale}
      onRetry={retry}
      onEdit={onEdit}
    />
    </div>
  );
}

/**
 * テスト画面の下のタブ（見た目だけ。本番の GuestbookShell の NAV に合わせる）。
 * ★ゲストに見える形にする★ ギャラリーを出さない間（Issue #270。GALLERY_ENABLED）は外す（ここは管理者が見るが、演出はゲストの画面を再現する）
 */
const TEST_NAV = [
  { label: "タイムライン", icon: <TimelineIcon />, community: false },
  ...(GALLERY_ENABLED ? [{ label: "ギャラリー", icon: <GalleryIcon />, community: false }] : []),
  { label: "コミュニティ", icon: <CommunityIcon />, community: true },
  { label: "通知", icon: <NotificationIcon />, community: false },
  { label: "マイページ", icon: <UserIcon />, community: false },
];

/** テスト画面の演出に使う仮の投稿（仮の画像。いいねは保存しない） */
const TEST_WELCOME: WelcomeContent = { postId: null, message: WELCOME_DEFAULT_MESSAGE, media: null, reactionCount: 0, authorPhotoURL: null };

/**
 * 8. 承認後の演出（Issue #150）を、ゲストブックに似せた背景の上で流す。
 * ★本物のタイムラインは読まない★ 背景はダミーのカードと＋ボタン（data-welcome-plus）と下のタブ（data-welcome-community）だけ。
 */
function WelcomeTestStage({ curtain }: { curtain: boolean }) {
  // 承認待ちから来たときは、幕（ScreenFade の approved）が開ききってから演出を始める（本番の /guestbook と同じ）
  const [running, setRunning] = useState(!curtain);
  useEffect(() => {
    if (!curtain) return;
    const t = setTimeout(() => setRunning(true), OPENING_TIMING.curtainOpen);
    return () => clearTimeout(t);
  }, [curtain]);
  const [pin, setPin] = useState<{ hidden: boolean } | null>(null);
  return (
    <div className="min-h-dvh bg-stone-50">
      <ScreenFade from={curtain ? "approved" : null} />
      <header className="sticky top-0 z-40 border-b border-stone-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-xl items-center gap-2 px-4">
          {/* 本番の左上のロゴ（SpaceSwitch。Issue #226）と同じ見た目 */}
          <p className="flex-1 font-serif text-[21px] font-medium leading-none tracking-[0.06em] text-stone-900">
            {GUESTBOOK_LOGO.left}
            <span style={{ color: INVITATION_COLORS.gold, fontSize: "0.85em", margin: "0 1px" }}>{GUESTBOOK_LOGO.amp}</span>
            {GUESTBOOK_LOGO.right}
          </p>
          <span
            data-welcome-plus=""
            className="flex h-11 w-11 items-center justify-center rounded-full bg-stone-900 text-2xl leading-none text-white"
            aria-label="新しく投稿する（ダミー）"
          >
            <span aria-hidden>＋</span>
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-xl space-y-4 px-4 pb-24 pt-4">
        {/*
          本番の一番上にある投稿の帯（ComposerStrip。Issue #224）の代わり。★中身のない白い箱にしない★（Issue #167）
          空のカードは「タイムラインの一番上に空白のカードが出る」不具合に見えた。投稿の入口だと分かる見た目にする。
        */}
        <div className="flex h-[52px] items-center gap-3 rounded-2xl border border-stone-200/80 bg-white px-4 text-sm text-stone-500 shadow-sm" aria-hidden>
          <CameraIcon className="h-5 w-5 text-stone-600" />
          <span className="flex-1">写真や一言を投稿する</span>
          <span className="text-stone-400">＋</span>
        </div>
        {pin && <WelcomePinned content={TEST_WELCOME} hidden={pin.hidden} />}
        {[0, 1].map((i) => (
          <div key={i} className="opacity-60" aria-hidden>
            <WelcomeCard content={{ ...TEST_WELCOME, message: "（ダミー）ほかのゲストの投稿" }} liked={false} />
          </div>
        ))}
      </main>
      {/* 本番の下のタブ（GuestbookShell の BottomNav）の代わり。3つ目の案内でコミュニティを照らす（Issue #178） */}
      <nav aria-hidden className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200/80 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <ul className="mx-auto flex h-16 max-w-xl">
          {TEST_NAV.map((t) => (
            <li
              key={t.label}
              data-welcome-community={t.community ? "" : undefined}
              className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-stone-400"
            >
              <span className="flex h-5 items-center">{t.icon}</span>
              {t.label}
            </li>
          ))}
        </ul>
      </nav>
      {running && (
        <WelcomeMoment
          content={TEST_WELCOME}
          onPin={() => setPin({ hidden: true })}
          onReveal={() => setPin((p) => (p ? { hidden: false } : p))}
          onDone={(r) => {
            console.log("[invitation_test] 承認後の演出が終了", r);
            setRunning(false);
            if (!r.liked) setPin(null);
          }}
        />
      )}
    </div>
  );
}
