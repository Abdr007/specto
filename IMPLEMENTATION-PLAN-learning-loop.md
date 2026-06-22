# Implementation Plan — Close the Learning Loop

**Goal:** turn Specto's flywheel from *visible* into *real*. Today: inspect → ✓/✕ → `feedback.jsonl` → readiness bar → export JSON. That JSON is **labels only — no pixels** — so "train-ready" trains nothing. This plan captures the pixels, assembles a real image dataset, fits a per-profile model, and routes inspections through it with VLM fallback — while continuing to harvest corrections.

> Strategic anchor (from the Kaputt brief): the per-customer **trained model + its labeled data is the moat**. The VLM is the breadth/acquisition + explanation layer. This plan is what makes the moat accrue.

---

## The gap, precisely

| Loop stage | Today | Missing |
|---|---|---|
| Inspect | VLM call, result shown | query image is **discarded** after response |
| Correct (✓/✕) | `FeedbackRecord` → `feedback.jsonl` | record has `bbox`+`type` but **no image / no link to the inspected pixels** |
| References | held in `localStorage` only | never persisted server-side → can't form the "normal" class |
| Export | JSON of label metadata | no images, so **not trainable** |
| Train | **does not exist** | trainer, model registry |
| Route | always VLM | no per-profile backend selection, no graduation |

**Conclusion:** the loop is broken at *capture*, not at *train*. Fix capture first; everything else builds on it.

---

## Target architecture

```
                    ┌─────────────── Next.js (TS) ───────────────┐
  client  ───────►  │  /api/inspect ──► Detector resolver         │
  (image+instr)     │        ├─ VlmDetector  (Claude, today)      │
                    │        └─ TrainedDetector ──► sidecar/predict│
                    │  /api/feedback ──► corrections (+ image ref) │
                    │  /api/train    ──► sidecar/fit (graduation)  │
                    │  store: blob (images) + db (records/models)  │
                    └──────────────────────────┬──────────────────┘
                                                │ HTTP
                    ┌───────────────────────────▼──────────────────┐
                    │  Python FastAPI sidecar (Anomalib + DINOv2)   │
                    │  POST /fit  → build per-profile model, metrics│
                    │  POST /predict → score + heatmap → bboxes     │
                    └───────────────────────────────────────────────┘
```

**Invariant kept:** `runInspection(image, instruction, references) → InspectionResult` stays the public contract (`lib/inspect.ts`). Backends slot in behind it; the UI and post-processing (`lib/postprocess.ts`) are unchanged — both backends emit the same `{verdict, summary, defects[]}`.

**Two trainer families behind one `/fit` + `/predict` contract** (the Kaputt data says pick by object consistency):
- **PatchCore** (Anomalib, unsupervised, normal-only) — for **consistent-object** verticals (solar, pharma, parts). ~$0/image, no GPU, fits from 10–50 good images.
- **DINOv2 supervised binary head** — for **high-variability** profiles (recommerce/returns grading). Kaputt: ViT-S/DINOv2 hit **94.3% AUROC** supervised vs **54.7%** for PatchCore on that domain. Needs confirmed positives + hard negatives + normals — exactly what corrections produce.

---

## Data contract changes (`lib/types.ts`)

```ts
// NEW: every inspection is persisted and addressable.
interface InspectionRecord {
  id: string;                 // ulid
  profileId: string | null;
  imageRef: string;           // blob key for the query image (NOT inline base64)
  instruction: string;
  result: InspectionResult;   // verdict + defects as returned
  backend: "vlm" | "trained"; // which detector produced it
  modelId?: string;           // if trained
  createdAt: string;
}

// CHANGED: corrections point back to pixels.
interface FeedbackRecord {
  // ...existing fields...
  inspectionId: string;       // NEW — links to InspectionRecord.imageRef
  defectIndex?: number;       // NEW — which defect in result.defects[]
  // bbox already present → enables crop extraction at assembly time
}

// NEW: training set now carries IMAGE references, not just labels.
interface TrainingSet {
  // ...existing readiness/labelCounts...
  normalRefs: string[];       // blob keys: references + confirmed-PASS images
  positives: Array<TrainingSample & { imageRef: string; crop?: BBox }>;
  negatives: Array<TrainingSample & { imageRef: string; crop?: BBox }>; // hard negatives (rejected FPs)
}

// NEW: model registry entry.
interface ModelRecord {
  id: string;
  profileId: string;
  family: "patchcore" | "dinov2";
  status: "fitting" | "ready" | "failed";
  metrics?: { aupr: number; auroc: number; recallAt99Precision: number; n: number };
  trainedAt: string;
  trainingSetSize: number;
}
```

---

## Phases

### Phase 1 — Capture pixels *(the unblock; ~1–2 days)*
The smallest change that converts "labels" into "trainable data."
- `app/api/inspect/route.ts`: after `runInspection`, persist the query image to the blob store, write an `InspectionRecord`, return `inspectionId` in the response.
- `app/page.tsx` + `app/api/feedback/route.ts`: include `inspectionId` + `defectIndex` on every ✓/✕.
- `lib/feedback-store.ts`: unchanged read pattern, but records now resolve to an image.
- **Done when:** a correction can be joined back to the exact pixels it judged. Nothing trains yet — but the data is now trainable.

