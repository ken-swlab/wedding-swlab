"use client";

import { COMMUNITY_ATTENDANCE_NOTICE } from "@/config/community";
import type { ReactNode } from "react";
import {
  ATTENDANCE_OPTIONS,
  CEREMONY_OPTIONS,
  FAMILY_ATTENDANCE_OPTIONS,
  type Attendance,
  type Ceremony,
  type FamilyAttendance,
  type InvitationKind,
} from "@/types/admin";
import type { ProgramItem } from "@/types/invitation";
import { ceremonyChoiceNote, familyChoiceNote } from "@/lib/invitation-program";
import type { DrinkLevel } from "@/config/drink";
import { DrinkSlider } from "@/components/guestbook/DrinkSlider";
import { ANSWER_ALLERGY_MAX, ANSWER_NAME_PART_MAX, ANSWER_NOTE_MAX } from "@/config/answers";

/** フォームで入力中の回答。送るときは answerPayload で API の本文にする */
export type AnswerDraft = {
  lastName: string;
  firstName: string;
  lastKana: string;
  firstKana: string;
  attendance: Attendance;
  ceremony: Ceremony | "";
  /** 親族用の出欠（Issue #240）。未選択は "unanswered" */
  familyAttendance: FamilyAttendance | "unanswered";
  /** 提携ホテルの紹介を希望するか（親族用だけ。項目名は、前日の宿泊を聞いていたころのまま）。未選択は null */
  stayPrevNight: boolean | null;
  /** お酒の量 0〜4（Issue #147）。未選択は null */
  drinkLevel: DrinkLevel | null;
  /** お車代を受け取るか（Issue #148）。未選択は null */
  carFare: boolean | null;
  /** 未選択は null */
  hasAllergy: boolean | null;
  allergy: string;
  note: string;
};

export const EMPTY_ANSWER_DRAFT: AnswerDraft = {
  lastName: "",
  firstName: "",
  lastKana: "",
  firstKana: "",
  attendance: "unanswered",
  ceremony: "",
  familyAttendance: "unanswered",
  stayPrevNight: null,
  drinkLevel: null,
  carFare: null,
  hasAllergy: null,
  allergy: "",
  note: "",
};

/** 出欠で欠席以外を選んだときだけ、挙式へのご参加を聞く */
export function asksCeremony(attendance: Attendance): boolean {
  return attendance !== "unanswered" && attendance !== "declined";
}

/**
 * 出席する（欠席でも未選択でもない）か。お酒・お車代（親族用はホテルの紹介も）を聞くかどうか。
 * ★親族用は familyAttendance で決める★（Issue #240。attendance は友人用だけ）
 */
export function answerAttends(d: AnswerDraft, kind: InvitationKind = "friend"): boolean {
  if (kind === "family") return d.familyAttendance !== "unanswered" && d.familyAttendance !== "declined";
  return asksCeremony(d.attendance);
}

/** 必須の項目がそろっているか（検証の本体はサーバーの parseAnswers） */
export function answerDraftReady(d: AnswerDraft, kind: InvitationKind = "friend"): boolean {
  return answerDraftMissing(d, kind).length === 0;
}

/** 足りない項目（Issue #157 A-3）。画面の上から順に並べる（最初の1つへスクロールする） */
export type AnswerField = "name" | "attendance" | "ceremony" | "stayPrevNight" | "drinkLevel" | "carFare" | "allergy";

export function answerDraftMissing(d: AnswerDraft, kind: InvitationKind = "friend"): AnswerField[] {
  const out: AnswerField[] = [];
  const attends = answerAttends(d, kind);
  if (!d.lastName.trim() || !d.firstName.trim() || !d.lastKana.trim() || !d.firstKana.trim()) out.push("name");
  if (kind === "family" ? d.familyAttendance === "unanswered" : d.attendance === "unanswered") out.push("attendance");
  if (kind === "friend" && attends && d.ceremony === "") out.push("ceremony");
  if (kind === "family" && attends && d.stayPrevNight === null) out.push("stayPrevNight");
  if (attends && d.drinkLevel === null) out.push("drinkLevel");
  // お車代は友人用だけ（Issue #262。親族用はホテルの紹介の質問が代わり）
  if (kind === "friend" && attends && d.carFare === null) out.push("carFare");
  if (d.hasAllergy === null || (d.hasAllergy === true && !d.allergy.trim())) out.push("allergy");
  return out;
}

