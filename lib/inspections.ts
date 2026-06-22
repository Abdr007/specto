// Server-side log of inspections (data/inspections.jsonl). Each row pairs a stored
// query image (by blob key) with the result it produced, so a later correction can
// be joined back to the exact pixels it judged. Mirrors feedback-store.ts so the two
// logs parse the same way.

import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { InspectionRecord } from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
export const INSPECTIONS_FILE = path.join(DATA_DIR, "inspections.jsonl");

/** Append one inspection record. Best-effort: callers should not fail a request on a log error. */
export async function appendInspection(record: InspectionRecord): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await appendFile(INSPECTIONS_FILE, JSON.stringify(record) + "\n", "utf8");
}

/** Read and parse every valid record. Returns [] if the log is absent. */
export async function readInspections(): Promise<InspectionRecord[]> {
  let raw: string;
  try {
    raw = await readFile(INSPECTIONS_FILE, "utf8");
  } catch {
    return [];
  }

  const out: InspectionRecord[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as InspectionRecord;
      if (rec && typeof rec.id === "string" && typeof rec.imageRef === "string") out.push(rec);
    } catch {
      // skip a single malformed line rather than failing the whole read
    }
  }
  return out;
}

/** Look up one inspection by id (linear scan is fine at MVP scale; Phase 2 indexes it). */
export async function getInspection(id: string): Promise<InspectionRecord | null> {
  const all = await readInspections();
  return all.find((r) => r.id === id) ?? null;
}
