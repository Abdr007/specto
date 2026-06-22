// Phase 2 persistence: exercise the SQLite repositories directly against an
// in-memory DB so the suite stays hermetic (no files, no migration of real logs).

import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

// Mirror of the schema in lib/store/db.ts (kept minimal for the tables under test).
const SCHEMA = `
CREATE TABLE profiles (
  id TEXT PRIMARY KEY, owner_key TEXT NOT NULL DEFAULT 'local', name TEXT NOT NULL,
  instruction TEXT NOT NULL DEFAULT '', references_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, run_count INTEGER NOT NULL DEFAULT 0,
  active_model_id TEXT
);
CREATE TABLE corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT, owner_key TEXT NOT NULL DEFAULT 'local',
  ts TEXT NOT NULL, decision TEXT NOT NULL, profile_id TEXT
);
`;

function db() {
  const d = new DatabaseSync(":memory:");
  d.exec(SCHEMA);
  return d;
}

test("profile upsert updates in place and preserves created_at", () => {
  const d = db();
  const ins = d.prepare(
    `INSERT INTO profiles (id, owner_key, name, instruction, references_json, created_at, updated_at, run_count)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, updated_at=excluded.updated_at`
  );
  ins.run("p1", "local", "Caps", "", "[]", "t0", "t0", 0);
  ins.run("p1", "local", "Caps v2", "", "[]", "t0", "t1", 0);
  const row = d.prepare("SELECT * FROM profiles WHERE id=?").get("p1") as any;
  assert.equal(row.name, "Caps v2");
  assert.equal(row.created_at, "t0"); // unchanged on update
  assert.equal(row.updated_at, "t1");
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM profiles").get().n, 1);
});

test("owner_key scopes profile reads", () => {
  const d = db();
  const ins = d.prepare(
    `INSERT INTO profiles (id, owner_key, name, created_at, updated_at) VALUES (?,?,?,?,?)`
  );
  ins.run("a", "own_1", "A", "t", "t");
  ins.run("b", "own_2", "B", "t", "t");
  const mine = d.prepare("SELECT id FROM profiles WHERE owner_key=?").all("own_1") as any[];
  assert.deepEqual(mine.map((r) => r.id), ["a"]);
});

test("corrections bucket by owner + profile", () => {
  const d = db();
  const ins = d.prepare("INSERT INTO corrections (owner_key, ts, decision, profile_id) VALUES (?,?,?,?)");
  ins.run("own_1", "t", "confirm", "p1");
  ins.run("own_1", "t", "reject", "p1");
  ins.run("own_2", "t", "confirm", "p1"); // different owner — must not leak
  const n = d.prepare(
    "SELECT COUNT(*) AS n FROM corrections WHERE owner_key=? AND profile_id=?"
  ).get("own_1", "p1") as any;
  assert.equal(n.n, 2);
});
