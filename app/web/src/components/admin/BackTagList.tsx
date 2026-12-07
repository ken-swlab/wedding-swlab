"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { patchJson, postJson } from "@/lib/api-client";
import { reloadBackTags, useBackTags } from "@/lib/back-tags-client";
import { useVisualViewportFrame } from "@/hooks/useVisualViewportFrame";
import { MAX_TAG_LABEL } from "@/config/tags";
import type { BackTagWithCount } from "@/types/back-tags";

/**
 * タグの管理（/admin/tags）の「裏のタグ」の欄（config/back-tags.ts）。作る・名前を直す・並べ替える。
 * ★ゲストには、名前も付いていることも見えない★（本人にも）。承認後の写真の分け方だけに使う。
 * ★並び順は承認後の写真の優先順★ ふつうのタグより先に見る（上ほど優先）。
 * ★書き込みは /api/admin/back-tags だけ★（backTags は Rules に書いていないので、Firestore から直接は読み書きできない）。
 * 人に付けるのはゲスト管理・招待予定者リストの「＋ 裏」（update-guest の backTags）。消す・隠すは作らない（名前は直せる）。
 */

const BTN = "min-h-11 touch-manipulation rounded-full px-3 text-xs";
/** 裏のタグの見本（無彩色・点線の枠。ふつうのタグの色と見分ける。TagPicker の裏のタグと同じ） */
const BACK_CHIP = "inline-flex max-w-full items-center rounded-full border border-dashed border-stone-400 bg-white px-2.5 py-0.5 text-xs font-medium text-stone-600";

