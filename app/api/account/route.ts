// Account & data deletion (GDPR "right to erasure"). Authenticated user can wipe
// their account and ALL their data: inspected images (blobs), inspections,
// corrections, profiles, trained-model registry rows, usage counters, sessions,
// and the user row.

import { NextResponse } from "next/server";
import { currentUser, endSession } from "@/lib/auth";
import { selectInspections, deleteAllForOwner, deleteUserCascade } from "@/lib/store/db";
import { deleteImage } from "@/lib/store/blob";

export const runtime = "nodejs";

export async function DELETE() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const owner = `user_${user.id}`;

  // Blobs first (DB rows hold the keys), then all owner-scoped rows, then the account.
  const inspections = await selectInspections(owner);
  for (const insp of inspections) {
    try {
      await deleteImage(insp.imageRef);
    } catch {
      /* best-effort per image */
    }
  }
  await deleteAllForOwner(owner);
  await deleteUserCascade(user.id);
  await endSession(); // clear the session cookie

  return NextResponse.json({ ok: true, deletedImages: inspections.length });
}
