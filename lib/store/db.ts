// Persistence layer (Phase 2). Backs the learning loop with SQLite instead of
// flat JSONL + localStorage, so inspections, corrections, profiles, and trained
// models live in one queryable, owner-scoped store.
//
// Uses Node's built-in node:sqlite (no native build). The repository functions
// below are the only surface callers touch — promoting to Postgres/Neon later is
// a swap behind them, exactly like lib/store/blob.ts does for images.

import { DatabaseSync } from "node:sqlite";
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

/** Default owner before auth exists — single-tenant dev bucket. */
export const DEFAULT_OWNER = "local";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS inspections (
  id            TEXT PRIMARY KEY,
  owner_key     TEXT NOT NULL DEFAULT 'local',
  profile_id    TEXT,
  profile_name  TEXT,
  image_ref     TEXT NOT NULL,
  instruction   TEXT NOT NULL DEFAULT '',
  result_json   TEXT NOT NULL,
  backend       TEXT NOT NULL DEFAULT 'vlm',
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inspections_owner ON inspections(owner_key);

CREATE TABLE IF NOT EXISTS corrections (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_key     TEXT NOT NULL DEFAULT 'local',
  ts            TEXT NOT NULL,
  instruction   TEXT NOT NULL DEFAULT '',
  decision      TEXT NOT NULL,
  inspection_id TEXT,
  defect_index  INTEGER,
  defect_label  TEXT,
  defect_type   TEXT,
  bbox_json     TEXT,
  note          TEXT,
  profile_id    TEXT,
  profile_name  TEXT
);
CREATE INDEX IF NOT EXISTS idx_corrections_owner_profile ON corrections(owner_key, profile_id);

CREATE TABLE IF NOT EXISTS profiles (
  id              TEXT PRIMARY KEY,
  owner_key       TEXT NOT NULL DEFAULT 'local',
  name            TEXT NOT NULL,
  instruction     TEXT NOT NULL DEFAULT '',
  references_json TEXT NOT NULL DEFAULT '[]',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  run_count       INTEGER NOT NULL DEFAULT 0,
  active_model_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_profiles_owner ON profiles(owner_key);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS models (
  id                TEXT PRIMARY KEY,
  owner_key         TEXT NOT NULL DEFAULT 'local',
  profile_id        TEXT NOT NULL,
  family            TEXT NOT NULL,
  status            TEXT NOT NULL,
  metrics_json      TEXT,
  trained_at        TEXT NOT NULL,
  training_set_size INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_models_owner_profile ON models(owner_key, profile_id);
`;

// Dev hot-reload re-imports modules; keep one connection on the global so we don't
// open a new handle (and re-run migration) on every reload.
const g = globalThis as unknown as { __spectoDb?: DatabaseSync };

function connect(): DatabaseSync {
  if (g.__spectoDb) return g.__spectoDb;
  mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_FILE);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  migrateFromJsonl(db);
  g.__spectoDb = db;
  return db;
}

/** Lazily-opened connection. */
export function getDb(): DatabaseSync {
  return connect();
}

/**
 * One-time best-effort import of the Phase 1 flat-file logs, so a dev who already
 * captured data doesn't lose it. Runs only when the target table is still empty.
 */
function migrateFromJsonl(db: DatabaseSync): void {
  try {
    const inspCount = (db.prepare("SELECT COUNT(*) AS n FROM inspections").get() as { n: number }).n;
    if (inspCount === 0) importJsonl(db, path.join(DATA_DIR, "inspections.jsonl"), (rec: any) => {
      if (!rec?.id || !rec?.imageRef) return;
      db.prepare(
        `INSERT OR IGNORE INTO inspections
         (id, owner_key, profile_id, profile_name, image_ref, instruction, result_json, backend, created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`
      ).run(
        rec.id, DEFAULT_OWNER, rec.profileId ?? null, rec.profileName ?? null,
        rec.imageRef, rec.instruction ?? "", JSON.stringify(rec.result ?? {}),
        rec.backend ?? "vlm", rec.createdAt ?? new Date(0).toISOString()
      );
    });

    const corrCount = (db.prepare("SELECT COUNT(*) AS n FROM corrections").get() as { n: number }).n;
    if (corrCount === 0) importJsonl(db, path.join(DATA_DIR, "feedback.jsonl"), (rec: any) => {
      if (rec?.decision !== "confirm" && rec?.decision !== "reject") return;
      db.prepare(
        `INSERT INTO corrections
         (owner_key, ts, instruction, decision, inspection_id, defect_index, defect_label, defect_type, bbox_json, note, profile_id, profile_name)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        DEFAULT_OWNER, rec.ts ?? new Date(0).toISOString(), rec.instruction ?? "", rec.decision,
        rec.inspectionId ?? null, Number.isInteger(rec.defectIndex) ? rec.defectIndex : null,
        rec.defectLabel ?? null, rec.defectType ?? null,
        rec.bbox ? JSON.stringify(rec.bbox) : null, rec.note ?? null,
        rec.profileId ?? null, rec.profileName ?? null
      );
    });
  } catch {
    // Migration is a convenience, never a hard requirement — ignore any failure.
  }
}

