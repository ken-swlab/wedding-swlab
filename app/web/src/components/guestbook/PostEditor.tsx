"use client";

import { takeFiles } from "@/lib/file-input";
import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { User } from "firebase/auth";
import { compressForTimeline, makeImageVariants, makePosterPlaceholder, makeVideoPoster, type ImageVariants } from "@/lib/image";
import {
  MAX_MEDIA_PER_POST, MAX_ORIGINAL_BYTES, extOf, isStorageConfigured,
  reserveOriginalKey, uploadThumb, uploadVariants, uploadVideo,
} from "@/lib/media";
import { gridSrc, posterSrc, thumbSrc } from "@/lib/media-url";
import { updatePost, updatePostScope, type EditedMedia } from "@/lib/posts";
import { MAX_POST_LENGTH } from "@/lib/text";
import type { ReencodedJpeg } from "@/lib/thumb-guard";
import type { EnqueueItem } from "@/hooks/useUpload";
import { useGuestbookUpload } from "./GuestbookDataProvider";
import { useGuestSessionContext } from "./GuestSessionContext";
import { ScopePicker } from "./ScopePicker";
import { COUPLE_TAG, displayVisibleTags } from "@/config/tags";
import { useTags } from "@/lib/tags-client";
import { ALL_TAG, scopeChangeNotes, scopeForDisplay, toggleScope } from "@/lib/visibility-scope";
import type { MediaItem, Post } from "@/types";
import { CameraIcon } from "@/components/icons";
import { useTileReorder } from "@/hooks/useTileReorder";
import { moveItem } from "@/lib/tile-reorder";
import { TileNumber } from "./TileNumber";
import { PHOTO_SEARCH_HINT } from "@/config/guestbook";
import dynamic from "next/dynamic";

// 枠より多く選んだときだけ使う（Issue #324）。使うときに読む
const PickOverflowSheet = dynamic(() => import("./PickOverflowSheet").then((m) => m.PickOverflowSheet), { ssr: false });

/** 編集で足した写真・動画（まだ送っていない） */
type Picked = {
  id: string;
  file: File;
  previewUrl: string;
  isVideo: boolean;
  compressing: boolean;
  error?: string;
  compressed?: ReencodedJpeg;
  width?: number;
  height?: number;
  /** 一覧用の小さい版（Issue #251。Composer と同じ） */
  variants?: ImageVariants;
  /** 動画の1枚目の画像（Issue #251。Composer と同じ） */
  poster?: Promise<ReencodedJpeg | null>;
};

/**
 * 編集画面の写真・動画の1件（Issue #319）。もとからある写真（kept）と足した写真（added）を1つの並びで持つ。
 * ★並びの順がそのまま保存する media の順★（並べ替えで、足した写真を前に入れられる）
 */
type EditItem = { kind: "kept"; key: string; media: MediaItem } | { kind: "added"; key: string; picked: Picked };

/** 送信済みの1件（保存の API だけ失敗してやり直すときに、同じ写真を二重に送らない） */
type Sent = { media: EditedMedia; original?: Omit<EnqueueItem, "postId"> };

/**
 * 自分の投稿の編集画面（全画面。Issue #94）。本文と写真・動画、公開範囲（Issue #300）を変えられる。
 *
 * ★公開範囲は投稿画面と同じ「文字とチェック」（ScopePicker）・同じ選び方（toggleScope）★
 *   変えたときは、保存の前に確認を出す（狭める・広げるで注意書きを変える。scopeChangeNotes）。
 *   保存は本文・写真（/api/posts/[id]）→ 公開範囲（/api/posts/[id]/visibility。コメント・エピソードもまとめて変える）の順。
 *
 * ★保存を押すまで、足した写真を公開バケットへ送らない★ キャンセルしたときに、使われない画像を残さないため。
 *   保存でまとめてアップロードしてから API（/api/posts/[id]）を呼ぶ。
 * ★足した写真は、投稿のときと同じ流れで処理する★（Composer と同じ関数）
 *   軽量版は canvas で作り直したものだけを送る（compressForTimeline → uploadThumb。元の写真は GPS 入りのことがある）。
 *   原本はキーだけ確保し、端末の送信待ち（useUpload）に載せる。ブラウザで EXIF を処理しない。
 * ★写真は長押しで並べ替えられる★（Issue #319。投稿画面と同じ useTileReorder）もとからある写真と足した写真を混ぜて並べ、
 *   その順で media を送る。顔の記録の位置（mediaIndex）の付け替えはサーバー（/api/posts/[id] の syncFaces）が行う。
 * ★残す写真は storagePath だけを送る★ 高画質版の状態などは、サーバーが保存済みの値をそのまま使う。
 * ★外した写真の R2 のデータは消さない★ 送信待ちに残っている原本だけ、キューから取り除く。
 * ★document.body へ Portal で出し、表示中は body を overflow: hidden にする★（PullToRefresh の★参照）
 */
