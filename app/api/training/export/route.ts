import { NextResponse } from "next/server";
import { readFeedback } from "@/lib/feedback-store";
import { getOwnerKey } from "@/lib/tenant";
import { buildTrainingSet } from "@/lib/training";

export const runtime = "nodejs";

interface ExportBody {
  /** Profile to export. Omit / null exports the "unassigned" bucket. */
  profileId?: string | null;
  profileName?: string | null;
  /** Number of known-good reference images the client holds for this profile. */
  referenceCount?: number;
}

export async function POST(req: Request) {
  let body: ExportBody;
  try {
    body = (await req.json()) as ExportBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const profileId = body.profileId ?? null;
  const referenceCount = Number.isFinite(body.referenceCount) ? Number(body.referenceCount) : 0;

  const all = await readFeedback(await getOwnerKey());
  const records = all.filter((r) => (r.profileId ?? null) === profileId);

  if (records.length === 0) {
    return NextResponse.json(
      { error: "No captured corrections for this profile yet." },
      { status: 404 }
    );
  }

  // Prefer the name carried on the records; fall back to whatever the client sent.
  const profileName = records.find((r) => r.profileName)?.profileName ?? body.profileName ?? null;

  const set = buildTrainingSet(profileId, profileName, records, referenceCount);

  const filename = `specto-trainingset-${(profileName ?? "unassigned")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")}.json`;

  return new NextResponse(JSON.stringify(set, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
