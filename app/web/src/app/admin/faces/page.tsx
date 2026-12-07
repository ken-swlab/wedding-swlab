"use client";
import { ApiError, getJson, postJson } from "@/lib/api-client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGuestSession } from "@/hooks/useGuestSession";
import { useAdminGuests } from "@/hooks/useAdminGuests";
import { useUnmatchedFaces } from "@/hooks/useUnmatchedFaces";
import { useFacePeople } from "@/hooks/useFacePeople";
import { MatchedFacesPanel } from "@/components/admin/MatchedFacesPanel";
import { FaceContext, FaceThumbnail } from "@/components/admin/FaceThumbnail";
import { FaceMetricsList } from "@/components/admin/FaceMetricsList";
import { compareGuests } from "@/lib/roster";
import { adminName, adminSubName } from "@/lib/names";
// from "@/lib/roster";
import { IGNORED, type FaceDoc } from "@/types/faces";
import type { GuestRow } from "@/types/admin";
import { rehost } from "@/lib/media-url";
import { postPath } from "@/config/guestbook";
import { FACE_RATE_LIMIT_WAIT_MS, FACE_UNMATCHED_PAGE } from "@/config/faces";

type RetryTotals = { scanned: number; matched: number; noMatch: number; ignored: number; unreadable: number; restored: number };
type ScanTotals = { read: number; processed: number; failed: number };
type MeasureTotals = { read: number; posts: number; images: number; updated: number; held: number; failed: number };
type Job =
  | { kind: "retry"; running: boolean; cancelled?: boolean; totals: RetryTotals; error?: string; note?: string }
  | { kind: "scan"; running: boolean; cancelled?: boolean; totals: ScanTotals; error?: string }
  | { kind: "measure"; running: boolean; cancelled?: boolean; totals: MeasureTotals; error?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * cursor が null になるまで、1本ずつ呼び続ける（Issue #320）。
 * ★同時に1本だけ★ 1本が終わってから次を呼ぶ（Rekognition と関数の負荷を一定に保つ）。429 は待ってから続ける。
 */
async function runPaged<T extends { cursor?: string | null }>(
  call: (cursor: string | null) => Promise<T>,
  onPage: (r: T) => void,
  cancelled: () => boolean,
): Promise<void> {
  let cursor: string | null = null;
  for (;;) {
    if (cancelled()) return;
    let r: T;
    try {
      r = await call(cursor);
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) { await sleep(FACE_RATE_LIMIT_WAIT_MS); continue; }
      throw e;
    }
    onPage(r);
    const next = r.cursor ?? null;
    if (!next || next === cursor) return;
    cursor = next;
  }
}

function jobText(job: Job): string {
  if (job.kind === "retry") {
    const t = job.totals;
    const head = job.running ? `再判定中… ${t.scanned} 件` : `再判定 ${t.scanned} 件`;
    return `${head}（紐付いた ${t.matched}・該当なし ${t.noMatch}・無視から戻した ${t.restored}・自動で無視 ${t.ignored}・画像を読めない ${t.unreadable}）`;
  }
  if (job.kind === "measure") {
    const t = job.totals;
    const head = job.running ? `写りを測り直し中… ${t.read} 投稿を確認` : `写りの測り直し ${t.read} 投稿を確認`;
    return `${head}（測った写真 ${t.images}・値を書いた顔 ${t.updated}・保留で記録 ${t.held}${t.failed ? `・失敗 ${t.failed}` : ""}）`;
  }
  const t = job.totals;
  const head = job.running ? `再スキャン中… ${t.read} 投稿を確認` : `再スキャン ${t.read} 投稿を確認`;
  return `${head}（検出した投稿 ${t.processed}${t.failed ? `・失敗 ${t.failed}` : ""}）`;
}

async function post(path: string, body: unknown) {
  return postJson(path, body);
}

