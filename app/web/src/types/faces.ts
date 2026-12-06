import type { Timestamp } from "firebase/firestore";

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
};

export type FaceDetectionStatus = "pending" | "done" | "failed" | "skipped";
