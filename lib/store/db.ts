// Persistence layer — dual backend, async.
//
// Selected by env: when DATABASE_URL is set we use Postgres (via `pg`); otherwise a
// local SQLite file (Node's built-in node:sqlite). The repository functions below are
// the only surface callers touch; both backends share one set of SQL written with `?`
// placeholders (translated to $1..$n for Postgres), so there's no query duplication.
//
// All repo functions are async — Postgres is async and there's no sync pg driver, so
// the data layer is async end-to-end (SQLite calls are sync under the hood, wrapped).

import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type {
  BBox,
  FeedbackRecord,
  InspectionRecord,
  InspectionResult,
  ModelRecord,
} from "../types";

const DATA_DIR = path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "specto.db");
const DATABASE_URL = process.env.DATABASE_URL || "";

/** Default owner before auth exists — single-tenant dev bucket. */
export const DEFAULT_OWNER = "local";

// corrections.id is the only schema difference between backends (auto-increment).
function schema(autoId: string): string {
  return `
CREATE TABLE IF NOT EXISTS inspections (
  id TEXT PRIMARY KEY, owner_key TEXT NOT NULL DEFAULT 'local', profile_id TEXT,
  profile_name TEXT, image_ref TEXT NOT NULL, instruction TEXT NOT NULL DEFAULT '',
  result_json TEXT NOT NULL, backend TEXT NOT NULL DEFAULT 'vlm', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inspections_owner ON inspections(owner_key);

CREATE TABLE IF NOT EXISTS corrections (
  id ${autoId}, owner_key TEXT NOT NULL DEFAULT 'local', ts TEXT NOT NULL,
  instruction TEXT NOT NULL DEFAULT '', decision TEXT NOT NULL, inspection_id TEXT,
  defect_index INTEGER, defect_label TEXT, defect_type TEXT, bbox_json TEXT, note TEXT,
  profile_id TEXT, profile_name TEXT
);
CREATE INDEX IF NOT EXISTS idx_corrections_owner_profile ON corrections(owner_key, profile_id);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY, owner_key TEXT NOT NULL DEFAULT 'local', name TEXT NOT NULL,
  instruction TEXT NOT NULL DEFAULT '', references_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, run_count INTEGER NOT NULL DEFAULT 0,
  active_model_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_profiles_owner ON profiles(owner_key);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS billing (
  owner_key TEXT PRIMARY KEY, plan TEXT NOT NULL DEFAULT 'free',
  stripe_customer TEXT, stripe_sub TEXT, updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_counters (
  owner_key TEXT NOT NULL, ymd TEXT NOT NULL, action TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_key, ymd, action)
);

CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY, owner_key TEXT NOT NULL DEFAULT 'local', profile_id TEXT NOT NULL,
  family TEXT NOT NULL, status TEXT NOT NULL, metrics_json TEXT, trained_at TEXT NOT NULL,
  training_set_size INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_models_owner_profile ON models(owner_key, profile_id);
`;
}

// Keep one connection + init promise on the global (dev hot-reload re-imports modules).
type GlobalDb = {
  __spectoBackend?: "pg" | "sqlite";
  __spectoPg?: any;
  __spectoSqlite?: any;
  __spectoInit?: Promise<void>;
};
const g = globalThis as unknown as GlobalDb;

