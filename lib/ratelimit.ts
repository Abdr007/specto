// Cost & abuse controls for the expensive endpoints (inspect, train). Two layers:
//   1. a per-minute in-memory sliding-window limiter (burst protection), and
//   2. a per-account daily quota backed by the DB (cost cap).
//
// The in-memory limiter is per-instance — fine for a single server; swap for Redis
// when you run multiple instances. The daily quota is durable (shared across
// instances via the DB).

import { getUsage, incrementUsage } from "./store/db";
import { dailyLimit } from "./billing";

const WINDOW_MS = 60_000;

// per-minute burst limit (env-overridable so tests/ops can tune without redeploy).
const RATE_PER_MIN = Number(process.env.SPECTO_RATE_PER_MIN || 20);

// owner+action -> recent request timestamps
const buckets = new Map<string, number[]>();

/** Sliding-window per-minute check. Pure-ish; `now` injectable for tests. */
export function checkRate(
  key: string,
  limit: number = RATE_PER_MIN,
  now: number = Date.now()
): { ok: boolean; retryAfterMs: number } {
  const recent = (buckets.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    buckets.set(key, recent);
    return { ok: false, retryAfterMs: WINDOW_MS - (now - recent[0]) };
  }
  recent.push(now);
  buckets.set(key, recent);
  return { ok: true, retryAfterMs: 0 };
}

/** Test/maintenance hook. */
export function _resetRateLimiter(): void {
  buckets.clear();
}

const AUTH_RATE_PER_MIN = Number(process.env.SPECTO_AUTH_RATE_PER_MIN || 10);

/** Per-IP burst limit for auth endpoints — brute-force / credential-stuffing guard. */
export function enforceAuthRate(req: Request): { ok: boolean; retryAfterSec: number } {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const r = checkRate(`auth:${ip}`, AUTH_RATE_PER_MIN);
  return { ok: r.ok, retryAfterSec: Math.ceil(r.retryAfterMs / 1000) };
}

const ymd = (d = new Date()) => d.toISOString().slice(0, 10);

export interface LimitResult {
  ok: boolean;
  status?: number;
  error?: string;
  retryAfterSec?: number;
}

/**
 * Gate one billable action for an owner: per-minute burst limit, then daily quota.
 * Increments the daily counter when allowed (counts attempts, so hammering can't
 * run up VLM cost). Returns {ok:false,...} with a ready-to-send status/error.
 */
export async function enforceLimits(ownerKey: string, action: "inspect" | "train"): Promise<LimitResult> {
  const rate = checkRate(`${ownerKey}:${action}`);
  if (!rate.ok) {
    return { ok: false, status: 429, error: "Too many requests — slow down.", retryAfterSec: Math.ceil(rate.retryAfterMs / 1000) };
  }
  const limit = await dailyLimit(ownerKey, action); // plan-aware (Free vs Pro)
  const used = await getUsage(ownerKey, ymd(), action);
  if (used >= limit) {
    return { ok: false, status: 429, error: `Daily ${action} limit reached (${limit}). Try again tomorrow or upgrade your plan.` };
  }
  await incrementUsage(ownerKey, ymd(), action);
  return { ok: true };
}
