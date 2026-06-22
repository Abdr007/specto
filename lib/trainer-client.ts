// HTTP client for the Python trainer sidecar (see sidecar/). The only place that
// knows the sidecar wire format; swap TRAINER_URL to point at a deployed instance.

import type { Defect } from "./types";
import { postProcessDefects } from "./postprocess";

const TRAINER_URL = process.env.TRAINER_URL || "http://localhost:8000";
const TIMEOUT_MS = Number(process.env.TRAINER_TIMEOUT_MS || 120_000);

export interface FitImage {
  image: string; // base64, no data-URL prefix
  bbox?: { x: number; y: number; width: number; height: number };
}

export interface FitResult {
  modelId: string;
  family: string;
  metrics: Record<string, unknown>;
  profileId?: string | null;
}

export interface SidecarPrediction {
  score: number;
  verdict: "pass" | "fail";
  /** 0..1 distance from the decision boundary; low → router should fall back to the VLM. */
  confidence: number;
  defects: Defect[];
}

async function call(path: string, body: unknown, timeoutMs = TIMEOUT_MS): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${TRAINER_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.detail ?? `trainer ${path} failed (${res.status})`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** Liveness check + which tier the sidecar is running. */
export async function trainerHealth(): Promise<{ ok: boolean; activeTier?: string }> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(`${TRAINER_URL}/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return { ok: false };
    const data = await res.json();
    return { ok: !!data?.ok, activeTier: data?.activeTier };
  } catch {
    return { ok: false };
  }
}

/** Fit a per-profile model from base64 images. */
export async function fitModel(payload: {
  profileId: string | null;
  family: string;
  normal: string[];
  anomaly: FitImage[];
}): Promise<FitResult> {
  return call("/fit", payload) as Promise<FitResult>;
}

/** Score one image against a fitted model; defects run through the shared cleanup. */
export async function predictWithModel(
  modelId: string,
  imageBase64: string,
  family = "auto"
): Promise<SidecarPrediction> {
  const data = await call("/predict", { modelId, image: imageBase64, family });
  return {
    score: Number(data?.score ?? 0),
    verdict: data?.verdict === "fail" ? "fail" : "pass",
    confidence: Number(data?.confidence ?? 1),
    defects: postProcessDefects(data?.defects),
  };
}
