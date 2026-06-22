// Liveness + dependency status — for uptime monitors and deploy checks.

import { NextResponse } from "next/server";
import { trainerHealth } from "@/lib/trainer-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const dbBackend = process.env.DATABASE_URL ? "postgres" : "sqlite";
  const blobBackend = process.env.S3_BUCKET ? "s3" : "filesystem";
  const hasGemini = !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
  const hasAnthropic = !!process.env.ANTHROPIC_API_KEY;
  const provider = (process.env.SPECTO_VLM_PROVIDER || "").toLowerCase();
  const vlm = provider === "gemini" || (provider !== "anthropic" && hasGemini)
    ? (hasGemini ? "gemini" : "missing-key")
    : hasAnthropic ? "anthropic" : "missing-key";
  const trainer = await trainerHealth();

  return NextResponse.json({
    ok: true,
    service: "specto",
    db: dbBackend,
    blob: blobBackend,
    vlm,
    trainer: trainer.ok ? trainer.activeTier ?? "up" : "unreachable",
  });
}
