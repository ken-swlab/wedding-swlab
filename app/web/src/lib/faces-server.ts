import "server-only";

import { FieldValue, Timestamp, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { keyUrl, rehost } from "@/lib/media-url";
import { decodeCursor, encodeCursor } from "@/lib/face-standard";
import { IGNORED } from "@/types/faces";

export async function rebuildDetectedUserIds(postId: string): Promise<string[]> {
  const { db } = admin();

  const snap = await db.collection("faces").where("postId", "==", postId).get();

  const ids = new Set<string>();
  for (const d of snap.docs) {
    const m = d.get("matchedGuestId") as string | null;
    if (m && m !== IGNORED) ids.add(m);
  }

  const list = [...ids].sort();
  await db
    .collection("posts")
    .doc(postId)
    .update({ detectedUserIds: list, updatedAt: FieldValue.serverTimestamp() });

  return list;
}

const aliasCache = new Map<string, string>();
export async function resolveGuestUid(uid: string): Promise<string> {
  if (!uid.startsWith("pre_")) return uid;
  const cached = aliasCache.get(uid);
  if (cached) return cached;

  const { db } = admin();
  const snap = await db.collection("guests").doc(uid).get();
  const target = (snap.get("mergedInto") as string) || uid;
  aliasCache.set(uid, target);
  return target;
}

/**
 * 顔の写真を読む URL（Issue #320）。
 * ★キーがあればキーから組む★ faces.imageUrl には旧ドメインの絶対 URL が残っていることがあり、
 *   そのまま読むと取得先の許可リスト（fetchImageBytes）と食い違って黙って落ちる。
 *   投稿の media[mediaIndex].storagePath があればそこから、無ければ保存済み URL のホストだけ付け替える。
 */
export function createFaceImageResolver() {
  const { db } = admin();
  const cache = new Map<string, Promise<Array<{ storagePath?: string }> | null>>();

  function mediaOf(postId: string) {
    let p = cache.get(postId);
    if (!p) {
      p = db.collection("posts").doc(postId).get()
        .then((s) => (s.exists ? ((s.get("media") ?? []) as Array<{ storagePath?: string }>) : null))
        .catch(() => null);
      cache.set(postId, p);
    }
    return p;
  }

  return async function resolve(face: { postId?: string; mediaIndex?: number; imageUrl?: string }): Promise<string> {
    if (face.postId && typeof face.mediaIndex === "number") {
      const media = await mediaOf(face.postId);
      const url = keyUrl(media?.[face.mediaIndex]?.storagePath);
      if (url) return url;
    }
    return rehost(face.imageUrl ?? "");
  };
}

/** 続きの位置（文字列）を Firestore の startAfter の値（作成日時・ID）にする。不正・無しは null */
export function cursorValues(raw: unknown): [Timestamp, string] | null {
  const c = decodeCursor(raw);
  return c ? [new Timestamp(c.seconds, c.nanoseconds), c.id] : null;
}

/** ドキュメントから続きの位置を作る。createdAt が無いものは null（並びに出てこないので起きない） */
export function cursorOf(doc: QueryDocumentSnapshot): string | null {
  const t = doc.get("createdAt");
  if (!(t instanceof Timestamp)) return null;
  return encodeCursor({ seconds: t.seconds, nanoseconds: t.nanoseconds, id: doc.id });
}
