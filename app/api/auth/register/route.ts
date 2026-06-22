import { NextResponse } from "next/server";
import { register, startSession, validateCredentials } from "@/lib/auth";
import { enforceAuthRate } from "@/lib/ratelimit";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const rate = enforceAuthRate(req);
  if (!rate.ok) {
    return NextResponse.json({ error: "Too many attempts — wait a minute." }, { status: 429 });
  }
  let body: { email?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const invalid = validateCredentials(body.email, body.password);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  try {
    const user = await register(body.email as string, body.password as string);
    await startSession(user.id);
    return NextResponse.json({ user });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Registration failed." }, { status: 409 });
  }
}
