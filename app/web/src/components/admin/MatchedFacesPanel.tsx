"use client";
import { useMemo, useState } from "react";
import { FaceThumbnail } from "@/components/admin/FaceThumbnail";
import { FaceDetailDialog, IGNORED_REASON } from "@/components/admin/FaceDetailDialog";
import { useGuestFaces } from "@/hooks/useGuestFaces";
import { compareGuests } from "@/lib/roster";
import { IGNORED, type FaceDoc } from "@/types/faces";
import type { GuestRow } from "@/types/admin";
import type { FacePeopleResponse, FaceSample } from "@/types/face-people";
import { rehost } from "@/lib/media-url";


type Row = {
  key: string;
  label: string;
  sub: string;
  count: number;
  autoCount: number;
  samples: FaceSample[];
  isIgnored: boolean;
  guest?: GuestRow;
};

/**
 * 処理済みの顔を、人ごとの一覧で出す（Issue #326）。
 * ★紐付いた人は全員出す★ 人ごとのまとめ（件数・新しい顔を数枚）はサーバー（/api/admin/faces/people）が全件から作る。
 *   行を押したときだけ、その人の顔を Firestore から読む（useGuestFaces。1人分なので 300 件の上限の中）。
 */
export function MatchedFacesPanel({ data, loading, error, guests, onUnmatch, onChanged }: {
  data: FacePeopleResponse | null;
  loading: boolean;
  error: string | null;
  guests: GuestRow[];
  onUnmatch: (face: FaceDoc) => Promise<void>;
  onChanged: () => void;
}) {
  const [q, setQ] = useState("");
  const [onlyAuto, setOnlyAuto] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const byUid = useMemo(() => new Map(guests.map((g) => [g.uid, g])), [guests]);

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    const people: Row[] = data.people.map((p) => {
      const g = byUid.get(p.uid);
      return {
        key: p.uid,
        label: g ? g.nickname || g.displayName : `（不明: ${p.uid.slice(0, 12)}…）`,
        sub: g ? g.kana || g.displayName : "名簿に存在しません",
        count: p.count, autoCount: p.autoCount, samples: p.samples, isIgnored: false, guest: g,
      };
    });
    const needle = q.trim().toLowerCase();
    const shown = people
      .filter((r) => !onlyAuto || r.autoCount > 0)
      .filter((r) => !needle || `${r.label} ${r.sub}`.toLowerCase().includes(needle))
      .sort((a, b) => {
        if (a.guest && b.guest) return compareGuests(a.guest, b.guest);
        if (a.guest !== b.guest) return a.guest ? -1 : 1;
        return a.label.localeCompare(b.label, "ja");
      });
    if (!onlyAuto && !needle && data.ignoredCount > 0) {
      shown.push({
        key: IGNORED, label: "無視した顔", sub: "人物ではない / 対象外 / 小さい顔（自動）",
        count: data.ignoredCount, autoCount: data.autoIgnoredCount, samples: [], isIgnored: true,
      });
    }
    return shown;
  }, [data, byUid, q, onlyAuto]);

  const peopleCount = rows.filter((r) => !r.isIgnored).length;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で絞り込む" className="min-w-[180px] flex-1 rounded-lg border border-stone-200 px-3 py-1.5 text-sm outline-none focus:border-stone-400" />
        <button type="button" aria-pressed={onlyAuto} onClick={() => setOnlyAuto((v) => !v)} className={`rounded-full px-3 py-1.5 text-sm transition ${onlyAuto ? "bg-indigo-600 text-white" : "bg-white text-stone-600 hover:bg-stone-100"}`}>自動判定のみ<span className={`ml-1.5 rounded-full px-1.5 text-xs tabular-nums ${onlyAuto ? "bg-white/20" : "bg-indigo-100 text-indigo-800"}`}>{data?.autoTotal ?? 0}</span></button>
        <span className="ml-auto text-xs tabular-nums text-stone-400">{peopleCount} 名</span>
      </div>
      {error ? (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">読み込みに失敗しました：{error}</p>
      ) : loading ? (
        <div className="h-64 animate-pulse rounded-2xl bg-stone-200/60" />
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-stone-300 p-12 text-center text-sm text-stone-400">{onlyAuto ? "自動判定された顔はまだありません" : "紐付け済みの顔はまだありません"}</p>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => {
            const isOpen = open === r.key;
            return (
              <section key={r.key} className={`rounded-xl border ${r.isIgnored ? "border-stone-200 bg-stone-50" : "border-stone-200 bg-white"}`}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : r.key)}
                  className="flex min-h-11 w-full flex-wrap items-center gap-x-2 gap-y-2 p-3 text-left"
                >
                  <span className="font-serif text-sm text-stone-800">{r.label}</span>
                  <span className="truncate text-[11px] text-stone-400">{r.sub}</span>
                  <span className="ml-auto shrink-0 text-xs tabular-nums text-stone-400">
                    {r.count} 件
                    {r.autoCount > 0 && <span className="ml-1.5 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700">自動 {r.autoCount}</span>}
                    <span className="ml-2 text-stone-300">{isOpen ? "▲" : "▼"}</span>
                  </span>
                  {!isOpen && r.samples.length > 0 && (
                    <span className="flex w-full flex-wrap gap-2">
                      {r.samples.map((s) => (
                        <FaceThumbnail key={s.id} src={s.imageUrl} box={s.boundingBox} size={48} className={s.autoMatched ? "ring-2 ring-indigo-300" : ""} />
                      ))}
                    </span>
                  )}
                </button>
                {isOpen && (
                  <ExpandedFaces faceKey={r.key} label={r.label} onlyAuto={onlyAuto} onUnmatch={onUnmatch} onChanged={onChanged} />
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** 広げた1人分（または「無視」）の顔。押したときだけ読む */
function ExpandedFaces({ faceKey, label, onlyAuto, onUnmatch, onChanged }: {
  faceKey: string;
  label: string;
  onlyAuto: boolean;
  onUnmatch: (face: FaceDoc) => Promise<void>;
  onChanged: () => void;
}) {
  const { faces, loading, error } = useGuestFaces(faceKey);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [viewing, setViewing] = useState<string | null>(null);
  const shown = onlyAuto ? faces.filter((f) => f.autoMatched) : faces;

  async function unmatch(face: FaceDoc) {
    setBusy((b) => ({ ...b, [face.id]: true }));
    try { await onUnmatch(face); onChanged(); setViewing((v) => (v === face.id ? null : v)); } finally { setBusy((b) => ({ ...b, [face.id]: false })); }
  }

  const viewingFace = viewing ? faces.find((f) => f.id === viewing) ?? null : null;

  if (error) return <p role="alert" className="px-3 pb-3 text-sm text-rose-700">読み込みに失敗しました（{error.code}）</p>;
  if (loading) return <div className="mx-3 mb-3 h-20 animate-pulse rounded-lg bg-stone-200/60" />;
  return (
    <div className="flex flex-wrap gap-2.5 px-3 pb-3">
      {shown.map((f) => (
        <div key={f.id} className="group relative">
          <button type="button" onClick={() => setViewing(f.id)} aria-label="写真の全体で確かめる" title="写真の全体で確かめる" className="block rounded-full">
            <FaceThumbnail src={rehost(f.imageUrl)} box={f.boundingBox} size={72} className={`transition hover:ring-2 hover:ring-stone-900 ${f.autoMatched ? "ring-2 ring-indigo-300" : ""}`} />
          </button>
          {f.autoIgnored && <span title={IGNORED_REASON[f.ignoredReason ?? ""] ?? "基準未満"} className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 rounded-full bg-stone-500 px-1.5 py-px text-[9px] text-white">自動</span>}
          {f.autoMatched && <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 rounded-full bg-indigo-600 px-1.5 py-px text-[9px] tabular-nums text-white">{Math.round(f.similarity)}%</span>}
          <button type="button" aria-label="紐付けを解除" onClick={() => void unmatch(f)} disabled={busy[f.id]} className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-stone-900/80 text-xs text-white opacity-0 transition group-hover:opacity-100 focus:opacity-100 disabled:opacity-50">{busy[f.id] ? "…" : "×"}</button>
        </div>
      ))}
      {shown.length === 0 && <p className="text-xs text-stone-400">該当する顔はありません</p>}
      {viewingFace && (
        <FaceDetailDialog
          face={viewingFace}
          label={label}
          busy={!!busy[viewingFace.id]}
          onClose={() => setViewing(null)}
          onUnmatch={() => void unmatch(viewingFace)}
        />
      )}
    </div>
  );
}
