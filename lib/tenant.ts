// Minimal owner/tenant identity. Real auth is later; for now each browser gets an
// anonymous owner key in a cookie so data is segregated per visitor instead of one
// global pool. Server reads resolve to DEFAULT_OWNER ("local") when no cookie is set,
// keeping single-tenant dev and migrations working unchanged.

import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { DEFAULT_OWNER } from "./store/db";
import { currentUser } from "./auth";

const COOKIE = "specto_owner";
const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * Resolve the current owner key — the data-isolation boundary. A logged-in user
 * owns `user_<id>`; otherwise we fall back to the anonymous browser cookie (or
 * DEFAULT_OWNER). Authenticated identity always wins, so signing in migrates a
 * visitor onto their real, durable tenant.
 */
export async function getOwnerKey(): Promise<string> {
  const user = await currentUser();
  if (user) return `user_${user.id}`;
  const store = await cookies();
  return store.get(COOKIE)?.value || DEFAULT_OWNER;
}

/**
 * Resolve the owner key, minting an anonymous cookie on first visit for logged-out
 * users. Logged-in users resolve to their durable `user_<id>` (no cookie needed).
 * Call from a route allowed to set cookies (e.g. GET /api/profiles on load).
 */
export async function ensureOwnerKey(): Promise<string> {
  const user = await currentUser();
  if (user) return `user_${user.id}`;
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
