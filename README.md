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
- [ ] Swap detector core to OpenCLIP + SAM2 (license-clean, better localization).
- [ ] Background fine-tune trigger once `feedback.jsonl` crosses N confirmed examples per defect type.
- [ ] Multi-image / batch + live camera stream.
- [ ] Per-project "inspection profiles" (saved instruction + tolerances + accumulated corrections).
