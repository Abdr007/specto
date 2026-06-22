// Current plan + today's usage vs. limits — powers the usage readout in the header.

import { NextResponse } from "next/server";
import { getOwnerKey } from "@/lib/tenant";
import { getUsage, getPlan } from "@/lib/store/db";
import { limitFor } from "@/lib/billing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const owner = await getOwnerKey();
  const plan = await getPlan(owner);
  const ymd = new Date().toISOString().slice(0, 10);
  const [inspectUsed, trainUsed] = await Promise.all([
    getUsage(owner, ymd, "inspect"),
    getUsage(owner, ymd, "train"),
  ]);
  return NextResponse.json({
    plan,
    inspect: { used: inspectUsed, limit: limitFor(plan, "inspect") },
    train: { used: trainUsed, limit: limitFor(plan, "train") },
  });
}