export function BackTagList({ enabled, onToast }: { enabled: boolean; onToast: (message: string) => void }) {
  const { tags, loaded, error } = useBackTags(enabled);
  const [editing, setEditing] = useState<{ tag: BackTagWithCount | null } | null>(null);
  const [busy, setBusy] = useState(false);

  /** ↑↓ で入れ替える。★すべての裏のタグに 0 から振り直す★（変わったものだけ送る） */
  async function move(index: number, delta: -1 | 1) {
    const to = index + delta;
    if (busy || to < 0 || to >= tags.length) return;
    const next = [...tags];
    [next[index], next[to]] = [next[to], next[index]];
    setBusy(true);
    try {
      for (let i = 0; i < next.length; i++) {
        if (next[i].order === i) continue;
        await patchJson("/api/admin/back-tags", { id: next[i].id, order: i });
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : "並び順を変えられませんでした");
    } finally {
      await reloadBackTags();
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="back-tags-list" className="mb-6">
      <div className="mb-2 flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="back-tags-list" className="font-serif text-sm text-stone-800">裏のタグ</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-stone-500">
            承認後の写真の分け方だけに使います。ゲストには、名前も付いていることも見えません（本人にも）。
          </p>
        </div>
        <button
          type="button"
          disabled={busy || !loaded}
          onClick={() => setEditing({ tag: null })}
          className={`${BTN} shrink-0 bg-stone-900 font-medium text-white hover:bg-stone-700 disabled:opacity-40`}
        >
          ＋ 新しい裏のタグ
        </button>
      </div>
      {error && <p role="alert" className="mb-2 text-xs text-rose-600">{error}</p>}
      {!loaded ? (
        <div className="h-16 animate-pulse rounded-2xl bg-stone-200/60" />
      ) : tags.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-stone-300 px-4 py-5 text-center text-xs text-stone-400">
          まだありません。今あるタグは、タグの「編集」から裏のタグに移せます。
        </p>
      ) : (
        <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200/80 bg-white shadow-sm">
          {tags.map((t, i) => (
            <li key={t.id} className="flex items-center gap-2 py-1 pl-3 pr-1">
              <div className="min-w-0 flex-1">
                <span className={BACK_CHIP}>
                  <span className="truncate">{t.label}</span>
                </span>
                <p className="mt-0.5 text-[11px] text-stone-500">
                  <span className="font-serif tabular-nums">{t.count}</span> 人
                </p>
              </div>
              <div className="flex shrink-0 items-center">
                <button type="button" disabled={busy || i === 0} onClick={() => void move(i, -1)} aria-label={`${t.label} を上へ`} className={`${BTN} w-9 px-0 text-stone-500 disabled:opacity-30`}>↑</button>
                <button type="button" disabled={busy || i === tags.length - 1} onClick={() => void move(i, 1)} aria-label={`${t.label} を下へ`} className={`${BTN} w-9 px-0 text-stone-500 disabled:opacity-30`}>↓</button>
                <button type="button" disabled={busy} onClick={() => setEditing({ tag: t })} className={`${BTN} border border-stone-200 text-stone-700 hover:bg-stone-100 disabled:opacity-40`}>編集</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-1.5 text-[11px] leading-relaxed text-stone-500">
        承認後の写真では、ふつうのタグより先に見ます（上ほど優先）。人に付けるのは、ゲスト管理か招待予定者リストの「＋ 裏」です（ログイン前の人は招待予定者リストで）。
      </p>

      {editing && (
        <BackTagSheet
          tag={editing.tag}
          labelTaken={(label) => tags.some((t) => t.id !== editing.tag?.id && t.label === label)}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            onToast(message);
          }}
        />
      )}
    </section>
  );
}

/**
 * 裏のタグの作成・名前の変更のシート（tag が null なら作成）。
 * ★入力欄の文字は 16px 以上★（iOS の自動の拡大を避ける。Issue #126）★シートは見えている範囲に合わせる★（キーボード）
 */
function BackTagSheet({
  tag,
  labelTaken,
  onClose,
  onSaved,
}: {
  tag: BackTagWithCount | null;
  labelTaken: (label: string) => boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const creating = tag === null;
  const [label, setLabel] = useState(tag?.label ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const frameRef = useRef<HTMLDivElement | null>(null);
  useVisualViewportFrame(frameRef);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const trimmed = label.trim();
  const changed = creating ? trimmed.length > 0 : trimmed !== tag.label;

  async function save() {
    if (busy) return;
    if (!trimmed || trimmed.length > MAX_TAG_LABEL) {
      setErr(`タグ名は1〜${MAX_TAG_LABEL}文字です`);
      return;
    }
    if (labelTaken(trimmed)) {
      setErr("同じ名前の裏のタグがあります");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      if (tag === null) await postJson("/api/admin/back-tags", { label: trimmed });
      else await patchJson("/api/admin/back-tags", { id: tag.id, label: trimmed });
      await reloadBackTags();
      onSaved(creating ? `裏のタグ「${trimmed}」を作りました` : `裏のタグ「${trimmed}」を保存しました`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "保存できませんでした");
      setBusy(false);
    }
  }

  return createPortal(
    <div
      ref={frameRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="back-tag-edit-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-x-0 top-0 z-50 flex h-dvh items-end justify-center bg-black/40"
    >
      <div
        className="max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl bg-white px-4 pt-2 shadow-xl"
        style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
      >
        <div className="flex items-center justify-between">
          <p id="back-tag-edit-title" className="font-serif text-base text-stone-900">{creating ? "新しい裏のタグ" : "裏のタグを編集"}</p>
          <button type="button" disabled={busy} onClick={onClose} className="min-h-11 touch-manipulation px-2 text-sm text-stone-500 disabled:opacity-40">
            閉じる
          </button>
        </div>
        <div className="space-y-5 pb-2 pt-1">
          <div>
            <label htmlFor="back-tag-edit-label" className="mb-1 block text-xs font-medium text-stone-700">名前</label>
            <input
              id="back-tag-edit-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={MAX_TAG_LABEL}
              placeholder="例：第◯代"
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-base text-stone-900 placeholder:text-stone-300 focus:border-stone-500 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-stone-400">1〜{MAX_TAG_LABEL}文字。管理画面だけに出ます</p>
          </div>
          {err && <p role="alert" className="text-xs text-rose-600">{err}</p>}
          <button
            type="button"
            disabled={busy || !changed}
            onClick={() => void save()}
            className="min-h-11 w-full touch-manipulation rounded-full bg-stone-900 px-4 text-sm font-medium text-white hover:bg-stone-700 disabled:opacity-40"
          >
            {busy ? (creating ? "作成中…" : "保存中…") : creating ? "作成" : "保存"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
