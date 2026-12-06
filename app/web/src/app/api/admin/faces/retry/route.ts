import { NextResponse } from "next/server";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { createFaceImageResolver, cursorOf, cursorValues, rebuildDetectedUserIds, resolveGuestUid } from "@/lib/faces-server";
import { cropFace, ensureCollection, fetchImageBytes, normalizeImage, searchFace, type NormalizedImage } from "@/lib/rekognition";
import { faceStandardIssue } from "@/lib/face-standard";
import { AUDIT_COUNTS_HEADER } from "@/config/audit";
import { FACE_JOB_BUDGET_MS, FACE_RETRY_BATCH } from "@/config/faces";
import { IGNORED, type BoundingBox } from "@/types/faces";
import { withGuard } from "@/lib/route-guard";
import { safeMessage } from "@/lib/public-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function fail(message: string, status: number) { return NextResponse.json({ ok: false, message }, { status }); }

async function _POST(req: Request) {
  try { return await handle(req); } catch (e) {
    console.error("[faces/retry] 未捕捉の例外", e);
    return fail(safeMessage(e), 500);
  }
}

/**
 * 未処理の顔を、新しい順に続きの位置（cursor）から FACE_RETRY_BATCH 件ずつ照合し直す（Issue #320）。
 *   画面は cursor が null になるまで、1本ずつ呼び続ける。
 *
 * ★続きの位置で進む★ 以前は毎回「古い順に12件」を取っていたので、該当なしの顔が残る限り
 *   何度押しても同じ12件しか見なかった。並びは今のインデックス（matchedGuestId ASC / createdAt DESC）と同じ向き。
 * ★基準未満の既存の顔は自動で「無視」にする★ 印（autoIgnored・ignoredReason）を残し、
 *   「紐付けを解除」で戻せる。戻した顔には ignoreExempt が付き、次の再判定では無視にしない。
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

  const { faceCount } = await ensureCollection();
  const canSearch = faceCount > 0;

  let q = db.collection("faces")
    .where("matchedGuestId", "==", null)
    .orderBy("createdAt", "desc")
    .orderBy(FieldPath.documentId(), "desc");
  if (after) q = q.startAfter(...after);
  const snap = await q.limit(FACE_RETRY_BATCH).get();

  const resolveSrc = createFaceImageResolver();
  const imageCache = new Map<string, Promise<NormalizedImage | null>>();
  function imageFor(url: string): Promise<NormalizedImage | null> {
    let p = imageCache.get(url);
    if (!p) {
      p = fetchImageBytes(url).then(normalizeImage).catch((e) => {
        console.warn("[faces/retry] 画像を取得できません", e);
        return null;
      });
      imageCache.set(url, p);
    }
    return p;
  }

  const touchedPosts = new Set<string>();
  let scanned = 0, matched = 0, noMatch = 0, ignored = 0, unreadable = 0;
  let cursor: string | null = null;

  for (const doc of snap.docs) {
    if (scanned > 0 && Date.now() - started > FACE_JOB_BUDGET_MS) break;
    scanned += 1;
    cursor = cursorOf(doc);

    const box = doc.get("boundingBox") as BoundingBox | undefined;
    const src = await resolveSrc({
      postId: doc.get("postId") as string,
      mediaIndex: doc.get("mediaIndex") as number,
      imageUrl: doc.get("imageUrl") as string,
    });
    const img = src && box ? await imageFor(src) : null;
    if (!img || !box) { unreadable += 1; continue; }

    try {
      if (doc.get("ignoreExempt") !== true) {
        const issue = faceStandardIssue({
          boxWidth: box.Width, imageWidth: img.width, confidence: Number(doc.get("confidence") ?? 0),
        });
        if (issue) {
          await doc.ref.update({
            matchedGuestId: IGNORED, autoMatched: false, autoIgnored: true, ignoredReason: issue,
            ignoredAt: FieldValue.serverTimestamp(), retriedAt: FieldValue.serverTimestamp(),
          });
          ignored += 1;
          continue;
        }
      }
      if (!canSearch) { noMatch += 1; continue; }

      const crop = await cropFace(img, box);
      const hit = crop ? await searchFace(crop) : null;
      if (!hit) {
        await doc.ref.update({ retriedAt: FieldValue.serverTimestamp() });
        noMatch += 1;
        continue;
      }

      const guestUid = await resolveGuestUid(hit.guestUid);
      await doc.ref.update({
        matchedGuestId: guestUid, autoMatched: true, similarity: hit.similarity, retriedAt: FieldValue.serverTimestamp(),
      });
      touchedPosts.add(doc.get("postId") as string);
      matched += 1;
    } catch (e) {
      console.warn("[faces/retry] 照合に失敗", doc.id, e);
      unreadable += 1;
    }
  }

  // 取った件数がバッチに満たず、全部見終えたら終わり
  const done = snap.size < FACE_RETRY_BATCH && scanned === snap.size;
  for (const postId of touchedPosts) { await rebuildDetectedUserIds(postId).catch(() => {}); }

  const res = NextResponse.json({
    ok: true, scanned, matched, noMatch, ignored, unreadable, posts: touchedPosts.size,
    cursor: done ? null : cursor,
    ...(canSearch ? {} : { message: "まだ学習済みの顔がありません。基準未満の顔の片付けだけ行いました。先に手動で数人ぶん紐付けてください" }),
  });
  res.headers.set(AUDIT_COUNTS_HEADER, JSON.stringify({ scanned, matched, ignored }));
  return res;
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _POST の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const POST = withGuard({ name: "admin.faces.retry", external: true, auth: "admin", rateLimit: { key: "uid", limit: 10, windowSec: 60 }, audit: { action: "face.retry" } }, _POST);
