# Specto — Meeting Brief

**When:** Tue Jun 23, 2026 · 3:15–4:15pm AST (Riyadh)
**Agenda:** (1) PoC functionality / changes / Anomalib models · (2) target vertical, away from manufacturing · (3) retail logistics + Amazon's *Kaputt* dataset

---

## TL;DR — the three decisions to make

1. **PoC is solid and correctly architected for a backend swap.** The detector seam (`runInspection()`) + the profile/feedback/train-ready scaffolding is already a pre-built on-ramp to a hybrid VLM + trained-model product. Biggest real gaps: the learning loop doesn't *close* (nothing consumes the exported training set yet), no pixel-level localization, no auth/persistence/billing.

2. **Adding Anomalib makes sense — but as the "graduate to a trained model" margin layer, not a replacement.** PatchCore needs no GPU, fits from ~10–50 good images in minutes, ~$0/image. BUT see the Kaputt data: PatchCore-style memory banks **fail on retail logistics** (54.7% AUROC). They only shine on *consistent* objects. So Anomalib helps most for the *non*-retail-logistics verticals.

3. **The hard one — retail logistics / Kaputt.** It is genuinely unsolved *zero-shot* (56.96% AUROC ceiling), which is exciting. But the data carries a warning: it's solved *supervised* (94.3% AUROC with labels), and Specto's two core differentiators (zero-shot VLM + few-shot references) are **the worst-performing approaches on this exact benchmark**. Picking Amazon's framing of retail logistics head-on risks being the manufacturing/Allus moat trap again — just with Amazon holding the data. Recommendation below: target the *slice of reverse logistics where no labels exist and explanation matters* (recommerce/returns grading, SMB 3PLs), not Amazon-style warehouse singulation.

---

## 1. PoC functionality — current state

**Pipeline (`lib/inspect.ts`):** one Claude vision call, forced `report_inspection` tool. Zero-shot, or few-shot with 1–3 known-good references prepended as "this is normal." Returns `verdict` (pass/fail/uncertain) + `defects[]` (bbox, severity, confidence, reasoning). Temp 0, 55s timeout, retry on missing tool call, input guards (media type, 6MB cap).

**Post-processing (`lib/postprocess.ts`) — quietly the strongest part:** clamps boxes in-frame, drops zero-area boxes, greedy-NMS dedupe by type+IoU, reconciles verdict against defects. This is what makes noisy VLM grounding trustworthy. 13 unit tests cover it.

**UI (`app/page.tsx`):** mobile-first uploader w/ camera capture, instruction box + 8 cross-domain example chips, few-shot reference tray, bbox overlay, per-defect ✓/✕ feedback → `feedback.jsonl`, saved **profiles** (localStorage), **fine-tune readiness bar** + labeled training-set export.

**The seam that matters:** `runInspection(image, instruction, references) → InspectionResult`. Any model bolts in behind this signature and returns the same `{verdict, summary, defects[]}` contract (`lib/types.ts`). The whole app is already decoupled from "it's a VLM."

**Honest gaps to raise:**
- VLM bboxes are estimated, often loose — **no true pixel localization.**
- **Learning loop doesn't close** — feedback + export exist, nothing trains/consumes them. This is exactly the Anomalib slot.
- **No persistence/auth/billing** — flat-file + localStorage. Real self-serve needs this.
- Few-shot = the model re-reading refs in-context every call (re-sent, re-paid), not a fitted memory bank.

---

## 2. Anomalib as a backend (verified live 2026-06-22)

- **Repo:** `github.com/open-edge-platform/anomalib` · **v2.5.0** (2026-05-29) · **Apache-2.0** (commercial-friendly) · ~5,900★ · Intel-maintained, very active · 28-model image zoo.
- **PatchCore** is the relevant model: "training" = forward-pass good images into a coreset memory bank. **No GPU required**, ~10–50 good images, fits in **minutes**, memory bank tens-to-hundreds of MB, **10–30ms inference**, **~$0/image**.
- **Few-shot/zero-shot models exist** (WinCLIP, AnomalyDINO, Dinomaly). On *clean manufacturing* benchmarks they're strong; Dinomaly is ~SOTA (MVTec ~99.6, VisA ~98.7).
- **Integration:** Python **FastAPI sidecar** implementing the same `runInspection` contract → `POST /fit` (build per-profile model) + `POST /predict` (score + heatmap → bboxes). Host CPU-only w/ scale-to-zero (Modal / Cloud Run / Fly). Your `lib/training.ts` train-ready export is the on-ramp.

**Cost at scale (1M images):** VLM API ≈ $5k–$30k; self-hosted PatchCore ≈ tens of $/mo + one-time fit. **1–3 orders of magnitude cheaper, ~10–100× faster** — *on a fixed, consistent task.*

> ⚠️ Caveat from the agent: web was blocked for it; benchmark/cost figures are from papers/knowledge (cutoff Jan 2026), re-verify before any customer deck. The repo/license/version facts ARE live-verified.

---

