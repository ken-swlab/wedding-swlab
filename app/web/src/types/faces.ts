import type { Timestamp } from "firebase/firestore";
import type { FaceMetrics } from "@/lib/face-metrics";

export type BoundingBox = {
  Left: number;
  Top: number;
  Width: number;
  Height: number;
};

export const IGNORED = "ignored";

export type FaceDoc = {
  id: string;
  postId: string;
  mediaIndex: number;
  imageUrl: string;
  boundingBox: BoundingBox;
  confidence: number;
  matchedGuestId: string | null;
  autoMatched: boolean;
  similarity: number;
  awsFaceId: string;
  authorUid: string;
  authorName: string;
  postText: string;
  createdAt: Timestamp | null;
  /** 再判定で、顔の基準（config/faces.ts）に合わないため自動で無視した（Issue #320） */
  autoIgnored?: boolean;
  /** 自動で無視した理由（lib/face-standard.ts の FaceIssue） */
  ignoredReason?: string;
  /** 写りの値（Issue #342）。測っていない顔は無い */
  metrics?: FaceMetrics;
};

export type FaceDetectionStatus = "pending" | "done" | "failed" | "skipped";
