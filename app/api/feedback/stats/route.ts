import { NextResponse } from "next/server";
import { readFeedback, bucketKey } from "@/lib/feedback-store";
import { getOwnerKey } from "@/lib/tenant";
import { TRAIN_READY_THRESHOLD } from "@/lib/training";
import type { FeedbackStatsResponse, ProfileStats } from "@/lib/types";

export const runtime = "nodejs";

interface Bucket {
  profileId: string | null;
  profileName: string | null;
  confirmed: number;
  rejected: number;
  defectTypes: Set<string>;
}

export async function GET() {
  const records = await readFeedback(await getOwnerKey());

  const buckets = new Map<string, Bucket>();
  for (const rec of records) {
    const key = bucketKey(rec);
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
