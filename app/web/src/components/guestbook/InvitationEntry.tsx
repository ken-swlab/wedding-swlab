"use client";

import { entryDestination } from "@/lib/entry-destination";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLiffAuth } from "@/hooks/useLiffAuth";
import { ApiError, getJson, postJson } from "@/lib/api-client";
import { invalidateCache } from "@/lib/client-cache";
import { COMMUNITY_CACHE_KIND, PAYMENT_CACHE_KIND } from "@/lib/community-client";
import { PasscodeError, parsePasscodeFeedback } from "@/lib/passcode-feedback";
import { InvitationFlow, type InvitationStep } from "@/components/guestbook/InvitationFlow";
import { OnboardingForm } from "@/components/guestbook/OnboardingForm";
import { OPENING_NOTE } from "@/config/invitation";
import { hasSeenOpening, markOpeningSeen } from "@/lib/opening-seen";
import { classifyDisplayName, formatReaction } from "@/lib/opening-names";
import { rememberOpeningRun } from "@/lib/opening-run";
import type { InvitationContent, InvitationStatus, OpeningContent, ReactionStatus } from "@/types/invitation";
import type { InvitationKind } from "@/types/admin";
import { rememberInvitationKind } from "@/lib/invitation-kind-local";
import { useTextScale } from "@/hooks/useTextScale";

type View =
  | { kind: "checking" }
  | { kind: "passcode" }
  /** recordedMs: すでにあるリアクションタイムの記録（無ければ null。あれば今回は記録しない。Issue #199） */
  | { kind: "opening"; invitation: InvitationContent; opening: OpeningContent; recordedMs: number | null }
  | { kind: "open"; invitation: InvitationContent; opening: OpeningContent }
  /** 初めて回答を送った直後のエントリー完了（Issue #149） */
  | { kind: "finish"; guestName: string }
  | { kind: "preparing" }
  | { kind: "error"; message: string };

/**
 * 招待状。未ログイン → LINE ログイン → パスコード → オープニング → 招待状 →「エントリーする」で出欠の回答（Issue #166）。
 *
 * ★ログインしてパスコードを通るまで、新郎新婦の名前・写真・会場を出さない★
 *   中身はこのファイルにもバンドルにも無く、GET /api/guest/invitation が
 *   パスコードを通った人にだけ返す。未ログインの画面に足すときも個人の情報を置かない。
 *
 * ★オープニング（Issue #131）は初回だけ自動で流す★ 見たかどうかは端末に覚える（lib/opening-seen.ts）。
 *   2回目以降はそのまま招待状を開く。見返しはマイページから。
 * ★リアクションタイムの記録は最初の有効な1回だけ★ サーバー（/api/guest/reaction）が上書きを断る。
 *   すでに記録がある人には、今回は記録しないことを画面に出す。
 *
 * ★親族用で、まだ記録が無い人には、オープニングの前にルール説明と練習を足す★（Issue #357）練習は記録しない。
 *
 * 見た目は InvitationFlow（/admin/invitation_test と共通）。ここはログインと API だけを持つ。
 *
 * ★/invitation（友人用）と /invitation/family（親族用。Issue #240）で共通★ 違いは kind だけ。
 *   親族用は config/invitation_family の中身（?kind=family）・親族用の出欠フォーム・約 1.12 倍の文字。
 *   回答のときに invitationKind を送り、サーバーが最初の回答のときだけ guestPrivate に記録する。
 *   ★URL は転送されうる★ 親族用から答えた人も承認は手動（管理画面に「親族用から回答」と出る）。
 */
