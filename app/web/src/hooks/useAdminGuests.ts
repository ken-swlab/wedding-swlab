"use client";

import { useEffect, useMemo, useState } from "react";
import {
  collection, limit, onSnapshot, query, type FirestoreError,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import type {
  Attendance, Ceremony, GuestAdmin, GuestPrivate, GuestPublic, GuestRow, PaymentStatus,
} from "@/types/admin";
import { isDrinkLevel } from "@/config/drink";
import { FAMILY_ATTENDANCE_ALL, type FamilyAttendance } from "@/types/admin";

// ★以前の選択肢（会食のみ・挙式のみ）も読む★（Issue #262。管理画面で「出席（旧：会食のみ）」と出して見落とさない）
const FAMILY_ATTENDANCE_VALUES = new Set<unknown>(FAMILY_ATTENDANCE_ALL.map((o) => o.value));

/**
 * 3つのコレクションをそれぞれ読む上限。★届いたら画面に警告を出す（truncated）★（Issue #203）
 *   uid で突き合わせているので、どれか1つだけ取りこぼすと、名前が空・停止扱いなどの行ができる。
 *   guests には統合済み・アーカイブ済みの行も残るので、ゲストの人数より先に上限へ届く。
 */
export const ADMIN_GUESTS_LIMIT = 500;
const PAGE = ADMIN_GUESTS_LIMIT;

/**
 * guests / guestPrivate / guestAdmin の3つを購読して uid で結合する。
 * ★orderBy は使わない★ 対象フィールドを持たないドキュメントが
 * クエリ結果から丸ごと除外されるため、並べ替えは JS 側で行う。
 *
 * ★氏名は guestPrivate から来る★
 *   guests は全ゲストが読めるので、displayName / realName / kana /
 *   lineDisplayName は guestPrivate へ移した。GuestRow の形は
 *   変わっていないので、画面側のコードはそのまま動く。
 */
export function useAdminGuests(enabled: boolean) {
  const [pub, setPub] = useState<Record<string, GuestPublic>>({});
  const [priv, setPriv] = useState<Record<string, GuestPrivate>>({});
  const [adm, setAdm] = useState<Record<string, GuestAdmin>>({});
  const [error, setError] = useState<FirestoreError | null>(null);
  const [ready, setReady] = useState({ pub: false, priv: false, adm: false });
  /** 上限まで届いたコレクションがあるか（取りこぼしているかもしれない） */
  const [full, setFull] = useState({ pub: false, priv: false, adm: false });

  useEffect(() => {
    if (!enabled) return;
    return onSnapshot(query(collection(db, "guests"), limit(PAGE)), (snap) => {
      const next: Record<string, GuestPublic> = {};
      for (const d of snap.docs) {
        const v = d.data();
        next[d.id] = {
          uid: d.id,
          nickname: v.nickname ?? "",
          photoURL: v.photoURL,
          tags: Array.isArray(v.tags) ? [...v.tags].sort() : [],
          isApproved: v.isApproved === true,
          isRegistered: v.isRegistered === true,
          invitationStatus: v.invitationStatus ?? "unsent",
          isPreRegistered: v.isPreRegistered === true || d.id.startsWith("pre_"),
          mergedInto: v.mergedInto ?? "",
          isArchived: v.isArchived === true,
        };
      }
      setPub(next);
      setFull((s) => ({ ...s, pub: snap.size >= PAGE }));
      setReady((s) => ({ ...s, pub: true }));
    }, setError);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    return onSnapshot(query(collection(db, "guestPrivate"), limit(PAGE)), (snap) => {
      const next: Record<string, GuestPrivate> = {};
      for (const d of snap.docs) {
        const v = d.data();
        next[d.id] = {
          uid: d.id,
          invitationKind: v.invitationKind === "family" ? "family" : "friend",
          attendance: (v.attendance ?? "unanswered") as Attendance,
          familyAttendance: FAMILY_ATTENDANCE_VALUES.has(v.familyAttendance) ? (v.familyAttendance as FamilyAttendance) : null,
          stayPrevNight: typeof v.stayPrevNight === "boolean" ? v.stayPrevNight : null,
          ceremony: (v.ceremony ?? "") as Ceremony | "",
          drinkLevel: isDrinkLevel(v.drinkLevel) ? v.drinkLevel : null,
          carFare: typeof v.carFare === "boolean" ? v.carFare : null,
          hasAllergy: typeof v.hasAllergy === "boolean" ? v.hasAllergy : null,
          allergy: v.allergy ?? "",
          note: v.note ?? "",
          paymentStatus: (v.paymentStatus ?? "none") as PaymentStatus,
          submittedAt: v.submittedAt ?? null,
          // 未設定は有効。明示的に false のときだけ停止扱い
          isActive: v.isActive !== false,
          bannedReason: v.bannedReason ?? "",
          displayName: v.displayName ?? "",
          realName: v.realName ?? "",
          kana: v.kana ?? "",
          lastName: v.lastName ?? "",
          firstName: v.firstName ?? "",
          lastKana: v.lastKana ?? "",
          firstKana: v.firstKana ?? "",
          lineDisplayName: v.lineDisplayName ?? "",
        };
      }
      setPriv(next);
      setFull((s) => ({ ...s, priv: snap.size >= PAGE }));
      setReady((s) => ({ ...s, priv: true }));
    }, setError);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    return onSnapshot(query(collection(db, "guestAdmin"), limit(PAGE)), (snap) => {
      const next: Record<string, GuestAdmin> = {};
      for (const d of snap.docs) {
        const v = d.data();
        next[d.id] = {
          uid: d.id,
          lineUserId: v.lineUserId ?? "",
          inviteCode: v.inviteCode ?? "",
          inviteLabel: v.inviteLabel ?? "",
          isAnonymous: v.isAnonymous === true,
          aiMemo: v.aiMemo ?? "",
          // 呼び名は guestAdmin に置いている（/guests は全ゲストが読めるため）
          callNameGroom: v.callNameGroom ?? "",
          callNameBride: v.callNameBride ?? "",
          firstLoginAt: v.firstLoginAt ?? null,
          referencePhotoUrl: v.referencePhotoUrl ?? "",
          referencePhotoPath: v.referencePhotoPath ?? "",
          passcodeBlocked: v.passcodeAttempts?.permanent === true,
          // 裏のタグ（管理者だけ。config/back-tags.ts）
          backTags: Array.isArray(v.backTags) ? v.backTags.filter((t: unknown): t is string => typeof t === "string").sort() : [],
          answerChange:
            v.answerChangeUnread === true
              ? {
                  fields: Array.isArray(v.answerChangeFields) ? v.answerChangeFields : [],
                  at: v.answerChangedAt ?? null,
                  attendanceBefore: v.attendanceBefore ?? null,
                }
              : null,
        };
      }
      setAdm(next);
      setFull((s) => ({ ...s, adm: snap.size >= PAGE }));
      setReady((s) => ({ ...s, adm: true }));
    }, setError);
  }, [enabled]);

  const rows = useMemo<GuestRow[]>(
    () =>
      Object.values(pub)
        .filter((p) => !p.isArchived && !p.mergedInto)
        .map((p) => {
          const v = priv[p.uid];
          const a = adm[p.uid];
          return {
            ...p,
            invitationKind: v?.invitationKind ?? "friend",
            attendance: v?.attendance ?? "unanswered",
            familyAttendance: v?.familyAttendance ?? null,
            stayPrevNight: v?.stayPrevNight ?? null,
            ceremony: v?.ceremony ?? "",
            drinkLevel: v?.drinkLevel ?? null,
            carFare: v?.carFare ?? null,
            hasAllergy: v?.hasAllergy ?? null,
            allergy: v?.allergy ?? "",
            note: v?.note ?? "",
            paymentStatus: v?.paymentStatus ?? "none",
            submittedAt: v?.submittedAt ?? null,
            /**
             * ★既定は「有効」★
             *   guestPrivate を持たないゲスト（仮登録 pre_xxx、および
             *   ログインしただけで未登録のユーザー）は v が undefined になる。
             *   ここで ?? false や素の v?.isActive にすると undefined が
             *   falsy 判定され、全員がアクセス停止扱いになる。
             *   明示的に false のときだけ停止とする。
             */
            isActive: v?.isActive !== false,
            bannedReason: v?.bannedReason ?? "",
            // ★氏名は guestPrivate 側にしか無い★
            displayName: v?.displayName ?? "",
            realName: v?.realName ?? "",
            kana: v?.kana ?? "",
            lastName: v?.lastName ?? "",
            firstName: v?.firstName ?? "",
            lastKana: v?.lastKana ?? "",
            firstKana: v?.firstKana ?? "",
            lineDisplayName: v?.lineDisplayName ?? "",
            lineUserId: a?.lineUserId ?? "",
            inviteCode: a?.inviteCode ?? "",
            inviteLabel: a?.inviteLabel ?? "",
            isAnonymous: a?.isAnonymous ?? false,
            aiMemo: a?.aiMemo ?? "",
            callNameGroom: a?.callNameGroom ?? "",
            callNameBride: a?.callNameBride ?? "",
            firstLoginAt: a?.firstLoginAt ?? null,
            referencePhotoUrl: a?.referencePhotoUrl ?? "",
            referencePhotoPath: a?.referencePhotoPath ?? "",
            passcodeBlocked: a?.passcodeBlocked ?? false,
            backTags: a?.backTags ?? [],
            answerChange: a?.answerChange ?? null,
          };
        }),
    [pub, priv, adm],
  );

  /**
   * 名簿（仮ゲスト）と紐付け済みの本人の uid（Issue #203）。統合すると仮ゲストの行に mergedInto が付く。
   * rows からは統合済みの行を外しているので、ここで別に集める
   */
  const linkedUids = useMemo(() => {
    const s = new Set<string>();
    for (const p of Object.values(pub)) if (p.mergedInto) s.add(p.mergedInto);
    return s;
  }, [pub]);

  return {
    rows,
    linkedUids,
    truncated: full.pub || full.priv || full.adm,
    loading: enabled && !(ready.pub && ready.priv && ready.adm),
    error,
  };
}
