"use client";

import { useEffect } from "react";

/**
 * ページを開いたら、すぐ友だち追加の画面へ移る。
 *
 * ★サーバーでリダイレクト（302）しない★ LINE はプレビューを作るとき、リダイレクトの先までたどるので、
 *   lin.ee と同じ緑の画像のプレビューに戻ってしまう。プレビューを作る側はスクリプトを動かさないので、
 *   ここで移れば、プレビューはこのページの画像と名前のまま、開いた人だけが友だち追加の画面へ進む。
 * ★<meta http-equiv="refresh"> も使わない★ プレビューを作る側がたどることがある。
 * ★replace で移る★ 戻るでこのページに戻ると、また移ってしまうため。
 */
export function AutoOpen({ href }: { href: string }) {
  useEffect(() => {
    window.location.replace(href);
  }, [href]);
  return null;
}