export function InvitationEntry({ kind }: { kind: InvitationKind }) {
  const router = useRouter();
  const { phase, user, message, login } = useLiffAuth(false);
  const [view, setView] = useState<View>({ kind: "checking" });

  // 何度目の読み込みか。パスコード通過後や「もう一度読み込む」で増やして取り直す
  const [attempt, setAttempt] = useState(0);

  // ★この端末で開いた招待状の種類を覚える★ 回答の前にアプリを閉じ、/onboarding から答えるときも親族用のフォームにする
  useEffect(() => {
    rememberInvitationKind(kind);
  }, [kind]);
  // ★親族用の招待状は、回答の前から文字を大きくする★（Issue #243。URL で親族用と分かる。ゲストの画面に移っても続く）
  useTextScale(kind === "family" ? "large" : "normal");

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    loadView(kind)
      .then((next) => {
        if (cancelled) return;
        // 登録済みの人はこれまでどおりゲストブックへ（承認待ちなら layout が /pending に振り分ける）。
        // ★リッチメニューから来たら、押した画面へ★（Issue #303。LIFF のエンドポイントは /invitation。lib/deep-link.ts）
        if (next === "registered") router.replace(entryDestination());
        else setView(next);
      })
      .catch((e: unknown) => {
        if (!cancelled) setView({ kind: "error", message: e instanceof Error ? e.message : "読み込みに失敗しました" });
      });
    return () => {
      cancelled = true;
    };
  }, [user, attempt, router, kind]);

  const reload = useCallback(() => {
    setView({ kind: "checking" });
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    router.prefetch("/guestbook");
  }, [router]);

  // ★パスコードを通ったら、次の画面の中身を読み込んでから resolve する★（Issue #165）
  //   画面の切り替えは、枠が線になる演出が終わったあと（passcodeCleared）。読み込み中の画面を挟まない
  const afterPasscode = useRef<View | "registered" | null>(null);
  const passcodeSubmit = useCallback(async (passcode: string) => {
    try {
      await postJson("/api/guest/passcode", { passcode });
    } catch (e) {
      // 間違えたときは、ヒントと残りの回数も画面に渡す（Issue #181）
      if (e instanceof ApiError) throw new PasscodeError(e.message, parsePasscodeFeedback(e.data));
      throw e;
    }
    afterPasscode.current = await loadView(kind).catch(() => null);
  }, [kind]);
  const passcodeCleared = useCallback(() => {
    const next = afterPasscode.current;
    afterPasscode.current = null;
    if (next === "registered") router.replace(entryDestination());
    else if (next) setView(next);
    else reload();
  }, [reload, router]);

  let step: InvitationStep;
  if (phase === "booting") step = { kind: "loading" };
  else if (!user) {
    const busy = phase === "liff-init" || phase === "line-login" || phase === "exchanging";
    step = { kind: "entrance", busy, message };
  } else if (view.kind === "checking") step = { kind: "loading" };
  else if (view.kind === "opening") {
    step = {
      kind: "opening",
      opening: view.opening,
      invitation: view.invitation,
      displayName: user.displayName,
      note: view.recordedMs !== null ? OPENING_NOTE.replay(formatReaction(view.recordedMs)) : OPENING_NOTE.recordPending,
      // ★すでに記録がある人には、説明と練習を出さない★ 「記録は1回だけ」が事実と違ってしまう（Issue #357）
      rehearsal: kind === "family" && view.recordedMs === null,
    };
  } else step = view;

  return (
    <InvitationFlow
      kind={kind}
      step={step}
      onLogin={login}
      onPasscodeSubmit={passcodeSubmit}
      onPasscodeCleared={passcodeCleared}
      onOpeningReaction={(reactionMs) => {
        if (view.kind !== "opening" || view.recordedMs !== null) return;
        // 保存は演出を止めずに行う。失敗しても先へ進める（記録が無い人は、あとでマイページから挑戦できる）
        postJson("/api/guest/reaction", { reactionMs })
          // 記録を送れたら、コミュニティの前回の結果を捨てる（自分の順位をすぐ出す。Issue #286）
          .then(() => invalidateCache(COMMUNITY_CACHE_KIND))
          .catch((e: unknown) => console.error("[invitation] リアクションタイムの保存に失敗しました", e));
      }}
      onOpeningEnd={(result) => {
        // 今回のタイムを承認待ちへ渡す（記録と違えば、承認待ちに小さく添える。Issue #199）
        rememberOpeningRun(result.reactionMs);
        markOpeningSeen();
        if (view.kind === "opening") setView({ kind: "open", invitation: view.invitation, opening: view.opening });
      }}
      rsvp={
        <OnboardingForm
          kind={kind}
          displayName={user?.displayName}
          program={view.kind === "open" ? view.invitation.program : null}
          onSubmit={async (answer) => {
            await postJson("/api/guest/register", answer);
            // 出欠・お車代が変わると会費の内訳も変わる。前回の結果を捨てる（Issue #286）
            invalidateCache(PAYMENT_CACHE_KIND);
            // ★ここは初回の送信だけ★（登録済みの人は開いた時点でゲストブックへ移る）。エントリー完了を出し、
            //   2.2 秒かタップで承認待ちへ（(guest)/layout が /pending に振り分ける。Issue #149・#156）
            window.scrollTo({ top: 0 });
            setView({ kind: "finish", guestName: classifyDisplayName(user?.displayName).guest });
          }}
        />
      }
      onRetry={reload}
      onEntryNext={() => router.replace(entryDestination())}
    />
  );
}

/**
 * 招待状の状態を読み、次に出す画面を決める。登録済みなら "registered"（呼び出し側がゲストブックへ移す）。
 * ★オープニングを見る人は、記録の有無もここで確かめる★（読めなければ「記録なし」として進める。上書きはサーバーが断る）
 */
async function loadView(kind: InvitationKind): Promise<View | "registered"> {
  // ★種類は必ず付ける★ 付けないと、まだ答えていない人は友人用になる（記録が無いため）
  // ★オープニングの記録も同時に読み始める★（Issue #277。順番に待たない）。オープニングを見ない人は使わずに捨てる
  const reactionP = hasSeenOpening() ? null : getJson<ReactionStatus>("/api/guest/reaction").catch(() => null);
  const s = await getJson<InvitationStatus>(`/api/guest/invitation?kind=${kind}`);
  if (s.registered) return "registered";
  if (!s.cleared) return { kind: "passcode" };
  if (!s.ready || !s.invitation || !s.opening) return { kind: "preparing" };
  if (!reactionP) return { kind: "open", invitation: s.invitation, opening: s.opening };
  const reaction = await reactionP;
  return { kind: "opening", invitation: s.invitation, opening: s.opening, recordedMs: reaction?.reactionMs ?? null };
}
