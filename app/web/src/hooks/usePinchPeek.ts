"use client";

import { useEffect, useRef, type RefObject } from "react";
import { PINCH_PEEK_MAX_SCALE, PINCH_PEEK_MIN_SCALE, PINCH_PEEK_RETURN_MS, MOTION_EASING } from "@/config/guestbook";
import { distance, midpoint, peekScale, peekTransform, type Point } from "@/lib/pinch-peek";

type Peek = { el: HTMLElement; d0: number; m0: Point; transform: string };

function touchPoint(t: Touch): Point {
  return { x: t.clientX, y: t.clientY };
}

/**
 * ピンチしている間だけ写真を拡大し、指を離すと元に戻す（Issue #348。Instagram と同じ）。
 *
 * ★ブラウザ自体の拡大は使わない★（Issue #325）ブラウザの拡大はページから等倍に戻せず、戻り方が分かりにくかった。
 *   呼び出し側は root に touch-action: none を付け、ブラウザの拡大を止めておく。
 * ★2本指になった時点の写真（target）を、transform だけで拡大する★ transform-origin を2本指の中心に置き、
 *   指の下の場所が指についてくるようにする。指が2本未満になったら PINCH_PEEK_RETURN_MS で元に戻し、style を消す。
 * ★touchmove は passive: false で要素に直接登録する★（useSwipe と同じ理由。止めないと裏のページや LINE のシートが動く）
 *   1本指のスワイプ（写真送り・閉じる）は useSwipe が受け、2本目の指が来たら自分で引いた分を戻す。
 *
 * target … 2本指になったときに拡大する要素（動画の上など、拡大しないときは null）。
 * onChange … ピンチが始まった・終わった（文字情報を隠す・タップを無視するのに使う）。
 */
export function usePinchPeek(
  ref: RefObject<HTMLElement | null>,
  target: (touchTarget: Element | null) => HTMLElement | null,
  onChange: (pinching: boolean) => void,
) {
  const cb = useRef({ target, onChange });
  useEffect(() => {
    cb.current = { target, onChange };
  });

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let peek: Peek | null = null;

    function begin(e: TouchEvent) {
      const [a, b] = [e.touches[0], e.touches[1]];
      const el = cb.current.target(e.target instanceof Element ? e.target : null);
      if (!el) return;
      const p0 = touchPoint(a);
      const p1 = touchPoint(b);
      const d0 = distance(p0, p1);
      if (d0 < 1) return;
      const m0 = midpoint(p0, p1);
      // 戻る途中のアニメーションが残っていれば止めてから測る（測る位置がずれないように）
      el.getAnimations().forEach((an) => an.cancel());
      const rect = el.getBoundingClientRect();
      el.style.transformOrigin = `${m0.x - rect.left}px ${m0.y - rect.top}px`;
      el.style.willChange = "transform";
      peek = { el, d0, m0, transform: "" };
      cb.current.onChange(true);
    }

    function end() {
      const p = peek;
      if (!p) return;
      peek = null;
      const from = p.transform || "none";
      p.el.style.transform = "";
      p.el.style.willChange = "";
      const anim = p.el.animate([{ transform: from }, { transform: "none" }], { duration: PINCH_PEEK_RETURN_MS, easing: MOTION_EASING });
      const clear = () => {
        if (!peek || peek.el !== p.el) p.el.style.transformOrigin = "";
      };
      anim.onfinish = clear;
      anim.oncancel = clear;
      cb.current.onChange(false);
    }

    function onStart(e: TouchEvent) {
      if (e.touches.length === 2 && !peek) begin(e);
    }

    function onMove(e: TouchEvent) {
      if (!peek) return;
      if (e.cancelable) e.preventDefault();
      if (e.touches.length < 2) return;
      const p0 = touchPoint(e.touches[0]);
      const p1 = touchPoint(e.touches[1]);
      const scale = peekScale(distance(p0, p1) / peek.d0, PINCH_PEEK_MAX_SCALE, PINCH_PEEK_MIN_SCALE);
      peek.transform = peekTransform(peek.m0, midpoint(p0, p1), scale);
      peek.el.style.transform = peek.transform;
    }

    function onEnd(e: TouchEvent) {
      if (peek && e.touches.length < 2) end();
    }

    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: false });
    root.addEventListener("touchend", onEnd);
    root.addEventListener("touchcancel", onEnd);
    return () => {
      root.removeEventListener("touchstart", onStart);
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onEnd);
      if (peek) {
        peek.el.style.transform = "";
        peek.el.style.transformOrigin = "";
        peek.el.style.willChange = "";
        peek = null;
      }
    };
  }, [ref]);
}
