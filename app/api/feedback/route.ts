import { NextResponse } from "next/server";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { FeedbackRecord } from "@/lib/types";

export const runtime = "nodejs";

// The learning-loop seed: every operator confirm/reject is appended to a JSONL log.
// In production this becomes the labeled dataset that silently fine-tunes the model.
// For the MVP we just durably capture it on disk.
const DATA_DIR = path.join(process.cwd(), "data");
const LOG_FILE = path.join(DATA_DIR, "feedback.jsonl");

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
    await mkdir(DATA_DIR, { recursive: true });
    await appendFile(LOG_FILE, JSON.stringify(record) + "\n", "utf8");
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Failed to persist feedback." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
