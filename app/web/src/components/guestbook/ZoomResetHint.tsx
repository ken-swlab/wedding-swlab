"use client";

import { useEffect, useRef, useState } from "react";
import { PINCH_ZOOMED_SCALE, ZOOM_RESET_HINT_KEY, ZOOM_RESET_HINT_MS } from "@/config/guestbook";

/** 画面の下からの位置（拡大していないときの px） */
const BOTTOM_PX = 96;

type Frame = { left: number; top: number; scale: number };

/**
 * 初めてピンチで拡大したときに1回だけ「ダブルタップで戻ります」を出す（Issue #325。端末ごと）。
 *
 * ★見えている範囲（visualViewport）に合わせて、ふつうの大きさで出す★
 *   ブラウザのピンチ拡大では fixed の要素も一緒に大きくなり、見えている範囲の外へ出てしまう。
 *   見えている範囲の下の真ん中に置き、倍率の逆数で縮める。
 * ★見た印は、出した時点で付ける★ 拡大するたびに出すと、じっくり見る邪魔になるため。
 */
export function ZoomResetHint() {
  const [frame, setFrame] = useState<Frame | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const viewport = vv;
    let showing = false;

    function place() {
      setFrame({
        left: viewport.offsetLeft + viewport.width / 2,
        top: viewport.offsetTop + viewport.height - BOTTOM_PX / viewport.scale,
        scale: viewport.scale,
      });
    }
    function hide() {
      showing = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setFrame(null);
    }
    function onChange() {
      const zoomed = viewport.scale > PINCH_ZOOMED_SCALE;
      if (!zoomed) {
        if (showing) hide();
        return;
      }
      if (showing) {
        place();
        return;
      }
      if (seen()) return;
      markSeen();
      showing = true;
      place();
      timer.current = setTimeout(hide, ZOOM_RESET_HINT_MS);
    }

    viewport.addEventListener("resize", onChange);
    viewport.addEventListener("scroll", onChange);
    return () => {
      viewport.removeEventListener("resize", onChange);
      viewport.removeEventListener("scroll", onChange);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (!frame) return null;
  return (
    <div
      role="status"
      className="pointer-events-none fixed z-40"
      style={{
        left: frame.left,
        top: frame.top,
        transform: `translate(-50%, -100%) scale(${1 / frame.scale})`,
        transformOrigin: "bottom center",
      }}
    >
      <span className="block whitespace-nowrap rounded-full bg-black/70 px-4 py-2 text-sm text-white">ダブルタップで戻ります</span>
    </div>
  );
}

function seen(): boolean {
  try {
    return localStorage.getItem(ZOOM_RESET_HINT_KEY) === "1";
  } catch {
    return true;
  }
}

function markSeen() {
  try {
    localStorage.setItem(ZOOM_RESET_HINT_KEY, "1");
  } catch {
    /* 覚えられなくても続ける */
  }
}