export default function AdminFacesPage() {
  const { user, isAdmin, loading: authLoading } = useGuestSession();
  const { rows } = useAdminGuests(isAdmin);
  const { faces, loading, error } = useUnmatchedFaces(isAdmin);
  const [tab, setTab] = useState<"unmatched" | "matched">("unmatched");
  const people = useFacePeople(isAdmin);
  const reloadPeople = people.reload;

  const [picking, setPicking] = useState<FaceDoc | null>(null);
  const [q, setQ] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const nameOf = (r: GuestRow) => adminName(r);

  const guests = useMemo(
    () =>
      rows
        .filter((r) => r.attendance !== "declined" && r.familyAttendance !== "declined" && r.invitationStatus !== "declined").sort(compareGuests),
    [rows],
  );

  const listed = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return guests;
    return guests.filter((r) =>
      `${r.nickname} ${r.displayName}`.toLowerCase().includes(needle),
    );
  }, [guests, q]);

  const advance = useCallback(
    (done: FaceDoc) => {
      const i = faces.findIndex((f) => f.id === done.id);
      setPicking(faces[i + 1] ?? null);
    },
    [faces],
  );

  const match = useCallback(
    async (face: FaceDoc, guestUid: string, label: string) => {
      try {
        await post("/api/admin/faces/match", { faceId: face.id, guestUid });
        setToast(label);
        advance(face);
      } catch (e) {
        setToast(e instanceof Error ? e.message : "失敗しました");
      }
    },
    [advance],
  );

  const unmatch = useCallback(async (face: FaceDoc) => {
    try {
      await post("/api/admin/faces/match", { faceId: face.id, guestUid: null });
      setToast("紐付けを解除しました");
    } catch (e) { setToast(e instanceof Error ? e.message : "失敗しました"); }
  }, []);

  const [total, setTotal] = useState<number | null>(null);
  const loadTotal = useCallback(() => {
    getJson<{ unmatched?: number }>("/api/admin/faces/stats")
      .then((r) => setTotal(typeof r.unmatched === "number" ? r.unmatched : null))
      .catch(() => { /* 件数が読めなくても、一覧の件数で動く */ });
  }, []);
  useEffect(() => { if (isAdmin) loadTotal(); }, [isAdmin, loadTotal]);

  const [job, setJob] = useState<Job | null>(null);
  const cancelRef = useRef(false);
  const running = job?.running === true;

  const retry = useCallback(async () => {
    cancelRef.current = false;
    const totals: RetryTotals = { scanned: 0, matched: 0, noMatch: 0, ignored: 0, unreadable: 0, restored: 0 };
    let note: string | undefined;
    setJob({ kind: "retry", running: true, totals: { ...totals } });
    try {
      // ★未処理の照合が先、自動で無視した顔の見直しがあと★（Issue #343）
      //   見直しで未処理に戻した顔は、その場で照合する。順番を逆にすると、戻した顔を未処理の照合でもう一度照合してしまう。
      for (const phase of ["unmatched", "ignored"] as const) {
        await runPaged(
          (cursor) => post("/api/admin/faces/retry", { cursor, phase }) as Promise<Partial<RetryTotals> & { cursor?: string | null; message?: string }>,
          (r) => {
            for (const k of Object.keys(totals) as (keyof RetryTotals)[]) totals[k] += Number(r[k] ?? 0);
            if (r.message) note = String(r.message);
            setJob({ kind: "retry", running: true, totals: { ...totals }, note });
          },
          () => cancelRef.current,
        );
        if (cancelRef.current) break;
      }
      setJob({ kind: "retry", running: false, cancelled: cancelRef.current, totals: { ...totals }, note });
    } catch (e) {
      setJob({ kind: "retry", running: false, totals: { ...totals }, note, error: e instanceof Error ? e.message : "失敗しました" });
    } finally {
      loadTotal();
      reloadPeople();
    }
  }, [loadTotal, reloadPeople]);

  const rescan = useCallback(async () => {
    cancelRef.current = false;
    const totals: ScanTotals = { read: 0, processed: 0, failed: 0 };
    setJob({ kind: "scan", running: true, totals: { ...totals } });
    try {
      await runPaged(
        (cursor) => post("/api/faces/detect", { scan: true, cursor }) as Promise<Partial<ScanTotals> & { cursor?: string | null }>,
        (r) => {
          for (const k of Object.keys(totals) as (keyof ScanTotals)[]) totals[k] += Number(r[k] ?? 0);
          setJob({ kind: "scan", running: true, totals: { ...totals } });
        },
        () => cancelRef.current,
      );
      setJob({ kind: "scan", running: false, cancelled: cancelRef.current, totals: { ...totals } });
    } catch (e) {
      setJob({ kind: "scan", running: false, totals: { ...totals }, error: e instanceof Error ? e.message : "失敗しました" });
    } finally {
      loadTotal();
    }
  }, [loadTotal]);

  /** 顔ごとの写りの値を測り直す（Issue #342）。基準は変えない。終わったら処理済みの一覧も読み直す（保留の顔が増える） */
  const measure = useCallback(async () => {
    cancelRef.current = false;
    const totals: MeasureTotals = { read: 0, posts: 0, images: 0, updated: 0, held: 0, failed: 0 };
    setJob({ kind: "measure", running: true, totals: { ...totals } });
    try {
      await runPaged(
        (cursor) => post("/api/admin/faces/measure", { cursor }) as Promise<Partial<MeasureTotals> & { cursor?: string | null }>,
        (r) => {
          for (const k of Object.keys(totals) as (keyof MeasureTotals)[]) totals[k] += Number(r[k] ?? 0);
          setJob({ kind: "measure", running: true, totals: { ...totals } });
        },
        () => cancelRef.current,
      );
      setJob({ kind: "measure", running: false, cancelled: cancelRef.current, totals: { ...totals } });
    } catch (e) {
      setJob({ kind: "measure", running: false, totals: { ...totals }, error: e instanceof Error ? e.message : "失敗しました" });
    } finally {
      reloadPeople();
    }
  }, [reloadPeople]);

  // 画面を離れたら止める
  useEffect(() => () => { cancelRef.current = true; }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicking(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picking]);

  if (authLoading) {
    return <main className="min-h-screen bg-stone-50 p-8"><div className="h-32 animate-pulse rounded-2xl bg-stone-200/60" /></main>;
  }
  if (!user || !isAdmin) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-stone-50 p-8">
        <p className="text-sm text-stone-600">管理者専用ページです</p>
      </main>
    );
  }

  return (
    <main className="selectable min-h-screen bg-stone-50">
      <div className="mx-auto max-w-6xl px-4 py-8">
        <header className="mb-5">
          <Link href="/admin" className="text-xs text-stone-400 hover:text-stone-700">
            ← ゲスト管理に戻る
          </Link>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-serif text-xl text-stone-900">顔の名寄せ</h1>
              <p className="mt-1 text-sm text-stone-500">
                投稿写真から自動検出した顔です。誰の顔かを選ぶと、その投稿に紐付きます。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm tabular-nums text-stone-500">
                未処理 <span className="font-serif text-lg font-semibold text-stone-900">{(total ?? faces.length).toLocaleString("ja-JP")}</span>
                {total !== null && total > faces.length && faces.length >= FACE_UNMATCHED_PAGE && (
                  <span className="ml-1 text-xs">（表示は新しい {FACE_UNMATCHED_PAGE} 件）</span>
                )}
              </span>
              <button type="button" onClick={() => void retry()} disabled={running} title="学習が進んだAIで、未処理の顔を最後までもう一度照合し、自動で無視した顔を今の基準で見直します" className="min-h-11 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-sm text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">{running && job?.kind === "retry" ? "再判定中…" : "賢くなったAIで再判定"}</button>
              <button
                type="button"
                onClick={() => void rescan()}
                disabled={running}
                title="全部の投稿を見て、まだ顔を検出していない写真を検出します"
                className="min-h-11 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-100 disabled:opacity-50"
              >
                {running && job?.kind === "scan" ? "実行中…" : "未検出を再スキャン"}
              </button>
              <button
                type="button"
                onClick={() => void measure()}
                disabled={running}
                title="全部の写真の顔を測り直し、シャープさ・向き・大きさを記録します（基準は変えません）"
                className="min-h-11 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-100 disabled:opacity-50"
              >
                {running && job?.kind === "measure" ? "測定中…" : "顔の写りを測り直す"}
              </button>
            </div>
          </div>
          {job && (
            <div role="status" className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-600">
              <span className="tabular-nums">{jobText(job)}</span>
              {job.running ? (
                <button type="button" onClick={() => { cancelRef.current = true; }} className="min-h-11 rounded-lg border border-stone-200 px-3 text-sm text-stone-600 hover:bg-stone-100">中止</button>
              ) : (
                <button type="button" onClick={() => setJob(null)} aria-label="閉じる" className="ml-auto flex h-11 w-11 items-center justify-center rounded-full text-stone-400 hover:bg-stone-100">×</button>
              )}
              {!job.running && !job.error && <span className="text-emerald-700">{job.cancelled ? "中止しました" : "終わりました"}</span>}
              {job.error && <p role="alert" className="w-full text-rose-700">止まりました：{job.error}</p>}
              {job.kind === "retry" && job.note && <p className="w-full text-amber-700">{job.note}</p>}
            </div>
          )}
        </header>

        <div className="mb-4 flex gap-1">
          <button type="button" onClick={() => setTab("unmatched")} className={`rounded-full px-4 py-1.5 text-sm transition ${tab === "unmatched" ? "bg-stone-900 text-white" : "bg-white text-stone-600 hover:bg-stone-100"}`}>未処理<span className={`ml-1.5 rounded-full px-1.5 text-xs tabular-nums ${tab === "unmatched" ? "bg-white/20" : "bg-amber-100 text-amber-800"}`}>{faces.length}</span></button>
          <button type="button" onClick={() => { setTab("matched"); people.reload(); }} className={`rounded-full px-4 py-1.5 text-sm transition ${tab === "matched" ? "bg-stone-900 text-white" : "bg-white text-stone-600 hover:bg-stone-100"}`}>処理済み<span className={`ml-1.5 rounded-full px-1.5 text-xs tabular-nums ${tab === "matched" ? "bg-white/20" : "bg-stone-100 text-stone-600"}`}>{people.data?.matchedTotal ?? "…"}</span></button>
        </div>
        {tab === "matched" ? ( <MatchedFacesPanel data={people.data} loading={people.loading} error={people.error} guests={rows} onUnmatch={unmatch} onChanged={people.reload} /> ) : error ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p className="font-medium">読み込みに失敗しました（{error.code}）</p>
            {error.code === "failed-precondition" && (
              <p className="mt-1">インデックスの作成中です。数分お待ちください。</p>
            )}
          </div>
        ) : loading ? (
          <div className="h-64 animate-pulse rounded-2xl bg-stone-200/60" />
        ) : faces.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-stone-300 p-16 text-center">
            <p className="text-sm text-stone-500">未処理の顔はありません 🎉</p>
            <p className="mt-2 text-xs text-stone-400">
              新しい投稿があると自動で検出されます。
              反映されない場合は「未検出を再スキャン」を押してください。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-3 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10">
            {faces.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setPicking(f)}
                title={f.postText || f.authorName}
                className="group flex flex-col items-center gap-1.5"
              >
                <FaceThumbnail
                  src={rehost(f.imageUrl)}
                  box={f.boundingBox}
                  size={84}
                  className="ring-2 ring-transparent transition group-hover:ring-stone-900"
                />
                <span className="w-full truncate text-center text-[10px] text-stone-400">
                  {f.authorName}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {picking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white md:flex-row">
            <div className="flex shrink-0 flex-col gap-3 bg-stone-900 p-4 md:w-1/2">
              <div className="flex items-center gap-3">
                <FaceThumbnail src={rehost(picking.imageUrl)} box={picking.boundingBox} size={64} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-white">
                    {picking.authorName} の投稿
                  </p>
                  <p className="truncate text-[11px] text-white/40">
                    確度 {picking.confidence.toFixed(2)}
                  </p>
                </div>
              </div>
              <FaceContext src={rehost(picking.imageUrl)} box={picking.boundingBox} showWidth />
              <FaceMetricsList metrics={picking.metrics} />
              {picking.postId && (
                <a href={postPath(picking.postId)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center self-start rounded-full bg-white px-4 text-sm font-semibold text-stone-900 hover:bg-stone-200">
                  投稿を開く（新しいタブ）
                </a>
              )}
              {picking.postText && (
                <p className="text-xs leading-relaxed text-white/60">{picking.postText}</p>
              )}
            </div>

            <div className="flex min-h-0 flex-1 flex-col p-4">
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="名前で絞り込む"
                  className="flex-1 rounded-lg border border-stone-200 px-3 py-2 text-sm outline-none focus:border-stone-400"
                />
                <button
                  type="button"
                  onClick={() => setPicking(null)}
                  aria-label="閉じる"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-stone-100 text-lg text-stone-500"
                >
                  ×
                </button>
              </div>

              <ul className="mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto">
                {listed.map((r) => (
                  <li key={r.uid}>
                    <button
                      type="button"
                      onClick={() => void match(picking, r.uid, `${nameOf(r)} に紐付けました`)}
                      className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-stone-100"
                    >
                      <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full bg-stone-200">
                        {(r.referencePhotoUrl || r.photoURL) && (
                          <Image
                            src={r.referencePhotoUrl || r.photoURL!}
                            alt=""
                            fill
                            sizes="36px"
                            className="object-cover"
                          />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-stone-800">
                          {nameOf(r)}
                          {r.isPreRegistered && (
                            <span className="ml-1.5 rounded-full bg-stone-100 px-1.5 py-0.5 text-[9px] text-stone-500">
                              未ログイン
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-[10px] text-stone-400">
                          {r.kana || adminSubName(r) || r.displayName}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
                {listed.length === 0 && (
                  <li className="p-6 text-center text-xs text-stone-400">該当なし</li>
                )}
              </ul>

              <button
                type="button"
                onClick={() => void match(picking, IGNORED, "無視しました")}
                className="mt-2 shrink-0 rounded-lg border border-stone-200 py-2 text-sm text-stone-500 hover:bg-stone-50"
              >
                人物ではない / 対象外（無視）
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-stone-900 px-5 py-2.5 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}
    </main>
  );
}
