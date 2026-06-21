<div align="center">

# 🔍 Specto

### Inspect anything, instantly.

**Upload any image. Describe what "good" looks like in plain English. Get the problems localized and explained — in seconds, with no training, no labeling, no setup, no hardware.**

A manufactured part · a solar panel · a shipping box · produce · a damaged car for an insurance claim — Specto draws a box around what's wrong and tells you *why*.

![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-3-06B6D4?logo=tailwindcss&logoColor=white)
![Tests](https://img.shields.io/badge/tests-13%20passing-3FB950)
![License](https://img.shields.io/badge/license-MIT-blue)

</div>

---

## ✨ What it does

| | |
|---|---|
| 🗣️ **Talk to it** | Describe the inspection in plain English — no rules, no config, no model training. |
| 🎯 **Localizes + explains** | Bounding boxes on the exact problem, each with a plain-English reason and severity. |
| 🌍 **Cross-domain** | One tool for manufacturing, field/asset, logistics, insurance, agriculture, pharma, documents. |
| 📸 **Few-shot mode** | Add 1–3 "known-good" photos and it compares against them — false alarms drop sharply. |
| 🔁 **Self-improving** | Every ✓/✗ correction is captured per use-case, building the dataset that graduates it to a tuned model. |
| 📱 **Phone-first** | Images auto-normalized (resize + EXIF) client-side. Snap and go. |

## Positioning: broad, cross-domain, self-serve

The visual-inspection market is splitting. **Allus AI** (YC F25) is building a manufacturing **vision foundation model** (1B params, 1.5B proprietary industrial image pairs, 99.95% accuracy, Fortune-500 logos, ~$1k/site/mo, edge deployment). Their data moat on the **factory floor is unbeatable with a general VLM — so we don't fight there.**

Specto wins where Allus is structurally absent:
- **Cross-domain** — field/asset (solar, construction, telecom), logistics & returns damage, insurance claims, agriculture, lab/pharma, documents. A manufacturing foundation model has *no edge* outside the factory; a general VLM's breadth is the advantage.
- **Self-serve & long-tail** — no $1k/site sales call, no camera/PLC integration. Snap a phone photo, get an answer in seconds, free to start. The small shops and one-off inspectors nobody serves.
- **Conversational & self-improving** — talk to it, get *why*, correct it with ✓/✗, and it captures the corrections as the seed of a per-use-case tuned model.

> Honesty note: a general VLM scores ~75% on the MMAD industrial benchmark — great for instant-wow + triage across *any* domain, not a 99.95% factory-floor gate. That trade is exactly right for the broad self-serve market we're targeting; depth-per-vertical comes later from the captured corrections.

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

### Verify

```bash
npm run typecheck   # tsc, clean
npm run build       # next build, green
npm test            # 13 unit tests on the output post-processing
```

## Reliability (battle-tested)

The pipeline is hardened against noisy model output and flaky calls:
- **Client-side normalization** (`lib/downscale.ts`) — every image is resized to ≤1568px and re-encoded as EXIF-correct JPEG before upload (phone photos upright, smaller payloads, within API limits).
- **Resilient calls** (`lib/inspect.ts`) — SDK auto-retries on 429/5xx, 55s timeout, an outer retry if the model omits the tool call, and a truncation flag on `max_tokens`.
- **Trustworthy output** (`lib/postprocess.ts`, fully unit-tested) — bounding boxes clamped in-frame, zero-area boxes dropped, duplicate detections removed via IoU (greedy NMS), and the verdict reconciled so it can't contradict the defect list.

## How it works

1. **Upload / snap** an image (`app/page.tsx`).
2. **Describe** what good looks like (or pick an example chip).
3. **Inspect** → `POST /api/inspect` → `runInspection()` calls the VLM with the image + instruction and returns structured defects.
4. **Overlay** — bounding boxes render on the image; hover a finding to spotlight it.
5. **Correct** — ✓ Real defect / ✕ False alarm → `POST /api/feedback` → `data/feedback.jsonl`.

## Project layout

```
app/
  page.tsx                      # the whole UI: upload, instruction, overlay, feedback, profiles
  layout.tsx · globals.css
  api/inspect/route.ts          # runs an inspection
  api/feedback/route.ts         # captures ✓/✗ corrections (learning-loop seed)
  api/feedback/stats/route.ts   # per-profile fine-tune readiness aggregation
  api/training/export/route.ts  # assembles a labeled training set for a profile
lib/
  inspect.ts                    # VLM call + retries/timeout  ← swap the detector here
  postprocess.ts                # output cleanup: clamp / dedupe / verdict reconcile (unit-tested)
  downscale.ts                  # client-side resize + EXIF-correct re-encode
  profiles.ts                   # saved per-part-type inspection profiles (localStorage)
  training.ts                   # build labeled dataset from corrections
  feedback-store.ts             # shared JSONL reader
  types.ts                      # shared types
test/                           # node:test unit tests (npm test)
data/                           # feedback.jsonl (gitignored)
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

## License

MIT — see [LICENSE](LICENSE).
