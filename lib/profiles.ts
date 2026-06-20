// Inspection profiles: a named, reusable QC setup for one part type.
//
// This is the high-mix/low-volume wedge in product form. Instead of re-typing the
// instruction and re-uploading good samples every shift, an operator picks a saved
// profile and the line is configured in one click. References live with the profile,
// so the few-shot comparison is reproducible across runs.
//
// MVP storage is localStorage (per-browser, no backend). The shape is intentionally
// the same data the /api/inspect route already consumes, so promoting this to a
// server-backed table later is a swap behind these functions — nothing else changes.

const STORAGE_KEY = "specto.profiles.v1";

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
}

function isProfile(v: unknown): v is InspectionProfile {
  const p = v as Partial<InspectionProfile> | null;
  return (
    !!p &&
    typeof p.id === "string" &&
    typeof p.name === "string" &&
    typeof p.instruction === "string" &&
    Array.isArray(p.references)
  );
}

function newId(): string {
  // crypto.randomUUID is available in all modern browsers; fall back just in case.
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Read all profiles, newest-updated first. Never throws — returns [] on any problem. */
export function loadProfiles(): InspectionProfile[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isProfile)
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  } catch {
    return [];
  }
}

function persist(profiles: InspectionProfile[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // Quota or serialization failure (large base64 refs) is non-fatal for the MVP;
    // the in-memory session keeps working, we just couldn't persist.
  }
}

/** Create or update a profile by name. Returns the saved profile and the new list. */
export function saveProfile(
  input: { id?: string; name: string; instruction: string; references: string[] }
): { profile: InspectionProfile; profiles: InspectionProfile[] } {
  const now = new Date().toISOString();
  const profiles = loadProfiles();
  const existing = input.id
    ? profiles.find((p) => p.id === input.id)
    : profiles.find((p) => p.name.trim().toLowerCase() === input.name.trim().toLowerCase());

  let profile: InspectionProfile;
  if (existing) {
    profile = {
      ...existing,
      name: input.name.trim(),
      instruction: input.instruction,
      references: input.references.slice(0, 3),
      updatedAt: now,
    };
  } else {
    profile = {
      id: newId(),
      name: input.name.trim(),
      instruction: input.instruction,
      references: input.references.slice(0, 3),
      createdAt: now,
      updatedAt: now,
      runCount: 0,
    };
  }

  const next = [profile, ...profiles.filter((p) => p.id !== profile.id)];
  persist(next);
  return { profile, profiles: next };
}

/** Increment the run counter when a profile is used for an inspection. */
export function markProfileUsed(id: string): InspectionProfile[] {
  const profiles = loadProfiles().map((p) =>
    p.id === id ? { ...p, runCount: p.runCount + 1, updatedAt: new Date().toISOString() } : p
  );
  persist(profiles);
  return profiles;
}

export function deleteProfile(id: string): InspectionProfile[] {
  const next = loadProfiles().filter((p) => p.id !== id);
  persist(next);
  return next;
}