### Phase 2 — Persistence layer *(~2–3 days; also clears the brief's "no persistence" gap)*
Mirror the `profiles.ts` "swap behind functions" philosophy.
- **Blob store** behind `lib/store/blob.ts`: filesystem in dev (`data/images/`) → S3/R2 in prod. Single interface `put/get/url`.
- **DB** behind `lib/store/db.ts`: **SQLite (better-sqlite3)** in dev → Postgres/Neon in prod. Tables: `inspections`, `corrections`, `profiles`, `models`. Zero new infra to start.
- **Profiles move server-side** (currently localStorage): references must be server-persisted to form the normal class. Keep `lib/profiles.ts` API identical; back it with the DB.
- ⚠️ **Dependency:** corrections/images/models are per-customer → this is where **auth + multi-tenancy** become required (the brief's other gap). Scope a minimal session/owner key now even if full auth is later.

### Phase 3 — Trainer sidecar *(~3–5 days)*
Python **FastAPI** service (the Anomalib brief's recommended shape).
- `POST /fit` — body: `{profileId, family, normalRefs[], positives[], negatives[]}` (presigned blob URLs). Builds PatchCore memory bank *or* fine-tunes a DINOv2 binary head. Returns `{modelId, metrics}` from a **held-out split** (see Eval).
- `POST /predict` — body: `{modelId, imageUrl}`. Returns `{score, verdict, heatmap → bboxes, perDefect}` mapped to the `Defect[]` contract.
- CPU-only container, **scale-to-zero** (Modal / Cloud Run / Fly). PatchCore needs no GPU; DINOv2 fit wants a GPU but only at graduation (minutes, batchable).
- `family` chosen by heuristic: distinct-item count + pose variance in the profile → `patchcore` if consistent, `dinov2` if variable. Surface as an override.

### Phase 4 — Graduation + routing *(~2–3 days)*
- `lib/inspect.ts`: introduce `interface Detector { inspect(...) }`; `VlmDetector` (today) + `TrainedDetector` (calls `/predict`). `runInspection` resolves backend by `profile.activeModelId`.
- **Auto-fit trigger:** when a profile crosses `TRAIN_READY_THRESHOLD` (already in `lib/training.ts`) *and* has normals, enqueue `/fit`; on success set `profile.activeModelId`.
- **VLM fallback** (this is also the product's explanation edge — Kaputt open-problem #3): if trained-model score is near the decision threshold, fall back to the VLM for the call *and* for a human-readable explanation of the heatmap. Cheap model on confident cases, smart model on the margin.
- **UI:** profile chip shows "● running on trained model" + a metrics popover; results still expose ✓/✕ so the loop keeps turning.
- **Done when:** a profile demonstrably switches from VLM → its own model after ~10 corrections, end-to-end, in a demo.

### Phase 5 — Continuous loop + eval *(~2–3 days)*
- Keep capturing corrections post-graduation → periodic **refit** (cron or N-new-corrections trigger), versioned models, one-click rollback.
- **Eval dashboard per profile** — lead with **precision**, not accuracy: the brief found false positives are the #1 production constraint (Amazon: "if we sideline more than a tiny fraction we overwhelm the line"). Track **recall @ 99% precision** and **recall @ 1% FPR** (the Kaputt metrics) on the held-out set.
- **Drift watch:** rising correction rate on a graduated profile → flag for refit.

---

## Eval protocol (bake in from Phase 3)
- Hold out **20%** of each profile's corrected images (stratified by defect type) — never used for fit.
- Report on holdout: AUPR (primary), AUROC, **Recall@99%Precision**, Recall@1%FPR, n.
- **Gate graduation on precision**, not AUROC: only auto-route to the trained model if holdout Recall@99%P clears a floor; else stay on VLM. Prevents a weak model from silently degrading a customer's line.
- Treat **rejected false alarms as first-class hard negatives** — they directly buy the precision the domain demands.

---

## MVP cut (what to build first for the demo)
To show the loop *closing* end-to-end with least surface area:
1. Phase 1 (capture pixels) — non-negotiable.
2. Phase 2 with **SQLite + filesystem blobs only** (no cloud, no full auth — single-tenant dev).
3. Phase 3 with **PatchCore only** (no GPU, fits in minutes — easiest to stand up).
4. Phase 4 graduation + routing for one profile, VLM fallback on low confidence.
Skip DINOv2, refit cron, and cloud infra until the single-profile loop visibly works. That demo is: *upload → inspect (VLM) → correct ✕10 → watch the profile graduate → next inspection runs on its own trained model, faster and free.*

---

## Risks & calls to make in the meeting
- **PatchCore won't carry high-variability profiles** (Kaputt: 54.7%). For recommerce/returns grading you need the DINOv2 path — more infra (GPU at fit). Decide whether the first vertical is consistent-object (PatchCore is enough) or variable (DINOv2 required).
- **Cold-start data volume:** `TRAIN_READY_THRESHOLD=10` is demo-tuned. Real supervised fit wants 100s of labeled images/profile — set expectations on time-to-graduation.
- **Privacy/tenancy:** customer images now persist server-side → retention policy, deletion, and per-tenant isolation become real obligations. Couple with the auth work.
- **Storage cost:** persisting every query image. Mitigate: downscale (already have `lib/downscale.ts`), keep only corrected + sampled-pass images, TTL the rest.

---

## Effort summary
| Phase | Scope | Est. |
|---|---|---|
| 1 | Capture pixels | 1–2 d |
| 2 | Persistence (SQLite + blob) | 2–3 d |
| 3 | Trainer sidecar (PatchCore first) | 3–5 d |
| 4 | Graduation + routing + fallback | 2–3 d |
| 5 | Continuous refit + eval | 2–3 d |
| **MVP (1–4, PatchCore, single-tenant)** | **demo-able closed loop** | **~1.5–2 wks** |
</content>
