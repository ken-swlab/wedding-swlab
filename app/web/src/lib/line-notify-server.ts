import "server-only";
import { randomUUID } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { admin } from "@/lib/firebase-admin";
import { usingEmulator } from "@/lib/emulator";
import { auditBegin, auditEnd } from "@/lib/audit";
import { runtimeConfig, type LineNotifyMode } from "@/lib/runtime-config";
import { approvedFlexMessage, notifyGuestName, pendingApprovalFlexMessage, testFlexMessage, type LineNotifyKind } from "@/config/line-messages";
import type { ActorRole } from "@/lib/audit";
import { LINE_ADMIN_QUOTA_MIN_REMAINING, LINE_API_BASE, LINE_API_TIMEOUT_MS, LINE_OUTBOX_RETENTION_DAYS, LINE_QUOTA_MIN_REMAINING } from "@/config/line-notify";

/**
 * 公式 LINE（Messaging API）から通知を送る土台（Issue #168）。
 *
 * ★アプリから直接 LINE を呼ばない★ 出来事 → アウトボックス（Firestore の lineOutbox/{dedupeKey}）に1件書く →
 *   送信係（deliverOutbox）が LINE に送る → 結果を同じドキュメントに書く、の順で処理する。
 * ★重複防止のキーをドキュメント ID にする★（例: approved:<uid>）。create() は同じ ID があると失敗するので、
 *   承認を取り消して再承認しても、2通目は作られない＝送られない。
 * ★X-Line-Retry-Key に retryKey（作成時の UUID）を付ける★ 再送しても、LINE 側で重複が弾かれる
 *   （すでに受け付けた要求は 409。送れたものとして扱う）。
 * ★lineOutbox はクライアントから読み書きできない★ Rules に書かない（既定の拒否。Rules テストに DENY がある）。
 *   書くのはサーバーだけ。ゲストの画面から通知を送らせる API は作らない（送るのはサーバー側の出来事か、管理者の操作だけ）。
 * ★Firestore に LINE の応答本文・userId・トークンを書かない★ 残すのはエラーの種類（lastErrorCode）だけ。
 * ★文面に個人情報を入れない★ 文面は src/config/line-messages.ts（ボタンは無い）。
 *   例外は管理者あての承認待ち（pendingApproval）のカードの本文だけ：登録したゲストの本名を入れる（altText には入れない）。
 *   ★本名は Firestore（アウトボックス）に書かない★ 送ると決まってから guestPrivate を読んで差し込む（guestRealName）。
 *   ★dryRun のログでは本名を伏せる★（NAME_MASK。ログに本名を出さない。CLAUDE.md ルール 3）
 * ★送るかどうかは config/runtime の lineNotify で決める★（既定 off）。トークン（LINE_CHANNEL_ACCESS_TOKEN）が
 *   無い環境（Preview・開発）は、自動的に off として扱う（エラーにしない）。
 */

export type OutboxStatus = "pending" | "sent" | "failed" | "skipped";

/** 送らなかった理由（status: skipped のとき） */
export type SkipReason = "off" | "noToken" | "dryRun" | "notAdmin" | "notLine" | "quota";

/**
 * 宛先。★今回は本人（uid）だけを実装する★
 * tag（タグを持つ全員）・query（条件。例: 開始時刻に未到着の人）は将来の拡張のために型だけ用意している。
 */
export type NotifyTarget = { type: "uid"; uid: string } | { type: "tag"; tag: string } | { type: "query"; name: string };

export type OutboxDoc = {
  uid: string;
  kind: LineNotifyKind;
  /** 差し込みの値。★個人情報を入れない★（pendingApproval の count＝承認待ちの人数だけ） */
  params: Record<string, string>;
  /**
   * 何についての通知か（pendingApproval は登録したゲストの uid）。重複防止のキーの末尾と同じ値。
   * ★本名は入れない★ 本名は送る直前に、この uid の guestPrivate から読む。
   */
  subject?: string;
  status: OutboxStatus;
  attempts: number;
  /** エラーの種類だけ（例: http_400・timeout）。本文や userId は入れない */
  lastErrorCode: string | null;
  skipReason?: SkipReason;
  retryKey: string;
  createdAt: FieldValue;
  sentAt: FieldValue | null;
  expiresAt: Timestamp;
};