/**
 * 足りない最初の項目までスクロールする。★送信ボタンは押せるままにする★（Issue #157 A-3）
 *   押せない理由が分からないまま、11 項目の中から探させないため。項目には data-answer-field を付けている。
 */
export function scrollToAnswerField(root: HTMLElement | null, field: AnswerField | undefined) {
  if (!root || !field) return;
  const el = root.querySelector<HTMLElement>(`[data-answer-field="${field}"]`);
  el?.scrollIntoView({ behavior: "smooth", block: "center" });
}

/**
 * API（/api/guest/register・/api/guest/questionnaire）に送る本文。
 * ★隠れている項目の値は送らない★ 欠席なら挙式・お酒・お車代、「特になし」ならアレルギーの詳細を空にする
 *   （選び直す前に入れた値が残っていても保存しない。サーバーの parseAnswers も同じく捨てる）。
 * ★親族用（Issue #240）は attendance・ceremony の代わりに familyAttendance・stayPrevNight を送る★
 *   どちらの形で受け取るかはサーバーが本人の記録（guestPrivate.invitationKind）で決める。
 */
export function answerPayload(d: AnswerDraft, kind: InvitationKind = "friend") {
  const attends = answerAttends(d, kind);
  const choice =
    kind === "family"
      ? { familyAttendance: d.familyAttendance, stayPrevNight: attends ? d.stayPrevNight : null }
      : { attendance: d.attendance, ceremony: attends ? d.ceremony : "" };
  return {
    lastName: d.lastName.trim(),
    firstName: d.firstName.trim(),
    lastKana: d.lastKana.trim(),
    firstKana: d.firstKana.trim(),
    ...choice,
    drinkLevel: attends ? d.drinkLevel : null,
    carFare: kind === "friend" && attends ? d.carFare : null,
    hasAllergy: d.hasAllergy === true,
    allergy: d.hasAllergy ? d.allergy.trim() : "",
    note: d.note.trim(),
  };
}

/** 挙式の選択肢の表記。時刻は ceremonyChoiceNote（config/invitation の program から。Issue #166）で下に添える */
const CEREMONY_FORM_LABEL = { ceremony: "挙式から参加する", party: "パーティーから参加する" } as const satisfies Record<Ceremony, string>;

const inputClass =
  "mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/50 px-3 py-2.5 text-base text-stone-800 outline-none placeholder:text-stone-400 focus:border-stone-400 focus:bg-white";

/**
 * 出欠の回答の入力欄（お名前・ふりがな・ご出欠・挙式・お酒・お車代・アレルギー・連絡事項）。
 * 招待状（OnboardingForm）と /guide/questionnaire で共通。送信ボタンと送信処理は呼び出し側が持つ。
 * afterName: ふりがなの下に差し込む欄（招待状のニックネーム）。
 * kind が family なら親族用の質問（Issue #240）: ご出欠は「出席／欠席」の2択（Issue #262）、出席ならホテルの紹介を希望するかを聞く。
 *   挙式から／パーティーから・お車代は聞かない。
 */
