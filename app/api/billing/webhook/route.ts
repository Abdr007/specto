// Stripe webhook — upgrades/downgrades a plan on subscription events. Reads the raw
// body for signature verification (no JSON parsing before verify).

import { NextResponse } from "next/server";
import { billingConfigured, applyWebhook } from "@/lib/billing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!billingConfigured()) {
    return NextResponse.json({ error: "Billing isn't configured." }, { status: 503 });
  }
  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing signature." }, { status: 400 });
  try {
    const raw = await req.text();
    await applyWebhook(raw, signature);
    return NextResponse.json({ received: true });
  } catch (err: any) {
    return NextResponse.json({ error: `Webhook error: ${err?.message ?? "invalid"}` }, { status: 400 });
  }
}
