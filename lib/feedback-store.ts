// Server-side reader for the learning-loop capture log (data/feedback.jsonl).
// Single source of truth for parsing the log so the stats and export routes agree.

import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FeedbackRecord } from "./types";

export const LOG_FILE = path.join(process.cwd(), "data", "feedback.jsonl");

/** Read and parse every valid record from the log. Returns [] if the log is absent. */
export async function readFeedback(): Promise<FeedbackRecord[]> {
  let raw: string;
  try {
    raw = await readFile(LOG_FILE, "utf8");
  } catch {
    return []; // no feedback yet — a valid empty state
  }

  const out: FeedbackRecord[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as FeedbackRecord;
      if (rec.decision === "confirm" || rec.decision === "reject") out.push(rec);
    } catch {
      // skip a single malformed line rather than failing the whole read
    }
  }
  return out;
}

/** The key used to bucket records by profile; null profile → the shared "unassigned" bucket. */
export function bucketKey(rec: Pick<FeedbackRecord, "profileId">): string {
  return rec.profileId ?? "__unassigned__";
}
