import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { inspectRouted } from "@/lib/inspect";
import { putImageFromDataUrl } from "@/lib/store/blob";
import { appendInspection } from "@/lib/inspections";
import { getProfile, getModel } from "@/lib/store/db";
import { ensureOwnerKey } from "@/lib/tenant";
import { enforceLimits } from "@/lib/ratelimit";
import { logEvent } from "@/lib/log";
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
  body: InspectRequest,
  backend: "vlm" | "trained",
  ownerKey: string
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
      backend,
      createdAt: new Date().toISOString(),
    };
    await appendInspection(record, ownerKey);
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
    // ensureOwnerKey (not getOwnerKey) so each anonymous browser gets a stable,
    // distinct owner — otherwise all anonymous traffic shares one rate-limit bucket.
    const owner = await ensureOwnerKey();

    // Cost/abuse control: per-minute burst limit + daily quota before any VLM work.
    const limit = await enforceLimits(owner, "inspect");
    if (!limit.ok) {
      return NextResponse.json(
        { error: limit.error, ...(limit.retryAfterSec ? { retryAfterSec: limit.retryAfterSec } : {}) },
        { status: limit.status }
      );
    }

    const references = Array.isArray(body.references) ? body.references : [];

    // Route through the profile's trained model when it has one (Phase 4).
    let modelId: string | null = null;
    let family = "auto";
    if (body.profileId) {
      const profile = await getProfile(body.profileId, owner);
      if (profile?.activeModelId) {
        const model = await getModel(profile.activeModelId, owner);
        if (model && model.status === "ready") {
          modelId = model.id;
          family = model.family;
        }
      }
    }

    const { result, backend } = await inspectRouted({
      image: body.image,
      instruction: body.instruction ?? "",
      references,
      modelId,
      family,
    });
    const inspectionId = await captureInspection(body.image, result, body, backend, owner);
    logEvent("info", "inspect", { backend, verdict: result.verdict, defects: result.defects.length, latencyMs: result.latencyMs });
    return NextResponse.json({ ...result, backend, inspectionId });
  } catch (err: any) {
    const msg = err?.message ?? "Inspection failed.";
    const status = /is not set/i.test(msg) ? 500 : 400; // missing provider key = server config
    logEvent("error", "inspect_failed", { msg, status });
    return NextResponse.json({ error: msg }, { status });
  }
}
