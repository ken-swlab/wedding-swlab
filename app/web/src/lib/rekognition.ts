import "server-only";

import {
  CreateCollectionCommand,
  DeleteFacesCommand,
  DescribeCollectionCommand,
  DetectFacesCommand,
  IndexFacesCommand,
  RekognitionClient,
  SearchFacesByImageCommand,
} from "@aws-sdk/client-rekognition";
import sharp from "sharp";
import { MEDIA_FETCH_REFERER } from "@/config/media-access";
import { FACE_MATCH_THRESHOLD } from "@/config/faces";
import { faceStandardIssue, type FaceIssue } from "@/lib/face-standard";
import { buildMetrics, type FaceMetrics, type RawFace } from "@/lib/face-metrics";

export const MAX_DETECT_BYTES = 5 * 1024 * 1024;
export const MATCH_THRESHOLD = FACE_MATCH_THRESHOLD;
export const FACE_CROP_PADDING = 0.4;
export const MIN_CROP_PX = 80;
/** 顔の幅の下限（40px）で切り抜きが小さくなる分を、照合の前にこの大きさまで拡大する（Issue #343） */
export const MIN_CROP_UPSCALE_PX = 160;
/** これより小さい切り抜きは、拡大しても照合にならないので使わない */
export const MIN_CROP_SOURCE_PX = 40;

export type Box = { Left: number; Top: number; Width: number; Height: number };
export type NormalizedImage = { data: Buffer; width: number; height: number };

let client: RekognitionClient | null = null;

function rekognition(): RekognitionClient {
  if (client) return client;

  const region = process.env.REKOGNITION_REGION ?? process.env.AWS_REGION;
  const accessKeyId =
    process.env.REKOGNITION_ACCESS_KEY_ID ?? process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey =
    process.env.REKOGNITION_SECRET_ACCESS_KEY ?? process.env.AWS_SECRET_ACCESS_KEY;

  if (!region || !accessKeyId || !secretAccessKey) {
    throw new Error("Rekognition の認証情報が設定されていません");
  }

  client = new RekognitionClient({
    region,
    credentials: { accessKeyId, secretAccessKey },
  });
  return client;
}

function collectionId(): string {
  return process.env.REKOGNITION_COLLECTION_ID ?? "wedding-faces";
}

let ensured = false;

export async function ensureCollection(): Promise<{ id: string; faceCount: number }> {
  const id = collectionId();
  const c = rekognition();

  try {
    const d = await c.send(new DescribeCollectionCommand({ CollectionId: id }));
    ensured = true;
    return { id, faceCount: d.FaceCount ?? 0 };
  } catch (e) {
    if ((e as { name?: string }).name !== "ResourceNotFoundException") throw e;
  }

  try {
    await c.send(new CreateCollectionCommand({ CollectionId: id }));
    console.info(`[rekognition] コレクション ${id} を作成しました`);
  } catch (e) {
    if ((e as { name?: string }).name !== "ResourceAlreadyExistsException") throw e;
  }

  ensured = true;
  return { id, faceCount: 0 };
}

export function collectionReady(): boolean {
  return ensured;
}

/**
 * ★SSRF 対策★
 *   この関数が受け取る URL は posts.media[].url、つまり
 *   投稿者がクライアントから書き換えられる値。Firestore Rules の
 *   author 編集ブランチは media の更新を許しているため、内部アドレスを
 *   仕込まれるとサーバーがそこへ fetch してしまう。
 *   取得先は許可したホストだけに限定する。
 */
function allowedImageHosts(): Set<string> {
  const hosts = ["firebasestorage.googleapis.com", "storage.googleapis.com"];
  /**
   * ★移行期間は新旧ドメインを両方許可する★
   *   posts.media[].url と faces.imageUrl には旧ドメインの絶対URLが残っている。
   *   ここを新ドメイン1本にすると、過去の投稿の顔検出・再照合が
   *   「許可されていない取得先です」で全部落ちる。
   *   旧ドメインを畳んだあと R2_PUBLIC_BASE_LEGACY を消せばよい。
   */
  for (const v of [
    process.env.NEXT_PUBLIC_MEDIA_BASE,
    process.env.R2_PUBLIC_BASE,
    process.env.R2_PUBLIC_BASE_LEGACY,
  ]) {
    if (!v) continue;
    try {
      hosts.push(new URL(v).hostname);
    } catch {
      /* 未設定・不正な値は無視する */
    }
  }
  return new Set(hosts);
}

export async function fetchImageBytes(url: string): Promise<Buffer> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("画像 URL が不正です");
  }
  if (parsed.protocol !== "https:") throw new Error("https 以外は取得できません");
  if (!allowedImageHosts().has(parsed.hostname)) {
    throw new Error(`許可されていない取得先です: ${parsed.hostname}`);
  }

  // ★Referer を付ける★ 公開バケットはサイトからの読み込みだけを通す（Issue #123。config/media-access.ts）
  const res = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    headers: { referer: MEDIA_FETCH_REFERER },
  });
  if (!res.ok) throw new Error(`画像を取得できません (${res.status})`);

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > MAX_DETECT_BYTES) {
    throw new Error("画像が 5MB を超えています");
  }
  return buf;
}

export async function normalizeImage(source: Buffer): Promise<NormalizedImage> {
  const meta = await sharp(source).metadata();

  if ((meta.orientation ?? 1) <= 1) {
    return { data: source, width: meta.width ?? 0, height: meta.height ?? 0 };
  }

  const data = await sharp(source).rotate().jpeg({ quality: 92 }).toBuffer();
  const m2 = await sharp(data).metadata();
  return { data, width: m2.width ?? 0, height: m2.height ?? 0 };
}

