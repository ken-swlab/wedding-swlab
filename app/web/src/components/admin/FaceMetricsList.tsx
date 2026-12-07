"use client";
import type { FaceMetrics } from "@/lib/face-metrics";

const f1 = (v: number | null) => (v === null ? "—" : v.toFixed(1));
const deg = (v: number | null) => (v === null ? "—" : `${Math.round(v)}°`);

/**
 * 顔の写りの値（Issue #342）。基準を決め直す（#343）ための確認用。黒い確認画面の中で使う。
 * ★確度は小数で出す★ 四捨五入すると 99 と 99.9 の違い（ブレの有無の目安になる）が見えない。
 */
export function FaceMetricsList({ metrics }: { metrics?: FaceMetrics }) {
  if (!metrics) return <p className="text-xs text-white/40">写りの値：未測定（「顔の写りを測り直す」で測れます）</p>;
  const rows: [string, string][] = [
    ["シャープさ", f1(metrics.sharpness)],
    ["明るさ", f1(metrics.brightness)],
    ["確度", metrics.confidence.toFixed(2)],
    ["向き（左右）", deg(metrics.yaw)],
    ["向き（上下）", deg(metrics.pitch)],
    ["顔の幅", `${metrics.widthPx}px／写真 ${metrics.imageWidth}px`],
    ["一番大きい顔との比", metrics.relativeSize.toFixed(2)],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k} className="flex flex-col">
          <dt className="text-white/40">{k}</dt>
          <dd className="font-serif tabular-nums text-white/85">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
