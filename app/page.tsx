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
  low: "#5b9cff",
  medium: "#ffd24a",
  high: "#ff8a3d",
  critical: "#ff5364",
};

const VERDICT_STYLE: Record<Verdict, { label: string; cls: string; led: string }> = {
  pass: { label: "PASS", cls: "border-phosphor/40 bg-phosphor/10 text-phosphor", led: "#5FE3C0" },
  fail: { label: "FAIL", cls: "border-[#ff5364]/40 bg-[#ff5364]/10 text-[#ff8a92]", led: "#ff5364" },
  uncertain: { label: "UNCERTAIN", cls: "border-beam/40 bg-beam/10 text-beam-soft", led: "#FFB454" },
};

// Cross-domain examples — Specto inspects anything, not just factory parts.
const EXAMPLES: { tag: string; text: string }[] = [
  { tag: "Manufacturing", text: "Inspect this part for scratches, dents, cracks, or discoloration." },
  { tag: "Solar / field", text: "Find cracked cells, hot spots, or debris on this solar panel." },
  { tag: "Logistics", text: "Is this package damaged — dents, tears, crushing, or a broken seal?" },
  { tag: "Vehicle damage", text: "Find dents, scratches, and paint damage on this car for a claim." },
  { tag: "Agriculture", text: "Spot bruising, rot, mold, or pest damage on this produce." },
  { tag: "Returns / resale", text: "Grade this returned item's condition and flag any damage." },
  { tag: "Documents", text: "Check this label/form is filled, legible, and not torn or smudged." },
  { tag: "Pharma / lab", text: "Inspect this blister pack for missing pills, deformities, or seal breaks." },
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

  const refreshStats = useCallback(async () => {
    try {
      const res = await fetch("/api/feedback/stats");
      if (res.ok) setStats((await res.json()) as FeedbackStatsResponse);
    } catch {
      /* best-effort: the readiness panel just won't update */
    }
  }, []);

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
    const name = window.prompt("Name this preset (the part or item type):", suggested)?.trim();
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

  const activeStat: ProfileStats | undefined = stats?.profiles.find((s) =>
    activeProfileId ? s.profileId === activeProfileId : s.profileId === null
  );

  return (
    <main className="mx-auto max-w-4xl px-5 pb-16 pt-7 sm:pt-10">
      {/* ── Instrument header ───────────────────────────────────────────── */}
      <header className="mb-8">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="relative grid h-8 w-8 place-items-center rounded-md border border-beam/40 bg-beam/10">
              <span className="h-2.5 w-2.5 rounded-full bg-beam led animate-led-pulse" />
            </div>
            <div className="leading-none">
              <h1 className="font-display text-lg font-semibold tracking-tight text-neutral-50">Specto</h1>
              <span className="readout mt-1 block">Optical inspection · v1</span>
            </div>
          </div>
          <AuthBar />
        </div>
        <p className="mt-5 max-w-2xl font-display text-2xl font-medium leading-snug tracking-tight text-neutral-200 sm:text-3xl">
          Point it at anything.{" "}
          <span className="text-neutral-500">See exactly what&apos;s wrong —</span>{" "}
          <span className="text-beam-soft">located and explained.</span>
        </p>
        <p className="mt-2 max-w-xl text-sm text-neutral-500">
          Show an image, say what good looks like in plain words. No training, no setup. Correct what it
          misses and it learns to inspect that item on its own.
        </p>
      </header>

      {/* ── How it works (onboarding, until first upload) ───────────────── */}
      {!image && !result && (
        <section className="mb-6 grid gap-2.5 sm:grid-cols-3">
          {[
            ["01", "Show an image", "Upload or snap a photo of the thing you want checked."],
            ["02", "Say what good looks like", "Describe it in plain words, or add 1–3 good samples."],
            ["03", "Correct what it misses", "Confirm the real defects — it learns and trains its own detector."],
          ].map(([n, t, d]) => (
            <div key={n} className="rounded-xl border border-white/10 bg-optical-900/40 p-4">
              <div className="readout text-beam-soft">{n}</div>
              <div className="mt-1.5 font-display text-sm font-semibold text-neutral-100">{t}</div>
              <p className="mt-1 text-[12px] leading-relaxed text-neutral-500">{d}</p>
            </div>
          ))}
        </section>
      )}

      {/* ── Presets (saved inspection profiles) ─────────────────────────── */}
      <section className="mb-4">
        <div className="flex items-center justify-between">
          <span className="readout">Presets</span>
          <button
            onClick={saveCurrentProfile}
            disabled={!instruction.trim() && references.length === 0}
            className="rounded-md border border-white/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-300 transition enabled:hover:border-beam/40 enabled:hover:text-beam-soft disabled:cursor-not-allowed disabled:opacity-30"
          >
            {activeProfileId ? "Update preset" : "Save as preset"}
          </button>
        </div>
        {profiles.length === 0 ? (
          <p className="mt-2 text-[12px] text-neutral-600">
            No presets yet. Set an instruction and good samples, then save them as a reusable item type.
          </p>
        ) : (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {profiles.map((p) => {
              const active = p.id === activeProfileId;
              return (
                <div
                  key={p.id}
                  className={`group flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] transition ${
                    active
                      ? "border-beam/50 bg-beam/10 text-neutral-100"
                      : "border-white/10 text-neutral-400 hover:border-white/25 hover:text-neutral-200"
                  }`}
                >
                  <button onClick={() => applyProfile(p)} className="flex items-center gap-1.5">
                    <span className="font-medium">{p.name}</span>
                    {p.references.length > 0 && (
                      <span className="rounded bg-phosphor/15 px-1 font-mono text-[9px] font-semibold text-phosphor">
                        {p.references.length} ref
                      </span>
                    )}
                    {p.activeModelId && (
                      <span
                        title="Graduated — inspections run on this preset's trained detector"
                        className="rounded bg-violet-500/20 px-1 font-mono text-[9px] font-semibold text-violet-300"
                      >
                        ● model
                      </span>
                    )}
                    {p.runCount > 0 && <span className="font-mono text-[10px] text-neutral-600">·{p.runCount}</span>}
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

        {activeStat && activeStat.confirmed > 0 && stats && (
          <TrainReadiness stat={activeStat} threshold={stats.threshold} referenceCount={references.length} />
        )}
      </section>

      {/* ── The viewport (signature) ────────────────────────────────────── */}
      <section
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          onFile(e.dataTransfer.files?.[0]);
        }}
        className="roi rounded-2xl border border-white/10 bg-optical-900/70 p-2"
      >
        {!image ? (
          <button
            onClick={() => fileRef.current?.click()}
            className="reticle group flex w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-white/15 py-20 text-center transition hover:border-beam/40"
          >
            <span className="grid h-12 w-12 place-items-center rounded-full border border-white/15 text-neutral-400 transition group-hover:border-beam/50 group-hover:text-beam-soft">
              {/* aperture / lens glyph */}
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 3v6m0 6v6M3 12h6m6 0h6" opacity="0.5" />
              </svg>
            </span>
            <span className="text-sm text-neutral-300">Drop an image, or click to upload / take a photo</span>
            <span className="readout">JPEG · PNG · WebP</span>
          </button>
        ) : (
          <ImageStage image={image} result={result} hovered={hovered} setHovered={setHovered} scanning={loading} />
        )}
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? undefined)} />
      </section>
      {image && (
        <button onClick={() => fileRef.current?.click()} className="mt-2 font-mono text-[11px] text-neutral-500 hover:text-neutral-300">
          ↻ change image
        </button>
      )}

      {/* ── Instruction ─────────────────────────────────────────────────── */}
      <section className="mt-5">
        <label className="readout">What does a good one look like?</label>
        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          rows={2}
          placeholder="e.g. The cap is fully sealed and the label is straight with no tears."
          className="mt-1.5 w-full resize-none rounded-xl border border-white/10 bg-optical-900/70 px-3.5 py-3 text-sm text-neutral-100 outline-none transition placeholder:text-neutral-600 focus:border-beam/40"
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.tag}
              onClick={() => setInstruction(ex.text)}
              title={ex.text}
              className="rounded-md border border-white/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-500 transition hover:border-beam/40 hover:text-beam-soft"
            >
              {ex.tag}
            </button>
          ))}
        </div>
      </section>

      {/* ── Reference / few-shot samples ────────────────────────────────── */}
      <section className="mt-4 rounded-xl border border-white/10 bg-optical-900/40 p-4">
        <div className="flex items-center justify-between">
          <div>
            <span className="readout">Known-good samples · optional</span>
            <p className="mt-1 text-[12px] text-neutral-500">
              Add 1–3 photos of a <span className="text-phosphor">good</span> one. Specto compares against them and cuts false alarms.
            </p>
          </div>
          <span className="shrink-0 font-mono text-[11px] text-neutral-500">{references.length}/{MAX_REFS}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {references.map((ref, i) => (
            <div key={i} className="group relative h-16 w-16 overflow-hidden rounded-lg border border-phosphor/30">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ref} alt={`reference ${i + 1}`} className="h-full w-full object-cover" />
              <button
                onClick={() => setReferences((r) => r.filter((_, j) => j !== i))}
                className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-xs text-white opacity-0 transition group-hover:opacity-100"
                aria-label="Remove reference"
              >
                ✕
              </button>
              <span className="absolute bottom-0 left-0 right-0 bg-phosphor/85 text-center font-mono text-[8px] font-semibold uppercase tracking-wider text-black">
                good
              </span>
            </div>
          ))}
          {references.length < MAX_REFS && (
            <button
              onClick={() => refFileRef.current?.click()}
              className="grid h-16 w-16 place-items-center rounded-lg border border-dashed border-white/15 text-neutral-500 transition hover:border-phosphor/50 hover:text-phosphor"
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
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-beam py-3.5 font-display text-sm font-semibold tracking-tight text-optical-950 transition enabled:hover:bg-beam-soft enabled:beam-glow disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-neutral-500"
      >
        {loading ? (
          <>
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-optical-950/40 border-t-optical-950" />
            Scanning…
          </>
        ) : references.length > 0 ? (
          `Inspect against ${references.length} good sample${references.length === 1 ? "" : "s"}`
        ) : (
          "Inspect"
        )}
      </button>

      {error && (
        <p className="mt-4 rounded-lg border border-[#ff5364]/40 bg-[#ff5364]/10 px-3 py-2.5 text-sm text-[#ff8a92]">{error}</p>
      )}

      {/* ── Results ─────────────────────────────────────────────────────── */}
      {result && (
        <section className="mt-7 animate-fade-up">
          <div className="flex items-center justify-between gap-3">
            <span className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-xs font-bold tracking-widest ${VERDICT_STYLE[result.verdict].cls}`}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: VERDICT_STYLE[result.verdict].led }} />
              {VERDICT_STYLE[result.verdict].label}
            </span>
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-neutral-500">
              {result.backend === "trained" ? (
                <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-semibold text-violet-300">trained model</span>
              ) : result.referenceCount > 0 ? (
                <span className="rounded bg-phosphor/15 px-1.5 py-0.5 font-semibold text-phosphor">few-shot · {result.referenceCount} ref</span>
              ) : (
                <span className="rounded bg-white/5 px-1.5 py-0.5 font-semibold text-neutral-400">zero-shot</span>
              )}
              <span>{result.defects.length} finding{result.defects.length === 1 ? "" : "s"} · {result.latencyMs}ms</span>
            </span>
          </div>
          {result.summary && <p className="mt-3 text-sm leading-relaxed text-neutral-300">{result.summary}</p>}

          <div className="mt-4 space-y-2.5">
            {result.defects.map((d, i) => (
              <article
                key={i}
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(null)}
                className="animate-fade-up rounded-xl border border-white/10 bg-optical-900/60 p-3.5 transition hover:border-white/20"
                style={{ animationDelay: `${i * 60}ms` }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SEVERITY_COLOR[d.severity] }} />
                    <h3 className="text-sm font-semibold text-neutral-100">{d.label}</h3>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                    {d.severity} · {Math.round(d.confidence * 100)}%
                  </span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-neutral-400">{d.reasoning}</p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    onClick={() => sendFeedback(i, "confirm", d)}
                    className={`rounded-md border px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider transition ${
                      feedback[i] === "confirm"
                        ? "border-phosphor/60 bg-phosphor/15 text-phosphor"
                        : "border-white/10 text-neutral-300 hover:border-phosphor/50"
                    }`}
                  >
                    ✓ Real defect
                  </button>
                  <button
                    onClick={() => sendFeedback(i, "reject", d)}
                    className={`rounded-md border px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider transition ${
                      feedback[i] === "reject"
                        ? "border-[#ff5364]/60 bg-[#ff5364]/15 text-[#ff8a92]"
                        : "border-white/10 text-neutral-300 hover:border-[#ff5364]/50"
                    }`}
                  >
                    ✕ False alarm
                  </button>
                  {feedback[i] && <span className="font-mono text-[10px] text-neutral-500">logged → trains the model</span>}
                </div>
              </article>
            ))}

            {result.defects.length === 0 && (
              <p className="rounded-xl border border-phosphor/30 bg-phosphor/5 px-4 py-6 text-center text-sm text-phosphor/90">
                No defects found. It looks good.
              </p>
            )}
          </div>
        </section>
      )}
    </main>
  );
}

/**
 * The self-improvement flywheel, made visible. As operators confirm real defects, a
 * preset accrues labeled examples; once it crosses the threshold it has earned enough
 * signal to graduate from zero/few-shot to its own trained detector.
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
        body: JSON.stringify({ profileId: stat.profileId, profileName: stat.profileName, referenceCount }),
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
    <div className={`mt-3 rounded-xl border p-3.5 ${ready ? "border-phosphor/40 bg-phosphor/5" : "border-white/10 bg-optical-900/40"}`}>
      <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider">
        <span className={ready ? "font-semibold text-phosphor" : "text-neutral-300"}>
          {ready ? "✓ Ready to train its own detector" : "Learning from your corrections"}
        </span>
        <span className="text-neutral-500">
          {stat.confirmed}/{threshold} confirmed
          {stat.rejected > 0 && <span className="text-neutral-600"> · {stat.rejected} false-alarm</span>}
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
        <div
          className={`h-full rounded-full transition-all ${ready ? "bg-phosphor" : "bg-beam"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-2 text-[12px] text-neutral-500">
        {ready ? (
          <>
            Enough labeled examples to train a dedicated detector for this item
            {stat.defectTypes.length > 0 && <> ({stat.defectTypes.join(", ")})</>}.
          </>
        ) : (
          <>{stat.remainingToReady} more confirmed defect{stat.remainingToReady === 1 ? "" : "s"} until this preset can train its own model.</>
        )}
      </p>
      <button
        onClick={exportTrainingSet}
        disabled={exporting}
        className={`mt-2.5 rounded-md border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider transition disabled:opacity-50 ${
          ready ? "border-phosphor/50 text-phosphor hover:bg-phosphor/10" : "border-white/10 text-neutral-400 hover:border-white/25 hover:text-neutral-200"
        }`}
      >
        {exporting ? "Exporting…" : "↓ Export labeled set"}
      </button>
    </div>
  );
}

/** Compact auth control. Reloads on auth change so data re-fetches under the new owner. */
type Usage = { plan: "free" | "pro"; inspect: { used: number; limit: number }; train: { used: number; limit: number } };

function AuthBar() {
  const [email, setEmail] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => {
        setEmail(d?.user?.email ?? null);
        if (d?.user) fetch("/api/account/usage").then((r) => r.json()).then(setUsage).catch(() => {});
      })
      .catch(() => {});
  }, []);

  const upgrade = useCallback(async () => {
    const res = await fetch("/api/billing/checkout", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.url) window.location.href = data.url;
    else window.alert(data.error || "Upgrade isn't available yet.");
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
    if (!window.confirm("Delete your account and ALL your data (images, presets, models)? This cannot be undone.")) return;
    await fetch("/api/account", { method: "DELETE" });
    window.location.reload();
  }, []);

  if (email) {
    return (
      <div className="flex items-center gap-2 font-mono text-[11px]">
        {usage && (
          <span className="hidden text-neutral-500 sm:inline" title={`${usage.inspect.used}/${usage.inspect.limit} inspections today`}>
            <span className={usage.plan === "pro" ? "text-beam-soft" : "text-neutral-400"}>{usage.plan}</span>
            {" · "}{usage.inspect.used}/{usage.inspect.limit}
          </span>
        )}
        {usage?.plan === "free" && (
          <button onClick={upgrade} className="rounded-md border border-beam/40 px-2.5 py-1 uppercase tracking-wider text-beam-soft hover:bg-beam/10">
            Upgrade
          </button>
        )}
        <span className="text-neutral-400">{email}</span>
        <button onClick={logout} className="rounded-md border border-white/10 px-2.5 py-1 uppercase tracking-wider text-neutral-300 hover:border-white/25">
          Sign out
        </button>
        <button onClick={deleteAccount} title="Delete account & all data" className="rounded-md border border-white/10 px-2.5 py-1 uppercase tracking-wider text-neutral-500 hover:border-[#ff5364]/50 hover:text-[#ff8a92]">
          Delete
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="rounded-md border border-white/10 px-2.5 py-1 font-mono text-[11px] uppercase tracking-wider text-neutral-300 hover:border-beam/40 hover:text-beam-soft">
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
          className="w-36 rounded-md border border-white/10 bg-optical-900/70 px-2 py-1 text-xs text-neutral-100 outline-none focus:border-beam/40"
        />
        <input
          type="password"
          placeholder="password"
          autoComplete="current-password"
          value={form.password}
          onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
          className="w-28 rounded-md border border-white/10 bg-optical-900/70 px-2 py-1 text-xs text-neutral-100 outline-none focus:border-beam/40"
        />
        <button disabled={busy} onClick={() => submit("login")} className="rounded-md bg-beam px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-optical-950 disabled:opacity-40">
          In
        </button>
        <button disabled={busy} onClick={() => submit("register")} className="rounded-md border border-white/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-300 hover:border-beam/40 disabled:opacity-40">
          Create
        </button>
      </div>
      {err && <span className="font-mono text-[10px] text-[#ff8a92]">{err}</span>}
    </div>
  );
}

function ImageStage({
  image,
  result,
  hovered,
  setHovered,
  scanning,
}: {
  image: string;
  result: InspectionResult | null;
  hovered: number | null;
  setHovered: (i: number | null) => void;
  scanning: boolean;
}) {
  return (
    <div className="relative overflow-hidden rounded-xl bg-black">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image} alt="inspection target" className="block max-h-[60vh] w-full object-contain" />
      {scanning && <div className="scanline animate-scan" />}
      {result?.defects.map((d, i) => {
        const active = hovered === null || hovered === i;
        const color = SEVERITY_COLOR[d.severity];
        return (
          <div
            key={i}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
            className="animate-bracket-in absolute cursor-pointer transition-opacity"
            style={{
              left: `${d.bbox.x * 100}%`,
              top: `${d.bbox.y * 100}%`,
              width: `${d.bbox.width * 100}%`,
              height: `${d.bbox.height * 100}%`,
              border: `1.5px solid ${color}`,
              boxShadow: hovered === i ? `0 0 0 9999px rgba(0,0,0,0.5)` : `0 0 12px -2px ${color}`,
              opacity: active ? 1 : 0.25,
              animationDelay: `${i * 80}ms`,
            }}
          >
            {/* ROI corner ticks */}
            {["-top-px -left-px border-t-2 border-l-2", "-top-px -right-px border-t-2 border-r-2", "-bottom-px -left-px border-b-2 border-l-2", "-bottom-px -right-px border-b-2 border-r-2"].map((c, k) => (
              <span key={k} className={`absolute h-2 w-2 ${c}`} style={{ borderColor: color }} />
            ))}
            <span className="absolute -top-5 left-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-black" style={{ background: color }}>
              {d.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}