function importJsonl(_db: DatabaseSync, file: string, insert: (rec: any) => void): void {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return; // no legacy log — nothing to import
  }
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      insert(JSON.parse(trimmed));
    } catch {
      // skip a malformed line
    }
  }
}

function parseBBox(json: string | null): BBox | undefined {
  if (!json) return undefined;
  try {
    return JSON.parse(json) as BBox;
  } catch {
    return undefined;
  }
}

// ─── Inspections ────────────────────────────────────────────────────────────

export function insertInspection(rec: InspectionRecord, ownerKey: string = DEFAULT_OWNER): void {
  getDb()
    .prepare(
      `INSERT INTO inspections
       (id, owner_key, profile_id, profile_name, image_ref, instruction, result_json, backend, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .run(
      rec.id, ownerKey, rec.profileId ?? null, rec.profileName ?? null, rec.imageRef,
      rec.instruction, JSON.stringify(rec.result), rec.backend, rec.createdAt
    );
}

function rowToInspection(r: any): InspectionRecord {
  return {
    id: r.id,
    profileId: r.profile_id ?? null,
    profileName: r.profile_name ?? null,
    imageRef: r.image_ref,
    instruction: r.instruction,
    result: JSON.parse(r.result_json) as InspectionResult,
    backend: r.backend,
    createdAt: r.created_at,
  };
}

export function selectInspections(ownerKey: string = DEFAULT_OWNER): InspectionRecord[] {
  return (getDb().prepare("SELECT * FROM inspections WHERE owner_key = ?").all(ownerKey) as any[]).map(
    rowToInspection
  );
}

export function selectInspection(id: string, ownerKey: string = DEFAULT_OWNER): InspectionRecord | null {
  const row = getDb()
    .prepare("SELECT * FROM inspections WHERE id = ? AND owner_key = ?")
    .get(id, ownerKey) as any;
  return row ? rowToInspection(row) : null;
}

// ─── Corrections (feedback) ─────────────────────────────────────────────────

export function insertCorrection(rec: FeedbackRecord, ownerKey: string = DEFAULT_OWNER): void {
  getDb()
    .prepare(
      `INSERT INTO corrections
       (owner_key, ts, instruction, decision, inspection_id, defect_index, defect_label, defect_type, bbox_json, note, profile_id, profile_name)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      ownerKey, rec.ts, rec.instruction, rec.decision, rec.inspectionId ?? null,
      Number.isInteger(rec.defectIndex) ? rec.defectIndex! : null, rec.defectLabel ?? null,
      rec.defectType ?? null, rec.bbox ? JSON.stringify(rec.bbox) : null, rec.note ?? null,
      rec.profileId ?? null, rec.profileName ?? null
    );
}

export function selectCorrections(ownerKey: string = DEFAULT_OWNER): FeedbackRecord[] {
  return (
    getDb().prepare("SELECT * FROM corrections WHERE owner_key = ? ORDER BY id").all(ownerKey) as any[]
  ).map((r) => ({
    ts: r.ts,
    instruction: r.instruction,
    decision: r.decision,
    inspectionId: r.inspection_id ?? undefined,
    defectIndex: r.defect_index ?? undefined,
    defectLabel: r.defect_label ?? undefined,
    defectType: r.defect_type ?? undefined,
    bbox: parseBBox(r.bbox_json),
    note: r.note ?? undefined,
    profileId: r.profile_id ?? undefined,
    profileName: r.profile_name ?? undefined,
  }));
}

// ─── Profiles ───────────────────────────────────────────────────────────────

export interface ProfileRow {
  id: string;
  name: string;
  instruction: string;
  references: string[];
  createdAt: string;
  updatedAt: string;
  runCount: number;
  activeModelId: string | null;
}

function rowToProfile(r: any): ProfileRow {
  let references: string[] = [];
  try {
    const parsed = JSON.parse(r.references_json);
    if (Array.isArray(parsed)) references = parsed.filter((x) => typeof x === "string");
  } catch {
    /* corrupt JSON → empty refs */
  }
  return {
    id: r.id,
    name: r.name,
    instruction: r.instruction,
    references,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    runCount: r.run_count,
    activeModelId: r.active_model_id ?? null,
  };
}

export function selectProfiles(ownerKey: string = DEFAULT_OWNER): ProfileRow[] {
  return (
    getDb()
      .prepare("SELECT * FROM profiles WHERE owner_key = ? ORDER BY updated_at DESC")
      .all(ownerKey) as any[]
  ).map(rowToProfile);
}

