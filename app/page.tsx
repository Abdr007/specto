"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Defect,
  InspectionResult,
  Severity,
  Verdict,
  FeedbackStatsResponse,
  ProfileStats,
} from "@/lib/types";
import {
  loadProfiles,
  saveProfile,
  deleteProfile,
  markProfileUsed,
  type InspectionProfile,
} from "@/lib/profiles";
import { downscaleImage } from "@/lib/downscale";

const SEVERITY_COLOR: Record<Severity, string> = {
  low: "#3b82f6",
  medium: "#eab308",
  high: "#f97316",
  critical: "#ef4444",
};

const VERDICT_STYLE: Record<Verdict, { label: string; cls: string }> = {
  pass: { label: "PASS", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40" },
  fail: { label: "FAIL", cls: "bg-red-500/15 text-red-300 border-red-500/40" },
  uncertain: { label: "UNCERTAIN", cls: "bg-amber-500/15 text-amber-300 border-amber-500/40" },
};

// Cross-domain examples — Specto inspects anything, not just factory parts.
// The breadth is the pitch: one tool for QC, field, logistics, insurance, agriculture, docs.
const EXAMPLES: { tag: string; text: string }[] = [
  { tag: "🏭 Manufacturing", text: "Inspect this part for scratches, dents, cracks, or discoloration." },
  { tag: "☀️ Solar / field", text: "Find cracked cells, hot spots, or debris on this solar panel." },
  { tag: "📦 Logistics", text: "Is this package damaged — dents, tears, crushing, or a broken seal?" },
  { tag: "🚗 Vehicle damage", text: "Find dents, scratches, and paint damage on this car for a claim." },
  { tag: "🥦 Agriculture", text: "Spot bruising, rot, mold, or pest damage on this produce." },
  { tag: "🏗️ Construction", text: "Check this weld/surface for cracks, gaps, corrosion, or misalignment." },
  { tag: "📄 Documents", text: "Check this label/form is filled, legible, and not torn or smudged." },
  { tag: "💊 Pharma / lab", text: "Inspect this blister pack for missing pills, deformities, or seal breaks." },
];

type FeedbackState = Record<number, "confirm" | "reject">;

export default function Home() {
  const [image, setImage] = useState<string | null>(null);
  const [references, setReferences] = useState<string[]>([]);
  const [instruction, setInstruction] = useState("");
  const [result, setResult] = useState<InspectionResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState>({});
  const [profiles, setProfiles] = useState<InspectionProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [stats, setStats] = useState<FeedbackStatsResponse | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const refFileRef = useRef<HTMLInputElement>(null);

  const MAX_REFS = 3;

  // Pull the aggregated learning-loop stats (confirmed corrections per profile).
  const refreshStats = useCallback(async () => {
    try {
      const res = await fetch("/api/feedback/stats");
      if (res.ok) setStats((await res.json()) as FeedbackStatsResponse);
    } catch {
      /* best-effort: the readiness panel just won't update */
    }
  }, []);

  // Load saved inspection profiles + learning-loop stats on mount (client-only).
  useEffect(() => {
    loadProfiles().then(setProfiles);
    refreshStats();
  }, [refreshStats]);

  const applyProfile = useCallback((p: InspectionProfile) => {
    setActiveProfileId(p.id);
    setInstruction(p.instruction);
    setReferences(p.references.slice(0, MAX_REFS));
    setResult(null);
    setFeedback({});
    setError(null);
  }, []);

  const saveCurrentProfile = useCallback(async () => {
    const active = profiles.find((p) => p.id === activeProfileId);
    const suggested = active?.name ?? "";
    const name = window.prompt("Name this inspection profile (part type):", suggested)?.trim();
    if (!name) return;
    const { profile, profiles: next } = await saveProfile({
      id: active && active.name === name ? active.id : undefined,
      name,
      instruction,
      references,
    });
    setProfiles(next);
    setActiveProfileId(profile.id);
  }, [profiles, activeProfileId, instruction, references]);

  const removeProfile = useCallback(
    async (id: string) => {
      const next = await deleteProfile(id);
      setProfiles(next);
      if (activeProfileId === id) setActiveProfileId(null);
    },
    [activeProfileId]
  );

  const onRefFiles = useCallback((files: FileList | null) => {
    if (!files?.length) return;
    const slots = MAX_REFS - references.length;
    Array.from(files)
      .filter((f) => f.type.startsWith("image/"))
      .slice(0, slots)
      .forEach(async (file) => {
        try {
          const dataUrl = await downscaleImage(file);
          setReferences((r) => (r.length >= MAX_REFS ? r : [...r, dataUrl]));
        } catch {
          setError("Couldn't read one of the reference images.");
        }
      });
  }, [references.length]);

  const onFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please choose an image file.");
      return;
    }
    try {
      const dataUrl = await downscaleImage(file);
      setImage(dataUrl);
      setResult(null);
      setFeedback({});
      setError(null);
    } catch {
      setError("Couldn't read that image. Try another file.");
    }
  }, []);

  const inspect = useCallback(async () => {
    if (!image) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setFeedback({});
    try {
      const active = profiles.find((p) => p.id === activeProfileId);
      const res = await fetch("/api/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image,
          instruction,
          references,
          profileId: active?.id ?? null,
          profileName: active?.name ?? null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Inspection failed.");
      setResult(data as InspectionResult);
      if (activeProfileId) markProfileUsed(activeProfileId).then(setProfiles);
    } catch (err: any) {
      setError(err?.message ?? "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }, [image, instruction, references, activeProfileId, profiles]);

  const sendFeedback = useCallback(
    async (idx: number, decision: "confirm" | "reject", defect: Defect) => {
      setFeedback((f) => ({ ...f, [idx]: decision }));
      const active = profiles.find((p) => p.id === activeProfileId);
      try {
        await fetch("/api/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            instruction,
            decision,
            inspectionId: result?.inspectionId,
            defectIndex: idx,
            defectLabel: defect.label,
            defectType: defect.type,
            bbox: defect.bbox,
            profileId: active?.id,
            profileName: active?.name,
          }),
        });
        refreshStats();
      } catch {
        /* non-blocking: the capture log is best-effort in the MVP */
      }
    },
    [instruction, profiles, activeProfileId, refreshStats, result]
  );

  // Learning-loop stats for the currently selected profile (or the unassigned bucket).
  const activeStat: ProfileStats | undefined = stats?.profiles.find((s) =>
    activeProfileId ? s.profileId === activeProfileId : s.profileId === null
  );

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <header className="mb-8">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-md bg-white text-black grid place-items-center font-bold">S</div>
            <h1 className="text-xl font-semibold tracking-tight">Specto</h1>
          </div>
          <AuthBar />
        </div>
        <p className="mt-2 text-sm text-neutral-400">
          Inspect <span className="text-neutral-200">anything</span> — a part, a panel, a package, produce, a claim.
          Upload an image, describe what good looks like, get problems localized and explained.{" "}
          <span className="text-neutral-200">No training, no setup.</span>
        </p>
      </header>

      {/* Inspection profiles — pick a saved part type to configure the line in one click. */}
      <section className="mb-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-medium text-neutral-400">Inspection profiles</h2>
          <button
            onClick={saveCurrentProfile}
            disabled={!instruction.trim() && references.length === 0}
            className="rounded-lg border border-neutral-800 px-2.5 py-1 text-[11px] text-neutral-300 transition enabled:hover:border-neutral-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {activeProfileId ? "Update / save as…" : "Save current as profile"}
          </button>
        </div>
        {profiles.length === 0 ? (
          <p className="mt-2 text-[11px] text-neutral-600">
            No saved profiles yet. Set an instruction + good samples, then save it as a reusable part type.
          </p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {profiles.map((p) => {
              const active = p.id === activeProfileId;
              return (
                <div
                  key={p.id}
                  className={`group flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition ${
                    active
                      ? "border-white/60 bg-white/10 text-neutral-100"
                      : "border-neutral-800 text-neutral-400 hover:border-neutral-600 hover:text-neutral-200"
                  }`}
                >
                  <button onClick={() => applyProfile(p)} className="flex items-center gap-1.5">
                    <span className="font-medium">{p.name}</span>
                    {p.references.length > 0 && (
                      <span className="rounded bg-emerald-500/15 px-1 text-[9px] font-semibold text-emerald-300">
                        {p.references.length} ref
                      </span>
                    )}
                    {p.activeModelId && (
                      <span
                        title="Graduated — inspections run on this profile's trained model"
                        className="rounded bg-violet-500/15 px-1 text-[9px] font-semibold text-violet-300"
                      >
                        ● model
                      </span>
                    )}
                    {p.runCount > 0 && <span className="text-neutral-600">·{p.runCount}</span>}
                  </button>
                  <button
                    onClick={() => removeProfile(p.id)}
                    aria-label={`Delete ${p.name}`}
                    className="text-neutral-600 opacity-0 transition hover:text-red-400 group-hover:opacity-100"
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Fine-tune readiness: the self-improvement flywheel, made visible. */}
        {activeStat && activeStat.confirmed > 0 && stats && (
          <TrainReadiness stat={activeStat} threshold={stats.threshold} referenceCount={references.length} />
        )}
      </section>

      {/* Uploader */}
      <section
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          onFile(e.dataTransfer.files?.[0]);
        }}
        className="rounded-2xl border border-neutral-800 bg-neutral-950/60 p-4"
      >
        {!image ? (
          <button
            onClick={() => fileRef.current?.click()}
            className="flex w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-neutral-700 py-14 text-center transition hover:border-neutral-500 hover:bg-neutral-900/40"
          >
            <span className="text-3xl">📷</span>
            <span className="text-sm text-neutral-300">Drop an image, or click to upload / take a photo</span>
            <span className="text-xs text-neutral-500">JPEG · PNG · WebP</span>
          </button>
        ) : (
          <ImageStage image={image} result={result} hovered={hovered} setHovered={setHovered} />
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => onFile(e.target.files?.[0] ?? undefined)}
        />
        {image && (
          <button
            onClick={() => fileRef.current?.click()}
            className="mt-3 text-xs text-neutral-400 underline-offset-2 hover:underline"
          >
            Choose a different image
          </button>
        )}
      </section>

      {/* Instruction */}
      <section className="mt-4">
        <label className="text-xs font-medium text-neutral-400">What should a good part look like? (instruction)</label>
        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          rows={2}
          placeholder="e.g. The cap should be fully sealed and the label straight with no tears."
          className="mt-1 w-full resize-none rounded-xl border border-neutral-800 bg-neutral-950/60 px-3 py-2.5 text-sm text-neutral-100 outline-none placeholder:text-neutral-600 focus:border-neutral-600"
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.tag}
              onClick={() => setInstruction(ex.text)}
              title={ex.text}
              className="rounded-full border border-neutral-800 px-2.5 py-1 text-[11px] text-neutral-400 transition hover:border-neutral-600 hover:text-neutral-200"
            >
              {ex.tag}
            </button>
          ))}
        </div>
      </section>

      {/* Reference / few-shot samples */}
      <section className="mt-4 rounded-2xl border border-neutral-800 bg-neutral-950/40 p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xs font-medium text-neutral-300">
              Known-good samples <span className="text-neutral-600">(optional · few-shot)</span>
            </h2>
            <p className="mt-0.5 text-[11px] text-neutral-500">
              Add 1–3 photos of a <span className="text-neutral-300">good</span> part. Specto compares against them and
              cuts false alarms.
            </p>
          </div>
          <span className="shrink-0 text-[11px] text-neutral-500">
            {references.length}/{MAX_REFS}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {references.map((ref, i) => (
            <div key={i} className="group relative h-16 w-16 overflow-hidden rounded-lg border border-emerald-500/30">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ref} alt={`reference ${i + 1}`} className="h-full w-full object-cover" />
              <button
                onClick={() => setReferences((r) => r.filter((_, j) => j !== i))}
                className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-xs text-white opacity-0 transition group-hover:opacity-100"
                aria-label="Remove reference"
              >
                ✕
              </button>
              <span className="absolute bottom-0 left-0 right-0 bg-emerald-500/80 text-center text-[9px] font-semibold text-black">
                GOOD
              </span>
            </div>
          ))}
          {references.length < MAX_REFS && (
            <button
              onClick={() => refFileRef.current?.click()}
              className="grid h-16 w-16 place-items-center rounded-lg border border-dashed border-neutral-700 text-neutral-500 transition hover:border-neutral-500 hover:text-neutral-300"
            >
              <span className="text-xl leading-none">+</span>
            </button>
          )}
        </div>
        <input
          ref={refFileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            onRefFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </section>

      <button
        onClick={inspect}
        disabled={!image || loading}
        className="mt-5 w-full rounded-xl bg-white py-3 text-sm font-semibold text-black transition enabled:hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {loading ? "Inspecting…" : references.length > 0 ? `Inspect against ${references.length} good sample${references.length === 1 ? "" : "s"}` : "Inspect"}
      </button>

      {error && (
        <p className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>
      )}

      {/* Results */}
      {result && (
        <section className="mt-6 animate-fade-up">
          <div className="flex items-center justify-between gap-3">
            <span className={`rounded-md border px-2.5 py-1 text-xs font-bold tracking-wide ${VERDICT_STYLE[result.verdict].cls}`}>
              {VERDICT_STYLE[result.verdict].label}
            </span>
            <span className="text-[11px] text-neutral-500">
              {result.backend === "trained" ? (
                <span className="mr-1 rounded bg-violet-500/15 px-1.5 py-0.5 font-medium text-violet-300">trained model</span>
              ) : result.referenceCount > 0 ? (
                <span className="mr-1 rounded bg-emerald-500/15 px-1.5 py-0.5 font-medium text-emerald-300">
                  few-shot · {result.referenceCount} ref
                </span>
              ) : (
                <span className="mr-1 rounded bg-neutral-800 px-1.5 py-0.5 font-medium text-neutral-400">zero-shot</span>
              )}
              {result.defects.length} finding{result.defects.length === 1 ? "" : "s"} · {result.latencyMs} ms
            </span>
          </div>
          {result.summary && <p className="mt-3 text-sm text-neutral-300">{result.summary}</p>}

          <div className="mt-4 space-y-3">
            {result.defects.map((d, i) => (
              <article
                key={i}
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(null)}
                className="animate-fade-up rounded-xl border border-neutral-800 bg-neutral-950/60 p-3.5"
                style={{ animationDelay: `${i * 60}ms` }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: SEVERITY_COLOR[d.severity] }} />
                    <h3 className="text-sm font-semibold text-neutral-100">{d.label}</h3>
                  </div>
                  <span className="shrink-0 text-[11px] uppercase tracking-wide text-neutral-500">
                    {d.severity} · {Math.round(d.confidence * 100)}%
                  </span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-neutral-400">{d.reasoning}</p>

                <div className="mt-3 flex items-center gap-2">
                  <button
                    onClick={() => sendFeedback(i, "confirm", d)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      feedback[i] === "confirm"
                        ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
                        : "border-neutral-800 text-neutral-300 hover:border-emerald-500/50"
                    }`}
                  >
                    ✓ Real defect
                  </button>
                  <button
                    onClick={() => sendFeedback(i, "reject", d)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      feedback[i] === "reject"
                        ? "border-red-500/60 bg-red-500/15 text-red-300"
                        : "border-neutral-800 text-neutral-300 hover:border-red-500/50"
                    }`}
                  >
                    ✕ False alarm
                  </button>
                  {feedback[i] && <span className="text-[11px] text-neutral-500">logged → trains the model</span>}
                </div>
              </article>
            ))}

            {result.defects.length === 0 && (
              <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-6 text-center text-sm text-emerald-300/90">
                No defects found. Part looks good.
              </p>
            )}
          </div>
        </section>
      )}

      <footer className="mt-12 border-t border-neutral-900 pt-4 text-[11px] text-neutral-600">
        Specto MVP · zero-shot reasoning + localization · corrections captured to <code>data/feedback.jsonl</code> (the
        learning-loop seed).
      </footer>
    </main>
  );
}

