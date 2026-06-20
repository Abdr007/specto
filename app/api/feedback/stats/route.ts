import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FeedbackRecord, FeedbackStatsResponse, ProfileStats } from "@/lib/types";

export const runtime = "nodejs";

// The fine-tune trigger. Once a profile accumulates this many CONFIRMED corrections,
// it has earned enough real labels to graduate from zero/few-shot to a tuned detector.
// Kept small for the MVP so the flywheel is visible in a demo; tune up for production.
const TRAIN_READY_THRESHOLD = 10;

const LOG_FILE = path.join(process.cwd(), "data", "feedback.jsonl");

interface Bucket {
  profileId: string | null;
  profileName: string | null;
  confirmed: number;
  rejected: number;
  defectTypes: Set<string>;
}

export async function GET() {
  let raw = "";
  try {
    raw = await readFile(LOG_FILE, "utf8");
  } catch {
    // No feedback captured yet — that's a valid empty state, not an error.
    const empty: FeedbackStatsResponse = { threshold: TRAIN_READY_THRESHOLD, profiles: [] };
    return NextResponse.json(empty);
  }

  const buckets = new Map<string, Bucket>();
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let rec: FeedbackRecord;
    try {
      rec = JSON.parse(trimmed) as FeedbackRecord;
    } catch {
      continue; // skip a malformed line rather than failing the whole request
    }
    if (rec.decision !== "confirm" && rec.decision !== "reject") continue;

    const key = rec.profileId ?? "__unassigned__";
    let b = buckets.get(key);
    if (!b) {
      b = {
        profileId: rec.profileId ?? null,
        profileName: rec.profileName ?? null,
        confirmed: 0,
        rejected: 0,
        defectTypes: new Set(),
      };
      buckets.set(key, b);
    }
    // Keep the most recent non-empty name we see for this profile.
    if (rec.profileName) b.profileName = rec.profileName;

    if (rec.decision === "confirm") {
      b.confirmed += 1;
      if (rec.defectType) b.defectTypes.add(rec.defectType);
    } else {
      b.rejected += 1;
    }
  }

  const profiles: ProfileStats[] = Array.from(buckets.values())
    .map((b) => ({
      profileId: b.profileId,
      profileName: b.profileName,
      confirmed: b.confirmed,
      rejected: b.rejected,
      total: b.confirmed + b.rejected,
      defectTypes: Array.from(b.defectTypes).sort(),
      trainReady: b.confirmed >= TRAIN_READY_THRESHOLD,
      remainingToReady: Math.max(0, TRAIN_READY_THRESHOLD - b.confirmed),
    }))
    .sort((a, b) => b.confirmed - a.confirmed);

  const res: FeedbackStatsResponse = { threshold: TRAIN_READY_THRESHOLD, profiles };
  return NextResponse.json(res);
}
