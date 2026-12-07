import { NextResponse } from "next/server";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { cursorOf, cursorValues } from "@/lib/faces-server";
import { detectFaces, fetchImageBytes, normalizeImage } from "@/lib/rekognition";
import { matchByIoU, nextFaceNumber, worthRecording } from "@/lib/face-metrics";
import { keyUrl, rehost } from "@/lib/media-url";
import { AUDIT_COUNTS_HEADER } from "@/config/audit";
import { FACE_JOB_BUDGET_MS, FACE_MEASURE_BATCH, FACE_SCAN_READ_LIMIT } from "@/config/faces";
import { IGNORED, type BoundingBox } from "@/types/faces";
import { withGuard } from "@/lib/route-guard";
import { safeMessage } from "@/lib/public-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function fail(message: string, status: number) { return NextResponse.json({ ok: false, message }, { status }); }

async function _POST(req: Request) {
  try { return await handle(req); } catch (e) {
    console.error("[faces/measure] 未捕捉の例外", e);
    return fail(safeMessage(e), 500);
  }
}

type Media = { type?: string; url?: string; storagePath?: string };

/**
 * 顔ごとの写りの値（シャープさ・向き・確度・一番大きい顔との比）を測り直して記録する（管理者。Issue #342）。
 *   全投稿を新しい順に、続きの位置（cursor）から少しずつ進む。画面は cursor が null になるまで1本ずつ呼ぶ。
 *
 * ★書くのは metrics だけ★ 今ある顔の記録とは、同じ写真の中の枠の重なり（IoU）で突き合わせる。
 *   matchedGuestId・紐付け・無視・学習（awsFaceId）には触れない（手で付けた結果を壊さない）。
 * ★突き合わない顔は「保留」で残す★ 今の基準（#320）で記録を作らなかった顔のうち、記録する値（worthRecording）を
 *   超えるものだけ、自動で無視（ignoredReason: "held"）として作る。未処理には入れない。基準を決め直す #343 で見直す。
 *   何度呼んでも、2回目からは保留の記録とも突き合うので二重にならない。
 * ★検出が済んだ投稿（faceDetectionStatus == "done"）だけを測る★ 未検出の写真に保留の記録を作ると、
 *   検出（processPost）が「記録のある写真」として飛ばしてしまう。未検出の投稿は「未検出を再スキャン」に任せる。
 */
async function handle(req: Request) {
  const started = Date.now();
  const { auth, db } = admin();
  const header = req.headers.get("authorization") ?? "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!idToken) return fail("認証情報がありません", 401);
  try {
    const decoded = await auth.verifyIdToken(idToken, true);
    if (decoded.admin !== true) return fail("管理者権限が必要です", 403);
  } catch { return fail("ログインし直してください", 401); }

  let body: { cursor?: unknown };
  try { body = (await req.json()) as { cursor?: unknown }; } catch { return fail("リクエストが不正です", 400); }
  if (!body || typeof body !== "object") return fail("リクエストが不正です", 400);
  if (body.cursor != null && typeof body.cursor !== "string") return fail("リクエストが不正です", 400);
  const after = body.cursor ? cursorValues(body.cursor) : null;
  if (body.cursor && !after) return fail("リクエストが不正です", 400);

  let q = db.collection("posts")
    .orderBy("createdAt", "desc")
    .orderBy(FieldPath.documentId(), "desc")
    .select("faceDetectionStatus", "createdAt", "media", "authorUid", "authorName", "text");
  if (after) q = q.startAfter(...after);
  const snap = await q.limit(FACE_SCAN_READ_LIMIT).get();

  let read = 0, posts = 0, images = 0, updated = 0, held = 0, failed = 0;
  let cursor: string | null = null;

  for (const doc of snap.docs) {
    const media = ((doc.get("media") ?? []) as Media[])
      .map((m, i) => ({ m, i }))
      .filter(({ m }) => m.type === "image" && (m.storagePath || m.url));
    const needs = doc.get("faceDetectionStatus") === "done" && media.length > 0;
    if (needs && (posts >= FACE_MEASURE_BATCH || (posts > 0 && Date.now() - started > FACE_JOB_BUDGET_MS))) break;
    read += 1;
    cursor = cursorOf(doc);
    if (!needs) continue;
    posts += 1;

    const existing = await db.collection("faces").where("postId", "==", doc.id).get();
    const ids = existing.docs.map((d) => d.id);
    const batch = db.batch();
    let writes = 0;

    for (const { m, i } of media) {
      try {
        const src = keyUrl(m.storagePath) ?? rehost(m.url ?? "");
        const img = await normalizeImage(await fetchImageBytes(src));
        const faces = await detectFaces(img);
        images += 1;

        const mine = existing.docs
          .filter((d) => d.get("mediaIndex") === i && d.get("boundingBox"))
          .map((d) => ({ id: d.id, box: d.get("boundingBox") as BoundingBox }));
        const matches = matchByIoU(mine, faces.map((f) => f.boundingBox));
        let next = nextFaceNumber(ids, doc.id, i);

        for (let k = 0; k < faces.length; k++) {
          const f = faces[k];
          const metrics = { ...f.metrics, measuredAt: FieldValue.serverTimestamp() };
          const hit = matches.get(k);
          if (hit) {
            batch.update(db.collection("faces").doc(hit), { metrics });
            updated += 1;
            writes += 1;
            continue;
          }
          if (!worthRecording(f.metrics)) continue;
          const id = `${doc.id}_${i}_${next++}`;
          ids.push(id);
          batch.set(db.collection("faces").doc(id), {
            postId: doc.id,
            mediaIndex: i,
            imageUrl: src,
            boundingBox: f.boundingBox,
            confidence: f.confidence,
            matchedGuestId: IGNORED,
            autoMatched: false,
            similarity: 0,
            autoIgnored: true,
            ignoredReason: "held",
            ignoredAt: FieldValue.serverTimestamp(),
            metrics,
            authorUid: doc.get("authorUid") ?? "",
            authorName: doc.get("authorName") ?? "ゲスト",
            postText: String(doc.get("text") ?? "").slice(0, 120),
            createdAt: FieldValue.serverTimestamp(),
          });
          held += 1;
          writes += 1;
        }
      } catch (e) {
        console.warn("[faces/measure] 写真を測れません", doc.id, i, e);
        failed += 1;
      }
    }
    if (writes > 0) await batch.commit();
  }

  const done = snap.size < FACE_SCAN_READ_LIMIT && read === snap.size;
  const res = NextResponse.json({ ok: true, read, posts, images, updated, held, failed, cursor: done ? null : cursor });
  res.headers.set(AUDIT_COUNTS_HEADER, JSON.stringify({ posts, images, updated, held }));
  return res;
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _POST の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const POST = withGuard({ name: "admin.faces.measure", external: true, auth: "admin", rateLimit: { key: "uid", limit: 20, windowSec: 60 }, audit: { action: "face.measure" } }, _POST);
