// Server-side inspection profiles (Phase 2). Profiles + their known-good reference
// images now persist in SQLite, owner-scoped, instead of per-browser localStorage —
// so references survive across devices and can form the "normal" class for training.

import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  selectProfiles,
  getProfile,
  upsertProfile,
  deleteProfileRow,
  type ProfileRow,
} from "@/lib/store/db";
import { ensureOwnerKey, getOwnerKey } from "@/lib/tenant";

export const runtime = "nodejs";

const MAX_REFS = 3;

interface SaveBody {
  id?: string;
  name?: string;
  instruction?: string;
  references?: string[];
}

/** Shape returned to the client (matches the InspectionProfile interface). */
function toProfile(r: ProfileRow) {
  return {
    id: r.id,
    name: r.name,
    instruction: r.instruction,
    references: r.references,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    runCount: r.runCount,
    activeModelId: r.activeModelId,
  };
}

/** List profiles, minting the owner cookie on first load. */
export async function GET() {
  const owner = await ensureOwnerKey();
  return NextResponse.json({ profiles: (await selectProfiles(owner)).map(toProfile) });
}

/** Create or update a profile by id, or by name when no id is supplied. */
export async function POST(req: Request) {
  let body: SaveBody;
  try {
    body = (await req.json()) as SaveBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const name = (body.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "Profile name is required." }, { status: 400 });

  const owner = await ensureOwnerKey();
  const now = new Date().toISOString();
  const references = (Array.isArray(body.references) ? body.references : [])
    .filter((r) => typeof r === "string")
    .slice(0, MAX_REFS);

  // Resolve which row we're writing: explicit id, else an existing same-name profile, else new.
  const existing = body.id
    ? await getProfile(body.id, owner)
    : (await selectProfiles(owner)).find((p) => p.name.trim().toLowerCase() === name.toLowerCase()) ?? null;

  const row = {
    id: existing?.id ?? `p_${randomUUID()}`,
    name,
    instruction: body.instruction ?? "",
    references,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    runCount: existing?.runCount ?? 0,
  };
  await upsertProfile(row, owner);

  const saved = await getProfile(row.id, owner);
  return NextResponse.json({
    profile: saved ? toProfile(saved) : toProfile({ ...row, activeModelId: null }),
    profiles: (await selectProfiles(owner)).map(toProfile),
  });
}

/** Delete a profile by ?id=. */
export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing profile id." }, { status: 400 });
  const owner = await getOwnerKey();
  await deleteProfileRow(id, owner);
  return NextResponse.json({ profiles: (await selectProfiles(owner)).map(toProfile) });
}
