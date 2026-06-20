# Specto — visual QC you talk to

Zero-shot defect detection MVP. Upload an image, describe in plain English what a good part looks like, and Specto localizes defects with bounding boxes **and explains why** — with no training, no labeling, no model setup.

The wedge vs. Averroes / Landing AI / Cognex: everyone else makes you **collect images → label → train → deploy**. Specto gives instant value on image #1, and every operator ✓/✗ correction is captured as the seed of a self-improving loop.

> Reality check (so we build honestly): pure zero-shot is great for the *first-wow* and triage, not yet for final-QC accuracy. On the MMAD benchmark the best general VLM scores ~75% — good enough to impress and triage, not to replace a trained model. The product strategy is **zero-shot onboarding → silent few-shot/fine-tune improvement** from the captured corrections.

## Stack

- **Next.js 15** (App Router) + TypeScript + Tailwind
- **Reasoning + localization:** a vision LLM via the Anthropic API (`lib/inspect.ts`), forced into a structured `report_inspection` tool call returning `{ verdict, summary, defects[] }` with normalized bounding boxes.
- **Zero-shot + few-shot:** works with no examples (zero-shot), or add **1–3 "known-good" reference images** and it switches to **few-shot comparison** — anything consistent with the good samples is treated as normal, which sharply cuts false alarms. The result header shows which mode ran.
- **Learning loop:** `POST /api/feedback` appends every operator confirm/reject to `data/feedback.jsonl` — the labeled dataset that will drive fine-tuning in v2.

### Roadmap to the license-clean, higher-accuracy pipeline
The VLM pass is the fastest path to a working demo. The planned production detection/localization core is **OpenCLIP + AnomalyCLIP-style prompts → SAM2 mask refinement → few-shot memory bank (April-GAN / PatchCore)** — all Apache-2.0, no LLaMA/Qwen license cascade. The VLM stays as the conversational "explain why" layer. `lib/inspect.ts` is the single seam to swap the detector behind.

## Run it

```bash
cd specto
npm install
cp .env.example .env.local      # add your ANTHROPIC_API_KEY
npm run dev                     # http://localhost:3000
```

Optional: set `SPECTO_MODEL` in `.env.local` (default `claude-sonnet-4-6`).

## How it works

1. **Upload / snap** an image (`app/page.tsx`).
2. **Describe** what good looks like (or pick an example chip).
3. **Inspect** → `POST /api/inspect` → `runInspection()` calls the VLM with the image + instruction and returns structured defects.
4. **Overlay** — bounding boxes render on the image; hover a finding to spotlight it.
5. **Correct** — ✓ Real defect / ✕ False alarm → `POST /api/feedback` → `data/feedback.jsonl`.

## Project layout

```
app/
  page.tsx              # the whole UI: upload, instruction, overlay, feedback
  layout.tsx, globals.css
  api/inspect/route.ts  # runs the inspection
  api/feedback/route.ts # captures corrections (learning-loop seed)
lib/
  inspect.ts            # VLM call + structured-output parsing  ← swap detector here
  types.ts              # shared types
data/                   # feedback.jsonl (gitignored)
```

## Next steps (post-MVP)

- [x] Reference mode: upload 1–3 "good" samples → few-shot comparison for higher precision.
- [x] Inspection profiles: save an instruction + good samples as a named part type; one click reconfigures the line (the high-mix/low-volume wedge). Stored in `localStorage` (`lib/profiles.ts`); corrections in `feedback.jsonl` are tagged with `profileId`/`profileName` so they group per part type — the unit a future fine-tune trains on.
- [x] Fine-tune readiness trigger: `GET /api/feedback/stats` aggregates `feedback.jsonl` per profile; the UI shows a live "N/threshold confirmed → Ready to fine-tune" progress bar. The flywheel is now visible — a profile graduates from zero/few-shot to a tuned detector once it crosses the threshold (default 10 confirmed).
- [x] Labeled training-set export: `POST /api/training/export` assembles a per-profile dataset (`lib/training.ts`) — confirmed defects as positives (with bbox), rejected false-alarms as **hard negatives**, known-good refs folded in as the normal class — and downloads it as JSON with readiness warnings. The bridge from "ready to train" to an actual training run.
- [ ] Run the fine-tune: feed the exported set to a training job and hot-swap the tuned detector behind `lib/inspect.ts`.
- [ ] Swap detector core to OpenCLIP + SAM2 (license-clean, better localization).
- [ ] Multi-image / batch + live camera stream.
- [ ] Server-backed profiles + tolerances (promote `lib/profiles.ts` from localStorage to a table).

## Competitive landscape (why this design wins)

Full matrix in `COMPETITORS.md`. Where Specto fits:

- **Incumbents (Cognex, Keyence):** hardware via integrators; smart cameras $8k–15k + $20k–150k integration. Few-shot "edge learning" exists (5–10 imgs) but setup is per-application and engineer-led.
- **AI-software players (Landing AI, Elementary, Matroid, Eigen, Averroes, Overview, Robovision):** enterprise/quote-gated, mostly still **train-per-defect** (~20–40 imgs/class). Only Landing AI's VisionAgent pushes true zero-shot — but not as a turnkey QC product.
- **Good-images-only anomaly players (Neurala, Inspekto, Instrumental):** sidestep the rare-defect problem. Inspekto (→ Siemens, 2024) and DarwinAI (→ Apple, 2024) validated the category but left the independent market.
- **Newest VLM/foundation wave (2024–2026): Allus AI, Bucket Robotics, ZetaMotion** — closest to Specto's thesis (NL defect specs, few/zero training, synthetic data).

**Accuracy reality that drives the design:** trained models ~99% on MVTec-AD; zero-shot CLIP ~91–92%; general VLMs (GPT-4o) ~75% on MMAD. **One** good reference image lifts pixel-localization ~85% → ~95%. So Specto is **few-shot-by-default**, uses the VLM only for the "explain why" layer, and treats zero-shot as day-one onboarding that **graduates to a tuned per-profile model** via the captured-corrections flywheel above.

**The wedge no incumbent owns:** zero-training day-one value + self-serve + reconfigure-by-prompt for high-mix lines + software-only (BYO camera).
