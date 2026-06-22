import { NextResponse } from "next/server";
import { authenticate, startSession } from "@/lib/auth";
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

  if (typeof body.email !== "string" || typeof body.password !== "string") {
    return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
  }

  // Generic message either way — never reveal whether an email is registered.
  const user = await authenticate(body.email, body.password);
  if (!user) return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });

  await startSession(user.id);
  return NextResponse.json({ user });
}
