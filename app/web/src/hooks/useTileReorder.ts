"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { TILE_LONG_PRESS_MS, TILE_LONG_PRESS_SLOP_PX } from "@/config/guestbook";
import { nearestSlot, slotOf, type SlotCenter } from "@/lib/tile-reorder";

/** 掴んでいる間の見た目。origins は掴んだ時点の各タイルの左上（並べ替えの途中は位置が変わらない前提） */
type Drag = { from: number; to: number; dx: number; dy: number; origins: SlotCenter[] };

type Gesture = {
  pointerId: number;
  index: number;
  startX: number;
  startY: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** 掴んだあと（長押しが成立した）か */
  active: boolean;
  /** 掴んだ時点の各タイルの中心と左上（並べ替えの途中は位置が変わらない前提） */
  centers: SlotCenter[];
  origins: SlotCenter[];
  to: number;
  cleanup: () => void;
};

/** 掴んだあと、指を離したときに起きる click を1回だけ捨てる（× の上で離しても写真を外さない） */
function swallowNextClick() {
  const stop = (ev: MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    window.removeEventListener("click", stop, true);
  };
  window.addEventListener("click", stop, true);
  // click が起きなかったとき（指を大きく動かした等）に、次の本当のタップを捨てないよう外す
  setTimeout(() => window.removeEventListener("click", stop, true), 400);
}

/**
 * 写真のタイルを長押しで掴んで並べ替える（Issue #318。編集画面も同じものを使う予定：Issue #319）。
 *
 * ★HTML5 のドラッグ（draggable）は使わない★ LINE アプリ内ブラウザ・iOS Safari では指で動かないため、Pointer Events で追う。
 * ★長押し（TILE_LONG_PRESS_MS）で掴む★ それまでに TILE_LONG_PRESS_SLOP_PX 動いたら、ページのスクロールとして諦める。
 *   掴んでいる間だけ touchmove を preventDefault してスクロールを止める（passive: false で登録する）。
 * ★掴んでいる間は DOM の順番を変えない★ 見た目（transform）だけ動かし、指を離したときに onMove で並びを確定する
 *   （lib/tile-reorder.ts の slotOf）。
 * ★× の上で長押ししても掴む★ × の当たり判定（44px）がタイル（80px）の真ん中まで広がっていて、
 *   × の上を除くと、真ん中を長押ししても掴めないため。掴んだあとは、指を離したときの click を1回だけ捨てる（× で外さない）。
 */
export function useTileReorder({
  count,
  disabled,
  onMove,
}: {
  count: number;
  disabled?: boolean;
  /** from 番目を to 番目へ移した（from !== to のときだけ呼ぶ） */
  onMove: (from: number, to: number) => void;
}) {
  const tiles = useRef<(HTMLElement | null)[]>([]);
  const gesture = useRef<Gesture | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const onMoveRef = useRef(onMove);
  useEffect(() => {
    onMoveRef.current = onMove;
  });

  const end = useCallback((commit: boolean) => {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    if (g.timer) clearTimeout(g.timer);
    g.cleanup();
    setDrag(null);
    if (g.active) swallowNextClick();
    if (commit && g.active && g.to !== g.index) onMoveRef.current(g.index, g.to);
  }, []);

  // 枚数が変わった（書きかけの写真が戻ってきた等）・送信が始まった・画面が閉じたら、掴むのをやめる
  useEffect(() => () => end(false), [count, disabled, end]);

  const onPointerDown = useCallback(
    (index: number, e: ReactPointerEvent<HTMLElement>) => {
      if (disabled || count < 2 || gesture.current) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      const pointerId = e.pointerId;
      const onWindowMove = (ev: PointerEvent) => {
        const g = gesture.current;
        if (!g || ev.pointerId !== pointerId) return;
        const dx = ev.clientX - g.startX;
        const dy = ev.clientY - g.startY;
        if (!g.active) {
          if (Math.hypot(dx, dy) > TILE_LONG_PRESS_SLOP_PX) end(false);
          return;
        }
        const from = g.centers[g.index];
        g.to = nearestSlot(g.centers, from.x + dx, from.y + dy);
        setDrag({ from: g.index, to: g.to, dx, dy, origins: g.origins });
      };
      const onWindowUp = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) end(true);
      };
      const onWindowCancel = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) end(false);
      };
      // 掴んでいる間だけ、ページのスクロールを止める
      const onTouchMove = (ev: TouchEvent) => {
        if (gesture.current?.active && ev.cancelable) ev.preventDefault();
      };
      window.addEventListener("pointermove", onWindowMove);
      window.addEventListener("pointerup", onWindowUp);
      window.addEventListener("pointercancel", onWindowCancel);
      window.addEventListener("touchmove", onTouchMove, { passive: false });

      const g: Gesture = {
        pointerId,
        index,
        startX: e.clientX,
        startY: e.clientY,
        timer: null,
        active: false,
        centers: [],
        origins: [],
        to: index,
        cleanup: () => {
          window.removeEventListener("pointermove", onWindowMove);
          window.removeEventListener("pointerup", onWindowUp);
          window.removeEventListener("pointercancel", onWindowCancel);
          window.removeEventListener("touchmove", onTouchMove);
        },
      };
      g.timer = setTimeout(() => {
        g.timer = null;
        const rects = tiles.current.slice(0, count).map((el) => el?.getBoundingClientRect());
        if (rects.some((r) => !r)) {
          end(false);
          return;
        }
        g.centers = rects.map((r) => ({ x: r!.left + r!.width / 2, y: r!.top + r!.height / 2 }));
        g.origins = rects.map((r) => ({ x: r!.left, y: r!.top }));
        g.active = true;
        // 掴んだ合図（Android だけ。iOS は振動の API が無い）
        try {
          navigator.vibrate?.(10);
        } catch {
          /* 合図が出なくても続ける */
        }
        setDrag({ from: index, to: index, dx: 0, dy: 0, origins: g.origins });
      }, TILE_LONG_PRESS_MS);
      gesture.current = g;
    },
    [count, disabled, end],
  );

  /** i 番目のタイルに付けるもの。number は見た目の番号（1 から） */
  const tile = (i: number) => {
    const dragging = drag !== null && drag.from === i;
    let style: CSSProperties | undefined;
    if (drag) {
      if (dragging) {
        style = { transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.05)`, zIndex: 10 };
      } else {
        const s = slotOf(i, drag.from, drag.to);
        const a = drag.origins[i];
        const b = drag.origins[s];
        // ★動かすのは掴んでいる間だけ★ 確定（DOM の並べ替え）と同時に transition も外し、戻る動きを見せない
        style = a && b ? { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px)`, transition: "transform 150ms ease-out" } : undefined;
      }
    }
    return {
      dragging,
      number: (drag ? slotOf(i, drag.from, drag.to) : i) + 1,
      props: {
        ref: (el: HTMLElement | null) => {
          tiles.current[i] = el;
        },
        onPointerDown: (e: ReactPointerEvent<HTMLElement>) => onPointerDown(i, e),
        // 長押しのメニュー（Android の画像のメニューなど）を出さない
        onContextMenu: (e: { preventDefault: () => void }) => {
          if (count > 1) e.preventDefault();
        },
        style,
      },
    };
  };

  return { tile, active: drag !== null };
}
