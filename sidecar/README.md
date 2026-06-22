# Specto Trainer Sidecar

The Python half of the learning loop. The Next.js app assembles a per-profile
dataset from the corrections + inspected pixels it has captured (Phases 1–2) and
calls this service to **fit** a per-profile model and **predict** with it.

## Two tiers, one contract

| Tier | Deps | When | Notes |
|---|---|---|---|
| **fallback** | numpy + Pillow | always | PatchCore-shaped memory bank over simple patch features. Weak but real; no GPU, no torch. Runs on Python 3.9+. |
| **torch PatchCore** | torch + torchvision | when importable (Py 3.9+) | **Real PatchCore** — pretrained WideResNet50 (layer2+3) features + coreset memory bank + kNN. No anomalib needed. The production-quality tier. |
| **anomalib PatchCore** | torch + anomalib | when importable (Py ≥3.10) | Adds export / OpenVINO edge deployment on top of PatchCore. Auto-selected over the torch tier when present. |

Auto-selection prefers anomalib → torch PatchCore → fallback, strongest first. The
`/health` and `/fit` responses report which tier actually ran (`family`).

> For **high-variability** profiles (retail logistics / recommerce), the Kaputt
> research says a supervised **DINOv2** head beats PatchCore (94% vs 55% AUROC).
> Wire it as a `family="dinov2"` backend — the next model.

## Benchmark (real data, reproducible)

Measured on the **real MVTec-AD capsule** category (60 real good images to fit, the
full real test set to score — no synthetic data):

```
$ python3 benchmark.py /path/to/capsule 60
detector tier: TorchPatchCoreDetector
=== capsule: image-level AUROC = 0.909 ===
  @ specificity 0.90: recall 0.78   @ specificity 0.95: recall 0.70
  squeeze 1.00 · poke 0.95 · crack 0.87 · faulty_imprint 0.64 · scratch 0.48
```

vs the numpy fallback tier (~0.24 recall) — a large, real improvement. The paper's
~0.98 needs the known extras (greedy coreset, score reweighting, all 219 train
images, an OpenVINO/anomalib backbone); this simplified PatchCore is the honest
current number, not a claim of SOTA.

**Full MVTec-AD sweep (TorchPatchCore, 15 categories): mean AUROC 0.911**
(leather 0.997 · bottle/carpet 0.993 · hazelnut 0.986 … tile 0.891 · screw 0.781 ·
grid 0.750). Textures/rigid parts near-SOTA; tiny/subtle-defect categories lag.

**DINOv2 supervised tier (held-out, real MVTec capsule): AUROC 0.961** — beats
PatchCore's 0.887 on the same data, confirming the supervised path is stronger for
harder cases (the model to use for high-variability retail logistics).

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
