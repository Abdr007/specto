// Pure, testable post-processing for raw model output.
//
// VLM grounding is noisy: boxes can spill outside the frame, collapse to zero
// area, duplicate the same defect, or contradict the verdict. These helpers make
// the result trustworthy before it reaches the UI. Kept side-effect-free so the
// test suite can hammer them without a network call.

import type { BBox, Defect, Severity, Verdict } from "./types";

const SEVERITY_RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const VALID_SEVERITY: Severity[] = ["low", "medium", "high", "critical"];

/** Smallest box edge (as a fraction of the image) we treat as a real detection. */
export const MIN_BOX_EDGE = 0.005;
/** IoU above which two same-type boxes are considered the same defect. */
export const DEDUPE_IOU = 0.55;

export function clamp01(n: unknown): number {
  const x = typeof n === "number" && Number.isFinite(n) ? n : 0;
  return Math.min(1, Math.max(0, x));
}

/** Clamp a box so it stays fully inside the unit frame (0..1, top-left origin). */
export function clampBoxInFrame(raw: Partial<BBox> | undefined): BBox {
  const x = clamp01(raw?.x);
  const y = clamp01(raw?.y);
  // Width/height cannot push the box past the right/bottom edge.
  const width = Math.min(clamp01(raw?.width), 1 - x);
  const height = Math.min(clamp01(raw?.height), 1 - y);
  return { x, y, width, height };
}

/** A box with no meaningful area is noise, not a detection. */
export function isDegenerate(b: BBox, minEdge: number = MIN_BOX_EDGE): boolean {
  return b.width < minEdge || b.height < minEdge;
}

/** Intersection-over-union of two boxes. 0 when disjoint, 1 when identical. */
export function iou(a: BBox, b: BBox): number {
  const ix = Math.max(a.x, b.x);
  const iy = Math.max(a.y, b.y);
  const ix2 = Math.min(a.x + a.width, b.x + b.width);
  const iy2 = Math.min(a.y + a.height, b.y + b.height);
  const iw = Math.max(0, ix2 - ix);
  const ih = Math.max(0, iy2 - iy);
  const inter = iw * ih;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

/** Coerce one raw tool-call defect into a clean, in-frame Defect. */
export function normalizeDefect(raw: any): Defect {
  const severity: Severity = VALID_SEVERITY.includes(raw?.severity) ? raw.severity : "medium";
  return {
    label: String(raw?.label ?? "Defect").slice(0, 120),
    type: String(raw?.type ?? "unknown").slice(0, 60),
    severity,
    confidence: clamp01(raw?.confidence),
    reasoning: String(raw?.reasoning ?? ""),
    bbox: clampBoxInFrame(raw?.bbox),
  };
}

/**
 * Drop duplicate detections: keep the strongest box, suppress later same-type
 * boxes that overlap it past the IoU threshold (greedy NMS). "Strongest" =
 * higher confidence, then higher severity, then larger area.
 */
export function dedupeDefects(defects: Defect[], iouThreshold: number = DEDUPE_IOU): Defect[] {
  const ranked = [...defects].sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    if (SEVERITY_RANK[b.severity] !== SEVERITY_RANK[a.severity]) return SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    return b.bbox.width * b.bbox.height - a.bbox.width * a.bbox.height;
  });
  const kept: Defect[] = [];
  for (const d of ranked) {
    const dup = kept.some((k) => k.type === d.type && iou(k.bbox, d.bbox) >= iouThreshold);
    if (!dup) kept.push(d);
  }
  return kept;
}

/** Normalize → drop degenerate boxes → dedupe. The full cleanup for a defect list. */
export function postProcessDefects(rawDefects: unknown): Defect[] {
  const list = Array.isArray(rawDefects) ? rawDefects : [];
  const cleaned = list.map(normalizeDefect).filter((d) => !isDegenerate(d.bbox));
  return dedupeDefects(cleaned);
}

/**
 * Make the verdict consistent with the defects actually reported:
 * - defects present but model said "pass" → it contradicts itself → "fail".
 * - no defects but model said "fail" → nothing to show → "uncertain".
 * - otherwise keep the model's verdict.
 */
export function reconcileVerdict(rawVerdict: unknown, defects: Defect[]): Verdict {
  const verdict: Verdict = rawVerdict === "pass" || rawVerdict === "fail" || rawVerdict === "uncertain" ? rawVerdict : "uncertain";
  if (defects.length > 0 && verdict === "pass") return "fail";
  if (defects.length === 0 && verdict === "fail") return "uncertain";
  return verdict;
}
