import { NextResponse } from "next/server";
import { appendFeedback } from "@/lib/feedback-store";
import { getOwnerKey } from "@/lib/tenant";
import type { FeedbackRecord } from "@/lib/types";

export const runtime = "nodejs";

// The learning-loop seed: every operator confirm/reject is persisted (SQLite as of
// Phase 2) as the labeled signal that graduates a profile to its own trained model.

export async function POST(req: Request) {
  let body: Partial<FeedbackRecord>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (body?.decision !== "confirm" && body?.decision !== "reject") {
    return NextResponse.json({ error: "decision must be 'confirm' or 'reject'." }, { status: 400 });
  }

  const record: FeedbackRecord = {
    ts: new Date().toISOString(),
    instruction: String(body.instruction ?? ""),
    decision: body.decision,
    inspectionId: typeof body.inspectionId === "string" ? body.inspectionId : undefined,
    defectIndex: Number.isInteger(body.defectIndex) ? body.defectIndex : undefined,
    defectLabel: body.defectLabel,
    defectType: body.defectType,
    bbox: body.bbox,
    note: body.note,
    profileId: body.profileId,
    profileName: body.profileName,
  };

  try {
    await appendFeedback(record, await getOwnerKey());
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Failed to persist feedback." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
