import { after, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { applyGuestTags, readGuestClaims } from "@/lib/guests-server";
import { DEFAULT_GUEST_TAGS } from "@/config/tags";
import { knownTagIds } from "@/lib/tags-server";
import { knownBackTagIds } from "@/lib/back-tags-server";
import { MAX_BACK_TAGS_PER_GUEST } from "@/config/back-tags";
import { withHeavyDrinkerTag } from "@/lib/drink-tag-server";
import { ATTENDANCE_OPTIONS, PAYMENT_OPTIONS, type UpdateGuestPayload } from "@/types/admin";
import { withGuard } from "@/lib/route-guard";
import { safeMessage } from "@/lib/public-error";
import { deliverOutbox, enqueueNotification } from "@/lib/line-notify-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ATTENDANCE_VALUES = new Set<string>(ATTENDANCE_OPTIONS.map((o) => o.value));
const PAYMENT_VALUES = new Set<string>(PAYMENT_OPTIONS.map((o) => o.value));
const FACE_PATH_RE = /^reference_faces\/[A-Za-z0-9:_.-]{1,128}\/[A-Za-z0-9-]{1,64}\.jpg$/;

function fail(message: string, status: number) { return NextResponse.json({ ok: false, message }, { status }); }
function isOurStorageUrl(url: string): boolean {
  const bucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
  if (!bucket) return false;
  return url.startsWith(`https://firebasestorage.googleapis.com/v0/b/${bucket}/o/`);
}

async function _POST(req: Request) {
  try { return await handle(req); } catch (e) {
    console.error("[update-guest] 未捕捉の例外", e);
    return fail(safeMessage(e), 500);
  }
}

async function handle(req: Request) {
  const { auth, db } = admin();
  const header = req.headers.get("authorization") ?? "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!idToken) return fail("認証情報がありません", 401);
  let actorUid: string;
  try {
    const decoded = await auth.verifyIdToken(idToken, true);
    if (decoded.admin !== true) return fail("管理者権限が必要です", 403);
    actorUid = decoded.uid;
  } catch { return fail("ログインし直してください", 401); }

  let body: UpdateGuestPayload;
  try { body = (await req.json()) as UpdateGuestPayload; } catch { return fail("リクエストが不正です", 400); }

  const { uid } = body;
  if (typeof uid !== "string" || !uid) return fail("uid が必要です", 400);

  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags) || body.tags.length > 20) return fail("タグは20個までです", 400);
    // 組み込み ∪ Firestore のカスタムタグ。archived も許可する
    // （そのタグを持つゲストの別項目を保存できなくなるため）
    const known = await knownTagIds(db);
    const unknown = body.tags.filter((t) => !known.has(t));
    if (unknown.length > 0) return fail(`未定義のタグです: ${unknown.join(", ")}`, 400);
  }
  /**
   * ★裏のタグ（config/back-tags.ts）は guestAdmin.backTags にだけ書く★ Claims・guests.tags には入れない
   *   （ほかのゲストにも本人にも見せないタグ）。承認後の写真の分け方だけに使う。
   */
  let backTags: string[] | undefined;
  if (body.backTags !== undefined) {
    if (!Array.isArray(body.backTags) || body.backTags.length > MAX_BACK_TAGS_PER_GUEST) return fail(`裏のタグは${MAX_BACK_TAGS_PER_GUEST}個までです`, 400);
    if (body.backTags.some((t) => typeof t !== "string")) return fail("裏のタグの指定が正しくありません", 400);
    const knownBack = await knownBackTagIds(db);
    if (body.backTags.some((t) => !knownBack.has(t))) return fail("未定義の裏のタグがあります", 400);
    backTags = Array.from(new Set(body.backTags)).sort();
  }
  if (body.isActive !== undefined && typeof body.isActive !== "boolean") return fail("isActive は真偽値で指定してください", 400);
  if (body.bannedReason !== undefined && (typeof body.bannedReason !== "string" || body.bannedReason.length > 200)) return fail("停止理由は200文字までです", 400);
  if (body.attendance !== undefined && !ATTENDANCE_VALUES.has(body.attendance)) return fail("出欠の値が不正です", 400);
  if (body.paymentStatus !== undefined && !PAYMENT_VALUES.has(body.paymentStatus)) return fail("送金ステータスの値が不正です", 400);
  if (body.nickname !== undefined && (typeof body.nickname !== "string" || body.nickname.length > 20)) return fail("ニックネームは20文字までです", 400);
  if (body.allergy !== undefined && (typeof body.allergy !== "string" || body.allergy.length > 500)) return fail("アレルギー情報は500文字までです", 400);
  if (body.aiMemo !== undefined && (typeof body.aiMemo !== "string" || body.aiMemo.length > 2000)) return fail("メモは2000文字までです", 400);
  if (body.ackAnswerChange !== undefined && body.ackAnswerChange !== true) return fail("ackAnswerChange は true だけ指定できます", 400);
  for (const k of ["callNameGroom", "callNameBride"] as const) {
    const v = body[k];
    if (v !== undefined && (typeof v !== "string" || v.length > 20)) {
      return fail("呼び名は20文字までです", 400);
    }
  }

  const hasFaceUrl = body.referencePhotoUrl !== undefined;
  const hasFacePath = body.referencePhotoPath !== undefined;
  if (hasFaceUrl !== hasFacePath) return fail("参照顔写真は URL とパスを同時に指定してください", 400);
  if (hasFaceUrl && body.referencePhotoUrl !== null) {
    if (typeof body.referencePhotoUrl !== "string" || !isOurStorageUrl(body.referencePhotoUrl)) return fail("参照顔写真の URL が不正です", 400);
    if (typeof body.referencePhotoPath !== "string" || !FACE_PATH_RE.test(body.referencePhotoPath)) return fail("参照顔写真のパスが不正です", 400);
  }

  let tags: string[] | undefined;
  let claimsUpdated = false;

  /**
   * ★アクセス停止は他のどの指定よりも強い★
   *   tags を空にすると firestore.rules の canSee が常に false になり、
   *   投稿もコメントもエピソードも一切見えなくなる。さらに
   *   applyGuestTags が revokeRefreshTokens を呼ぶため、手持ちの
   *   ID トークンもその場で無効になり、全 Route Handler が 401 を返す。
   *   フラグではなくこの2つが実際の締め出しを行う。
   *   もともとタグが空の人（承認前など）は「外すタグ」が無く失効しないので、forceRevoke で必ず失効させる。
   */
  const banning = body.isActive === false;

  if (body.tags !== undefined || body.isApproved !== undefined || banning) {
    const current = await readGuestClaims(uid);
    if (banning) {
      tags = current.isAdmin ? current.tags : [];
    } else if (body.tags !== undefined) {
      tags = Array.from(new Set(body.tags)).sort();
    } else if (body.isApproved === true) {
      // ★必ず和集合★ 統合済みゲストはタグが空でないため
      //   「空のときだけ付与」だと all が抜けて画面が真っ白になる。
      // ★親族用の招待状から答えた人には family も付ける★（Issue #240。guestPrivate.invitationKind）
      const priv = await db.collection("guestPrivate").doc(uid).get();
      const familyTag = priv.get("invitationKind") === "family" ? ["family"] : [];
      tags = [...new Set([...current.tags, ...DEFAULT_GUEST_TAGS, ...familyTag])].sort();
      // ★承認前に「大量」と答えた人の酒豪タグは、承認のときに付ける★（Issue #147。lib/drink-tag-server.ts）
      tags = await withHeavyDrinkerTag(db, uid, tags);
    } else if (body.isApproved === false) {
      tags = current.isAdmin ? current.tags : [];
    }
    if (tags !== undefined) {
      const applied = await applyGuestTags(uid, tags, { forceRevoke: banning });
      tags = applied.tags;
      claimsUpdated = applied.claimsUpdated;
    }
  }

  const batch = db.batch();
  const publicPatch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  if (body.nickname !== undefined) publicPatch.nickname = body.nickname;
  if (body.isApproved !== undefined) publicPatch.isApproved = body.isApproved;
  if (tags !== undefined) {
    publicPatch.tags = tags;
    if (claimsUpdated) publicPatch.claimsUpdatedAt = FieldValue.serverTimestamp();
  }
  batch.set(db.collection("guests").doc(uid), publicPatch, { merge: true });

  /**
   * ★承認したら、承認後の初回の演出（Issue #150）の印を付ける★
   *   GET /api/guest/welcome は、この印があってまだ見ていない人にだけ演出を出す。
   *   この仕組みより前に承認された人には付かない（オーナーの判断）。一度付いたら付け直さない。
   */
  if (body.isApproved === true) {
    const privateRef = db.collection("guestPrivate").doc(uid);
    const priv = await privateRef.get();
    if (priv.get("welcomeDueAt") == null) batch.set(privateRef, { welcomeDueAt: FieldValue.serverTimestamp() }, { merge: true });
  }

  if (body.attendance !== undefined || body.allergy !== undefined || body.paymentStatus !== undefined || body.isActive !== undefined) {
    const privatePatch: Record<string, unknown> = { uid, updatedAt: FieldValue.serverTimestamp() };
    if (body.attendance !== undefined) privatePatch.attendance = body.attendance;
    if (body.allergy !== undefined) privatePatch.allergy = body.allergy;
    if (body.paymentStatus !== undefined) privatePatch.paymentStatus = body.paymentStatus;
    if (body.isActive !== undefined) {
      privatePatch.isActive = body.isActive;
      privatePatch.bannedAt = body.isActive === false ? FieldValue.serverTimestamp() : null;
      privatePatch.bannedReason =
        body.isActive === false ? (body.bannedReason ?? "").slice(0, 200) : "";
    }
    batch.set(db.collection("guestPrivate").doc(uid), privatePatch, { merge: true });
  }

  const hasCallName =
    body.callNameGroom !== undefined || body.callNameBride !== undefined;

  if (body.aiMemo !== undefined || hasFaceUrl || hasCallName || body.ackAnswerChange || backTags !== undefined) {
    const adminPatch: Record<string, unknown> = { uid, updatedAt: FieldValue.serverTimestamp() };
    if (body.aiMemo !== undefined) adminPatch.aiMemo = body.aiMemo;
    if (backTags !== undefined) adminPatch.backTags = backTags;
    // 呼び名は guestAdmin に置く（/guests は全ゲストが読めるため）
    if (body.callNameGroom !== undefined) adminPatch.callNameGroom = body.callNameGroom.trim();
    if (body.callNameBride !== undefined) adminPatch.callNameBride = body.callNameBride.trim();
    if (hasFaceUrl) {
      const clearing = body.referencePhotoUrl === null;
      adminPatch.referencePhotoUrl = clearing ? "" : body.referencePhotoUrl;
      adminPatch.referencePhotoPath = clearing ? "" : body.referencePhotoPath;
      adminPatch.faceIndexStatus = clearing ? "none" : "pending";
      adminPatch.referencePhotoUpdatedAt = FieldValue.serverTimestamp();
    }
    // ゲストによる回答の変更（answers-server の answerChangePatch）を確認済みにする
    if (body.ackAnswerChange) {
      adminPatch.answerChangeUnread = false;
      adminPatch.answerChangeFields = FieldValue.delete();
      adminPatch.attendanceBefore = FieldValue.delete();
      adminPatch.answerChangeAckedAt = FieldValue.serverTimestamp();
    }
    batch.set(db.collection("guestAdmin").doc(uid), adminPatch, { merge: true });
  }
  await batch.commit();

  /**
   * ★承認したら、公式 LINE から「承認されました」を送る★（Issue #168）
   *   アウトボックスに approved:<uid> を作り、送るのは応答を返したあと（after()。管理者の画面を待たせない）。
   *   同じキーがあれば作らない＝承認を取り消して再承認しても、2回目は送らない。
   *   送るかどうか（off / dryRun / adminsOnly / on）・トークンの有無・通数の残りは送信係が確かめる。
   *   ★通知の失敗で承認を失敗にしない★ 承認はもう保存済み。失敗はアウトボックスと Sentry に残り、再送できる。
   */
  if (body.isApproved === true) {
    try {
      const key = await enqueueNotification({ type: "uid", uid }, "approved");
      if (key) {
        after(() =>
          deliverOutbox(key, actorUid).catch((e: unknown) => console.error("[update-guest] 承認の通知を送れませんでした", e)),
        );
      }
    } catch (e) {
      console.error("[update-guest] 承認の通知をアウトボックスに書けませんでした", e);
    }
  }

  return NextResponse.json({ ok: true, uid, tags, claimsUpdated });
}

// ---- 共通の関所（認証・メンテナンス・レートリミット・監査ログ・Sentry）----
//   _POST の中の本人確認（失効チェック付き）はそのまま残している。二重の関所になる。
export const POST = withGuard({ name: "admin.guest.update", auth: "admin", rateLimit: { key: "uid", limit: 120, windowSec: 60 }, audit: { action: "guest.update", target: (b) => b.uid } }, _POST);
