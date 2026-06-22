// Minimal owner/tenant identity. Real auth is later; for now each browser gets an
// anonymous owner key in a cookie so data is segregated per visitor instead of one
// global pool. Server reads resolve to DEFAULT_OWNER ("local") when no cookie is set,
// keeping single-tenant dev and migrations working unchanged.

import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { DEFAULT_OWNER } from "./store/db";

const COOKIE = "specto_owner";
const ONE_YEAR = 60 * 60 * 24 * 365;

/** Resolve the current owner key from the cookie, or DEFAULT_OWNER if absent. */
export async function getOwnerKey(): Promise<string> {
  const store = await cookies();
  return store.get(COOKIE)?.value || DEFAULT_OWNER;
}

/**
 * Resolve the owner key, minting + setting a cookie on first visit. Call this from
 * a route that's allowed to set cookies (e.g. GET /api/profiles on load).
 */
export async function ensureOwnerKey(): Promise<string> {
  const store = await cookies();
  const existing = store.get(COOKIE)?.value;
  if (existing) return existing;
  const owner = `own_${randomUUID()}`;
  store.set(COOKIE, owner, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: ONE_YEAR,
    path: "/",
  });
  return owner;
}
