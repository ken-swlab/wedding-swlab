import { FACE_MATCH_IOU, FACE_RECORD_MIN_CONFIDENCE, FACE_RECORD_MIN_WIDTH_PX } from "../config/faces.ts";

/**
 * 顔ごとの写りの値（Issue #342）。faces の metrics に入れる。顔の特徴量ではなく、写真の写りの値。
 *   relativeSize … 同じ写真の中で一番大きい顔の幅との比（0〜1）。背景の他人と、集合写真の後ろの列を見分けるため
 */
export type FaceMetrics = {
  sharpness: number | null;
  brightness: number | null;
  yaw: number | null;
  pitch: number | null;
  roll: number | null;
  confidence: number;
  widthPx: number;
  imageWidth: number;
  relativeSize: number;
};

export type Box = { Left: number; Top: number; Width: number; Height: number };

/** Rekognition の検出1件から要るものだけを抜いた形 */
export type RawFace = {
  box: Box;
  confidence: number;
  sharpness?: number | null;
  brightness?: number | null;
  yaw?: number | null;
  pitch?: number | null;
  roll?: number | null;
};

const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** 1枚の写真で検出した顔すべてから、顔ごとの値を作る（一番大きい顔との比は、この写真の中で比べる） */
export function buildMetrics(faces: RawFace[], imageWidth: number): FaceMetrics[] {
  const maxWidth = Math.max(0, ...faces.map((f) => f.box.Width));
  return faces.map((f) => ({
    sharpness: num(f.sharpness),
    brightness: num(f.brightness),
    yaw: num(f.yaw),
    pitch: num(f.pitch),
    roll: num(f.roll),
    confidence: f.confidence,
    widthPx: Math.round(f.box.Width * imageWidth),
    imageWidth,
    relativeSize: maxWidth > 0 ? Math.round((f.box.Width / maxWidth) * 1000) / 1000 : 0,
  }));
}

/** 記録を作るか（基準に合わない顔も、ここを超えれば自動で無視として残す） */
export function worthRecording(m: Pick<FaceMetrics, "confidence" | "widthPx">): boolean {
  return m.confidence >= FACE_RECORD_MIN_CONFIDENCE && m.widthPx >= FACE_RECORD_MIN_WIDTH_PX;
}

/** 2つの枠の重なり（IoU。0〜1） */
export function boxIoU(a: Box, b: Box): number {
  const x1 = Math.max(a.Left, b.Left);
  const y1 = Math.max(a.Top, b.Top);
  const x2 = Math.min(a.Left + a.Width, b.Left + b.Width);
  const y2 = Math.min(a.Top + a.Height, b.Top + b.Height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.Width * a.Height + b.Width * b.Height - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * 検出した顔を、今ある顔の記録と突き合わせる。重なりの大きい組から順に1対1で決める。
 * 返り値は「検出の番号 → 記録の ID」。突き合わなかった検出は入らない。
 */
export function matchByIoU(existing: { id: string; box: Box }[], detected: Box[], min = FACE_MATCH_IOU): Map<number, string> {
  const pairs: { i: number; id: string; iou: number }[] = [];
  detected.forEach((d, i) => {
    for (const e of existing) {
      const iou = boxIoU(d, e.box);
      if (iou >= min) pairs.push({ i, id: e.id, iou });
    }
  });
  pairs.sort((a, b) => b.iou - a.iou);
  const out = new Map<number, string>();
  const used = new Set<string>();
  for (const p of pairs) {
    if (out.has(p.i) || used.has(p.id)) continue;
    out.set(p.i, p.id);
    used.add(p.id);
  }
  return out;
}

/**
 * 同じ写真の顔の記録に付ける、次の番号。ID は {postId}_{mediaIndex}_{n}。
 * ★既存の形に合わせる★ 投稿の編集（syncFaces）は末尾の n を見て ID を付け替える。
 */
export function nextFaceNumber(ids: string[], postId: string, mediaIndex: number): number {
  const prefix = `${postId}_${mediaIndex}_`;
  let max = -1;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return max + 1;
}
