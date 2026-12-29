"use client";

import type { CSSProperties, ReactNode } from "react";
import { INVITATION_COLORS, INVITATION_COVER_PX, INVITATION_PEEK_PX } from "@/config/invitation";
import { useSeenOnce } from "@/hooks/useSeenOnce";
import { weekdayOf } from "@/lib/invitation-program";
import type { InvitationContent, OpeningContent } from "@/types/invitation";
import { InvitationFromUsCards, InvitationHeroPhoto, InvitationHighlights } from "./InvitationExtras";
import { InvitationSection as Section, InvitationVenue } from "./InvitationSections";
import { ProgramList } from "./ProgramList";

/** 表紙の文字の大きさ。文字の倍率（--inv-scale）も効かせる */
function coverSize(px: number): string {
  return `calc(${px}px * var(--inv-scale))`;
}

/** 上から順にふわっと出す（invitation-rise と組み合わせる）。秒 */
function delay(sec: number): CSSProperties {
  return { animationDelay: `${sec}s` };
}

/**
 * パスコードを通った人に見せる招待状の本文（Issue #166 で作り直した）。中身は GET /api/guest/invitation から受け取る。
 *
 *   1画面目 … WEDDING INVITATION・ふたりの名前・日付と曜日・会場の短い表記・SCROLL（スクロールなしで見える範囲）。
 *            高さは画面より INVITATION_PEEK_PX 低くし、続きがあると分かるようにする（Issue #178）。
 *            シルエット写真は、その下の大きな余白の先に出す（Issue #193。1画面目にはのぞかせない）
 *   その先 … シルエット写真・FROM US（ふたりから）・当日のおたのしみ（Issue #173）・PROGRAM（当日の流れ）・
 *            MESSAGE（以前のご挨拶。showGreeting のときだけ）・VENUE（会場・地図・2次会の会場・会費）
 *
 * ★飛び込みの直後に読む場所なので、説明文を置かない★ 出欠の回答はエントリー画面（InvitationFlow）に分けた。
 * ★名前・日付・会場は props でだけ受け取る★ 定数として書かない（公開リポジトリ。CLAUDE.md ルール 4a）。
 *   日付と会場の短い表記は opening（オープニングの「招集」と同じもの）から。
 * ★書体は CLAUDE.md の書体ルール★（Issue #189）目に留めるもの（名前・日付・見出し・会場名・会費）は明朝、
 *   読み流すもの（住所・補足）と押すもの（地図を開く）はゴシック。MONO（電光掲示板の書体）は使わない。
 *   白いカードは使わず、項目の間を罫線（INVITATION_COLORS.rule）で区切る。
 */