const COLLECTION = "lineOutbox";

/**
 * 重複防止のキー（= ドキュメント ID）。uid の ":" はそのまま使える（Firestore の ID に使えない文字は "/" だけ）。
 * ★テスト送信（test）だけは毎回ちがうキーにする★ 何度でも送れるようにするため（宛先は押した管理者本人だけ）。
 *   承認（approved）は uid だけのキーのまま＝二度送らない。
 * ★subject … 何についての通知か★（pendingApproval は登録したゲストの uid）。宛先の uid と組にして、
 *   同じゲストについて同じ管理者へ二度送らない。
 */
export function outboxKey(kind: LineNotifyKind, uid: string, subject?: string): string {
  if (kind === "test") return `${kind}:${uid}:${randomUUID()}`;
  return subject ? `${kind}:${uid}:${subject}` : `${kind}:${uid}`;
}

/**
 * アウトボックスに1件作る。★同じキーがあれば作らない★（false を返す。二重に送らない）。
 * 送るのは deliverOutbox（呼び出し側が after() で呼ぶ）。
 */
export async function enqueueNotification(
  target: NotifyTarget,
  kind: LineNotifyKind,
  params: Record<string, string> = {},
  subject?: string,
): Promise<string | null> {
  if (target.type !== "uid") throw new Error("[line-notify] 宛先はいまは本人（uid）だけです");
  const key = outboxKey(kind, target.uid, subject);
  const doc: OutboxDoc = {
    uid: target.uid,
    kind,
    params,
    status: "pending",
    attempts: 0,
    lastErrorCode: null,
    retryKey: randomUUID(),
    createdAt: FieldValue.serverTimestamp(),
    sentAt: null,
    expiresAt: Timestamp.fromMillis(Date.now() + LINE_OUTBOX_RETENTION_DAYS * 86_400_000),
    ...(subject ? { subject } : {}),
  };
  try {
    await admin().db.collection(COLLECTION).doc(key).create(doc);
    return key;
  } catch (e) {
    // 6 = ALREADY_EXISTS（すでに作った＝送ったか、送ろうとした）
    if ((e as { code?: unknown }).code === 6) return null;
    throw e;
  }
}

/**
 * 送るかどうか。トークンが無ければ、config/runtime の値にかかわらず off。
 * ★エミュレーターでは送らない★（Issue #83 の external と同じ考え。.env.local に本物のトークンがあっても、
 *   テストの承認で本物の LINE に届かないようにする）
 */
async function effectiveMode(): Promise<{ mode: LineNotifyMode; token: string | null }> {
  const token = usingEmulator ? null : process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim() || null;
  if (!token) return { mode: "off", token: null };
  return { mode: (await runtimeConfig()).lineNotify, token };
}

/**
 * dryRun のログに出す、本名の代わりの文字。★ログに本名を出さない★（CLAUDE.md ルール 3）
 * ★本物の送信には使わない★（送るときは guestRealName で読んだ名前か null で作り直す）
 */
const NAME_MASK = "〈本名〉";

/**
 * 文面を作る。name … 登録したゲストの本名（pendingApproval のカードの本文だけに使う）か、伏せ字か、null（名前なしの文）。
 */
function messagesFor(kind: LineNotifyKind, params: Record<string, string>, name: string | null): unknown[] | null {
  switch (kind) {
    case "approved":
      return [approvedFlexMessage()];
    case "test":
      return [testFlexMessage()];
    case "pendingApproval": {
      // ★人数は数字だけ★（形が違えば送らない）
      const count = params.count ?? "";
      return /^\d{1,4}$/.test(count) ? [pendingApprovalFlexMessage(count, name)] : null;
    }
  }
}

