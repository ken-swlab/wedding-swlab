import type { Firestore } from "firebase-admin/firestore";
import { BACK_TAGS_READ_LIMIT, MAX_BACK_TAGS_PER_GUEST } from "@/config/back-tags";
import { CUSTOM_TAG_ID_RE } from "@/config/tags";
import type { BackTag } from "@/types/back-tags";

/**
 * 裏のタグ（config/back-tags.ts）をサーバーで読む。
 * ★backTags は Rules に書いていない★ クライアントからは管理者も読めない。読むのはこのファイルを使う API だけ。
 * ★名前（label）をログ・エラー・Sentry に出さない★（整っていない名前を、ゲストに見せないためのタグ）
 */

export type BackTagDoc = {
  label?: unknown;
  order?: unknown;
  createdAt?: unknown;
  createdBy?: unknown;
  updatedAt?: unknown;
  /** 今あるタグ（tags/{同じ ID}）から移したもの */
  movedFromTags?: unknown;
};

export function backTagFromDoc(id: string, d: BackTagDoc): BackTag {
  return {
    id,
    label: typeof d.label === "string" && d.label ? d.label : "",
    order: typeof d.order === "number" ? d.order : 0,
  };
}

export function compareBackTags(a: BackTag, b: BackTag): number {
  return a.order - b.order || a.label.localeCompare(b.label, "ja") || a.id.localeCompare(b.id);
}

/** 裏のタグを並び順に（上ほど承認後の写真で優先） */
export async function readBackTags(db: Firestore): Promise<BackTag[]> {
  const snap = await db.collection("backTags").limit(BACK_TAGS_READ_LIMIT).get();
  return snap.docs.map((d) => backTagFromDoc(d.id, d.data() as BackTagDoc)).sort(compareBackTags);
}

/** 裏のタグの ID の集合（update-guest・承認後の写真の保存の検証に使う） */
export async function knownBackTagIds(db: Firestore): Promise<Set<string>> {
  return new Set((await readBackTags(db)).map((t) => t.id));
}

/**
 * guestAdmin.backTags の値を、ID の配列に整える（形が違う値は捨てる）。
 * 管理画面からの保存（update-guest）と、承認後の写真（/api/guest/welcome）で使う。
 */
export function cleanBackTagIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const ids = v.filter((t): t is string => typeof t === "string" && CUSTOM_TAG_ID_RE.test(t));
  return [...new Set(ids)].sort().slice(0, MAX_BACK_TAGS_PER_GUEST);
}