export function InvitationView({
  invitation,
  opening,
  rise = true,
  onCueSeen,
  footer,
  family = false,
}: {
  invitation: InvitationContent;
  opening: OpeningContent;
  /** 1画面目を上から順にふわっと出すか。水が引いて現れたあと（Issue #165）は false（出しきった状態で描く） */
  rise?: boolean;
  /**
   * 「当日のおたのしみ」（無ければ PROGRAM）が画面に入った（一度だけ。Issue #178）。
   * 画面下の「エントリーする」を、ここまで読んでから出すために使う。
   */
  onCueSeen?: () => void;
  /** ページの一番下（VENUE の下）に置くもの（エントリーするのボタン。Issue #178） */
  footer?: ReactNode;
  /**
   * 親族用か。友人用と違うのは4つだけ。
   *   - 表紙の小さい文字を大きくする（INVITATION_COVER_PX.family）
   *   - FROM US を新婦 → 新郎の順にする（★config の fromUs の並びは新郎・新婦のまま★ ops.mjs の photo set groom|bride が順番で写真を選ぶため）
   *   - 後ろ姿の写真を大きく、縦長（4:5）で出す（INVITATION_HERO.family）
   *   - 時刻が未定の行に「--:--」を出さない
   */
  family?: boolean;
}) {
  const { groom, bride, greeting, program, photos, fromUs, highlights, showGreeting } = invitation;
  const weekday = weekdayOf(opening.date);
  const cover = INVITATION_COVER_PX[family ? "family" : "friend"];
  const cards = family ? [...fromUs].reverse() : fromUs;
  const cueRef = useSeenOnce<HTMLElement>(onCueSeen);

  return (
    <article className={`text-stone-800 ${rise ? "" : "invitation-static"}`}>
      <header
        className="relative flex flex-col items-center justify-center px-6 pb-20 pt-16 text-center"
        style={{ minHeight: `calc(100dvh - ${INVITATION_PEEK_PX}px)` }}
      >
        <p
          style={{ ...delay(0), fontSize: coverSize(cover.label) }}
          className={`invitation-rise font-serif font-medium text-stone-500 ${family ? "tracking-[0.25em]" : "tracking-[0.4em]"}`}
        >
          WEDDING INVITATION
        </p>
        <h1 style={delay(0.2)} className="invitation-rise mt-6 font-serif font-medium leading-tight">
          <span className="block text-[length:calc(32px*var(--inv-scale))] tracking-[0.1em]">{groom}</span>
          <span className="my-1.5 block text-[length:calc(22px*var(--inv-scale))]" style={{ color: INVITATION_COLORS.gold }}>
            &amp;
          </span>
          <span className="block text-[length:calc(32px*var(--inv-scale))] tracking-[0.1em]">{bride}</span>
        </h1>
        {/* ★日付は名前より目立たせない★（Issue #189）名前が先に目に入るように、小さく・色を一段薄く */}
        <p style={{ ...delay(0.45), fontSize: coverSize(cover.date) }} className="invitation-rise mt-7 font-serif font-medium tracking-[0.12em] tabular-nums text-stone-700">
          {opening.date}
          {weekday && <small style={{ fontSize: coverSize(cover.weekday) }} className="ml-1.5 font-normal tracking-[0.2em] text-stone-500">{weekday}</small>}
        </p>
        <p
          style={{ ...delay(0.6), fontSize: coverSize(cover.venue) }}
          className={`invitation-rise mt-2 font-serif text-stone-500 ${family ? "tracking-[0.25em]" : "tracking-[0.45em]"}`}
        >
          {opening.venue}
        </p>
        {/* 1画面目の下端の少し上。2回目以降は最初から出る画面下の「エントリーする」（下から 80px ほど）にもかぶらない */}
        <div aria-hidden style={{ fontSize: coverSize(cover.scroll) }} className="absolute inset-x-0 bottom-6 tracking-[0.3em] text-stone-500">
          SCROLL
          <span className="invitation-scroll-cue mx-auto mt-2 block h-[26px] w-px bg-stone-400" />
        </div>
      </header>

      {/* ★写真が未設定なら枠ごと出さない★（Issue #173）。上の大きな余白（Issue #193）も一緒に出さない */}
      {photos?.hero?.url && <InvitationHeroPhoto photo={photos.hero} family={family} />}

      {fromUs.length > 0 && (
        <Section title="FROM US">
          <InvitationFromUsCards cards={cards} />
        </Section>
      )}

      {highlights.length > 0 && (
        <Section title="当日のおたのしみ" sectionRef={cueRef}>
          <InvitationHighlights items={highlights} />
        </Section>
      )}

      <Section title="PROGRAM" sectionRef={highlights.length > 0 ? undefined : cueRef}>
        <ProgramList program={program} hideTbd={family} />
      </Section>

      {/* 以前のご挨拶（Issue #173 で、ふたりからに置き換えた）。データは残し、showGreeting で戻せる */}
      {showGreeting && (
        <Section title="MESSAGE">
          <div className="space-y-1 text-center font-serif text-[length:var(--inv-fs-greeting)] leading-[2.1] text-stone-600">
            {greeting.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        </Section>
      )}

      <Section title="VENUE">
        <InvitationVenue invitation={invitation} />
      </Section>

      {footer && <div className="px-5 pb-2 pt-3">{footer}</div>}
    </article>
  );
}
