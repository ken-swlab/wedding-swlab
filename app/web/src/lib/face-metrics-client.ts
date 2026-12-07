import type { FaceMetrics } from "@/lib/face-metrics";

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Firestore の faces.metrics を画面で使う形にする（Issue #342）。無い・壊れていれば undefined */
export function toMetrics(v: unknown): FaceMetrics | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const confidence = n(o.confidence), widthPx = n(o.widthPx), imageWidth = n(o.imageWidth), relativeSize = n(o.relativeSize);
  if (confidence === null || widthPx === null || imageWidth === null || relativeSize === null) return undefined;
  return {
    sharpness: n(o.sharpness), brightness: n(o.brightness),
    yaw: n(o.yaw), pitch: n(o.pitch), roll: n(o.roll),
    confidence, widthPx, imageWidth, relativeSize,
  };
}
