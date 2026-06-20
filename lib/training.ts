// Training-set assembly: turn captured corrections into a labeled dataset
// a fine-tune job can consume. This is the bridge from "ready to train" to an
// actual training run — the missing link in the self-improvement flywheel.

import type { FeedbackRecord, TrainingSample, TrainingSet } from "./types";

// The fine-tune trigger. Once a profile accumulates this many CONFIRMED corrections,
// it has earned enough real labels to graduate from zero/few-shot to a tuned detector.
// Kept small for the MVP so the flywheel is visible in a demo; tune up for production.
export const TRAIN_READY_THRESHOLD = 10;

/**
 * Build a per-profile training set from its feedback records plus the count of
 * known-good reference images (supplied by the client — they live in localStorage).
 *
 * Confirmed defects become positive labels (with bbox where available); rejected
 * false alarms become hard negatives — the most valuable signal for cutting the
 * false-positive rate that the research flagged as the #1 floor complaint.
 */
export function buildTrainingSet(
  profileId: string | null,
  profileName: string | null,
  records: FeedbackRecord[],
  referenceCount: number
): TrainingSet {
  const positives: TrainingSample[] = [];
  const negatives: TrainingSample[] = [];
  const labelCounts: Record<string, number> = {};

  for (const rec of records) {
    const sample: TrainingSample = {
      kind: rec.decision === "confirm" ? "positive" : "negative",
      label: rec.defectLabel ?? "defect",
      type: rec.defectType ?? "unknown",
      bbox: rec.bbox,
      ts: rec.ts,
    };
    if (rec.decision === "confirm") {
      positives.push(sample);
      labelCounts[sample.type] = (labelCounts[sample.type] ?? 0) + 1;
    } else {
      negatives.push(sample);
    }
  }

  const distinctTypes = Object.keys(labelCounts).length;
  const warnings: string[] = [];
  if (positives.length < TRAIN_READY_THRESHOLD) {
    warnings.push(
      `Only ${positives.length}/${TRAIN_READY_THRESHOLD} confirmed positives — collect more before training.`
    );
  }
  if (distinctTypes === 1 && positives.length > 0) {
    warnings.push("All positives are a single defect type — the model may not generalize across defect classes.");
  }
  const missingBbox = positives.filter((p) => !p.bbox).length;
  if (missingBbox > 0) {
    warnings.push(`${missingBbox} positive(s) lack a bounding box — localization training will skip them.`);
  }
  if (referenceCount === 0) {
    warnings.push("No known-good reference images — add good samples so the model learns the normal class.");
  }

  return {
    profileId,
    profileName,
    exportedAt: new Date().toISOString(),
    labelCounts,
    positives,
    negatives,
    referenceCount,
    readiness: {
      trainReady: positives.length >= TRAIN_READY_THRESHOLD,
      threshold: TRAIN_READY_THRESHOLD,
      positives: positives.length,
      distinctTypes,
      warnings,
    },
  };
}
