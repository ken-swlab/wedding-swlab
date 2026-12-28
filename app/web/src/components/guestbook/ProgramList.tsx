import type { CSSProperties, ReactNode } from "react";
import { INVITATION_COLORS } from "@/config/invitation";
import { programTime, shortDateLabel } from "@/lib/invitation-program";
import type { ProgramItem } from "@/types/invitation";

/** 時刻の列の幅（最小）と、点の左の余白 (px)。縦線はちょうど点の中心を通す */
const TIME_COL_PX = 56;
const DOT_GAP_PX = 5;
const DOT_PX = 12;
const LINE_PX = 1;

/**
 * 招待状の PROGRAM（当日の流れ。Issue #166）。時刻・点・項目名・補足を縦に並べる。
 * 点をつなぐ縦線は薄いベージュの細い1本。★点は金の1色だけ★（Issue #189）挙式・披露宴（highlight）は塗り、
 * それ以外は中抜きの細い線。
 * ★時刻は明朝★（Issue #189）隣の予定名と同じ書体にそろえる。MONO（電光掲示板の書体）は黒の画面だけで使う。
 * ★中身は config/invitation の program だけ★ 時刻をコードに書かない。
 */
export function ProgramList({ program, hideTbd = false }: { program: readonly ProgramItem[]; /** 時刻が未定の行に「--:--」を出さない（親族用） */ hideTbd?: boolean }) {
  return (
    // ★時刻の列は中身に合わせて広がる★ Android は端末の文字の大きさの設定で文字だけが大きくなる。幅を固定すると、時刻が点に重なる
    <div className="mx-1.5 grid items-center" style={{ gridTemplateColumns: `minmax(${TIME_COL_PX}px, max-content) auto minmax(0, 1fr)` }}>
      <span
        aria-hidden
        className="my-2 self-stretch justify-self-end"
        style={{ gridColumn: 2, gridRow: `1 / span ${Math.max(program.length, 1)}`, width: LINE_PX, marginRight: (DOT_PX - LINE_PX) / 2, background: INVITATION_COLORS.line }}
      />
      <ol className="contents">
        {program.map((row, i) => {
          const dot: CSSProperties = row.highlight
            ? { background: INVITATION_COLORS.gold, borderColor: INVITATION_COLORS.gold }
            : { background: INVITATION_COLORS.paper, borderColor: INVITATION_COLORS.gold };
          const gridRow = i + 1;
          return (
            <li key={i} className="contents">
              <span className="whitespace-nowrap py-3 text-right font-serif text-[length:calc(17px*var(--inv-scale))] font-medium tabular-nums text-stone-600" style={{ gridColumn: 1, gridRow }}>
                {programTime(row, hideTbd)}
              </span>
              <span aria-hidden className="relative z-[1] rounded-full border-[1.5px]" style={{ ...dot, gridColumn: 2, gridRow, width: DOT_PX, height: DOT_PX, marginLeft: DOT_GAP_PX }} />
              <span className="ml-4 min-w-0 py-3 text-left" style={{ gridColumn: 3, gridRow }}>
                <span className="block font-serif text-[length:calc(16px*var(--inv-scale))] font-semibold text-stone-800">{row.title}</span>
                {row.note && <span className="block text-[length:var(--inv-fs-note)] leading-relaxed text-stone-500">{row.note}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * エントリー画面（回答フォーム）の上部に固定する当日の流れ（Issue #166）。「何時からだっけ？」で招待状へ戻らなくてよいように。
 * 小さく「PROGRAM 日付 ／ 会場」と、時刻と項目名のチップを横に並べる。幅が足りなければチップの列だけ横にスクロールする
 * （スクロールバーは出さない）。挙式・披露宴のチップは枠を金にする。時刻と項目名は明朝（招待状の PROGRAM と同じ書体。Issue #189）。
 * ★sticky の位置は呼び出し側が決める★（招待状は画面の上端、回答の修正はヘッダーの下）。className で top を渡す。
 */
export function ProgramStrip({
  program,
  date,
  venue,
  className = "",
  style,
  action,
  hideTbd = false,
}: {
  program: readonly ProgramItem[];
  /** config/invitation の opening.date（例: 20XX.X.XX）。年を除いて曜日を添える */
  date: string;
  /** config/invitation の opening.venue（短い表記） */
  venue: string;
  className?: string;
  style?: CSSProperties;
  /** 右上に置くボタン（招待状へ戻る など） */
  action?: ReactNode;
  /** 時刻が未定の行に「--:--」を出さない（親族用） */
  hideTbd?: boolean;
}) {
  return (
    <div
      className={`sticky z-30 border-b border-stone-200/80 px-3.5 pb-2.5 pt-2 backdrop-blur ${className}`}
      style={{ background: `${INVITATION_COLORS.paper}f0`, ...style }}
    >
      <div className="flex min-h-7 items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-serif text-[length:max(calc(10px*var(--inv-scale)),var(--inv-min))] tracking-[var(--inv-strip-tracking)] text-stone-500">
          PROGRAM {shortDateLabel(date)} ／ {venue}
        </p>
        {action}
      </div>
      <ul aria-label="当日の流れ" className="mt-1 flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {program.map((row, i) => (
          <li
            key={i}
            className="shrink-0 whitespace-nowrap rounded-full border border-stone-200 bg-white px-2.5 py-1 font-serif text-[length:max(var(--text-xs),var(--inv-min))] leading-[calc(1/0.75)] text-stone-700"
            style={row.highlight ? { borderColor: INVITATION_COLORS.gold, background: INVITATION_COLORS.goldSoft } : undefined}
          >
            {programTime(row, hideTbd) && <span className="mr-1 font-medium tabular-nums text-stone-600">{programTime(row, hideTbd)}</span>}
            <span className="font-semibold">{row.title}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
