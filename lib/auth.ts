// Email + password auth with server-side sessions. Uses node:crypto scrypt for
// password hashing and a random session token in an httpOnly cookie — no external
// auth service, fully self-contained. This replaces the anonymous owner cookie:
// an authenticated user's owner key is `user_<id>`, the real multi-tenancy boundary.
//
// (OAuth / magic-link can be added later as extra providers; the session + owner
// model below stays the same.)

import { randomUUID, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import {
  insertUser,
  getUserByEmail,
  getUserById,
  insertSession,
  getSessionUserId,
  deleteSession,
  type UserRow,
} from "./store/db";

export const SESSION_COOKIE = "specto_session";
const SESSION_TTL_DAYS = 30;
const SCRYPT_KEYLEN = 64;

export interface PublicUser {
  id: string;
  email: string;
}

// ── password hashing ─────────────────────────────────────────────────────────

/** Hash a password as `salt:hash` (hex). scrypt is deliberately slow → brute-force resistant. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `${salt}:${hash}`;
}

/** Constant-time verify against a stored `salt:hash`. */
export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, SCRYPT_KEYLEN);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ── validation ───────────────────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateCredentials(email: unknown, password: unknown): string | null {
  if (typeof email !== "string" || !EMAIL_RE.test(email)) return "A valid email is required.";
  if (typeof password !== "string" || password.length < 8) return "Password must be at least 8 characters.";
  return null;
}

// ── register / login / session ───────────────────────────────────────────────

/** Create an account. Throws if the email is already taken. */
export async function register(email: string, password: string): Promise<PublicUser> {
  const normalized = email.toLowerCase();
  if (await getUserByEmail(normalized)) throw new Error("An account with that email already exists.");
  const user: UserRow = {
    id: randomUUID(),
    email: normalized,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  await insertUser(user);
  return { id: user.id, email: user.email };
}

/** Verify credentials and return the user, or null if they don't match. */
export async function authenticate(email: string, password: string): Promise<PublicUser | null> {
  const user = await getUserByEmail(email.toLowerCase());
  if (!user || !verifyPassword(password, user.passwordHash)) return null;
  return { id: user.id, email: user.email };
}

/** Mint a session and set the httpOnly cookie. */
export async function startSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_DAYS * 86_400_000);
  await insertSession(token, userId, now.toISOString(), expires.toISOString());
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_TTL_DAYS * 86_400,
    path: "/",
  });
}

/** Clear the current session (cookie + row). */
export async function endSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await deleteSession(token);
  store.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}

/** The currently authenticated user, or null. */
export async function currentUser(): Promise<PublicUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const userId = await getSessionUserId(token, new Date().toISOString());
  if (!userId) return null;
  const user = await getUserById(userId);
  return user ? { id: user.id, email: user.email } : null;
}
