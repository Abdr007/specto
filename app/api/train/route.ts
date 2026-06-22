// Train a per-profile model — the step that closes the loop. Assembles the captured
// dataset (corrections + inspected pixels + references), ships it to the trainer
// sidecar to fit a model, records the result in the registry, and points the profile
// at its new model so future inspections can route through it (Phase 4).

import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { assembleTrainingDataset } from "@/lib/training-assembly";
import { resolveImageBase64 } from "@/lib/store/blob";
import { fitModel, trainerHealth, type FitImage } from "@/lib/trainer-client";
import { insertModel, setProfileActiveModel } from "@/lib/store/db";
import { ensureOwnerKey } from "@/lib/tenant";
import { enforceLimits } from "@/lib/ratelimit";
import { logEvent } from "@/lib/log";
import type { ModelRecord, TrainingImage } from "@/lib/types";

const FAMILIES: ModelRecord["family"][] = ["patchcore", "dinov2", "fallback"];
const asFamily = (f: string): ModelRecord["family"] =>
  (FAMILIES as string[]).includes(f) ? (f as ModelRecord["family"]) : "fallback";

export const runtime = "nodejs";
export const maxDuration = 300; // PatchCore/fallback fits are fast; supervised may be longer

interface TrainBody {
  profileId?: string | null;
  /** 'patchcore' | 'fallback' | 'dinov2' | 'auto' (default). */
  family?: string;
}

/** Resolve a TrainingImage list to base64 payloads, dropping any that fail to load. */
async function resolveAll(images: TrainingImage[]): Promise<{ img: TrainingImage; base64: string }[]> {
  const out: { img: TrainingImage; base64: string }[] = [];
  for (const img of images) {
    try {
      const { base64 } = await resolveImageBase64(img.ref);
      out.push({ img, base64 });
    } catch {
      // skip an unreadable image rather than failing the whole fit
    }
  }
  return out;
}

export async function POST(req: Request) {
  let body: TrainBody;
  try {
    body = (await req.json()) as TrainBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const owner = await ensureOwnerKey();

  const limit = await enforceLimits(owner, "train");
  if (!limit.ok) {
    return NextResponse.json(
      { error: limit.error, ...(limit.retryAfterSec ? { retryAfterSec: limit.retryAfterSec } : {}) },
      { status: limit.status }
    );
  }

  const profileId = body.profileId ?? null;
  const family = body.family ?? "auto";

  const dataset = await assembleTrainingDataset(profileId, owner);
  if (!dataset.readiness.trainable) {
    return NextResponse.json(
      { error: "Not enough data to train.", warnings: dataset.readiness.warnings, counts: dataset.counts },
      { status: 400 }
    );
  }

  // Verify the sidecar is reachable before doing work, for a clean error message.
  const health = await trainerHealth();
  if (!health.ok) {
    return NextResponse.json(
      { error: `Trainer sidecar unreachable at ${process.env.TRAINER_URL || "http://localhost:8000"}. Start it (see sidecar/README.md).` },
      { status: 502 }
    );
  }

  const normalResolved = await resolveAll(dataset.normal);
  const anomalyResolved = await resolveAll(dataset.anomaly);
  const normal = normalResolved.map((r) => r.base64);
  const anomaly: FitImage[] = anomalyResolved.map((r) => ({ image: r.base64, bbox: r.img.bbox }));

  if (normal.length === 0) {
    return NextResponse.json({ error: "No normal images could be loaded for training." }, { status: 400 });
  }

  const trainingSetSize = normal.length + anomaly.length;
  const now = new Date().toISOString();

  let fit;
  try {
    fit = await fitModel({ profileId, family, normal, anomaly });
  } catch (err: any) {
    // Record the failed attempt for observability, then surface the error.
    await insertModel(
      {
        id: `mdl_${randomUUID()}`,
        profileId: profileId ?? "__unassigned__",
        family: asFamily(family),
        status: "failed",
        metrics: { error: String(err?.message ?? err) },
        trainedAt: now,
        trainingSetSize,
      },
      owner
    );
    return NextResponse.json({ error: `Training failed: ${err?.message ?? "unknown error"}` }, { status: 502 });
  }

  const record: ModelRecord = {
    id: fit.modelId,
    profileId: profileId ?? "__unassigned__",
    family: asFamily(fit.family),
    status: "ready",
    metrics: { ...fit.metrics, tier: fit.family },
    trainedAt: now,
    trainingSetSize,
  };
  await insertModel(record, owner);
  if (profileId) await setProfileActiveModel(profileId, fit.modelId, owner);
  logEvent("info", "train", { tier: fit.family, trainingSetSize, profileId });

  return NextResponse.json({
    modelId: fit.modelId,
    tier: fit.family,
    metrics: record.metrics,
    activeFor: profileId,
    counts: dataset.counts,
    trainingSetSize,
  });
}