export function PostEditor({
  post,
  user,
  onClose,
  onSaved,
}: {
  post: Post;
  user: User;
  onClose: () => void;
  /** 保存が済んだあとに呼ぶ（一覧の読み直し） */
  onSaved: () => void;
}) {
  const upload = useGuestbookUpload();
  const [text, setText] = useState(post.text);
  const [items, setItems] = useState<EditItem[]>(() => post.media.map((m) => ({ kind: "kept", key: `k:${m.storagePath}`, media: m })));
  const kept = items.flatMap((x) => (x.kind === "kept" ? [x.media] : []));
  const added = items.flatMap((x) => (x.kind === "added" ? [x.picked] : []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** 枠より多く選んだときの、選び直し待ちのファイル（Issue #324。PickOverflowSheet） */
  const [overflow, setOverflow] = useState<File[] | null>(null);
  const sent = useRef(new Map<string, Sent>());
  const previews = useRef<string[]>([]);

  const storageReady = isStorageConfigured();
  const total = items.length;

  /** 足した写真の1件を書き換える（圧縮が終わった・失敗した） */
  function patchPicked(id: string, patch: Partial<Picked>) {
    setItems((list) => list.map((x) => (x.kind === "added" && x.picked.id === id ? { ...x, picked: { ...x.picked, ...patch } } : x)));
  }
  function removeItem(key: string) {
    setItems((list) => list.filter((x) => x.key !== key));
  }
  const reorder = useTileReorder({
    count: items.length,
    disabled: busy,
    onMove: (from, to) => setItems((list) => moveItem(list, from, to)),
  });

  // --- 公開範囲（Issue #300）---
  // 選べるタグは投稿画面（Composer）と同じ：自分のタグ（選べる・隠していない・仕組み用でない）と、新郎新婦
  const { tags } = useGuestSessionContext();
  const { allTags } = useTags();
  const scopeOptions = useMemo(
    () => allTags.filter((t) => t.selectable && !t.archived && !t.system && (tags.includes(t.id) || t.id === COUPLE_TAG)),
    [allTags, tags],
  );
  // ★比べる元は表示の形にそろえた範囲★（以前の投稿の「全員＋個別のタグ」「承認済だけ」を、触っていないのに「変えた」と数えない）
  const [initialScope] = useState(() => scopeForDisplay(displayVisibleTags(post.visibleToTags)));
  const [scope, setScope] = useState<string[]>(initialScope);
  const scopeChanged = [...scope].sort().join(",") !== [...initialScope].sort().join(",");
  const canAll = scopeOptions.some((t) => t.id === ALL_TAG);
  function toggleTag(id: string) {
    // 今は選べないタグ（外れたタグ）が残っていれば、選び直すときに外す（サーバーが断るため）
    const base = scope.filter((t) => t === COUPLE_TAG || scopeOptions.some((o) => o.id === t));
    setScope(toggleScope(base, id, canAll));
  }

  // 裏の画面を止める。PullToRefresh と useCompactChrome もこれを見る
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // プレビュー用の object URL は、画面を閉じるときにまとめて解放する
  useEffect(() => {
    const urls = previews.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.length = 0;
    };
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // 選び直しのシートが開いている間は、編集画面を閉じない（シートは × と戻るで閉じる）
      if (e.key !== "Escape" || overflow) return;
      e.preventDefault();
      if (!busy) onClose();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, onClose, overflow]);

  async function onPick(files: FileList | null) {
    // ★先に取り出してから入力欄を空にする★（Issue #278。lib/file-input.ts の takeFiles）
    const list = takeFiles(files, fileRef.current);
    if (list.length === 0) return;
    // ★枠より多く選んだら、黙って捨てずに選び直してもらう★（Issue #324。もとからある写真も枠に数える）
    if (list.length > MAX_MEDIA_PER_POST - total) {
      setOverflow(list);
      return;
    }
    await addFiles(list);
  }

  async function addFiles(list: File[]) {
    setError(null);
    const incoming = list.slice(0, MAX_MEDIA_PER_POST - total);

    const drafts: Picked[] = incoming.map((file) => {
      const previewUrl = URL.createObjectURL(file);
      previews.current.push(previewUrl);
      return {
        id: crypto.randomUUID(),
        file,
        previewUrl,
        isVideo: file.type.startsWith("video/"),
        compressing: !file.type.startsWith("video/"),
        poster: file.type.startsWith("video/") && file.size <= MAX_ORIGINAL_BYTES ? makeVideoPoster(file).catch(() => null) : undefined,
      };
    });
    setItems((list) => [...list, ...drafts.map((d): EditItem => ({ kind: "added", key: `a:${d.id}`, picked: d }))]);

    // 選んだ直後に圧縮まで済ませておく（Composer と同じ）。送るのは保存を押してから
    for (const d of drafts) {
      if (d.isVideo) {
        if (d.file.size > MAX_ORIGINAL_BYTES) {
          patchPicked(d.id, { compressing: false, error: "動画は60MBまでです" });
        }
        continue;
      }
      try {
        const { blob, width, height } = await compressForTimeline(d.file);
        const variants = await makeImageVariants(blob);
        patchPicked(d.id, { compressing: false, compressed: blob, width, height, variants });
      } catch {
        patchPicked(d.id, { compressing: false, error: "画像を処理できませんでした" });
      }
    }
  }

  const preparing = added.some((p) => p.compressing);
  const hasError = added.some((p) => p.error);
  const empty = !text.trim() && total === 0;
  const canSave = !busy && !preparing && !hasError && !empty && scope.length > 0;

  /** 足した1件を送る（すでに送ってあれば、その結果を使う） */
  async function send(p: Picked): Promise<Sent> {
    const done = sent.current.get(p.id);
    if (done) return done;

    const ext = extOf(p.file);
    let result: Sent;
    if (p.isVideo) {
      const v = await uploadVideo(p.file, ext);
      const poster = await (p.poster ?? Promise.resolve(null));
      const extra = poster ? await uploadVariants(v.key, { poster }) : {};
      const placeholder = poster ? await makePosterPlaceholder(poster) : null;
      result = { media: { type: "video", storagePath: v.key, alt: p.file.name, posterPath: extra.posterPath, placeholder: placeholder ?? undefined } };
    } else {
      // ★軽量版は必ず canvas で作り直したものだけを送る★（Composer の★参照。Issue #66）
      if (!p.compressed) throw new Error("写真の準備ができていません。写真を選び直してください");
      const t = await uploadThumb(p.compressed);
      const originalPath = await reserveOriginalKey(ext, p.file.type || "image/jpeg");
      const v = p.variants ? await uploadVariants(t.key, p.variants) : {};
      result = {
        media: {
          type: "image", storagePath: t.key, width: p.width, height: p.height, alt: p.file.name, originalPath,
          feedPath: v.feedPath, gridPath: v.gridPath, placeholder: p.variants?.placeholder,
        },
        original: { thumbPath: t.key, originalPath, fileName: p.file.name, bytes: p.file.size, file: p.file },
      };
    }
    sent.current.set(p.id, result);
    return result;
  }

  async function onSave() {
    if (!canSave) return;
    // ★範囲を変えたときは、保存の前に確かめる★（Issue #300）狭めても、すでに見た人の画面や保存された写真は取り消せない
    if (scopeChanged && !confirm(["公開範囲を変えますか？", ...scopeChangeNotes(initialScope, scope)].join("\n\n"))) return;
    setBusy(true);
    setError(null);
    try {
      // 並べた順のまま media を作る（足した写真はここで送る）
      const fresh: Sent[] = [];
      const media: EditedMedia[] = [];
      for (const x of items) {
        if (x.kind === "kept") {
          media.push({ type: x.media.type, storagePath: x.media.storagePath });
        } else {
          const f = await send(x.picked);
          fresh.push(f);
          media.push(f.media);
        }
      }

      const res = await updatePost(post.id, { text, media });
      if (scopeChanged) await updatePostScope(post.id, scope);

      // 外した写真の原本が送信待ちに残っていれば取り除く（送らない）
      const keptPaths = new Set(kept.map((m) => m.storagePath));
      const removed = post.media.map((m) => m.storagePath).filter((p) => !keptPaths.has(p));
      if (removed.length > 0) void upload.discard(post.id, removed);

      // 足した写真の原本は、投稿のときと同じく端末に保存するだけ（送信はゲストのボタン操作で）
      const originals = fresh.flatMap((f) => (f.original ? [{ ...f.original, postId: post.id }] : []));
      if (originals.length > 0) upload.enqueue(originals);

      // 足した写真の顔の検出。★待たない★（Composer と同じ。失敗しても編集には影響させない）
      if (res.detectFaces) {
        void (async () => {
          try {
            await fetch("/api/faces/detect", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${await user.getIdToken()}`,
              },
              body: JSON.stringify({ postId: post.id }),
            });
          } catch {
            /* 失敗しても編集は成立している */
          }
        })();
      }

      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存できませんでした");
      setBusy(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="投稿の編集"
      // Portal の中のクリックも React の木ではカードへ伝わるので、ここで止める
      onClick={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[70] flex flex-col bg-white"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-200/80 px-2 pt-[env(safe-area-inset-top)]">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="min-h-[var(--inv-tap)] touch-manipulation rounded-full px-4 text-sm text-stone-600 transition hover:bg-stone-100 disabled:opacity-40"
        >
          キャンセル
        </button>
        <h2 className="text-sm font-semibold text-stone-900">投稿を編集</h2>
        <button
          type="button"
          onClick={() => void onSave()}
          disabled={!canSave}
          className="my-1.5 min-h-[var(--inv-tap)] touch-manipulation rounded-full bg-stone-900 px-5 text-sm font-medium text-white transition hover:bg-stone-700 disabled:opacity-40"
        >
          {busy ? "保存中…" : preparing ? "準備中…" : "保存"}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-xl px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-4">
          {/* iOS は 16px 未満の入力欄でフォーカス時に拡大するので text-base にする */}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            maxLength={MAX_POST_LENGTH}
            aria-label="本文"
            className="w-full resize-none rounded-xl border border-stone-200 bg-stone-50/50 p-3 text-base leading-relaxed text-stone-800 outline-none focus:border-stone-300 focus:bg-white"
          />
          <p className="mt-1 text-right text-xs tabular-nums text-stone-400">
            {text.length} / {MAX_POST_LENGTH}
          </p>

          <div className="mt-3 grid grid-cols-4 gap-2">
            {items.map((x, i) => {
              const t = reorder.tile(i);
              return (
                // ★長押しで掴んで並べ替える★（Issue #319。投稿画面と同じ。hooks/useTileReorder.ts）
                //   iOS の長押しのメニューと文字の選択を止め、写真そのものには指を当てない（pointer-events-none）
                <div
                  key={x.key}
                  {...t.props}
                  className={`relative aspect-square touch-manipulation select-none overflow-hidden rounded-xl bg-stone-100 [-webkit-touch-callout:none] ${t.dragging ? "shadow-lg ring-1 ring-stone-900/10" : ""}`}
                >
                  {x.kind === "kept" ? (
                    x.media.type === "video" ? (
                      posterSrc(x.media) ? (
                        <Image src={posterSrc(x.media)!} alt="" fill sizes="25vw" draggable={false} className="pointer-events-none object-cover" />
                      ) : (
                        <video src={thumbSrc(x.media)} muted playsInline preload="metadata" className="pointer-events-none h-full w-full object-cover" />
                      )
                    ) : (
                      <Image src={gridSrc(x.media)} alt="" fill sizes="25vw" draggable={false} className="pointer-events-none object-cover" />
                    )
                  ) : (
                    <>
                      {x.picked.isVideo ? (
                        <video src={x.picked.previewUrl} muted playsInline className="pointer-events-none h-full w-full object-cover" />
                      ) : (
                        // 端末の中の画像（blob:）のプレビュー。next/image を通す意味がないので <img> を使う（Composer と同じ）
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={x.picked.previewUrl} alt="" draggable={false} className="pointer-events-none h-full w-full object-cover" />
                      )}
                      {x.picked.compressing && (
                        <div className="absolute inset-0 flex items-center justify-center bg-white/70">
                          <div className="h-5 w-5 animate-spin rounded-full border-2 border-stone-300 border-t-stone-700" />
                        </div>
                      )}
                      {x.picked.error && (
                        <div className="absolute inset-0 flex items-center justify-center bg-rose-50/90 p-1 text-center text-[length:calc(10px*var(--inv-scale))] leading-tight text-rose-700">
                          {x.picked.error}
                        </div>
                      )}
                    </>
                  )}
                  {items.length > 1 && <TileNumber n={t.number} />}
                  <RemoveButton
                    disabled={busy}
                    onClick={() => {
                      if (x.kind === "added") sent.current.delete(x.picked.id);
                      removeItem(x.key);
                    }}
                  />
                </div>
              );
            })}
          </div>
          {items.length > 1 && (
            <p className="mt-1 text-[length:calc(11px*var(--inv-scale))] text-stone-400">長押しで並べ替え</p>
          )}

          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*"
            multiple
            hidden
            onChange={(e) => void onPick(e.target.files)}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy || !storageReady || total >= MAX_MEDIA_PER_POST}
            className="mt-3 inline-flex min-h-[var(--inv-tap)] touch-manipulation items-center gap-1.5 rounded-full border border-stone-200 px-4 text-sm text-stone-600 transition hover:bg-stone-100 disabled:opacity-40"
          >
            <CameraIcon className="h-[18px] w-[18px]" />
            写真・動画を追加
            <span className="ml-1 tabular-nums text-xs text-stone-400">
              {total}/{MAX_MEDIA_PER_POST}
            </span>
          </button>
          {/* 昔の写真の探し方（Issue #324）。もう足せないときは出さない */}
          {total < MAX_MEDIA_PER_POST && (
            <p className="mt-1.5 text-xs leading-relaxed text-stone-500">{PHOTO_SEARCH_HINT}</p>
          )}

          {/* 公開範囲（Issue #300。投稿画面と同じ文字とチェック）。罫線で区切る */}
          <div className="mt-5 border-t border-stone-200 pt-3">
            <ScopePicker options={scopeOptions} selected={scope} onSelect={toggleTag} disabled={busy} />
          </div>

          {empty && <p className="mt-3 text-sm text-amber-700">本文か写真のどちらかは必要です</p>}
          {error && (
            <p role="alert" className="mt-3 text-sm text-rose-700">
              {error}
            </p>
          )}
        </div>
      </div>
      {overflow && (
        <PickOverflowSheet
          files={overflow}
          room={MAX_MEDIA_PER_POST - total}
          onClose={() => setOverflow(null)}
          onDone={(files) => {
            setOverflow(null);
            void addFiles(files);
          }}
        />
      )}
    </div>,
    document.body,
  );
}

/** 写真を外す「×」。見た目は小さく、当たり判定だけ広げる（Composer と同じ） */
function RemoveButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label="この写真を外す"
      className="absolute right-0 top-0 flex h-11 w-11 touch-manipulation items-start justify-end p-1 text-white disabled:opacity-40"
    >
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-xs transition active:bg-black/80">
        ×
      </span>
    </button>
  );
}