export function AnswerFields({
  kind = "friend",
  value,
  onChange,
  afterName,
  attendanceHint,
  program,
  missing,
}: {
  /** 友人用か親族用か（Issue #240） */
  kind?: InvitationKind;
  value: AnswerDraft;
  onChange: (patch: Partial<AnswerDraft>) => void;
  afterName?: ReactNode;
  /** ご出欠の選択肢の下に出す補足（修正画面の「〜から〜に変更します」） */
  attendanceHint?: ReactNode;
  /** 当日の流れ（config/invitation の program。GET /api/guest/invitation から受け取る）。挙式の選択肢に時刻を添える */
  program?: readonly ProgramItem[] | null;
  /** 送信を押したときに足りなかった項目。各項目の下に「〜してください」を出す（Issue #157 A-3） */
  missing?: readonly AnswerField[];
}) {
  const lack = (f: AnswerField) => !!missing?.includes(f);
  const family = kind === "family";
  const attends = answerAttends(value, kind);
  return (
    <div className="space-y-10">
      <Group no={1} title="お名前">
        <Section label="お名前" required field="name" error={lack("name") ? "お名前とふりがなを入力してください" : undefined}>
          <div className="grid grid-cols-2 gap-2">
            <input
              value={value.lastName}
              onChange={(e) => onChange({ lastName: e.target.value })}
              maxLength={ANSWER_NAME_PART_MAX}
              required
              autoComplete="family-name"
              aria-label="姓"
              placeholder="姓（例: 前川）"
              className={inputClass}
            />
            <input
              value={value.firstName}
              onChange={(e) => onChange({ firstName: e.target.value })}
              maxLength={ANSWER_NAME_PART_MAX}
              required
              autoComplete="given-name"
              aria-label="名"
              placeholder="名（例: 太郎）"
              className={inputClass}
            />
          </div>
          <p className="mt-1.5 text-[length:max(calc(11px*var(--inv-scale)),var(--inv-min))] text-stone-400">席次表のご用意に使います。他のゲストには表示されません。</p>

          <p className="mt-5 flex items-center gap-2 text-[length:max(var(--text-xs),var(--inv-min))] leading-[calc(1/0.75)] font-medium text-stone-600">
            ふりがな
            <RequiredBadge />
          </p>
          <div className="grid grid-cols-2 gap-2">
            <input
              value={value.lastKana}
              onChange={(e) => onChange({ lastKana: e.target.value })}
              maxLength={ANSWER_NAME_PART_MAX}
              required
              aria-label="せい"
              placeholder="せい（例: まえかわ）"
              className={inputClass}
            />
            <input
              value={value.firstKana}
              onChange={(e) => onChange({ firstKana: e.target.value })}
              maxLength={ANSWER_NAME_PART_MAX}
              required
              aria-label="めい"
              placeholder="めい（例: たろう）"
              className={inputClass}
            />
          </div>
        </Section>

        {afterName}
      </Group>

      <Group no={2} title="ご出欠">
        <Section label="ご出欠" required field="attendance" error={lack("attendance") ? "ご出欠を選んでください" : undefined}>
          <div className="grid grid-cols-1 gap-2">
            {family
              ? FAMILY_ATTENDANCE_OPTIONS.map((o) => {
                  // ★時刻は config/invitation_family の program から★（コードに書かない。ceremonyChoiceNote と同じ考え方）
                  const note = program ? familyChoiceNote(program, o.value) : "";
                  const on = value.familyAttendance === o.value;
                  return (
                    <Choice key={o.value} on={on} onClick={() => onChange({ familyAttendance: o.value })}>
                      {o.formLabel}
                      {note && <small className={`mt-0.5 block text-[length:max(calc(11.5px*var(--inv-scale)),var(--inv-min))] font-normal tabular-nums ${on ? "text-stone-300" : "text-stone-500"}`}>{note}</small>}
                    </Choice>
                  );
                })
              : ATTENDANCE_OPTIONS.filter((o) => o.value !== "unanswered").map((o) => (
                  <Choice
                    key={o.value}
                    on={value.attendance === o.value}
                    onClick={() => onChange({ attendance: o.value })}
                  >
                    {o.formLabel}
                  </Choice>
                ))}
          </div>
          {attendanceHint}
          {/* ★参加予定を同じグループのゲストに見せることを、回答の前に伝える★（Issue #174。コミュニティの「仲間」）。外さない */}
          <p className="mt-1.5 text-[length:max(calc(11px*var(--inv-scale)),var(--inv-min))] leading-relaxed text-stone-500">{COMMUNITY_ATTENDANCE_NOTICE}</p>
          {/* ★出欠が未選択でも、挙式の質問があることが分かるようにする★（Issue #146。選択肢は出席を選んでから） */}
          {!family && value.attendance === "unanswered" && (
            <p className="mt-1.5 text-[length:max(calc(11px*var(--inv-scale)),var(--inv-min))] text-stone-400">ご出席の方には、挙式へのご参加もうかがいます</p>
          )}
        </Section>

        {!family && attends && (
          <Section label="挙式へのご参加" required field="ceremony" error={lack("ceremony") ? "挙式へのご参加を選んでください" : undefined}>
            <div className="grid grid-cols-1 gap-2">
              {CEREMONY_OPTIONS.map((o) => {
                const note = program ? ceremonyChoiceNote(program, o.value) : "";
                const on = value.ceremony === o.value;
                return (
                  <Choice key={o.value} on={on} onClick={() => onChange({ ceremony: o.value })}>
                    {CEREMONY_FORM_LABEL[o.value]}
                    {note && <small className={`mt-0.5 block text-[length:max(calc(11.5px*var(--inv-scale)),var(--inv-min))] font-normal tabular-nums ${on ? "text-stone-300" : "text-stone-500"}`}>{note}</small>}
                  </Choice>
                );
              })}
            </div>
          </Section>
        )}

        {/* ホテルの紹介（親族用だけ。Issue #240）。欠席なら聞かない。★泊まる日は聞かない★ 前日・当日のどちらの人も答えられるように */}
        {family && attends && (
          <Section label="ホテルのご利用" required field="stayPrevNight" error={lack("stayPrevNight") ? "ホテルの紹介を希望するかを選んでください" : undefined}>
            <p className="text-[length:calc(13px*var(--inv-scale))] leading-relaxed text-stone-500">
              ご希望の方には、式場の提携ホテルをご紹介します。「はい」を選んでいただければ、後日ご連絡いたします。
            </p>
            <p className="mb-2 mt-3 text-sm font-medium text-stone-700">ホテルの紹介を希望されますか？</p>
            <div className="grid grid-cols-2 gap-2">
              <Choice on={value.stayPrevNight === true} onClick={() => onChange({ stayPrevNight: true })}>
                はい
              </Choice>
              <Choice on={value.stayPrevNight === false} onClick={() => onChange({ stayPrevNight: false })}>
                いいえ
              </Choice>
            </div>
          </Section>
        )}
      </Group>

      <Group no={3} title="当日のこと">
        {attends && (
          <Section label="お酒はどれくらい飲みますか？" required field="drinkLevel" error={lack("drinkLevel") ? "お酒の量を選んでください" : undefined}>
            <p className="mb-1 text-[length:max(calc(11px*var(--inv-scale)),var(--inv-min))] text-stone-400">乾杯のご準備に使います。この内容は新郎新婦とご本人だけが見られます。</p>
            <DrinkSlider value={value.drinkLevel} onChange={(v) => onChange({ drinkLevel: v })} />
          </Section>
        )}

        {/* お車代は友人用だけ（Issue #262。親族用はホテルの紹介の質問が代わり） */}
        {!family && attends && (
          <Section label="お車代について" required field="carFare" error={lack("carFare") ? "お車代を受け取るかを選んでください" : undefined}>
            {/* ★条件や金額は書かない★（Issue #148。希望する人にはお渡しする、というスタンス） */}
            <p className="text-[length:calc(13px*var(--inv-scale))] leading-relaxed text-stone-500">
              せっかく足を運んでいただくので、お車代をご用意しています。遠い・近いは気にせず、ご希望の方はお気軽にお知らせください。
            </p>
            <p className="mb-2 mt-3 text-sm font-medium text-stone-700">お車代をお受け取りになりますか？</p>
            <div className="grid grid-cols-2 gap-2">
              <Choice on={value.carFare === true} onClick={() => onChange({ carFare: true })}>
                はい
              </Choice>
              <Choice on={value.carFare === false} onClick={() => onChange({ carFare: false })}>
                いいえ
              </Choice>
            </div>
            <p className="mt-1.5 text-[length:max(calc(11px*var(--inv-scale)),var(--inv-min))] text-stone-400">お車代は会費から差し引いてお渡しします。</p>
          </Section>
        )}

        <Section label="食物アレルギー" required field="allergy" error={lack("allergy") ? (value.hasAllergy ? "アレルギーの内容を入力してください" : "食物アレルギーの有無を選んでください") : undefined}>
          <div className="grid grid-cols-2 gap-2">
            <Choice on={value.hasAllergy === true} onClick={() => onChange({ hasAllergy: true })}>
              はい
            </Choice>
            <Choice on={value.hasAllergy === false} onClick={() => onChange({ hasAllergy: false })}>
              特になし
            </Choice>
          </div>
          {value.hasAllergy === true && (
            <textarea
              value={value.allergy}
              onChange={(e) => onChange({ allergy: e.target.value })}
              rows={3}
              maxLength={ANSWER_ALLERGY_MAX}
              required
              aria-label="食物アレルギーの内容"
              placeholder="例：えび、かに"
              className={`${inputClass} resize-none leading-relaxed`}
            />
          )}
          <p className="mt-1.5 text-[length:max(calc(11px*var(--inv-scale)),var(--inv-min))] text-stone-400">この内容は新郎新婦とご本人だけが見られます。</p>
        </Section>
      </Group>

      {/*
        ★お祝いの言葉を書く欄ではない★（Issue #262）当日の運営に関わる連絡のための欄。
          お祝いのメッセージは、承認後のタイムラインに書いてもらう。保存先（note）・文字数の上限は今のまま。
      */}
      <Group no={4} title="連絡事項">
        {/* 「任意」は Section が名前の横に付ける（名前に入れると「連絡事項（任意） 任意」と二重になる）。読み上げは aria-label で「連絡事項（任意）」 */}
        <Section label="連絡事項">
          <p className="text-[length:calc(13px*var(--inv-scale))] leading-relaxed text-stone-500">
            当日の運営に関わるご連絡があればご記入ください。
          </p>
          <p className="mt-0.5 text-[length:max(calc(11.5px*var(--inv-scale)),var(--inv-min))] leading-relaxed text-stone-500">
            お祝いのメッセージは、承認後のタイムラインでぜひお寄せください。
          </p>
          <textarea
            value={value.note}
            onChange={(e) => onChange({ note: e.target.value })}
            rows={3}
            maxLength={ANSWER_NOTE_MAX}
            aria-label="連絡事項（任意）"
            placeholder="例：到着が遅れます／車椅子を使います／お子さま用の椅子が必要です"
            className={`${inputClass} resize-none leading-relaxed`}
          />
        </Section>
      </Group>
    </div>
  );
}

