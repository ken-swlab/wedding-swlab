"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { postJson } from "@/lib/api-client";
import { invalidateCache } from "@/lib/client-cache";
import { PAYMENT_CACHE_KIND } from "@/lib/community-client";
import { GuideShell } from "@/components/guide/GuideShell";
import { useGuestSessionContext } from "@/components/guestbook/GuestSessionContext";
import {
  AnswerFields,
  answerDraftMissing,
  answerPayload,
  scrollToAnswerField,
  type AnswerDraft,
} from "@/components/guestbook/AnswerFields";
import {
  ATTENDANCE_LABEL,
  ATTENDANCE_OPTIONS,
  CEREMONY_OPTIONS,
  FAMILY_ATTENDANCE_LABEL,
  FAMILY_ATTENDANCE_OPTIONS,
  type Attendance,
  type Ceremony,
  type FamilyAttendance,
  isLegacyFamilyAttendance,
  type InvitationKind,
} from "@/types/admin";
import { GUIDE_PATHS } from "@/config/guide";
import { useInvitationProgram } from "@/hooks/useInvitationProgram";
import { ProgramStrip } from "@/components/guestbook/ProgramList";
import { isDrinkLevel } from "@/config/drink";
import { ScreenFade, useDarkEntry } from "@/components/ScreenFade";

const ATTENDANCE_VALUES = new Set<string>(ATTENDANCE_OPTIONS.map((o) => o.value));
const CEREMONY_VALUES = new Set<string>(CEREMONY_OPTIONS.map((o) => o.value));
const FAMILY_ATTENDANCE_VALUES = new Set<string>(FAMILY_ATTENDANCE_OPTIONS.map((o) => o.value));

/** 出欠の表記。親族用（Issue #240）は familyAttendance の表記 */
function attendanceText(kind: InvitationKind, d: AnswerDraft): string {
  if (kind === "family") return d.familyAttendance === "unanswered" ? "未回答" : FAMILY_ATTENDANCE_LABEL[d.familyAttendance];
  return ATTENDANCE_LABEL[d.attendance];
}

/** guestPrivate の値をフォームの初期値にする。姓・名が無い古い形は「姓 名」を最初の空白で分ける */
function draftFromPrivate(d: Record<string, unknown>): AnswerDraft {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const split = (full: string): [string, string] => {
    const m = full.trim().split(/[\s　]+/);
    return [m[0] ?? "", m.slice(1).join(" ")];
  };
  const [lastName, firstName] = d.lastName || d.firstName ? [s(d.lastName), s(d.firstName)] : split(s(d.realName));
  const [lastKana, firstKana] = d.lastKana || d.firstKana ? [s(d.lastKana), s(d.firstKana)] : split(s(d.kana));
  const allergy = s(d.allergy);
  return {
    lastName,
    firstName,
    lastKana,
    firstKana,
    attendance: (typeof d.attendance === "string" && ATTENDANCE_VALUES.has(d.attendance) ? d.attendance : "unanswered") as Attendance,
    ceremony: (typeof d.ceremony === "string" && CEREMONY_VALUES.has(d.ceremony) ? d.ceremony : "") as Ceremony | "",
    familyAttendance: (typeof d.familyAttendance === "string" && FAMILY_ATTENDANCE_VALUES.has(d.familyAttendance) ? d.familyAttendance : "unanswered") as FamilyAttendance | "unanswered",
    stayPrevNight: typeof d.stayPrevNight === "boolean" ? d.stayPrevNight : null,
    drinkLevel: isDrinkLevel(d.drinkLevel) ? d.drinkLevel : null,
    carFare: typeof d.carFare === "boolean" ? d.carFare : null,
    hasAllergy: typeof d.hasAllergy === "boolean" ? d.hasAllergy : allergy.trim() ? true : null,
    allergy,
    note: s(d.note),
  };
}

