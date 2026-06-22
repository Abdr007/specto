// Dataset assembly — the link Phase 1 made possible. Joins captured corrections to
// the inspected pixels they judged (+ the profile's known-good references) and emits
// a per-profile TrainingDataset of real images, split into normal vs anomaly class,
// ready to POST to the trainer sidecar.
//
// buildDataset is pure (records in → dataset out) so it's unit-testable without a DB;
// assembleTrainingDataset wraps it with the SQLite reads.

import type { FeedbackRecord, InspectionRecord, TrainingDataset, TrainingImage } from "./types";
import { selectCorrections, selectInspections, getProfile, DEFAULT_OWNER } from "./store/db";
import { TRAIN_READY_THRESHOLD } from "./training";

/**
 * Pure assembly. `inspectionsById` resolves a correction's inspectionId to the stored
 * image; corrections that can't be resolved (no inspectionId, or a pre-capture record)
 * are counted as `unresolved` and skipped — they carry a label but no pixels to learn from.
 */
export function buildDataset(
  profileId: string | null,
  profileName: string | null,
  corrections: FeedbackRecord[],
  inspectionsById: Map<string, InspectionRecord>,
  references: string[]
): TrainingDataset {
  const normal: TrainingImage[] = [];
  const anomaly: TrainingImage[] = [];
  let falseAlarms = 0;
  let confirmedDefects = 0;
  let unresolved = 0;

  // Known-good references are the backbone of the normal class.
  for (const ref of references) {
    normal.push({ ref, kind: "normal", source: "reference" });
  }

  for (const c of corrections) {
    const insp = c.inspectionId ? inspectionsById.get(c.inspectionId) : undefined;
    if (!insp) {
      unresolved += 1;
      continue;
    }
    if (c.decision === "confirm") {
      anomaly.push({
        ref: insp.imageRef,
        kind: "anomaly",
        source: "confirmed-defect",
        bbox: c.bbox,
        defectType: c.defectType,
      });
      confirmedDefects += 1;
    } else {
      // A rejected detection means the image was actually fine → hard negative,
      // folded into the normal class. These are the most valuable signal for the
      // precision the domain demands.
      normal.push({ ref: insp.imageRef, kind: "normal", source: "false-alarm" });
      falseAlarms += 1;
    }
  }

  const warnings: string[] = [];
  if (normal.length === 0) {
    warnings.push("No normal images — add known-good references or capture rejected false alarms before training.");
  }
  if (normal.length === 1) {
    warnings.push("Only one normal image — calibration can't leave-one-out; add more good samples.");
  }
  if (confirmedDefects === 0) {
    warnings.push("No confirmed defects — the model can fit but separation/holdout metrics can't be computed.");
  } else if (confirmedDefects < TRAIN_READY_THRESHOLD) {
    warnings.push(`Only ${confirmedDefects}/${TRAIN_READY_THRESHOLD} confirmed defects — fit is possible but under the recommended threshold.`);
  }
  if (unresolved > 0) {
    warnings.push(`${unresolved} correction(s) had no captured image and were skipped.`);
  }

  return {
    profileId,
    profileName,
    normal,
    anomaly,
    counts: { references: references.length, falseAlarms, confirmedDefects, unresolved },
    readiness: { trainable: normal.length >= 1, threshold: TRAIN_READY_THRESHOLD, warnings },
  };
}

/** DB-backed assembly for one profile under one owner. */
export async function assembleTrainingDataset(
  profileId: string | null,
  ownerKey: string = DEFAULT_OWNER
): Promise<TrainingDataset> {
  const corrections = (await selectCorrections(ownerKey)).filter((c) => (c.profileId ?? null) === profileId);
  const inspectionsById = new Map((await selectInspections(ownerKey)).map((i) => [i.id, i]));
  const profile = profileId ? await getProfile(profileId, ownerKey) : null;
  const profileName = profile?.name ?? corrections.find((c) => c.profileName)?.profileName ?? null;
  return buildDataset(profileId, profileName, corrections, inspectionsById, profile?.references ?? []);
}