/**
 * The self-improvement flywheel, made visible. As operators confirm real defects,
 * a profile accrues labeled examples; once it crosses the threshold it has earned
 * enough signal to graduate from zero/few-shot to a tuned detector.
 */
function TrainReadiness({
  stat,
  threshold,
  referenceCount,
}: {
  stat: ProfileStats;
  threshold: number;
  referenceCount: number;
}) {
  const pct = Math.min(100, Math.round((stat.confirmed / threshold) * 100));
  const ready = stat.trainReady;
  const [exporting, setExporting] = useState(false);

  const exportTrainingSet = useCallback(async () => {
    setExporting(true);
    try {
      const res = await fetch("/api/training/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: stat.profileId,
          profileName: stat.profileName,
          referenceCount,
        }),
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const match = /filename="([^"]+)"/.exec(disposition);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = match?.[1] ?? "specto-trainingset.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      /* best-effort download */
    } finally {
      setExporting(false);
    }
  }, [stat.profileId, stat.profileName, referenceCount]);

  return (
    <div
      className={`mt-3 rounded-xl border p-3 ${
        ready ? "border-emerald-500/40 bg-emerald-500/5" : "border-neutral-800 bg-neutral-950/40"
      }`}
    >
      <div className="flex items-center justify-between text-[11px]">
        <span className={ready ? "font-semibold text-emerald-300" : "text-neutral-300"}>
          {ready ? "✓ Ready to fine-tune" : "Learning from corrections"}
        </span>
        <span className="text-neutral-500">
          {stat.confirmed}/{threshold} confirmed
          {stat.rejected > 0 && <span className="text-neutral-600"> · {stat.rejected} false-alarm</span>}
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-neutral-800">
        <div
          className={`h-full rounded-full transition-all ${ready ? "bg-emerald-400" : "bg-neutral-400"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-2 text-[11px] text-neutral-500">
        {ready ? (
          <>
            Enough labeled examples to train a dedicated model for this part type
            {stat.defectTypes.length > 0 && <> ({stat.defectTypes.join(", ")})</>}. Pure zero-shot graduates to a tuned
            detector here.
          </>
        ) : (
          <>
            {stat.remainingToReady} more confirmed defect{stat.remainingToReady === 1 ? "" : "s"} until this profile can
            train its own model.
          </>
        )}
      </p>
      <button
        onClick={exportTrainingSet}
        disabled={exporting}
        className={`mt-2.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
          ready
            ? "border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/10"
            : "border-neutral-800 text-neutral-400 hover:border-neutral-600 hover:text-neutral-200"
        }`}
      >
        {exporting ? "Exporting…" : "↓ Export labeled training set"}
      </button>
    </div>
  );
}

/**
 * Compact auth control in the header. Reloads on auth change so all data re-fetches
 * under the new owner (logged-in users own a durable per-account tenant).
 */
function AuthBar() {
  const [email, setEmail] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => setEmail(d?.user?.email ?? null))
      .catch(() => {});
  }, []);

  const submit = useCallback(
    async (mode: "login" | "register") => {
      setBusy(true);
      setErr(null);
      try {
        const res = await fetch(`/api/auth/${mode}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error ?? "Failed.");
        window.location.reload();
      } catch (e: any) {
        setErr(e?.message ?? "Failed.");
      } finally {
        setBusy(false);
      }
    },
    [form]
  );

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.reload();
  }, []);

  const deleteAccount = useCallback(async () => {
    if (!window.confirm("Delete your account and ALL your data (images, profiles, models)? This cannot be undone.")) return;
    await fetch("/api/account", { method: "DELETE" });
    window.location.reload();
  }, []);

  if (email) {
    return (
      <div className="flex items-center gap-2 text-xs">
        <span className="text-neutral-400">{email}</span>
        <button onClick={logout} className="rounded-lg border border-neutral-800 px-2.5 py-1 text-neutral-300 hover:border-neutral-600">
          Sign out
        </button>
        <button onClick={deleteAccount} title="Delete account & all data" className="rounded-lg border border-neutral-800 px-2.5 py-1 text-neutral-500 hover:border-red-500/50 hover:text-red-400">
          Delete
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="rounded-lg border border-neutral-800 px-2.5 py-1 text-xs text-neutral-300 hover:border-neutral-600">
        Sign in
      </button>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex items-center gap-1.5">
        <input
          type="email"
          placeholder="email"
          autoComplete="email"
          value={form.email}
          onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
          className="w-36 rounded-lg border border-neutral-800 bg-neutral-950/60 px-2 py-1 text-xs text-neutral-100 outline-none focus:border-neutral-600"
        />
        <input
          type="password"
          placeholder="password"
          autoComplete="current-password"
          value={form.password}
          onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
          className="w-28 rounded-lg border border-neutral-800 bg-neutral-950/60 px-2 py-1 text-xs text-neutral-100 outline-none focus:border-neutral-600"
        />
        <button disabled={busy} onClick={() => submit("login")} className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-black disabled:opacity-40">
          Sign in
        </button>
        <button disabled={busy} onClick={() => submit("register")} className="rounded-lg border border-neutral-800 px-2.5 py-1 text-xs text-neutral-300 hover:border-neutral-600 disabled:opacity-40">
          Create
        </button>
      </div>
      {err && <span className="text-[11px] text-red-400">{err}</span>}
    </div>
  );
}

function ImageStage({
  image,
  result,
  hovered,
  setHovered,
}: {
  image: string;
  result: InspectionResult | null;
  hovered: number | null;
  setHovered: (i: number | null) => void;
}) {
  return (
    <div className="relative overflow-hidden rounded-xl bg-black">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image} alt="inspection target" className="block max-h-[60vh] w-full object-contain" />
      {result?.defects.map((d, i) => {
        const active = hovered === null || hovered === i;
        return (
          <div
            key={i}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
            className="animate-box-in absolute cursor-pointer transition-opacity"
            style={{
              left: `${d.bbox.x * 100}%`,
              top: `${d.bbox.y * 100}%`,
              width: `${d.bbox.width * 100}%`,
              height: `${d.bbox.height * 100}%`,
              border: `2px solid ${SEVERITY_COLOR[d.severity]}`,
              boxShadow: hovered === i ? `0 0 0 9999px rgba(0,0,0,0.45)` : "none",
              opacity: active ? 1 : 0.25,
              animationDelay: `${i * 80}ms`,
            }}
          >
            <span
              className="absolute -top-5 left-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold text-black"
              style={{ background: SEVERITY_COLOR[d.severity] }}
            >
              {d.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}
