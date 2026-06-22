// Inspection profiles: a named, reusable QC setup for one part type.
//
// This is the high-mix/low-volume wedge in product form. Instead of re-typing the
// instruction and re-uploading good samples every shift, an operator picks a saved
// profile and the line is configured in one click. References live with the profile,
// so the few-shot comparison is reproducible across runs.
//
// As of Phase 2 these are SERVER-backed (SQLite, owner-scoped via cookie) instead of
// localStorage, so references persist across devices and can form the "normal" class
// for a trained model. The functions stay the same shape — now async — so the swap is
// invisible to callers beyond awaiting them.

export interface InspectionProfile {
  id: string;
  name: string;
  instruction: string;
  /** Known-good reference images (data URLs) for few-shot comparison. */
  references: string[];
  createdAt: string;
  updatedAt: string;
  /** Lightweight usage counter so the most-used profiles can surface first. */
  runCount: number;
  /** Id of the trained model this profile routes through, if it has graduated. */
  activeModelId?: string | null;
}

async function readJson(res: Response): Promise<any> {
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

/** Read all profiles for the current owner, newest-updated first. [] on any problem. */
export async function loadProfiles(): Promise<InspectionProfile[]> {
  try {
    const data = await readJson(await fetch("/api/profiles"));
    return Array.isArray(data?.profiles) ? (data.profiles as InspectionProfile[]) : [];
  } catch {
    return [];
  }
}

/** Create or update a profile. Returns the saved profile and the refreshed list. */
export async function saveProfile(input: {
  id?: string;
  name: string;
  instruction: string;
  references: string[];
}): Promise<{ profile: InspectionProfile; profiles: InspectionProfile[] }> {
  const data = await readJson(
    await fetch("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    })
  );
  return { profile: data.profile as InspectionProfile, profiles: data.profiles as InspectionProfile[] };
}

/** Increment the run counter when a profile is used; returns the refreshed list. */
export async function markProfileUsed(id: string): Promise<InspectionProfile[]> {
  try {
    const data = await readJson(
      await fetch("/api/profiles/use", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      })
    );
    return (data?.profiles as InspectionProfile[]) ?? [];
  } catch {
    return loadProfiles();
  }
}

/** Delete a profile; returns the refreshed list. */
export async function deleteProfile(id: string): Promise<InspectionProfile[]> {
  try {
    const data = await readJson(
      await fetch(`/api/profiles?id=${encodeURIComponent(id)}`, { method: "DELETE" })
    );
    return (data?.profiles as InspectionProfile[]) ?? [];
  } catch {
    return loadProfiles();
  }
}
