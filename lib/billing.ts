// Billing — plans, per-plan limits, and Stripe checkout/webhook. Everything is
// gated on STRIPE_SECRET_KEY: with no key, the app runs on the Free plan and the
// billing routes report "not configured" instead of failing. Drop the keys in and
// it activates — no code change.

import { getPlan, setPlan, getOwnerByStripeSub } from "./store/db";

export type Plan = "free" | "pro";

export const PLANS: Record<Plan, { name: string; inspectPerDay: number; trainPerDay: number }> = {
  free: {
    name: "Free",
    inspectPerDay: Number(process.env.SPECTO_DAILY_INSPECT || 50),
    trainPerDay: Number(process.env.SPECTO_DAILY_TRAIN || 5),
  },
  pro: {
    name: "Pro",
    inspectPerDay: Number(process.env.SPECTO_PRO_DAILY_INSPECT || 5000),
    trainPerDay: Number(process.env.SPECTO_PRO_DAILY_TRAIN || 200),
  },
};

export function billingConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY;
}

export function limitFor(plan: Plan, action: "inspect" | "train"): number {
  return action === "inspect" ? PLANS[plan].inspectPerDay : PLANS[plan].trainPerDay;
}

/** The daily limit that applies to an owner right now (their plan's limit). */
export async function dailyLimit(ownerKey: string, action: "inspect" | "train"): Promise<number> {
  return limitFor(await getPlan(ownerKey), action);
}

async function stripe() {
  const Stripe = (await import("stripe")).default;
  return new Stripe(process.env.STRIPE_SECRET_KEY as string);
}

/** Start a Pro subscription checkout. Returns the hosted-checkout URL. */
export async function createCheckout(ownerKey: string, email: string, origin: string): Promise<string> {
  const priceId = process.env.STRIPE_PRICE_PRO;
  if (!priceId) throw new Error("STRIPE_PRICE_PRO is not set.");
  const s = await stripe();
  const session = await s.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    customer_email: email || undefined,
    client_reference_id: ownerKey,
    success_url: `${origin}/?upgraded=1`,
    cancel_url: `${origin}/?upgraded=0`,
  });
  if (!session.url) throw new Error("Stripe did not return a checkout URL.");
  return session.url;
}

/** Verify + apply a Stripe webhook event (raw body + signature). */
export async function applyWebhook(rawBody: string, signature: string): Promise<void> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error("STRIPE_WEBHOOK_SECRET is not set.");
  const s = await stripe();
  const event = s.webhooks.constructEvent(rawBody, signature, secret);

  if (event.type === "checkout.session.completed") {
    const sess = event.data.object as any;
    const owner = sess.client_reference_id as string | null;
    if (owner) await setPlan(owner, "pro", sess.customer ?? null, sess.subscription ?? null);
  } else if (event.type === "customer.subscription.deleted") {
    const sub = event.data.object as any;
    const owner = await getOwnerByStripeSub(sub.id);
    if (owner) await setPlan(owner, "free");
  }
}
