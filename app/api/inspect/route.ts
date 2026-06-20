import { NextResponse } from "next/server";
import { runInspection } from "@/lib/inspect";
import type { InspectRequest } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  let body: InspectRequest;
  try {
    body = (await req.json()) as InspectRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body?.image || typeof body.image !== "string") {
    return NextResponse.json({ error: "Missing 'image' (base64 data URL)." }, { status: 400 });
  }

  try {
    const references = Array.isArray(body.references) ? body.references : [];
    const result = await runInspection(body.image, body.instruction ?? "", references);
    return NextResponse.json(result);
  } catch (err: any) {
    const msg = err?.message ?? "Inspection failed.";
    const status = /ANTHROPIC_API_KEY/.test(msg) ? 500 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
