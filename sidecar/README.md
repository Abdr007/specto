# Specto Trainer Sidecar

The Python half of the learning loop. The Next.js app assembles a per-profile
dataset from the corrections + inspected pixels it has captured (Phases 1–2) and
calls this service to **fit** a per-profile model and **predict** with it.

## Two tiers, one contract

| Tier | Deps | When | Notes |
|---|---|---|---|
| **fallback** | numpy + Pillow | always | PatchCore-shaped memory bank over simple patch features. Weak but real; no GPU, no torch. Runs on Python 3.9+. |
| **patchcore** | torch + anomalib | when importable (Py ≥3.10) | Production path. Auto-selected. For consistent-object profiles (solar, pharma, parts). |

Both expose `fit() / predict() / load()` returning the **same** shape, so the Next
side and the FastAPI layer don't care which tier runs. The `/health` and `/fit`
responses report the active `family`/tier so nothing reads fallback output as
production-validated.

> For **high-variability** profiles (retail logistics / recommerce), the Kaputt
> research says a supervised **DINOv2** head beats PatchCore (94% vs 55% AUROC).
> Wire it as a third backend selected by `family="dinov2"`.

## Run

```bash
# fallback tier (anywhere)
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000

# production tier (Python >=3.10)
pip install -r requirements.txt -r requirements-anomalib.txt
```

Point the Next app at it with `TRAINER_URL=http://localhost:8000`.

## API

- `GET /health` → `{ ok, patchcoreAvailable, activeTier }`
- `POST /fit` → `{ profileId?, family, normal: base64[], anomaly: [{image, bbox?}] }`
  → `{ modelId, family, metrics }`
- `POST /predict` → `{ modelId, family?, image: base64 }`
  → `{ score, verdict, defects: [{label,type,severity,confidence,reasoning,bbox}] }`

Boxes are normalized (0..1, top-left origin) — the same `Defect` contract as
`lib/types.ts`, so they map straight onto the existing overlay UI.

## Test

```bash
python3 test_detector.py   # hermetic, synthetic images, exit 0 = pass
```

## Deploy

`Dockerfile` defaults to the fallback tier (small, scale-to-zero friendly on
Modal / Cloud Run / Fly). Build the production tier with
`docker build --build-arg TIER=anomalib .`. Models persist under
`$SPECTO_MODELS_DIR` (`/data/models` in the image) — mount a volume or swap for
object storage in production.
