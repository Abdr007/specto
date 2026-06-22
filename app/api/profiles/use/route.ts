// Increment a profile's run counter when it's used for an inspection.

import { NextResponse } from "next/server";
import { bumpProfileRun, selectProfiles } from "@/lib/store/db";
import { getOwnerKey } from "@/lib/tenant";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let id: unknown;
  try {
    id = (await req.json())?.id;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (typeof id !== "string") {
    return NextResponse.json({ error: "Missing profile id." }, { status: 400 });
  }

  const owner = await getOwnerKey();
  await bumpProfileRun(id, owner);
  return NextResponse.json({
    profiles: (await selectProfiles(owner)).map((r) => ({
      id: r.id,
      name: r.name,
      instruction: r.instruction,
      references: r.references,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      runCount: r.runCount,
      activeModelId: r.activeModelId,
    })),
  });
}