/** Translate `?` placeholders to Postgres `$1..$n` (no `?` appears inside our literals). */
function toPg(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

async function init(): Promise<void> {
  if (g.__spectoInit) return g.__spectoInit;
  g.__spectoInit = (async () => {
    if (DATABASE_URL) {
      const { Pool } = await import("pg");
      const pool = new Pool({ connectionString: DATABASE_URL, max: 5 });
      await pool.query(schema("BIGSERIAL PRIMARY KEY"));
      g.__spectoPg = pool;
      g.__spectoBackend = "pg";
    } else {
      const { DatabaseSync } = await import("node:sqlite");
      mkdirSync(DATA_DIR, { recursive: true });
      const sdb = new DatabaseSync(DB_FILE);
      sdb.exec("PRAGMA journal_mode = WAL;");
      sdb.exec(schema("INTEGER PRIMARY KEY AUTOINCREMENT"));
      g.__spectoSqlite = sdb;
      g.__spectoBackend = "sqlite";
      migrateFromJsonl(sdb);
    }
  })();
  return g.__spectoInit;
}

/** Run a query and return rows. SELECTs return data; writes return []. */
async function query(sql: string, params: any[] = []): Promise<any[]> {
  await init();
  if (g.__spectoBackend === "pg") {
    const res = await g.__spectoPg.query(toPg(sql), params);
    return res.rows;
  }
  const stmt = g.__spectoSqlite.prepare(sql);
  if (/^\s*select/i.test(sql)) return stmt.all(...params) as any[];
  stmt.run(...params);
  return [];
}

async function one(sql: string, params: any[] = []): Promise<any | null> {
  const rows = await query(sql, params);
  return rows[0] ?? null;
}

function parseBBox(json: string | null): BBox | undefined {
  if (!json) return undefined;
  try {
    return JSON.parse(json) as BBox;
  } catch {
    return undefined;
  }
}

/** Best-effort one-time import of the Phase 1 flat-file logs (SQLite/local dev only). */
function migrateFromJsonl(sdb: any): void {
  try {
    const inspN = (sdb.prepare("SELECT COUNT(*) AS n FROM inspections").get() as any).n;
    if (inspN === 0) importJsonl(path.join(DATA_DIR, "inspections.jsonl"), (rec: any) => {
      if (!rec?.id || !rec?.imageRef) return;
      sdb.prepare(
        `INSERT OR IGNORE INTO inspections (id, owner_key, profile_id, profile_name, image_ref, instruction, result_json, backend, created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`
      ).run(rec.id, DEFAULT_OWNER, rec.profileId ?? null, rec.profileName ?? null, rec.imageRef,
            rec.instruction ?? "", JSON.stringify(rec.result ?? {}), rec.backend ?? "vlm", rec.createdAt ?? new Date(0).toISOString());
    });
    const corrN = (sdb.prepare("SELECT COUNT(*) AS n FROM corrections").get() as any).n;
    if (corrN === 0) importJsonl(path.join(DATA_DIR, "feedback.jsonl"), (rec: any) => {
      if (rec?.decision !== "confirm" && rec?.decision !== "reject") return;
      sdb.prepare(
        `INSERT INTO corrections (owner_key, ts, instruction, decision, inspection_id, defect_index, defect_label, defect_type, bbox_json, note, profile_id, profile_name)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(DEFAULT_OWNER, rec.ts ?? new Date(0).toISOString(), rec.instruction ?? "", rec.decision,
            rec.inspectionId ?? null, Number.isInteger(rec.defectIndex) ? rec.defectIndex : null,
            rec.defectLabel ?? null, rec.defectType ?? null, rec.bbox ? JSON.stringify(rec.bbox) : null,
            rec.note ?? null, rec.profileId ?? null, rec.profileName ?? null);
    });
  } catch {
    /* migration is a convenience, never required */
  }
}

function importJsonl(file: string, insert: (rec: any) => void): void {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try { insert(JSON.parse(t)); } catch { /* skip bad line */ }
  }
}

// ─── Inspections ────────────────────────────────────────────────────────────

export async function insertInspection(rec: InspectionRecord, ownerKey = DEFAULT_OWNER): Promise<void> {
  await query(
    `INSERT INTO inspections (id, owner_key, profile_id, profile_name, image_ref, instruction, result_json, backend, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [rec.id, ownerKey, rec.profileId ?? null, rec.profileName ?? null, rec.imageRef, rec.instruction,
     JSON.stringify(rec.result), rec.backend, rec.createdAt]
  );
}

function rowToInspection(r: any): InspectionRecord {
  return {
    id: r.id, profileId: r.profile_id ?? null, profileName: r.profile_name ?? null,
    imageRef: r.image_ref, instruction: r.instruction,
    result: (typeof r.result_json === "string" ? JSON.parse(r.result_json) : r.result_json) as InspectionResult,
    backend: r.backend, createdAt: r.created_at,
  };
}

export async function selectInspections(ownerKey = DEFAULT_OWNER): Promise<InspectionRecord[]> {
  return (await query("SELECT * FROM inspections WHERE owner_key = ?", [ownerKey])).map(rowToInspection);
}

export async function selectInspection(id: string, ownerKey = DEFAULT_OWNER): Promise<InspectionRecord | null> {
  const r = await one("SELECT * FROM inspections WHERE id = ? AND owner_key = ?", [id, ownerKey]);
  return r ? rowToInspection(r) : null;
}

// ─── Corrections (feedback) ─────────────────────────────────────────────────

export async function insertCorrection(rec: FeedbackRecord, ownerKey = DEFAULT_OWNER): Promise<void> {
  await query(
    `INSERT INTO corrections (owner_key, ts, instruction, decision, inspection_id, defect_index, defect_label, defect_type, bbox_json, note, profile_id, profile_name)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [ownerKey, rec.ts, rec.instruction, rec.decision, rec.inspectionId ?? null,
     Number.isInteger(rec.defectIndex) ? rec.defectIndex! : null, rec.defectLabel ?? null,
     rec.defectType ?? null, rec.bbox ? JSON.stringify(rec.bbox) : null, rec.note ?? null,
     rec.profileId ?? null, rec.profileName ?? null]
  );
}

export async function selectCorrections(ownerKey = DEFAULT_OWNER): Promise<FeedbackRecord[]> {
  const rows = await query("SELECT * FROM corrections WHERE owner_key = ? ORDER BY id", [ownerKey]);
  return rows.map((r) => ({
    ts: r.ts, instruction: r.instruction, decision: r.decision,
    inspectionId: r.inspection_id ?? undefined,
    defectIndex: r.defect_index ?? undefined, defectLabel: r.defect_label ?? undefined,
    defectType: r.defect_type ?? undefined, bbox: parseBBox(r.bbox_json),
    note: r.note ?? undefined, profileId: r.profile_id ?? undefined, profileName: r.profile_name ?? undefined,
  }));
}

// ─── Profiles ───────────────────────────────────────────────────────────────

export interface ProfileRow {
  id: string; name: string; instruction: string; references: string[];
  createdAt: string; updatedAt: string; runCount: number; activeModelId: string | null;
}

function rowToProfile(r: any): ProfileRow {
  let references: string[] = [];
  try {
    const p = JSON.parse(r.references_json);
    if (Array.isArray(p)) references = p.filter((x) => typeof x === "string");
  } catch { /* corrupt → [] */ }
  return {
    id: r.id, name: r.name, instruction: r.instruction, references,
    createdAt: r.created_at, updatedAt: r.updated_at,
    runCount: Number(r.run_count), activeModelId: r.active_model_id ?? null,
  };
}

export async function selectProfiles(ownerKey = DEFAULT_OWNER): Promise<ProfileRow[]> {
  return (await query("SELECT * FROM profiles WHERE owner_key = ? ORDER BY updated_at DESC", [ownerKey])).map(rowToProfile);
}

export async function upsertProfile(
  p: { id: string; name: string; instruction: string; references: string[]; createdAt: string; updatedAt: string; runCount: number },
  ownerKey = DEFAULT_OWNER
): Promise<void> {
  await query(
    `INSERT INTO profiles (id, owner_key, name, instruction, references_json, created_at, updated_at, run_count)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, instruction = excluded.instruction,
       references_json = excluded.references_json, updated_at = excluded.updated_at, run_count = excluded.run_count`,
    [p.id, ownerKey, p.name, p.instruction, JSON.stringify(p.references), p.createdAt, p.updatedAt, p.runCount]
  );
}

export async function getProfile(id: string, ownerKey = DEFAULT_OWNER): Promise<ProfileRow | null> {
  const r = await one("SELECT * FROM profiles WHERE id = ? AND owner_key = ?", [id, ownerKey]);
  return r ? rowToProfile(r) : null;
}

export async function deleteProfileRow(id: string, ownerKey = DEFAULT_OWNER): Promise<void> {
  await query("DELETE FROM profiles WHERE id = ? AND owner_key = ?", [id, ownerKey]);
}

export async function bumpProfileRun(id: string, ownerKey = DEFAULT_OWNER): Promise<void> {
  await query("UPDATE profiles SET run_count = run_count + 1, updated_at = ? WHERE id = ? AND owner_key = ?",
    [new Date().toISOString(), id, ownerKey]);
}

export async function setProfileActiveModel(id: string, modelId: string | null, ownerKey = DEFAULT_OWNER): Promise<void> {
  await query("UPDATE profiles SET active_model_id = ? WHERE id = ? AND owner_key = ?", [modelId, id, ownerKey]);
}

// ─── Users & sessions (auth) ─────────────────────────────────────────────────

export interface UserRow { id: string; email: string; passwordHash: string; createdAt: string; }

export async function insertUser(u: UserRow): Promise<void> {
  await query("INSERT INTO users (id, email, password_hash, created_at) VALUES (?,?,?,?)",
    [u.id, u.email, u.passwordHash, u.createdAt]);
}

function rowToUser(r: any): UserRow | null {
  return r ? { id: r.id, email: r.email, passwordHash: r.password_hash, createdAt: r.created_at } : null;
}

export async function getUserByEmail(email: string): Promise<UserRow | null> {
  return rowToUser(await one("SELECT * FROM users WHERE email = ?", [email.toLowerCase()]));
}

export async function getUserById(id: string): Promise<UserRow | null> {
  return rowToUser(await one("SELECT * FROM users WHERE id = ?", [id]));
}

export async function insertSession(token: string, userId: string, createdAt: string, expiresAt: string): Promise<void> {
  await query("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)",
    [token, userId, createdAt, expiresAt]);
}

export async function getSessionUserId(token: string, nowIso: string): Promise<string | null> {
  const r = await one("SELECT user_id, expires_at FROM sessions WHERE token = ?", [token]);
  if (!r) return null;
  if (r.expires_at <= nowIso) { await deleteSession(token); return null; }
  return r.user_id;
}

export async function deleteSession(token: string): Promise<void> {
  await query("DELETE FROM sessions WHERE token = ?", [token]);
}

// ─── Billing (plan per owner) ────────────────────────────────────────────────

export async function getPlan(ownerKey: string): Promise<"free" | "pro"> {
  const r = await one("SELECT plan FROM billing WHERE owner_key = ?", [ownerKey]);
  return r?.plan === "pro" ? "pro" : "free";
}

export async function setPlan(
  ownerKey: string,
  plan: "free" | "pro",
  stripeCustomer?: string | null,
  stripeSub?: string | null
): Promise<void> {
  await query(
    `INSERT INTO billing (owner_key, plan, stripe_customer, stripe_sub, updated_at)
     VALUES (?,?,?,?,?)
     ON CONFLICT(owner_key) DO UPDATE SET plan = excluded.plan,
       stripe_customer = COALESCE(excluded.stripe_customer, billing.stripe_customer),
       stripe_sub = COALESCE(excluded.stripe_sub, billing.stripe_sub),
       updated_at = excluded.updated_at`,
    [ownerKey, plan, stripeCustomer ?? null, stripeSub ?? null, new Date().toISOString()]
  );
}

/** Find the owner behind a Stripe subscription (for subscription.deleted webhooks). */
export async function getOwnerByStripeSub(sub: string): Promise<string | null> {
  const r = await one("SELECT owner_key FROM billing WHERE stripe_sub = ?", [sub]);
  return r?.owner_key ?? null;
}

// ─── Account / data deletion (GDPR) ──────────────────────────────────────────

/** Delete all owner-scoped data (caller deletes the blobs first via image refs). */
export async function deleteAllForOwner(ownerKey: string): Promise<void> {
  for (const table of ["inspections", "corrections", "profiles", "models", "usage_counters", "billing"] as const) {
    await query(`DELETE FROM ${table} WHERE owner_key = ?`, [ownerKey]);
  }
}

/** Delete the user account and its sessions. */
export async function deleteUserCascade(userId: string): Promise<void> {
  await query("DELETE FROM sessions WHERE user_id = ?", [userId]);
  await query("DELETE FROM users WHERE id = ?", [userId]);
}

// ─── Usage (daily quotas) ────────────────────────────────────────────────────

export async function getUsage(ownerKey: string, ymd: string, action: string): Promise<number> {
  const r = await one("SELECT count FROM usage_counters WHERE owner_key = ? AND ymd = ? AND action = ?", [ownerKey, ymd, action]);
  return r ? Number(r.count) : 0;
}

/** Increment and return the new daily count for (owner, action). */
export async function incrementUsage(ownerKey: string, ymd: string, action: string): Promise<number> {
  await query(
    `INSERT INTO usage_counters (owner_key, ymd, action, count) VALUES (?,?,?,1)
     ON CONFLICT(owner_key, ymd, action) DO UPDATE SET count = usage_counters.count + 1`,
    [ownerKey, ymd, action]
  );
  return getUsage(ownerKey, ymd, action);
}

// ─── Models (registry) ───────────────────────────────────────────────────────

function rowToModel(r: any): ModelRecord {
  return {
    id: r.id, profileId: r.profile_id, family: r.family, status: r.status,
    metrics: r.metrics_json ? (typeof r.metrics_json === "string" ? JSON.parse(r.metrics_json) : r.metrics_json) : undefined,
    trainedAt: r.trained_at, trainingSetSize: Number(r.training_set_size),
  };
}

export async function insertModel(m: ModelRecord, ownerKey = DEFAULT_OWNER): Promise<void> {
  await query(
    `INSERT INTO models (id, owner_key, profile_id, family, status, metrics_json, trained_at, training_set_size)
     VALUES (?,?,?,?,?,?,?,?)`,
    [m.id, ownerKey, m.profileId, m.family, m.status, m.metrics ? JSON.stringify(m.metrics) : null, m.trainedAt, m.trainingSetSize]
  );
}

export async function getModel(id: string, ownerKey = DEFAULT_OWNER): Promise<ModelRecord | null> {
  const r = await one("SELECT * FROM models WHERE id = ? AND owner_key = ?", [id, ownerKey]);
  return r ? rowToModel(r) : null;
}

export async function selectModels(profileId: string, ownerKey = DEFAULT_OWNER): Promise<ModelRecord[]> {
  return (await query("SELECT * FROM models WHERE profile_id = ? AND owner_key = ? ORDER BY trained_at DESC", [profileId, ownerKey])).map(rowToModel);
}
