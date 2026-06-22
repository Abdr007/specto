<div align="center">

```
        ╔══════════════════════════════════════════════════════╗
        ║   ◜                                              ◝     ║
        ║                  ·  S P E C T O  ·                    ║
        ║              ◟ ⊙ optical inspection ⊙ ◞              ║
        ║   ◟                                              ◞     ║
        ╚══════════════════════════════════════════════════════╝
                    [ ▰▰▰▰▰▰▰▰▰▰ SCAN ▰▰▰▰▰▰▰▰▰▰ ]
```

# Point it at anything. See exactly what's wrong.

**`▸` Show an image. `▸` Say what good looks like, in plain words. `▸` Specto boxes every defect, explains *why* — then learns your corrections and trains its own detector for that item.**

*No labeling. No setup. No hardware.*

![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Python](https://img.shields.io/badge/sidecar-FastAPI%20·%20PyTorch-3776AB?logo=python&logoColor=white)
![Tests](https://img.shields.io/badge/tests-32%20green-3FB950)
![AUROC](https://img.shields.io/badge/MVTec--AD-0.911%20mean%20AUROC-FFB454)
![DINOv2](https://img.shields.io/badge/DINOv2%20supervised-0.961-5FE3C0)

`a part` · `a panel` · `a package` · `produce` · `a returned item` · `a damage claim`

</div>

---

```
╭─ // SYSTEM ─────────────────────────────────────────────────────────────╮
│  An inspection instrument you talk to. The vision model gives you        │
│  breadth + the "explain why"; the per-item trained model gives you       │
│  accuracy. Specto runs both — and hands off from one to the other        │
│  automatically as an item earns enough corrections.                      │
╰─────────────────────────────────────────────────────────────────────────╯
```

## `◢` What it does

| | |
|---|---|
| 🗣️ **Talk to it** | Describe the inspection in plain English — no rules, no config. |
| 🎯 **Locate + explain** | A box on the exact problem, each with a reason and severity. |
| 🌍 **Cross-domain** | Manufacturing, field/asset, logistics, returns, insurance, agriculture, pharma, docs. |
| 📸 **Few-shot** | Add 1–3 known-good photos → it compares against them → false alarms drop. |
| 🔁 **Closes the loop** | Captures every ✓/✗ **with the pixels it judged**, then graduates the item to its **own trained detector** (VLM falls back in on low confidence). |
| 📱 **Phone-first** | Images normalized (resize + EXIF) client-side. Snap and go. |

## `◢` The learning loop — built end-to-end

```
        ┌─────────────────────────────────────────────────────────┐
        │                                                         ▼
   ┌────────┐   ✓/✗    ┌───────────────┐   /api/train   ┌──────────────┐
   │INSPECT │ ───────► │  CAPTURE       │ ─────────────► │  FIT MODEL   │
   │ (VLM)  │ correct  │  pixels+labels │   per item     │  + register  │
   └────────┘          └───────────────┘                └──────┬───────┘
        ▲                                                       │
        │  low-confidence fallback        future inspections    │
        └───────────────────────────────  route through ◄───────┘
                                           the trained model
```

> `CAPTURE → PERSIST → TRAIN → SERVE`, all implemented. VLM = breadth + explanation. Trained per-item model = accuracy + margin. It owns the moat: **each customer's corrections become their own private model.**

## `◢` Detector array — three tiers, one contract

`sidecar/` (Python · FastAPI). Every tier exposes the same `fit / predict / load`; `/health` reports which is live.

```
  TIER          ENGINE                                          USE
  ───────────── ─────────────────────────────────────────────  ──────────────────────
  ▰ fallback    numpy + Pillow patch memory bank (no GPU)       always available
  ▰▰ patchcore  WideResNet50 (L2+L3) → coreset → kNN            consistent-object items
  ▰▰▰ dinov2    DINOv2 ViT-S/14 → supervised head               high-variability items
```

### `▸` Live telemetry — real data, threshold-free AUROC (`sidecar/benchmark.py`)

```
  ┌───────────────────────────────────────────────────────────────────────┐
  │  PATCHCORE · MVTec-AD full sweep (15 categories)                       │
  │  ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▱▱▱   mean AUROC  0.911            │
  │     leather 0.997 · bottle/carpet 0.993 · hazelnut 0.986              │
  │     … tile 0.891 · screw 0.781 · grid 0.750                           │
  │                                                                       │
  │  DINOv2 · MVTec capsule (held-out, supervised)                        │
  │  ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▱   AUROC      0.961            │
  │     (> PatchCore 0.887 on the same item — supervised wins on hard)    │
  └───────────────────────────────────────────────────────────────────────┘
```

## `◢` Production platform — online

```
  AUTH        email+password (scrypt) · sessions · per-account isolation
  DATA        Postgres ⇄ SQLite (DATABASE_URL)  ·  S3/R2 ⇄ filesystem (S3_BUCKET)
  GUARDRAILS  per-minute rate limits · plan-aware daily quotas · auth brute-force guard
  BILLING     Stripe Free/Pro · checkout + webhook (key-gated, runs Free with none)
  PRIVACY     /privacy · /terms · one-click account + data deletion (GDPR)
  OPS         /api/health · structured logs · security headers · GitHub Actions CI
```

## `◢` Boot sequence

```bash
# ── web app ──────────────────────────────────────────────
npm install
cp .env.example .env.local        # add ANTHROPIC_API_KEY (only required var)
npm run dev                        # ▸ http://localhost:3000

# ── trainer sidecar (optional: train/serve per-item models) ─
cd sidecar
pip install -r requirements.txt              # fallback tier (Python 3.9+)
# pip install -r requirements-torch.txt      # + real PatchCore
# pip install -r requirements-dinov2.txt     # + supervised DINOv2
uvicorn app:app --port 8000                  # then TRAINER_URL=http://localhost:8000
```

With nothing but `ANTHROPIC_API_KEY`, it runs on SQLite + filesystem + Free plan. `.env.example` documents every option.

```bash
# ── diagnostics ──────────────────────────────────────────
npm run typecheck                                  # tsc, clean
npm test                                           # 32 unit tests
npm run build                                       # next build, green
python3 sidecar/benchmark.py /path/to/mvtec-cat    # real AUROC, real data
```

## `◢` Positioning — broad, cross-domain, self-serve

The market is splitting. **Allus AI** (YC F25) is a manufacturing **vision foundation model** (1B params, 1.5B proprietary pairs, ~99.95%, edge, ~$1k/site/mo) — an unbeatable data moat **on the factory floor**, so we don't fight there.

Specto wins where Allus is structurally absent:

```
  ▸ CROSS-DOMAIN    field/asset · logistics & returns · insurance · agri · lab · docs
  ▸ SELF-SERVE      no $1k/site sales call, no integration — snap a photo, free to start
  ▸ SELF-IMPROVING  corrections → a per-customer trained model (the moat, earned per account)
```

Strongest target (per the Kaputt / retail-logistics research): **recommerce & returns condition-grading** — every item unique, no golden sample, explanation matters; memory banks collapse there and the **supervised DINOv2 path (built here)** is the right tool.

## `◢` Map

```
app/   page.tsx (instrument UI) · api/{inspect,feedback,train,profiles,auth,account,billing,health}
       privacy · terms · robots · sitemap
lib/   inspect.ts (VLM + inspectRouted) · postprocess.ts (unit-tested) · store/{db,blob}.ts
       auth.ts · tenant.ts · ratelimit.ts · billing.ts · training-assembly.ts · trainer-client.ts
sidecar/  app.py · detector.py · torch_patchcore.py · dinov2_backend.py · benchmark.py
test/  32 node:test units
```

## `◢` Status

Engine + platform **built, verified, deployed**. To go fully live for the public: production env (`DATABASE_URL`, `ANTHROPIC_API_KEY`), Stripe keys, a hosted sidecar, and the vertical go-to-market call.

<div align="center">

```
  ◜ ─────────────────────────── ◝
       built to look · closely
  ◟ ─────────────────────────── ◞
```

MIT — see [LICENSE](LICENSE).

</div>