/** 検出した顔1件。issue は顔の基準（config/faces.ts）に合わない理由（合えば null） */
export type DetectedFace = { boundingBox: Box; confidence: number; metrics: FaceMetrics; issue: FaceIssue | null };

/**
 * 写真の顔をすべて検出し、顔ごとの写りの値（Issue #342）と、顔の基準（Issue #320）に合うかを返す。
 * ★基準で絞らずに返す★ 呼び出し側が、基準に合う顔・自動で無視として残す顔（worthRecording）を決める。
 * ★向きを直した画像（normalizeImage の結果）を渡す★ 顔の幅を px で測るのに、その画像の幅を使う。
 */
export async function detectFaces(img: NormalizedImage): Promise<DetectedFace[]> {
  const out = await rekognition().send(
    new DetectFacesCommand({ Image: { Bytes: img.data }, Attributes: ["DEFAULT"] }),
  );

  const raw: RawFace[] = [];
  for (const f of out.FaceDetails ?? []) {
    const b = f.BoundingBox;
    if (b?.Left == null || b.Top == null || b.Width == null || b.Height == null) continue;
    raw.push({
      box: { Left: b.Left, Top: b.Top, Width: b.Width, Height: b.Height },
      confidence: f.Confidence ?? 0,
      sharpness: f.Quality?.Sharpness ?? null,
      brightness: f.Quality?.Brightness ?? null,
      yaw: f.Pose?.Yaw ?? null,
      pitch: f.Pose?.Pitch ?? null,
      roll: f.Pose?.Roll ?? null,
    });
  }

  const metrics = buildMetrics(raw, img.width);
  return raw.map((f, i) => ({
    boundingBox: f.box,
    confidence: f.confidence,
    metrics: metrics[i],
    issue: faceStandardIssue({
      boxWidth: f.box.Width, imageWidth: img.width, confidence: f.confidence, yaw: f.yaw, sharpness: f.sharpness,
      relativeSize: metrics[i].relativeSize,
    }),
  }));
}

export async function cropFace(img: NormalizedImage, box: Box): Promise<Buffer | null> {
  const { width: W, height: H } = img;
  if (W === 0 || H === 0) return null;

  const bw = box.Width * W;
  const bh = box.Height * H;
  const cx = (box.Left + box.Width / 2) * W;
  const cy = (box.Top + box.Height / 2) * H;

  const side = Math.min(Math.max(bw, bh) * (1 + FACE_CROP_PADDING), Math.min(W, H));
  const half = side / 2;

  const left = Math.round(Math.max(0, Math.min(cx - half, W - side)));
  const top = Math.round(Math.max(0, Math.min(cy - half, H - side)));
  const width = Math.round(Math.min(side, W - left));
  const height = Math.round(Math.min(side, H - top));

  if (width < MIN_CROP_SOURCE_PX || height < MIN_CROP_SOURCE_PX) return null;

  /**
   * ★小さい切り抜きは拡大してから渡す★（Issue #343）
   *   顔の幅の下限を 40px にしたので、余白を足しても 56px ほどの切り抜きがある。Rekognition は小さすぎる画像を
   *   断るため、MIN_CROP_PX に満たないものは MIN_CROP_UPSCALE_PX まで拡大する（類似度のしきい値は変えない）。
   */
  const pipeline = sharp(img.data).extract({ left, top, width, height });
  if (width < MIN_CROP_PX || height < MIN_CROP_PX) {
    pipeline.resize(MIN_CROP_UPSCALE_PX, MIN_CROP_UPSCALE_PX, { fit: "fill", kernel: "lanczos3" });
  }
  return pipeline.jpeg({ quality: 92 }).toBuffer();
}

function sanitizeExternalId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_.\-:]/g, "_").slice(0, 255);
}

export async function indexFace(crop: Buffer, guestUid: string): Promise<string | null> {
  const { id } = await ensureCollection();

  const out = await rekognition().send(
    new IndexFacesCommand({
      CollectionId: id,
      Image: { Bytes: crop },
      ExternalImageId: sanitizeExternalId(guestUid),
      MaxFaces: 1,
      QualityFilter: "AUTO",
      DetectionAttributes: [],
    }),
  );

  return out.FaceRecords?.[0]?.Face?.FaceId ?? null;
}

export type FaceMatch = { guestUid: string; similarity: number };

export async function searchFace(crop: Buffer): Promise<FaceMatch | null> {
  const { id } = await ensureCollection();

  try {
    const out = await rekognition().send(
      new SearchFacesByImageCommand({
        CollectionId: id,
        Image: { Bytes: crop },
        FaceMatchThreshold: MATCH_THRESHOLD,
        MaxFaces: 1,
        QualityFilter: "AUTO",
      }),
    );

    const m = out.FaceMatches?.[0];
    const ext = m?.Face?.ExternalImageId;
    if (!m || !ext) return null;

    const similarity = m.Similarity ?? 0;
    return similarity >= MATCH_THRESHOLD ? { guestUid: ext, similarity } : null;
  } catch (e) {
    if ((e as { name?: string }).name === "InvalidParameterException") return null;
    throw e;
  }
}

export async function deleteIndexedFace(faceId: string): Promise<void> {
  if (!faceId) return;
  const { id } = await ensureCollection();
  await rekognition().send(
    new DeleteFacesCommand({ CollectionId: id, FaceIds: [faceId] }),
  );
}
