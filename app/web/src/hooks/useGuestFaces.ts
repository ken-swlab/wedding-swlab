"use client";
import { useEffect, useState } from "react";
import {
  collection, limit, onSnapshot, orderBy, query, where,
  type FirestoreError, type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { FACE_UNMATCHED_PAGE } from "@/config/faces";
import type { BoundingBox, FaceDoc } from "@/types/faces";
import { toMetrics } from "@/lib/face-metrics-client";

function toFace(d: QueryDocumentSnapshot): FaceDoc {
  const v = d.data();
  return {
    id: d.id, postId: v.postId ?? "", mediaIndex: v.mediaIndex ?? 0, imageUrl: v.imageUrl ?? "",
    boundingBox: v.boundingBox as BoundingBox, confidence: v.confidence ?? 0, matchedGuestId: (v.matchedGuestId as string) ?? null,
    autoMatched: v.autoMatched === true, similarity: v.similarity ?? 0, awsFaceId: v.awsFaceId ?? "",
    authorUid: v.authorUid ?? "", authorName: v.authorName ?? "ゲスト", postText: v.postText ?? "", createdAt: v.createdAt ?? null,
    autoIgnored: v.autoIgnored === true, ignoredReason: typeof v.ignoredReason === "string" ? v.ignoredReason : undefined,
    metrics: toMetrics(v.metrics),
  };
}

/**
 * 1人分（または「無視」）の顔を新しい順に読む（Issue #326。処理済みの行を広げたとき）。
 * ★1人分だけを読む★ matchedGuestId == key なら、今のインデックス（matchedGuestId ASC / createdAt DESC）で読め、
 *   Rules の上限（300 件）も1人分には十分。key が null の間は何も読まない（閉じたら購読をやめる）。
 */
export function useGuestFaces(key: string | null) {
  const [state, setState] = useState<{ key: string; faces: FaceDoc[]; error: FirestoreError | null } | null>(null);

  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      query(collection(db, "faces"), where("matchedGuestId", "==", key), orderBy("createdAt", "desc"), limit(FACE_UNMATCHED_PAGE)),
      (snap) => setState({ key, faces: snap.docs.map(toFace), error: null }),
      (e) => setState({ key, faces: [], error: e }),
    );
  }, [key]);

  const current = key && state?.key === key ? state : null;
  return { faces: current?.faces ?? [], loading: !!key && !current, error: current?.error ?? null };
}
