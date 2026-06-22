import { NextResponse } from "next/server";
import { authenticate, startSession } from "@/lib/auth";

export const runtime = "nodejs";

export async function POST(req: Request) {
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
