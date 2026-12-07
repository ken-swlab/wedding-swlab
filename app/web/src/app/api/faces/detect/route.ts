import { NextResponse } from "next/server";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { background } from "@/lib/background";
import { cursorOf, cursorValues, rebuildDetectedUserIds } from "@/lib/faces-server";
import { keyUrl } from "@/lib/media-url";
import { worthRecording } from "@/lib/face-metrics";
import { IGNORED } from "@/types/faces";
import { FACE_JOB_BUDGET_MS, FACE_SCAN_BATCH, FACE_SCAN_READ_LIMIT } from "@/config/faces";
import {
  cropFace, detectFaces, ensureCollection, fetchImageBytes, normalizeImage,
} from "@/lib/rekognition";
import { withGuard } from "@/lib/route-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;


const aliasCache = new Map<string, string>();
async function resolveGuestUid(uid: string): Promise<string> {
  if (!uid.startsWith("pre_")) return uid;
  const cached = aliasCache.get(uid);
  if (cached) return cached;
  const { db } = admin();
  const snap = await db.collection("guests").doc(uid).get();
  const target = (snap.get("mergedInto") as string) || uid;
  aliasCache.set(uid, target);
  return target;
}

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, message }, { status });
}

type Media = { type?: string; url?: string; storagePath?: string };