/**
 * 通知に入れる、ゲストの本名（guestPrivate.realName。無ければ姓・名をつなぐ）。読めない・空なら null（名前なしの文で送る）。
 * ★読むのは名前の項目だけ★（fieldMask。アレルギーなどはメモリにも載せない）
 * ★ログ・Firestore・Sentry に名前を出さない★ 失敗したときのログにも名前は入らない。
 */
async function guestRealName(uid: string): Promise<string | null> {
  try {
    const { db } = admin();
    const [snap] = await db.getAll(db.collection("guestPrivate").doc(uid), { fieldMask: ["realName", "lastName", "firstName"] });
    if (!snap?.exists) return null;
    const last = snap.get("lastName");
    const first = snap.get("firstName");
    return (
      notifyGuestName(snap.get("realName")) ??
      notifyGuestName(`${typeof last === "string" ? last : ""} ${typeof first === "string" ? first : ""}`)
    );
  } catch (e) {
    console.error("[line-notify] 登録したゲストの名前を読めませんでした（名前なしで送ります）", e);
    return null;
  }
}

async function lineFetch(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${LINE_API_BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(LINE_API_TIMEOUT_MS),
    redirect: "error",
    cache: "no-store",
  });
}

/**
 * 今月の通数の残り。上限なしなら Infinity。★読めなければ null★（送らない側に倒す）。
 * GET /v2/bot/message/quota と /v2/bot/message/quota/consumption。
 */
async function remainingQuota(token: string): Promise<number | null> {
  try {
    const [q, c] = await Promise.all([lineFetch(token, "/v2/bot/message/quota"), lineFetch(token, "/v2/bot/message/quota/consumption")]);
    if (!q.ok || !c.ok) {
      console.error(`[line-notify] 通数の残りを読めませんでした（quota: ${q.status}、consumption: ${c.status}）`);
      return null;
    }
    const quota = (await q.json()) as { type?: unknown; value?: unknown };
    const used = (await c.json()) as { totalUsage?: unknown };
    if (quota.type === "none") return Infinity;
    if (typeof quota.value !== "number" || typeof used.totalUsage !== "number") return null;
    return quota.value - used.totalUsage;
  } catch (e) {
    console.error("[line-notify] 通数の残りを読めませんでした", e);
    return null;
  }
}

async function isAdminUid(uid: string): Promise<boolean> {
  try {
    return (await admin().auth.getUser(uid)).customClaims?.admin === true;
  } catch {
    return false;
  }
}

/** エラーの種類（Firestore と Sentry に残す。応答本文は残さない） */
function errorCode(e: unknown): string {
  const name = (e as { name?: unknown })?.name;
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  return "network";
}

export type DeliverResult = OutboxStatus | "missing" | "notPending";

/**
 * アウトボックスの1件を送る。★status が pending のものだけ★（送れた・送らなかったものに触らない）。
 * 失敗したら status: failed・attempts を増やす。自動の再送はしない（ops.mjs notify retry → 管理画面の再送）。
 * actorUid … 監査ログに残す実行者（承認した管理者・再送した管理者）
 */