/**
 * 出欠・アンケート。招待状（/invitation）で答えた内容を確かめ、直す。項目は招待状と同じ（AnswerFields）。
 *
 * ★初期値は自分の guestPrivate から読む★ 本名・アレルギーは guests（全員が読める）には無い。
 *   Rules で本人は get できる。書き込みは /api/guest/questionnaire（Admin SDK）だけ。
 * ★出欠を変えて保存するときだけ確認のダイアログを出す★
 *   出欠は座席と料理の数に関わる。誤ってタップしたまま保存しないよう、もう一度押してもらう。
 *   アレルギーなどは確認なしで保存する。どちらの変更も管理画面に「変更あり」と出る（answers-server の★参照）。
 * ★親族用の招待状から答えた人（guestPrivate.invitationKind === "family"。Issue #240）は親族用のフォーム★
 *   質問は招待状と同じ（文字の大きさは (guest)/layout が決める。Issue #243）。種類はサーバーも記録から決める（ここで切り替えても送る形が変わるだけ）。
 */
export default function GuideQuestionnairePage() {
  const { user, profile, tags } = useGuestSessionContext();
  // 承認待ちの人は承認待ちの画面から来る（Issue #149）。ご案内のタブは出さず、戻り先も承認待ちにする
  const approved = !!profile?.isApproved && tags.length > 0;
  const Shell = approved ? GuideShell : PendingShell;
  // 承認待ち（黒）の「回答を直す」から来たら、暗転から浮かび上がる（Issue #157 B-5）
  const darkEntry = useDarkEntry();
  const [saved, setSaved] = useState<AnswerDraft | null>(null);
  const [form, setForm] = useState<AnswerDraft | null>(null);
  const [kind, setKind] = useState<InvitationKind>("friend");
  const [loadError, setLoadError] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 保存を押したあとだけ、足りない項目に案内を出す（Issue #157 A-3）
  const [tried, setTried] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const program = useInvitationProgram(!!user);
  // 以前の選択肢（会食のみ・挙式のみ）で答えていた親族（Issue #262）。未選択に戻して、選び直してもらう
  const [legacyFamily, setLegacyFamily] = useState<FamilyAttendance | null>(null);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    getDoc(doc(db, "guestPrivate", user.uid))
      .then((snap) => {
        if (!alive) return;
        const a = draftFromPrivate(snap.data() ?? {});
        const stored = snap.data()?.familyAttendance;
        setLegacyFamily(isLegacyFamilyAttendance(stored) ? stored : null);
        setKind(snap.data()?.invitationKind === "family" ? "family" : "friend");
        setSaved(a);
        setForm(a);
      })
      .catch((e) => {
        console.error(e);
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [user]);

  function update(p: Partial<AnswerDraft>) {
    setForm((f) => (f ? { ...f, ...p } : f));
    setMessage(null);
  }

  // 比べるのは送る形（前後の空白や、隠れた項目に残った値の違いで「変更あり」にしない）
  const changed = !!form && !!saved && JSON.stringify(answerPayload(form, kind)) !== JSON.stringify(answerPayload(saved, kind));
  const attendanceChanged =
    !!form && !!saved && (kind === "family" ? form.familyAttendance !== saved.familyAttendance : form.attendance !== saved.attendance);
  const missing = form ? answerDraftMissing(form, kind) : [];
  // ★足りない項目があっても保存は押せる★ 押したら、足りない最初の項目へスクロールする（Issue #157 A-3）
  const canSave = changed && !busy;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    if (missing.length > 0) {
      setTried(true);
      scrollToAnswerField(formRef.current, missing[0]);
      return;
    }
    if (attendanceChanged) setConfirming(true);
    else void save();
  }

  async function save() {
    if (!form) return;
    const payload = answerPayload(form, kind);
    setConfirming(false);
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await postJson("/api/guest/questionnaire", payload);
      // 出欠・お車代が変わると会費の内訳も変わる。前回の結果を捨てる（Issue #286）
      invalidateCache(PAYMENT_CACHE_KIND);
      const next: AnswerDraft = { ...form, ...payload };
      setSaved(next);
      setForm(next);
      setMessage("保存しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存できませんでした");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <ScreenFade from={darkEntry} />
      {/* ★当日の流れを、ヘッダーの下に固定する★（Issue #166。招待状のエントリー画面と同じ）。本文の余白（px-4・pt-4）を打ち消して端まで広げる */}
      {program && (
        <ProgramStrip
          program={program.program}
          date={program.date}
          venue={program.venue}
          hideTbd={kind === "family"}
          className="-mx-4 -mt-4 mb-4"
          style={{ top: "calc(3.5rem + 1px + env(safe-area-inset-top))" }}
        />
      )}
      <h1 className="mb-4 font-serif text-xl tracking-wide text-stone-900">出欠・アンケート</h1>

      {loadError ? (
        <p role="alert" className="rounded-2xl bg-rose-50 p-4 text-sm text-rose-700">
          ご回答を読み込めませんでした。時間をおいて開き直してください。
        </p>
      ) : !form ? (
        <div className="h-80 animate-pulse rounded-2xl bg-stone-200/60" />
      ) : (
        <form
          ref={formRef}
          onSubmit={onSubmit}
          noValidate
          className="rounded-2xl border border-stone-200/80 bg-white p-5 shadow-sm"
        >
          <AnswerFields
            kind={kind}
            value={form}
            onChange={update}
            program={program?.program}
            missing={tried ? missing : undefined}
            attendanceHint={
              kind === "family" && legacyFamily && form.familyAttendance === "unanswered" ? (
                // ★以前の4択で答えた人には、選び直しを頼む★（Issue #262。出席は会食から最後まで通しての参加になった）
                <p role="alert" className="mt-1.5 text-xs text-amber-700">
                  出欠の選び方が変わりました。もう一度お選びください（以前のご回答：{FAMILY_ATTENDANCE_LABEL[legacyFamily]}）
                </p>
              ) : (
                attendanceChanged &&
                saved && (
                  <p className="mt-1.5 text-xs text-amber-700">
                    {legacyFamily && kind === "family" ? FAMILY_ATTENDANCE_LABEL[legacyFamily] : attendanceText(kind, saved)} から {attendanceText(kind, form)} に変更します（保存前に確認します）
                  </p>
                )
              )
            }
          />

          <p className="mt-6 text-[length:calc(11px*var(--inv-scale))] leading-relaxed text-stone-400">
            ゲストブックに表示するニックネームは、ゲストブックのマイページで変更できます。
          </p>

          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2.5 text-sm leading-relaxed text-rose-700">
              {error}
            </p>
          )}
          {message && (
            <p role="status" className="mt-4 text-center text-sm text-emerald-700">
              {message}
            </p>
          )}

          <button
            type="submit"
            disabled={!canSave}
            className="mt-6 min-h-[var(--inv-tap)] w-full touch-manipulation rounded-full bg-stone-900 px-6 text-sm font-medium text-white transition hover:bg-stone-700 disabled:opacity-40"
          >
            {busy ? "保存中…" : "保存する"}
          </button>
        </form>
      )}

      <Link
        href={approved ? GUIDE_PATHS.home : "/pending"}
        className="mt-4 flex min-h-[var(--inv-tap)] touch-manipulation items-center justify-center rounded-full text-sm text-stone-500 transition hover:bg-stone-100"
      >
        {approved ? "ご案内に戻る" : "承認待ちの画面に戻る"}
      </Link>

      {confirming && saved && form && (
        <ConfirmAttendance
          from={attendanceText(kind, saved)}
          to={attendanceText(kind, form)}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void save()}
        />
      )}
    </Shell>
  );
}

/** 承認待ちの人に出す枠（ご案内のタブを出さない） */
function PendingShell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-dvh bg-stone-50">
      <div className="mx-auto max-w-xl px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))]">{children}</div>
    </main>
  );
}

/** 出欠の変更の確認。★document.body へ Portal で出す★（ボトムナビ z-40 より上に確実に重ねる） */
function ConfirmAttendance({
  from,
  to,
  onCancel,
  onConfirm,
}: {
  from: string;
  to: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onCancel]);

  return createPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-attendance-title"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center"
    >
      <div
        className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl"
        style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
      >
        <h2 id="confirm-attendance-title" className="text-base font-semibold text-stone-900">
          本当に出欠を変更しますか？
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">
          {from} → <span className="font-semibold text-stone-900">{to}</span>
        </p>
        <p className="mt-1 text-xs leading-relaxed text-stone-500">※変更内容は新郎新婦へ通知されます。</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[var(--inv-tap)] touch-manipulation rounded-full border border-stone-200 text-sm text-stone-700 transition hover:bg-stone-100"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="min-h-[var(--inv-tap)] touch-manipulation rounded-full bg-stone-900 text-sm font-medium text-white transition hover:bg-stone-700"
          >
            変更を確定する
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
