// Server-side access to the learning-loop corrections. Backed by SQLite
// (lib/store/db.ts) as of Phase 2; the async read signature is kept so the stats
// and export routes don't change, and they continue to agree on one source of truth.

import type { FeedbackRecord } from "./types";
import { insertCorrection, selectCorrections, DEFAULT_OWNER } from "./store/db";

/** Persist one operator correction. */
export async function appendFeedback(
  record: FeedbackRecord,
  ownerKey: string = DEFAULT_OWNER
): Promise<void> {
  await insertCorrection(record, ownerKey);
}

/** Read every correction for an owner. Returns [] when there are none. */
export async function readFeedback(ownerKey: string = DEFAULT_OWNER): Promise<FeedbackRecord[]> {
  return selectCorrections(ownerKey);
}

/** The key used to bucket records by profile; null profile → the shared "unassigned" bucket. */
export function bucketKey(rec: Pick<FeedbackRecord, "profileId">): string {
  return rec.profileId ?? "__unassigned__";
}