export function upsertProfile(
  p: { id: string; name: string; instruction: string; references: string[]; createdAt: string; updatedAt: string; runCount: number },
  ownerKey: string = DEFAULT_OWNER
): void {
  getDb()
    .prepare(
      `INSERT INTO profiles (id, owner_key, name, instruction, references_json, created_at, updated_at, run_count)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         instruction = excluded.instruction,
         references_json = excluded.references_json,
         updated_at = excluded.updated_at,
         run_count = excluded.run_count`
    )
    .run(
      p.id, ownerKey, p.name, p.instruction, JSON.stringify(p.references),
      p.createdAt, p.updatedAt, p.runCount
    );
}

export function getProfile(id: string, ownerKey: string = DEFAULT_OWNER): ProfileRow | null {
  const row = getDb()
    .prepare("SELECT * FROM profiles WHERE id = ? AND owner_key = ?")
    .get(id, ownerKey) as any;
  return row ? rowToProfile(row) : null;
}

export function deleteProfileRow(id: string, ownerKey: string = DEFAULT_OWNER): void {
  getDb().prepare("DELETE FROM profiles WHERE id = ? AND owner_key = ?").run(id, ownerKey);
}

export function bumpProfileRun(id: string, ownerKey: string = DEFAULT_OWNER): void {
  getDb()
    .prepare(
      "UPDATE profiles SET run_count = run_count + 1, updated_at = ? WHERE id = ? AND owner_key = ?"
    )
    .run(new Date().toISOString(), id, ownerKey);
}

export function setProfileActiveModel(
  id: string,
  modelId: string | null,
  ownerKey: string = DEFAULT_OWNER
): void {
  getDb()
    .prepare("UPDATE profiles SET active_model_id = ? WHERE id = ? AND owner_key = ?")
    .run(modelId, id, ownerKey);
}

// ─── Users & sessions (auth) ─────────────────────────────────────────────────

export interface UserRow {
  id: string;
  email: string;
  passwordHash: string;
  createdAt: string;
}

export function insertUser(u: UserRow): void {
  getDb()
    .prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?,?,?,?)")
    .run(u.id, u.email, u.passwordHash, u.createdAt);
}

function rowToUser(r: any): UserRow | null {
  return r ? { id: r.id, email: r.email, passwordHash: r.password_hash, createdAt: r.created_at } : null;
}

export function getUserByEmail(email: string): UserRow | null {
  return rowToUser(getDb().prepare("SELECT * FROM users WHERE email = ?").get(email.toLowerCase()));
}

export function getUserById(id: string): UserRow | null {
  return rowToUser(getDb().prepare("SELECT * FROM users WHERE id = ?").get(id));
}

export function insertSession(token: string, userId: string, createdAt: string, expiresAt: string): void {
  getDb()
    .prepare("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)")
    .run(token, userId, createdAt, expiresAt);
}

/** Resolve a session token to its user id if the session exists and hasn't expired. */
export function getSessionUserId(token: string, nowIso: string): string | null {
  const row = getDb()
    .prepare("SELECT user_id, expires_at FROM sessions WHERE token = ?")
    .get(token) as any;
  if (!row) return null;
  if (row.expires_at <= nowIso) {
    deleteSession(token);
    return null;
  }
  return row.user_id;
}

export function deleteSession(token: string): void {
  getDb().prepare("DELETE FROM sessions WHERE token = ?").run(token);
}

// ─── Models (registry — populated in Phases 3/4) ─────────────────────────────

export function insertModel(m: ModelRecord, ownerKey: string = DEFAULT_OWNER): void {
  getDb()
    .prepare(
      `INSERT INTO models (id, owner_key, profile_id, family, status, metrics_json, trained_at, training_set_size)
       VALUES (?,?,?,?,?,?,?,?)`
    )
    .run(
      m.id, ownerKey, m.profileId, m.family, m.status,
      m.metrics ? JSON.stringify(m.metrics) : null, m.trainedAt, m.trainingSetSize
    );
}

function rowToModel(r: any): ModelRecord {
  return {
    id: r.id,
    profileId: r.profile_id,
    family: r.family,
    status: r.status,
    metrics: r.metrics_json ? JSON.parse(r.metrics_json) : undefined,
    trainedAt: r.trained_at,
    trainingSetSize: r.training_set_size,
  };
}

export function getModel(id: string, ownerKey: string = DEFAULT_OWNER): ModelRecord | null {
  const row = getDb().prepare("SELECT * FROM models WHERE id = ? AND owner_key = ?").get(id, ownerKey) as any;
  return row ? rowToModel(row) : null;
}

export function selectModels(profileId: string, ownerKey: string = DEFAULT_OWNER): ModelRecord[] {
  return (
    getDb()
      .prepare("SELECT * FROM models WHERE profile_id = ? AND owner_key = ? ORDER BY trained_at DESC")
      .all(profileId, ownerKey) as any[]
  ).map(rowToModel);
}
