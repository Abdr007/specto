// Inspection log — pairs a stored query image (blob key) with the result it produced,
// so a later correction joins back to the exact pixels it judged. Backed by SQLite
// (lib/store/db.ts) as of Phase 2; the async signatures are kept so callers (and a
// future remote store) don't change.

import type { InspectionRecord } from "./types";
import { insertInspection, selectInspections, selectInspection, DEFAULT_OWNER } from "./store/db";

/** Append one inspection record. Best-effort: callers should not fail a request on a log error. */
export async function appendInspection(
  record: InspectionRecord,
  ownerKey: string = DEFAULT_OWNER
): Promise<void> {
  await insertInspection(record, ownerKey);
}

/** Read every inspection for an owner. */
export async function readInspections(ownerKey: string = DEFAULT_OWNER): Promise<InspectionRecord[]> {
  return selectInspections(ownerKey);
}

/** Look up one inspection by id (used by Phase 3 dataset assembly). */
export async function getInspection(
  id: string,
  ownerKey: string = DEFAULT_OWNER
): Promise<InspectionRecord | null> {
  return selectInspection(id, ownerKey);
}