/** まとまりの数（見出しの「1/4」の分母） */
const GROUP_COUNT = 4;

/**
 * 項目のまとまりの見出し（Issue #157 B-3）。1 枚のカードのまま、4 つに区切って「いまどこか」を見せる。
 * ★段階に分けて画面を切り替える形にはしない★（オーナーの判断）戻る・直すの作りを増やさない。
 */
function Group({ no, title, children }: { no: number; title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-8">
      <h3 className="flex items-baseline gap-2 border-b border-stone-200 pb-2 text-sm font-semibold text-stone-800">
        <span className="text-[length:max(calc(11px*var(--inv-scale)),var(--inv-min))] font-medium tabular-nums tracking-wider text-stone-500">
          {no}/{GROUP_COUNT}
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function RequiredBadge() {
  return <span className="shrink-0 whitespace-nowrap rounded bg-rose-50 px-1.5 py-0.5 text-[length:max(calc(10px*var(--inv-scale)),var(--inv-min))] font-medium text-rose-600">必須</span>;
}

/** 項目のまとまり。見出しに「必須」「任意」を付ける。error は足りないときの案内（送信を押したあとだけ） */
export function Section({
  label,
  required,
  field,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  field?: AnswerField;
  error?: string;
  children: ReactNode;
}) {
  return (
    <fieldset data-answer-field={field} className="scroll-mt-6">
      <legend className="mb-1.5 flex items-center gap-2 text-[length:max(var(--text-xs),var(--inv-min))] leading-[calc(1/0.75)] font-medium text-stone-600">
        {label}
        {required ? <RequiredBadge /> : <span className="text-[length:max(calc(10px*var(--inv-scale)),var(--inv-min))] font-normal text-stone-400">任意</span>}
      </legend>
      {children}
      {error && (
        <p role="alert" className="mt-2 text-[length:max(calc(12px*var(--inv-scale)),var(--inv-min))] font-medium text-rose-600">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`min-h-[max(3rem,var(--inv-tap))] touch-manipulation rounded-xl border px-4 py-3 text-left text-sm font-medium transition ${
        on ? "border-stone-900 bg-stone-900 text-white" : "border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
      }`}
    >
      {children}
    </button>
  );
}
