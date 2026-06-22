// Liveness + dependency status — for uptime monitors and deploy checks.

import { NextResponse } from "next/server";
import { trainerHealth } from "@/lib/trainer-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const dbBackend = process.env.DATABASE_URL ? "postgres" : "sqlite";
  const blobBackend = process.env.S3_BUCKET ? "s3" : "filesystem";
  const vlmConfigured = !!process.env.ANTHROPIC_API_KEY;
  const trainer = await trainerHealth();

  return NextResponse.json({
    ok: true,
    service: "specto",
    db: dbBackend,
    blob: blobBackend,
    vlm: vlmConfigured ? "configured" : "missing-key",
    trainer: trainer.ok ? trainer.activeTier ?? "up" : "unreachable",
  });
}
