"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getJson } from "@/lib/api-client";
import type { BackTagWithCount } from "@/types/back-tags";

/**
 * 裏のタグ（config/back-tags.ts）の一覧。管理画面だけで使う。
 * ★Firestore からは読めない★（backTags は Rules に書いていない）ので、/api/admin/back-tags から読む。
 * ★読み込みはアプリ全体で1回★ ゲスト管理は行ごとに TagPicker（裏のタグ）を置くので、行ごとに読まない。
 *   作る・名前を変える・並べ替える・移すのあとは reloadBackTags() で読み直す。
 */

type State = { tags: BackTagWithCount[]; loaded: boolean; error: string | null };

const EMPTY: State = { tags: [], loaded: false, error: null };
let state: State = EMPTY;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

/** 読み直す（同時に呼ばれたら1回にまとめる） */
export function reloadBackTags(): Promise<void> {
  if (inflight) return inflight;
  inflight = getJson<{ tags: BackTagWithCount[] }>("/api/admin/back-tags")
    .then((r) => emit({ tags: r.tags, loaded: true, error: null }))
    .catch((e: unknown) => {
      console.error("[back-tags] 読み込みに失敗", e);
      emit({ ...state, loaded: true, error: e instanceof Error ? e.message : "裏のタグを読み込めませんでした" });
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** 裏のタグ（並び順）。enabled（管理者）のときだけ、まだ読んでいなければ読む */
export function useBackTags(enabled: boolean): State {
  const s = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  useEffect(() => {
    if (enabled && !state.loaded && !inflight) void reloadBackTags();
  }, [enabled]);
  return s;
}
