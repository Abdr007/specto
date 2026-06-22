import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { runInspection } from "@/lib/inspect";
import { putImageFromDataUrl } from "@/lib/store/blob";
import { appendInspection } from "@/lib/inspections";
import { getOwnerKey } from "@/lib/tenant";
import type { InspectRequest, InspectionRecord, InspectionResult } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Capture the inspected pixels + result for the learning loop. Best-effort: a storage
 * failure must not fail the inspection the operator is waiting on — we just return the
 * result without an inspectionId (corrections then won't link to pixels for that run).
 */
async function captureInspection(
  image: string,
  result: InspectionResult,
  body: InspectRequest
): Promise<string | undefined> {
  try {
    const imageRef = await putImageFromDataUrl(image);
    const record: InspectionRecord = {
      id: `insp_${randomUUID()}`,
      profileId: body.profileId ?? null,
      profileName: body.profileName ?? null,
      imageRef,
      instruction: body.instruction ?? "",
      result,
      backend: "vlm",
      createdAt: new Date().toISOString(),
    };
    await appendInspection(record, await getOwnerKey());
    return record.id;
  } catch {
    return undefined;
  }
}

export async function POST(req: Request) {
  let body: InspectRequest;
  try {
    body = (await req.json()) as InspectRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body?.image || typeof body.image !== "string") {
    return NextResponse.json({ error: "Missing 'image' (base64 data URL)." }, { status: 400 });
  }

  try {
    const references = Array.isArray(body.references) ? body.references : [];
    const result = await runInspection(body.image, body.instruction ?? "", references);
    const inspectionId = await captureInspection(body.image, result, body);
    return NextResponse.json({ ...result, inspectionId });
  } catch (err: any) {
    const msg = err?.message ?? "Inspection failed.";
    const status = /ANTHROPIC_API_KEY/.test(msg) ? 500 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
