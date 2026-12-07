"use client";
import { useEffect } from "react";
import { FaceContext } from "@/components/admin/FaceThumbnail";
import { FaceMetricsList } from "@/components/admin/FaceMetricsList";
import { postPath } from "@/config/guestbook";
import { rehost } from "@/lib/media-url";
import { IGNORED, type FaceDoc } from "@/types/faces";

/** 自動で無視した理由（lib/face-standard.ts の FaceIssue）の表示 */
export const IGNORED_REASON: Record<string, string> = {
  small: "顔が小さい", low_confidence: "顔の確度が低い", pose: "横を向いている", blurry: "ぼやけている",
  background: "背景の人（ほかの顔より小さい）", unmeasured: "小さい顔で、写りが未測定",
  held: "保留（基準の見直し待ち）",
};

/**
 * 処理済みの顔を押したときの確認（Issue #326 のあと）。
 * 写真の全体に顔の枠と幅を重ね、元の投稿を新しいタブで開ける（顔だけでは、写真の中で大きいのか分からないため）。
 */
export function FaceDetailDialog({ face, label, onClose, onUnmatch, busy }: {
  face: FaceDoc;
  /** 紐付いた人の名前、または「無視した顔」 */
  label: string;
  onClose: () => void;
  onUnmatch: () => void;
  busy: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ignored = face.matchedGuestId === IGNORED;
  const detail = ignored
    ? face.autoIgnored ? `自動で無視（${IGNORED_REASON[face.ignoredReason ?? ""] ?? "基準未満"}）` : "手で無視"
    : face.autoMatched ? `自動で紐付け（類似度 ${Math.round(face.similarity)}%）` : "手で紐付け";

  return (
    <div role="dialog" aria-modal="true" aria-label="顔の確認" onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4">
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-[92vh] w-full max-w-3xl flex-col gap-3 overflow-y-auto rounded-2xl bg-stone-900 p-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="truncate font-serif text-base text-white">{label}</p>
            <p className="truncate text-xs text-white/50">{detail}・{face.authorName} の投稿</p>
          </div>
          <button type="button" onClick={onClose} aria-label="閉じる" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-lg text-white/70 hover:bg-white/20">×</button>
        </div>
        <FaceContext src={rehost(face.imageUrl)} box={face.boundingBox} showWidth />
        <FaceMetricsList metrics={face.metrics} />
        {face.postText && <p className="text-xs leading-relaxed text-white/60">{face.postText}</p>}
        <div className="flex flex-wrap gap-2">
          {face.postId && (
            <a href={postPath(face.postId)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center rounded-full bg-white px-4 text-sm font-semibold text-stone-900 hover:bg-stone-200">
              投稿を開く（新しいタブ）
            </a>
          )}
          <button type="button" onClick={onUnmatch} disabled={busy} className="min-h-11 rounded-full border border-white/20 px-4 text-sm text-white/80 hover:bg-white/10 disabled:opacity-50">
            {busy ? "解除中…" : ignored ? "未処理に戻す" : "紐付けを解除"}
          </button>
        </div>
      </div>
    </div>
  );
}