export async function deliverOutbox(key: string, actorUid: string | null, actorRole: ActorRole = "admin"): Promise<DeliverResult> {
  const { db } = admin();
  const ref = db.collection(COLLECTION).doc(key);
  const snap = await ref.get();
  if (!snap.exists) return "missing";
  const doc = snap.data() as Omit<OutboxDoc, "createdAt" | "sentAt">;
  if (doc.status !== "pending") return "notPending";

  const skip = async (reason: SkipReason) => {
    await ref.update({ status: "skipped", skipReason: reason });
    return "skipped" as const;
  };

  const { mode, token } = await effectiveMode();
  if (!token) return skip("noToken");
  if (mode === "off") return skip("off");

  const params = doc.params ?? {};
  // 本名を差し込む通知か（承認待ちで、登録したゲストの uid があるもの。この変更より前に作った記録には無い＝名前なしの文）
  const subjectUid = doc.kind === "pendingApproval" && typeof doc.subject === "string" && doc.subject ? doc.subject : null;
  const badParams = async () => {
    console.error(`[line-notify] 差し込みの値の形が違うため、文面を作れません（kind=${doc.kind}）`);
    await ref.update({ status: "failed", attempts: FieldValue.increment(1), lastErrorCode: "badParams" });
    return "failed" as const;
  };
  // ★ここでは本名を読まない★ 形の確認と dryRun のログは伏せ字（NAME_MASK）で作る
  const preview = messagesFor(doc.kind, params, subjectUid ? NAME_MASK : null);
  if (!preview) return badParams();
  if (mode === "dryRun") {
    // ★送る内容だけをログに出す★ userId・uid・本名は出さない（種類と文面のテンプレートだけ。本名は〈本名〉）
    console.log(`[line-notify] dryRun: kind=${doc.kind} messages=${JSON.stringify(preview)}`);
    return skip("dryRun");
  }
  if (mode === "adminsOnly" && !(await isAdminUid(doc.uid))) return skip("notAdmin");
  if (!doc.uid.startsWith("line:")) return skip("notLine");

  // ★承認待ち（管理者向け）は早めに止める★（ゲストへの通知を優先。config/line-notify.ts の LINE_ADMIN_QUOTA_MIN_REMAINING）
  const minRemaining = doc.kind === "pendingApproval" ? LINE_ADMIN_QUOTA_MIN_REMAINING : LINE_QUOTA_MIN_REMAINING;
  const remaining = await remainingQuota(token);
  if (remaining === null || remaining < minRemaining) {
    console.error(
      remaining === null
        ? "[line-notify] 通数の残りが分からないため、送りませんでした"
        : `[line-notify] 今月の通数の残りが ${remaining} 通（閾値 ${minRemaining}）のため、送りませんでした（kind=${doc.kind}）`,
    );
    return skip("quota");
  }

  // ★本名は、送ると決まってから読む★（伏せ字の preview を送らない。読めなければ名前なしの文）
  const messages = subjectUid ? messagesFor(doc.kind, params, await guestRealName(subjectUid)) : preview;
  if (!messages) return badParams();

  // ★送信の操作を監査ログに残す★ 残すのは種類のキー名だけ（値・userId・本名は残さない）
  const requestId = `notify-${randomUUID()}`;
  const route = "line.notify.push";
  const started = Date.now();
  await auditBegin({
    requestId,
    route,
    method: "SERVER",
    action: "notify.send",
    actorUid,
    actorRole,
    targetId: doc.uid,
    fields: ["kind"],
    ipHash: null,
    userAgent: "line-notify-server",
  });

  let status: number | null = null;
  let code: string | null = null;
  try {
    const res = await lineFetch(token, "/v2/bot/message/push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Line-Retry-Key": doc.retryKey },
      body: JSON.stringify({ to: doc.uid.slice("line:".length), messages }),
    });
    status = res.status;
    // 409 … 同じ retryKey の要求をすでに受け付けている（前回は送れていた）
    if (!res.ok && res.status !== 409) code = `http_${res.status}`;
  } catch (e) {
    code = errorCode(e);
  }

  if (code === null) {
    await ref.update({ status: "sent", attempts: FieldValue.increment(1), lastErrorCode: null, sentAt: FieldValue.serverTimestamp() });
  } else {
    console.error(`[line-notify] 送れませんでした（${code}）`);
    await ref.update({ status: "failed", attempts: FieldValue.increment(1), lastErrorCode: code });
  }
  await auditEnd(requestId, route, status ?? 599, Date.now() - started).catch((e: unknown) => console.error("[line-notify] 監査ログの終了を書けませんでした", e));
  return code === null ? "sent" : "failed";
}

