import {
  FACE_FREE_WIDTH_PX, FACE_MAX_YAW_DEG, FACE_MIN_CONFIDENCE, FACE_MIN_WIDTH_PX,
  FACE_SMALL_MIN_RELATIVE, FACE_SMALL_MIN_SHARPNESS,
} from "../config/faces.ts";

/**
 * 顔の基準（Issue #343。config/faces.ts）に合うかどうか。合わなければ理由を返す。
 *   small          … 顔の幅が FACE_MIN_WIDTH_PX 未満
 *   low_confidence … 確度が FACE_MIN_CONFIDENCE 未満
 *   pose           … 左右に FACE_MAX_YAW_DEG より横を向いている
 *   background     … 40〜49px で、一番大きい顔との比が FACE_SMALL_MIN_RELATIVE 未満（背景の人）
 *   blurry         … 40〜49px で、シャープさが FACE_SMALL_MIN_SHARPNESS 未満
 *   unmeasured     … 40〜49px で、比・シャープさを測っていない（測るまで顔とみなさない）
 * 向きは、分からない（記録していない既存の顔）ときは問わない。
 * 以前の理由（held = 保留）は、ここでは返さない（再判定で付け直す）。
 */
export type FaceIssue = "small" | "low_confidence" | "pose" | "background" | "blurry" | "unmeasured";

export function faceStandardIssue(f: {
  /** 写真の幅に対する顔の幅（BoundingBox.Width。0〜1） */
  boxWidth: number;
  /** 向きを直した画像の幅（px） */
  imageWidth: number;
  confidence: number;
  yaw?: number | null;
  sharpness?: number | null;
  /** 同じ写真で一番大きい顔の幅との比（0〜1） */
  relativeSize?: number | null;
}): FaceIssue | null {
  const width = f.boxWidth * f.imageWidth;
  if (!(width >= FACE_MIN_WIDTH_PX)) return "small";
  if (!(f.confidence >= FACE_MIN_CONFIDENCE)) return "low_confidence";
  if (typeof f.yaw === "number" && Math.abs(f.yaw) > FACE_MAX_YAW_DEG) return "pose";
  if (width >= FACE_FREE_WIDTH_PX) return null;
  if (typeof f.relativeSize !== "number" || typeof f.sharpness !== "number") return "unmeasured";
  if (f.relativeSize < FACE_SMALL_MIN_RELATIVE) return "background";
  if (f.sharpness < FACE_SMALL_MIN_SHARPNESS) return "blurry";
  return null;
}

/**
 * 続きの位置（cursor）。作成日時（秒・ナノ秒）とドキュメント ID をつないだ文字列。
 * ★ミリ秒に丸めない★ 同じ投稿の顔は同じ serverTimestamp を持つので、丸めると続きの位置がずれて飛ばす・重なる。
 */
export type Cursor = { seconds: number; nanoseconds: number; id: string };

export function encodeCursor(c: Cursor): string {
  return `${c.seconds}.${c.nanoseconds}.${c.id}`;
}

export function decodeCursor(s: unknown): Cursor | null {
  if (typeof s !== "string" || s.length > 300) return null;
  const m = /^(\d{1,12})\.(\d{1,9})\.([A-Za-z0-9_:\-]{1,200})$/.exec(s);
  if (!m) return null;
  return { seconds: Number(m[1]), nanoseconds: Number(m[2]), id: m[3] };
}
