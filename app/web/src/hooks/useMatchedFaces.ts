"use client";
import { useEffect, useMemo, useState } from "react";
import {
  collection, limit, onSnapshot, orderBy, query, where,
  type FirestoreError, type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { FACE_UNMATCHED_PAGE } from "@/config/faces";
import { IGNORED, type BoundingBox, type FaceDoc } from "@/types/faces";

function toFace(d: QueryDocumentSnapshot): FaceDoc {
  const v = d.data();
  return {
    id: d.id, postId: v.postId ?? "", mediaIndex: v.mediaIndex ?? 0, imageUrl: v.imageUrl ?? "",
    boundingBox: v.boundingBox as BoundingBox, confidence: v.confidence ?? 0, matchedGuestId: (v.matchedGuestId as string) ?? null,
    autoMatched: v.autoMatched === true, similarity: v.similarity ?? 0, awsFaceId: v.awsFaceId ?? "",
    authorUid: v.authorUid ?? "", authorName: v.authorName ?? "ゲスト", postText: v.postText ?? "", createdAt: v.createdAt ?? null,
    autoIgnored: v.autoIgnored === true, ignoredReason: typeof v.ignoredReason === "string" ? v.ignoredReason : undefined,
  };
}

/**
 * 処理済みの顔（紐付いた顔と、無視した顔）。
 * ★紐付いた顔と無視した顔を別々に読む★（Issue #320）
 *   1本（matchedGuestId != null を matchedGuestId 順）だと "ignored" が "line:…" より前に並ぶので、
 *   再判定で自動に無視した顔が増えると 300 件の上限を埋め、紐付いた顔が出なくなる。
 *   not-in は null と項目の無いものも除く。どちらも今のインデックス（matchedGuestId ASC / createdAt DESC）で読める。
 */
export function useMatchedFaces(enabled: boolean) {
  const [matched, setMatched] = useState<FaceDoc[] | null>(null);
  const [ignored, setIgnored] = useState<FaceDoc[] | null>(null);
  const [error, setError] = useState<FirestoreError | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const col = collection(db, "faces");
    const onError = (e: FirestoreError) => { setError(e); setMatched((m) => m ?? []); setIgnored((m) => m ?? []); };
    const off1 = onSnapshot(
      query(col, where("matchedGuestId", "not-in", [IGNORED]), orderBy("matchedGuestId"), orderBy("createdAt", "desc"), limit(FACE_UNMATCHED_PAGE)),
      (snap) => { setMatched(snap.docs.map(toFace)); setError(null); },
      onError,
    );
    const off2 = onSnapshot(
      query(col, where("matchedGuestId", "==", IGNORED), orderBy("createdAt", "desc"), limit(FACE_UNMATCHED_PAGE)),
      (snap) => { setIgnored(snap.docs.map(toFace)); },
      onError,
    );
    return () => { off1(); off2(); };
  }, [enabled]);

  const faces = useMemo(() => [...(matched ?? []), ...(ignored ?? [])], [matched, ignored]);
  return { faces, loading: matched === null || ignored === null, error };
}