/** 送信待ち（pending）を、古い順に関係なく limit 件まで送る（管理画面の再送。/api/admin/notify/retry） */
export async function deliverPending(limit: number, actorUid: string): Promise<Record<DeliverResult, number>> {
  const snap = await admin().db.collection(COLLECTION).where("status", "==", "pending").limit(limit).get();
  const counts: Record<DeliverResult, number> = { pending: 0, sent: 0, failed: 0, skipped: 0, missing: 0, notPending: 0 };
  for (const d of snap.docs) counts[await deliverOutbox(d.id, actorUid)] += 1;
  return counts;
}

/**
 * 送ったあとの結果（テスト送信の画面に出す。/api/admin/notify/test）。
 * ★返すのは状態・送らなかった理由・エラーの種類だけ★（LINE の応答本文や userId は、そもそも残していない）
 */
export async function outboxOutcome(key: string): Promise<{ status: OutboxStatus | null; skipReason: SkipReason | null; lastErrorCode: string | null }> {
  const snap = await admin().db.collection(COLLECTION).doc(key).get();
  if (!snap.exists) return { status: null, skipReason: null, lastErrorCode: null };
  const d = snap.data() as Partial<OutboxDoc>;
  return { status: d.status ?? null, skipReason: d.skipReason ?? null, lastErrorCode: d.lastErrorCode ?? null };
}

/**
 * LINE でログインしている管理者（新郎新婦）の uid。★Custom Claims の admin が true の人だけ★
 * 人数が少ない（ゲスト約100名）ので、Auth のユーザーを全部たどって確かめる（1回の登録につき数回の呼び出し）。
 */
async function adminLineUids(): Promise<string[]> {
  const uids: string[] = [];
  let pageToken: string | undefined;
  do {
    const page = await admin().auth.listUsers(1000, pageToken);
    for (const u of page.users) if (u.customClaims?.admin === true && u.uid.startsWith("line:") && !u.disabled) uids.push(u.uid);
    pageToken = page.pageToken;
  } while (pageToken);
  return uids;
}

/**
 * 承認待ち（登録済み・未承認）の人数。★数を数えるだけ（集計クエリ）★
 * 複合インデックスが無くても等号どうしは単一フィールドのインデックスで数えられる想定。万一断られたら、
 * isApproved だけで絞って isRegistered を手元で数える（ゲスト約100名なので読み取りは小さい）。
 */
async function pendingCount(): Promise<number> {
  const guests = admin().db.collection("guests");
  try {
    return (await guests.where("isRegistered", "==", true).where("isApproved", "==", false).count().get()).data().count;
  } catch (e) {
    console.error("[line-notify] 承認待ちの人数を集計クエリで数えられませんでした（読み取りで数えます）", e);
    const snap = await guests.where("isApproved", "==", false).select("isRegistered").get();
    return snap.docs.filter((d) => d.get("isRegistered") === true).length;
  }
}

/**
 * ゲストが初めて登録したとき、管理者（新郎新婦）全員に「承認待ちのゲストがいます（◯ 人）」を送る。
 * ★登録したゲストごと・管理者ごとに1回だけ★（キーは pendingApproval:<管理者の uid>:<ゲストの uid>）。
 * ★アウトボックスに残すのは承認待ちの人数と、登録したゲストの uid（subject）だけ★ 本名は書かない。
 *   カードの本文に入れる本名は、送る直前に deliverOutbox が読む（altText には入れない）。
 * 呼び出し側は after() で呼ぶ（ゲストの登録の応答を待たせない）。失敗しても登録は成功のまま。
 */
export async function notifyPendingApproval(guestUid: string): Promise<void> {
  const [admins, pending] = await Promise.all([adminLineUids(), pendingCount()]);
  const count = String(Math.min(pending, 9999));
  for (const adminUid of admins) {
    if (adminUid === guestUid) continue;
    const key = await enqueueNotification({ type: "uid", uid: adminUid }, "pendingApproval", { count }, guestUid);
    if (key) await deliverOutbox(key, guestUid, "user");
  }
}
