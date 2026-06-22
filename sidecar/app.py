"""Specto trainer sidecar — FastAPI service.

The Python half of the learning loop. The Next.js app assembles a per-profile
dataset (good images + confirmed defects + hard negatives) and calls:

  POST /fit      build a per-profile model, return {modelId, family, metrics}
  POST /predict  score one image against a fitted model → verdict + boxes
  GET  /health   liveness + which detector tier is active

Images cross the wire as base64 (the Next side reads them from its blob store).
In production behind S3/R2 these become presigned URLs the sidecar fetches.

Run:  uvicorn app:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import base64
from typing import Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from detector import get_detector, has_patchcore, FallbackDetector

app = FastAPI(title="Specto Trainer Sidecar", version="0.1.0")


class AnomalySample(BaseModel):
    image: str                       # base64 (no data-URL prefix)
    bbox: Optional[dict] = None      # {x,y,width,height} normalized, where known


class FitRequest(BaseModel):
    profileId: Optional[str] = None
    family: str = "auto"             # 'patchcore' | 'fallback' | 'auto'
    normal: list[str] = []           # base64 good images (+ folded-in hard negatives)
    anomaly: list[AnomalySample] = []


class PredictRequest(BaseModel):
    modelId: str
    family: str = "auto"
    image: str                       # base64


def _b64(s: str) -> bytes:
    try:
        return base64.b64decode(s)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"invalid base64 image: {exc}")


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "patchcoreAvailable": has_patchcore(),
        "activeTier": "patchcore" if has_patchcore() else "fallback",
    }


@app.post("/fit")
def fit(req: FitRequest) -> dict:
    if not req.normal:
        raise HTTPException(status_code=400, detail="fit requires at least one normal image")
    detector = get_detector(req.family)
    normals = [_b64(s) for s in req.normal]
    anomalies = [_b64(s.image) for s in req.anomaly] if req.anomaly else None
    try:
        result = detector.fit(normals, anomalies)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"fit failed: {exc}")
    result["profileId"] = req.profileId
    return result


@app.post("/predict")
def predict(req: PredictRequest) -> dict:
    detector = get_detector(req.family)
    try:
        model = detector.load(req.modelId) if hasattr(detector, "load") else FallbackDetector.load(req.modelId)
        return detector.predict(model, _b64(req.image))
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=f"model {req.modelId} not found")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"predict failed: {exc}")