## 3. Retail logistics & the Kaputt dataset (all primary-source, verified)

**Kaputt** = Amazon (Fulfillment Technologies & Robotics) + Univ. of Oxford. Presented at **ICCV 2025** (Honolulu). Paper: arXiv:2510.05903. Site: kaputt-dataset.com. Lead author: **Sebastian Höfer** (Mgr, Applied Science).

**Scale:** 238,421 images · 48,376 unique items · 29,316 defective instances · **40× larger than MVTec-AD.** 12 MP top-down camera, items singulated in logistics trays, uniform LED, post-processed to 2048×2048. 3 annotators + majority vote. Defect rate 28.6%.

**7 defect types:** penetration (holes/tears), deformation (dents — most common), actuation (open box/bag), deconstruction, spillage (often major), superficial (dirt/scratch), **missing unit.** Severity: none / minor / major. Cardboard dominates, then plastic & books.

**Task:** binary "any defect vs none," 4 scenarios: zero-shot, few-shot (references), supervised, hybrid. Primary metric APany; also AUROC.

### The benchmark numbers that drive the strategy

| Scenario | Method | APany % | AUROC |
|---|---|---|---|
| Zero-shot | **Claude 3.5 (Claude-icl)** | **36.57** | **56.96** ← best zero-shot |
| Zero-shot | CLIP | 36.20 | 56.05 |
| Zero-shot | WinCLIP-zero | 33.87 | 52.30 |
| Zero-shot | Pixtral-12B (icl) | 32.18 | 50.86 |
| Ref-based | PatchCore50 | 35.86 | 54.69 |
| Ref-based | WinCLIP-few | 34.05 | 52.41 |
| **Supervised** | **ViT-S (DINOv2)** | **90.67** | **94.27** ← best overall |
| Supervised | AutoGluonMM | 87.77 | 92.47 |
| Supervised | ResNet50 | 81.06 | 88.36 |
| Hybrid | PatchCore50-ft | 40.18 | 60.14 |
| Random | — | 31.84 | 50.00 |

**Read these carefully — four findings that should shape the decision:**

1. **Claude is the single best zero-shot method on the entire benchmark (56.96% AUROC).** Validates Specto's VLM choice *as a zero-shot baseline*. But 57% is **commercially unviable** — barely above the ~50% random floor.
2. **It's "unsolved" only without labels.** Supervised DINOv2 hits **94.27%.** So whoever has labeled defect data wins — and *Amazon has it* (they already deploy this in NA fulfillment centers). This is the **same data-moat shape as Allus in manufacturing.**
3. **References HURT here.** "Adding reference images naively degrades performance." WinCLIP-few beats WinCLIP-zero by only 0.18 AP; AutoGluon-ref drops vs supervised. **Specto's few-shot mode — a headline differentiator — is structurally weak on retail-logistics-style item variability.**
4. **PatchCore also fails on retail logistics (54.7%).** Memory banks need consistent objects. So Anomalib/PatchCore is *not* the answer for this vertical — only supervised fine-tuning is, and that needs labels.

