import { NextResponse } from "next/server";
import { FieldPath, FieldValue, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { createFaceImageResolver, cursorOf, cursorValues, rebuildDetectedUserIds, resolveGuestUid } from "@/lib/faces-server";
import { cropFace, ensureCollection, fetchImageBytes, normalizeImage, searchFace, type NormalizedImage } from "@/lib/rekognition";
import { faceStandardIssue, type FaceIssue } from "@/lib/face-standard";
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

type Phase = "unmatched" | "ignored";

/** 顔の記録から、基準の判定に使う値を取り出す（写りの値 metrics は Issue #342 で測ったもの） */
function issueOf(doc: QueryDocumentSnapshot, box: BoundingBox, imageWidth: number): FaceIssue | null {
  const m = (doc.get("metrics") ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return faceStandardIssue({
    boxWidth: box.Width,
    imageWidth,
    confidence: num(m.confidence) ?? Number(doc.get("confidence") ?? 0),
    yaw: num(m.yaw),
    sharpness: num(m.sharpness),
    relativeSize: num(m.relativeSize),
  });
}

/**
 * 顔を新しい順に、続きの位置（cursor）から少しずつ照合し直す（Issue #320。自動で無視した顔の見直しは Issue #343）。
 *   画面は phase "unmatched" を cursor が null になるまで呼び、続けて phase "ignored" を同じように呼ぶ。
 *
 *   unmatched … 未処理の顔を照合する。基準（config/faces.ts）に合わない顔は自動で「無視」にする
 *               （ignoreExempt の顔＝手で未処理に戻した顔は、無視にしない）。
 *   ignored   … 自動で無視した顔（autoIgnored）を今の基準で見直す。合えば未処理に戻して、その場で照合する。
 *               合わなければ理由を付け直す。**手で無視した顔には触らない**。
 *
 * ★続きの位置で進む★ 以前は毎回「古い順に12件」を取っていたので、何度押しても同じ12件しか見なかった。
 *   並びはどちらも今のインデックス（matchedGuestId ASC / createdAt DESC）で読める形（autoIgnored は読んだあとに見る。
 *   条件に足すと複合インデックスが要る）。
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

  let body: { cursor?: unknown; phase?: unknown };
  try { body = (await req.json()) as { cursor?: unknown; phase?: unknown }; } catch { return fail("リクエストが不正です", 400); }
  if (!body || typeof body !== "object") return fail("リクエストが不正です", 400);
  if (body.cursor != null && typeof body.cursor !== "string") return fail("リクエストが不正です", 400);
  if (body.phase != null && body.phase !== "unmatched" && body.phase !== "ignored") return fail("リクエストが不正です", 400);
  const phase: Phase = body.phase === "ignored" ? "ignored" : "unmatched";
  const after = body.cursor ? cursorValues(body.cursor) : null;
  if (body.cursor && !after) return fail("リクエストが不正です", 400);

  const { faceCount } = await ensureCollection();
  const canSearch = faceCount > 0;

  // 無視の見直しは、手で無視した顔を読むだけで飛ばすので、多めに読む
  const pageSize = phase === "ignored" ? FACE_RETRY_BATCH * 3 : FACE_RETRY_BATCH;
  let q = db.collection("faces")
    .where("matchedGuestId", "==", phase === "ignored" ? IGNORED : null)
    .orderBy("createdAt", "desc")
    .orderBy(FieldPath.documentId(), "desc");
  if (after) q = q.startAfter(...after);
  const snap = await q.limit(pageSize).get();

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
  async function imageOf(doc: QueryDocumentSnapshot): Promise<NormalizedImage | null> {
    const src = await resolveSrc({
      postId: doc.get("postId") as string,
      mediaIndex: doc.get("mediaIndex") as number,
      imageUrl: doc.get("imageUrl") as string,
    });
    return src ? imageFor(src) : null;
  }

  const touchedPosts = new Set<string>();
  let read = 0, scanned = 0, matched = 0, noMatch = 0, ignored = 0, unreadable = 0, restored = 0;
  let cursor: string | null = null;

  /** 照合して、当たれば紐付ける。当たったら true */
  async function search(doc: QueryDocumentSnapshot, img: NormalizedImage, box: BoundingBox): Promise<boolean> {
    const crop = await cropFace(img, box);
    const hit = crop ? await searchFace(crop) : null;
    if (!hit) return false;
    const guestUid = await resolveGuestUid(hit.guestUid);
    await doc.ref.update({
      matchedGuestId: guestUid, autoMatched: true, similarity: hit.similarity, retriedAt: FieldValue.serverTimestamp(),
    });
    touchedPosts.add(doc.get("postId") as string);
    return true;
  }

  for (const doc of snap.docs) {
    if (scanned > 0 && Date.now() - started > FACE_JOB_BUDGET_MS) break;
    read += 1;
    cursor = cursorOf(doc);
    const box = doc.get("boundingBox") as BoundingBox | undefined;

    if (phase === "ignored") {
      // ★手で無視した顔には触らない★
      if (doc.get("autoIgnored") !== true || !box) continue;
      scanned += 1;
      try {
        const metricsWidth = Number((doc.get("metrics") as { imageWidth?: unknown } | undefined)?.imageWidth ?? 0);
        // 写真の幅が測ってあれば、写真を読まずに判定できる。基準に合ったときだけ、照合のために読む
        let img: NormalizedImage | null = null;
        let width = metricsWidth;
        if (!(width > 0)) {
          img = await imageOf(doc);
          if (!img) { unreadable += 1; continue; }
          width = img.width;
        }
        const issue = issueOf(doc, box, width);
        if (issue) {
          if (doc.get("ignoredReason") !== issue) await doc.ref.update({ ignoredReason: issue, retriedAt: FieldValue.serverTimestamp() });
          ignored += 1;
          continue;
        }
        await doc.ref.update({
          matchedGuestId: null, autoIgnored: FieldValue.delete(), ignoredReason: FieldValue.delete(),
          ignoredAt: FieldValue.delete(), retriedAt: FieldValue.serverTimestamp(),
        });
        restored += 1;
        if (!canSearch) { noMatch += 1; continue; }
        img = img ?? (await imageOf(doc));
        if (!img) { unreadable += 1; continue; }
        if (await search(doc, img, box)) matched += 1; else noMatch += 1;
      } catch (e) {
        console.warn("[faces/retry] 見直しに失敗", doc.id, e);
        unreadable += 1;
      }
      continue;
    }

    scanned += 1;
    const img = box ? await imageOf(doc) : null;
    if (!img || !box) { unreadable += 1; continue; }

    try {
      if (doc.get("ignoreExempt") !== true) {
        const issue = issueOf(doc, box, img.width);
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
      if (await search(doc, img, box)) { matched += 1; continue; }
      await doc.ref.update({ retriedAt: FieldValue.serverTimestamp() });
      noMatch += 1;
    } catch (e) {
      console.warn("[faces/retry] 照合に失敗", doc.id, e);
      unreadable += 1;
    }
  }

  // 読んだ件数がページに満たず、最後まで見終えたら終わり
  const done = snap.size < pageSize && read === snap.size;
  for (const postId of touchedPosts) { await rebuildDetectedUserIds(postId).catch(() => {}); }

  const res = NextResponse.json({
    ok: true, phase, scanned, matched, noMatch, ignored, unreadable, restored, posts: touchedPosts.size,
    cursor: done ? null : cursor,
    ...(canSearch ? {} : { message: "まだ学習済みの顔がありません。基準の判定だけ行いました。先に手動で数人ぶん紐付けてください" }),
  });
  res.headers.set(AUDIT_COUNTS_HEADER, JSON.stringify({ scanned, matched, ignored, restored }));
  return res;
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _POST の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const POST = withGuard({ name: "admin.faces.retry", external: true, auth: "admin", rateLimit: { key: "uid", limit: 20, windowSec: 60 }, audit: { action: "face.retry" } }, _POST);