async function processPost(postId: string): Promise<{ faces: number; auto: number }> {
  const { db } = admin();
  const postRef = db.collection("posts").doc(postId);
  const snap = await postRef.get();
  if (!snap.exists) return { faces: 0, auto: 0 };

  const data = snap.data()!;
  const media = (data.media ?? []) as Media[];
  const images = media
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => m.type === "image" && typeof m.url === "string");

  if (images.length === 0) {
    await postRef.update({ faceDetectionStatus: "skipped" });
    return { faces: 0, auto: 0 };
  }

  const { faceCount } = await ensureCollection();
  const canSearch = faceCount > 0;

  /**
   * ★すでに顔を記録してある写真は検出し直さない★（投稿の編集で写真を足したあとの再検出。Issue #94）
   *   検出し直すと、管理者が手で付けた紐付け（matchedGuestId）や「無視」を自動照合の結果で上書きしてしまう。
   *   編集の API（/api/posts/[id]）が、外した写真の分を消し、位置がずれた分の mediaIndex を付け替えてある。
   */
  const existing = await db.collection("faces").where("postId", "==", postId).get();
  const detected = new Set(existing.docs.map((d) => d.get("mediaIndex") as number));

  const batch = db.batch();
  let total = existing.size;
  let auto = 0;

  for (const { m, i } of images) {
    if (detected.has(i)) continue;
    // ★キーがあればキーから組む★
    //   保存済み url は旧ドメインのことがある。取得先と faces.imageUrl の
    //   両方をここで揃えておかないと、SSRF 許可リストと食い違って落ちる。
    const src = keyUrl(m.storagePath) ?? m.url!;
    const raw = await fetchImageBytes(src);
    const img = await normalizeImage(raw);
    // ★基準に合わない顔も、記録する値を超えれば「自動で無視（理由つき）」として残す★（Issue #342）
    //   写りの値（metrics）を付けておき、基準を決め直す（#343）ときに見直せるようにする。基準に合う顔の扱いは今までどおり。
    const faces = (await detectFaces(img)).filter((f) => f.issue === null || worthRecording(f.metrics));

    for (let n = 0; n < faces.length; n++) {
      const f = faces[n];
      let matchedGuestId: string | null = null;
      let similarity = 0;

      if (canSearch && f.issue === null) {
        try {
          const crop = await cropFace(img, f.boundingBox);
          if (crop) {
            const { searchFace } = await import("@/lib/rekognition");
            const hit = await searchFace(crop);
            if (hit) {
              matchedGuestId = await resolveGuestUid(hit.guestUid);
              similarity = hit.similarity;
              auto += 1;
            }
          }
        } catch (e) {
          console.warn("[faces] 自動照合に失敗", e);
        }
      }

      batch.set(
        db.collection("faces").doc(`${postId}_${i}_${n}`),
        {
          postId,
          mediaIndex: i,
          imageUrl: src,
          boundingBox: f.boundingBox,
          confidence: f.confidence,
          matchedGuestId: f.issue ? IGNORED : matchedGuestId,
          autoMatched: matchedGuestId !== null,
          similarity,
          ...(f.issue
            ? { autoIgnored: true, ignoredReason: f.issue, ignoredAt: FieldValue.serverTimestamp() }
            : {}),
          metrics: { ...f.metrics, measuredAt: FieldValue.serverTimestamp() },
          authorUid: data.authorUid ?? "",
          authorName: data.authorName ?? "ゲスト",
          postText: String(data.text ?? "").slice(0, 120),
          createdAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      total += 1;
    }
  }

  batch.update(postRef, {
    faceDetectionStatus: "done",
    faceCount: total,
    faceAutoMatched: auto,
    faceDetectedAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  if (auto > 0) await rebuildDetectedUserIds(postId);

  return { faces: total, auto };
}

/**
 * ★例外の本文は posts に書かない★
 *   posts はゲストも読める。AWS の例外にはアカウント ID や IAM ユーザー名が
 *   入ることがあるので、詳細はログ（Sentry）にだけ残し、posts には定型文だけを書く。
 */
async function markFailed(postId: string, err: unknown) {
  console.error("[faces/detect] 顔検出に失敗", postId, err);
  const { db } = admin();
  await db
    .collection("posts")
    .doc(postId)
    .update({
      faceDetectionStatus: "failed",
      faceDetectionError: "顔検出に失敗しました",
    })
    .catch(() => {});
}

/**
 * 全投稿を新しい順に、続きの位置（cursor）から見て、顔検出がまだの写真を検出する（管理者。Issue #320）。
 *   画面は cursor が null になるまで、1本ずつ呼び続ける。
 *
 * ★状態が未設定の投稿も拾う★ 投稿のあとの検出は待たずに呼ぶので、呼ばれなかった投稿は
 *   faceDetectionStatus が無いまま残る（Firestore は「無い」を条件にできない）。だから状態では絞らず、
 *   作成日時の順に全部を読み、done / skipped だけを読むだけで飛ばす（投稿の編集で写真を足すと pending に戻る）。
 *   processPost は顔の記録がある写真を飛ばすので、手で付けた紐付け・無視は壊れない。
 * ★投げっぱなしにしない★ 進み具合を返すため、処理し終えてから応答する（FACE_JOB_BUDGET_MS で区切る）。
 */
async function scan(rawCursor: unknown) {
  const started = Date.now();
  const { db } = admin();
  if (rawCursor != null && typeof rawCursor !== "string") return fail("リクエストが不正です", 400);
  const after = rawCursor ? cursorValues(rawCursor) : null;
  if (rawCursor && !after) return fail("リクエストが不正です", 400);

  let q = db.collection("posts")
    .orderBy("createdAt", "desc")
    .orderBy(FieldPath.documentId(), "desc")
    .select("faceDetectionStatus", "createdAt");
  if (after) q = q.startAfter(...after);
  const snap = await q.limit(FACE_SCAN_READ_LIMIT).get();

  let read = 0, processed = 0, failed = 0;
  let cursor: string | null = null;
  for (const doc of snap.docs) {
    const status = doc.get("faceDetectionStatus");
    const needs = status !== "done" && status !== "skipped";
    if (needs && (processed >= FACE_SCAN_BATCH || (processed > 0 && Date.now() - started > FACE_JOB_BUDGET_MS))) break;
    read += 1;
    cursor = cursorOf(doc);
    if (!needs) continue;
    processed += 1;
    try {
      await processPost(doc.id);
    } catch (e) {
      failed += 1;
      await markFailed(doc.id, e);
    }
  }

  const done = snap.size < FACE_SCAN_READ_LIMIT && read === snap.size;
  return NextResponse.json({ ok: true, read, processed, failed, cursor: done ? null : cursor });
}

async function _POST(req: Request) {
  const { auth, db } = admin();

  const header = req.headers.get("authorization") ?? "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!idToken) return fail("認証情報がありません", 401);

  let uid: string;
  let isAdminCaller = false;
  try {
    const decoded = await auth.verifyIdToken(idToken, true);
    uid = decoded.uid;
    isAdminCaller = decoded.admin === true;
  } catch {
    return fail("ログインし直してください", 401);
  }

  let body: { postId?: string; scan?: boolean; cursor?: unknown };
  try {
    body = (await req.json()) as { postId?: string; scan?: boolean; cursor?: unknown };
  } catch {
    return fail("リクエストが不正です", 400);
  }

  if (body.scan) {
    if (!isAdminCaller) return fail("管理者権限が必要です", 403);
    return scan(body.cursor);
  }

  const postId = body.postId;
  if (typeof postId !== "string" || !postId) return fail("postId が必要です", 400);

  const postSnap = await db.collection("posts").doc(postId).get();
  if (!postSnap.exists) return fail("投稿が見つかりません", 404);
  if (!isAdminCaller && postSnap.get("authorUid") !== uid) {
    return fail("権限がありません", 403);
  }
  if (postSnap.get("faceDetectionStatus") === "done") {
    return NextResponse.json({ ok: true, skipped: true });
  }

  await postSnap.ref.update({ faceDetectionStatus: "pending" });

  await background(
    processPost(postId).catch((e) =>
      markFailed(postId, e),
    ),
  );

  return NextResponse.json({ ok: true, accepted: true }, { status: 202 });
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _POST の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const POST = withGuard({ name: "faces.detect", external: true, auth: "user", rateLimit: { key: "uid", limit: 20, windowSec: 60 } }, _POST);