**Why retail logistics is harder than manufacturing (paper's framing):** millions of unique items each seen a handful of times → no stable notion of "normal"; heavy pose/appearance variation; references are unreliable; "adversarial" items (books with printed creases, damage-like designs); deformable goods crease naturally.

**Paper's open problems (note #3 — it's Specto's strength):**
1. Generalize AD across huge item/pose variability.
2. Effectively combine training data *and* references.
3. **Methods that not only detect defects but explain their reasoning.** ← VLM-native.

**Ecosystem signal:** Anomalib already merged Kaputt support (issue #3006 closed, PR #3330) — the OSS world is benchmarking on it now. **License: CC BY-NC-ND 4.0 — research only, NO commercial use, no derivatives.** Use it to evaluate/demo, *not* to train a shipped model.

### Market sizing (reverse logistics)
- Reverse logistics market ≈ **$840–980B (2025)** → ~$1.75T by 2035 (~7.3% CAGR); one single-vendor forecast is more aggressive (**$1.22T 2024 → $4.04T 2034, ~12.7% CAGR**, Precedence).
- **US retail returns ≈ $890B (2024)** (NRF + Happy Returns); e-commerce return rate **16.9% (2024)** vs 8.1% (2019); **processing a return costs 20–65% of item value**; **~20% of returns are damage-related (1 in 5)** — that's the direct wedge.
- Damage rate at Amazon FCs is **< 1 in 1,000** → the dominant problem is **false positives** ("if we sideline more than a tiny fraction we overwhelm the line"). Precision, not recall, is the product constraint.
- Adjacent VC: property/damage-detection AI raised ~$2.1B in 2025 (+38% YoY).

### Competitive landscape (corroborated by second research pass)
**The looming incumbent — Amazon itself.** Amazon already runs **Project P.I. ("Private Investigator")** — announced **Jun 3 2024**: an imaging tunnel + CV + generative AI that flags damaged/wrong items pre-ship, routes them to resale/donation, and feeds root-cause. Deployed across "several N. American FCs," scanning **millions of items/month**. Its 2023 predecessor was reported **3× more effective than manual** at **>40M products/month**. Publishing Kaputt signals active R&D on the *hard* (open-set) version. **Implication: Amazon owns the Amazon-warehouse use case — don't target it.**
- **Closest startup fits (thin category):** **Sereact** (robotics FM software with inspection/anomaly, ~$30M Series A 2025, Creandum) and **Two Boxes** (returns grading/disposition for 3PLs). That's essentially the entire returns/parcel-native visual-damage field — *the space is wide open.*
- **Returns/reverse-logistics platforms (ops, not CV):** Optoro (~$245M+), Returnly (→ Affirm ~$300M, 2021), Inspectorio (~$60M+).
- **Warehouse robotics (vision for *manipulation*, damage detection mostly absent):** Pickle Robot, Nimble (~$1B), Ambi Robotics, Covariant (Amazon acqui-hire Aug 2024), Osaro.
- **Factory-QC CV vendors (strong engines, locked to manufacturing):** Landing AI, Instrumental, Elementary, Matroid, Overview AI, Mariner.

---

## Recommendation — how to play it

**Don't adopt Amazon's framing of "retail logistics" as the target.** Amazon-style warehouse singulation is (a) already being solved by Amazon with a data moat, and (b) the regime where Specto's VLM + few-shot architecture performs *worst*. That's the Allus trap wearing a different hat.

**The decisive reinforcement from the second research pass:** the classical anomaly-detection moat *also collapses in open-set retail* — PatchCore and WinCLIP land at only ~52–55% AUROC on Kaputt, no better than the VLMs, because there's no usable per-SKU "golden sample" to memorize. So the only thing that works is **large supervised labeling** (ViT-S 94.3%) — which favors **whoever can afford to label millions of images, i.e. Amazon**, and disfavors any single customer. The incumbent advantage isn't a better algorithm; it's a labeling budget. That's precisely the gap a self-serve label-harvesting product fills.

**Instead, target the slice of reverse logistics where labels don't exist and explanation is the product:**
- **Recommerce / resale condition grading** (refurb electronics, apparel, marketplace returns): every item unique, no golden sample, a human currently eyeballs and writes a condition note. NL criteria + *explained* verdicts beat a model nobody can train. Matches paper open-problem #3.
- **SMB 3PLs & returns processors** too small for Amazon's stack or a $1k/site enterprise sale — the long tail, self-serve, phone-first.

**Architecture to pitch (you're already 80% there):**
- **VLM = breadth/acquisition layer** — cold start, varied items, NL criteria, *explanations.* This is the wedge and it's defensible on the "explain why" axis the benchmark explicitly can't solve.
- **Close the loop:** wire the existing feedback/training-export into an actual fit step.
- **Anomalib/PatchCore = margin layer for consistent-object customers** (the non-retail-logistics verticals — solar, pharma, parts), kicking in once a profile concentrates volume. *Not* for high-variability retail logistics.
- **Supervised DINOv2 fine-tune = the endgame for a concentrated retail-logistics customer** — but only viable once *their own* labeled data accrues through Specto's flywheel. That accrued, per-customer labeled set is the real moat, the same way Amazon's is.

**The one-line strategic frame for the meeting:** *Kaputt proves the problem is real and unsolved-without-labels. But it also proves that whoever owns the labels wins — so our job isn't to beat DINOv2 on Amazon's benchmark, it's to be the tool that (a) works on day one via VLM + explanations where no labels exist, and (b) harvests each customer's labels into their own private trained model. Breadth gets us in; the per-customer trained model and its data keep us.*

---

### Sources
- Kaputt paper (arXiv): https://arxiv.org/abs/2510.05903 · HTML: https://arxiv.org/html/2510.05903v1
- Amazon Science blog: https://www.amazon.science/blog/novel-kaputt-dataset-sets-new-benchmark-for-large-scale-visual-defect-detection
- "Subtle challenge of automating damage detection": https://www.amazon.science/latest-news/the-surprisingly-subtle-challenge-of-automating-damage-detection
- Dataset + license: https://kaputt-dataset.com/
- Anomalib repo: https://github.com/open-edge-platform/anomalib · Kaputt issue #3006
- Reverse logistics market: gminsights.com, fortunebusinessinsights.com, precedenceresearch.com
- Amazon Project P.I.: aboutamazon.com (announced Jun 3 2024)
- Startup/landscape: Sereact, Two Boxes, Optoro, NRF returns data
- Anomalib/PatchCore figures: paper sources, cutoff Jan 2026 (re-verify for customer-facing use)

### Verification flags (raise if numbers get challenged)
- Kaputt paper numbers, baseline table, authors, license, and Project P.I. dates are from **primary sources**.
- Some startup funding totals are **approximate**; a few returns-software TAM and e-commerce-returns dollar figures are single-source and not independently cross-checked.
- The 1.22T→4.04T reverse-logistics forecast is a single aggressive vendor projection — treat the $840–980B/$1.75T range as the conservative anchor.
