"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBackToClose } from "@/hooks/useHistoryOverlay";
import { MAX_MEDIA_PER_POST } from "@/lib/media";
import { PlayIcon } from "@/components/icons";

/**
 * 写真のピッカーで、空いている枠より多く選んだときに「載せる写真」を選び直すシート（Issue #324）。投稿画面と編集画面で使う。
 *
 * ★ピッカーは、まとめて選べる形（multiple）のまま★ 1枚ずつにすると毎回閉じ、一番新しい写真の位置に戻ってしまう。
 *   iOS のピッカーは、なぞるとまとめて選ばれ、選べる数の上限も Web からは決められない。だから、多く選ばれた分はここで受け止める。
 *   以前は先に選んだ分だけを残し、残りを何も言わずに捨てていた（誤って選ばれた写真が先頭に入ると、目当ての写真が落ちた）。
 * ★初めは何も選ばない★ どれが誤って選ばれた写真か、アプリには分からないため。
 * ★1回押すたびに1枚だけ変わる★ なぞってまとめて選ぶ操作は作らない（ピッカーと同じ事故を起こさない）。
 * ★背景を押しても閉じない★ 選びかけが消えないように。閉じるのは × と戻るだけ（何も載せない）。
 * ★プレビューは見えている写真だけ読む★（PickTile）なぞって数十枚選ばれても固まらないように。
 */
export function PickOverflowSheet({
  files,
  room,
  onDone,
  onClose,
}: {
  /** ピッカーで選ばれたファイル（選ばれた順） */
  files: File[];
  /** 空いている枠（MAX_MEDIA_PER_POST − 載っている数） */
  room: number;
  /** 「載せる」。選んだファイルを選んだ順に渡す */
  onDone: (files: File[]) => void;
  /** × ・戻る。何も載せない */
  onClose: () => void;
}) {
  /** 選んだファイルの位置（選んだ順） */
  const [chosen, setChosen] = useState<number[]>([]);
  // 戻る（左端のスワイプ）でも閉じる（Issue #273）
  useBackToClose(true, onClose);

  const full = chosen.length >= room;
  function toggle(i: number) {
    setChosen((c) => (c.includes(i) ? c.filter((x) => x !== i) : c.length >= room ? c : [...c, i]));
  }

  const title = room >= MAX_MEDIA_PER_POST ? `載せる写真を${MAX_MEDIA_PER_POST}枚まで選んでください` : `あと${room}枚選べます`;

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pick-overflow-title"
      // ★投稿画面（z-[60]）・編集画面（z-[70]）より上★
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40"
    >
      <div className="composer-sheet-in flex max-h-[88dvh] w-full max-w-xl flex-col rounded-t-2xl bg-white shadow-xl">
        <div className="flex shrink-0 items-center justify-between gap-2 py-1 pl-5 pr-1">
          {/* ダイアログの見出しはゴシック・太さで強弱（Issue #227） */}
          <h2 id="pick-overflow-title" className="text-[length:calc(16px*var(--inv-scale))] font-semibold text-stone-900">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="flex h-11 w-11 shrink-0 touch-manipulation items-center justify-center text-stone-500"
          >
            <svg viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" className="h-5 w-5">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">
          <div className="grid grid-cols-3 gap-1">
            {files.map((f, i) => {
              const order = chosen.indexOf(i);
              return (
                <PickTile
                  key={i}
                  file={f}
                  order={order >= 0 ? order + 1 : null}
                  disabled={order < 0 && full}
                  onToggle={() => toggle(i)}
                />
              );
            })}
          </div>
        </div>

        <div
          className="flex shrink-0 items-center justify-between gap-3 border-t border-stone-200 px-5 pt-3"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
        >
          <p className="text-xs text-stone-500">
            <span className="tabular-nums">
              {chosen.length}/{room}
            </span>
            枚
          </p>
          <button
            type="button"
            onClick={() => onDone(chosen.map((i) => files[i]))}
            disabled={chosen.length === 0}
            className="min-h-[var(--inv-tap)] touch-manipulation rounded-full bg-stone-900 px-6 text-[length:calc(15px*var(--inv-scale))] font-semibold text-white hover:bg-stone-700 disabled:opacity-40"
          >
            載せる
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * 1枚のマス。押すと選ぶ・もう一度押すと外れる。選んだら墨の枠と選んだ順の番号。
 * ★画面に見えてから blob: の URL を作り、マスが消えたら解放する★（IntersectionObserver）
 * 動画は読まず、動画の印だけを出す。
 */
function PickTile({ file, order, disabled, onToggle }: { file: File; order: number | null; disabled: boolean; onToggle: () => void }) {
  const isVideo = file.type.startsWith("video/");
  const box = useRef<HTMLButtonElement>(null);
  const img = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (isVideo) return;
    const el = box.current;
    if (!el) return;
    let url: string | null = null;
    const show = () => {
      if (url || !img.current) return;
      url = URL.createObjectURL(file);
      img.current.src = url;
    };
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === "undefined") show();
    else {
      io = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            show();
            io?.disconnect();
          }
        },
        { rootMargin: "200px 0px" },
      );
      io.observe(el);
    }
    return () => {
      io?.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, isVideo]);

  const on = order !== null;
  return (
    <button
      ref={box}
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={on}
      aria-label={isVideo ? "動画" : "写真"}
      className={`relative aspect-square touch-manipulation select-none overflow-hidden bg-stone-100 [-webkit-touch-callout:none] disabled:opacity-40`}
    >
      {isVideo ? (
        <span className="flex h-full w-full items-center justify-center text-stone-500">
          <PlayIcon className="h-7 w-7" />
        </span>
      ) : (
        // 端末の中の画像（blob:）のプレビュー。next/image を通す意味がないので <img> を使う（Composer と同じ）
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={img} alt="" draggable={false} decoding="async" className="pointer-events-none h-full w-full object-cover" />
      )}
      {on && <span aria-hidden className="pointer-events-none absolute inset-0 ring-[3px] ring-inset ring-stone-900" />}
      {/* 選んだ順（載せる順）。選んでいないときは白い丸 */}
      <span
        className={`pointer-events-none absolute right-1.5 top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs leading-none tabular-nums ${
          on ? "bg-stone-900 text-white" : "border-[1.5px] border-white bg-black/20"
        }`}
      >
        {order}
        {on && <span className="sr-only">枚目</span>}
      </span>
    </button>
  );
}
