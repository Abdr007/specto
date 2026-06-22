// Start a Pro subscription. Requires sign-in; gated on Stripe being configured.

import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { billingConfigured, createCheckout } from "@/lib/billing";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to upgrade." }, { status: 401 });
  if (!billingConfigured()) {
    return NextResponse.json({ error: "Billing isn't configured yet." }, { status: 503 });
  }
  try {
    const origin = new URL(req.url).origin;
    const url = await createCheckout(`user_${user.id}`, user.email, origin);
    return NextResponse.json({ url });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Couldn't start checkout." }, { status: 500 });
  }
}
