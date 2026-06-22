"""Anomaly detectors behind a common interface.

Two tiers, same contract:

  * PatchCoreDetector  — production path via Anomalib (PatchCore memory bank).
    Selected automatically when `torch` + `anomalib` import. Needs Python >=3.10.
  * FallbackDetector   — numpy + Pillow only. A PatchCore-shaped memory bank over
    simple per-patch features (colour stats + gradient). Weak but real: fits from
    a handful of good images, scores + localizes anomalies, runs anywhere (no GPU,
    no torch). Lets the whole learning loop run today; swap up to PatchCore when
    the heavier deps are present.

A "fit" builds a memory bank of normal-image patch embeddings and calibrates a
threshold; "predict" returns an image-level score, a pass/fail verdict, and
localized boxes in NORMALIZED (0..1) coords — the same shape lib/types.ts Defect
expects, so the Next side maps it straight through.
"""

from __future__ import annotations

import io
import os
import uuid
from dataclasses import dataclass
from typing import Optional

import numpy as np
from PIL import Image

MODELS_DIR = os.environ.get("SPECTO_MODELS_DIR", os.path.join(os.path.dirname(__file__), "models"))

# Fallback feature-extraction geometry.
_IMG = 64          # resize query/normal images to _IMG x _IMG
_GRID = 8          # _GRID x _GRID patch grid
_PATCH = _IMG // _GRID
_FEAT = 8          # per-patch feature dimensionality (see _patch_features)


# ──────────────────────────────────────────────────────────────────────────────
# Fallback detector (numpy + Pillow)
# ──────────────────────────────────────────────────────────────────────────────

def _patch_features(img_bytes: bytes) -> np.ndarray:
    """Return a (_GRID*_GRID, _FEAT) array of per-patch features for one image."""
    im = Image.open(io.BytesIO(img_bytes)).convert("RGB").resize((_IMG, _IMG))
    arr = np.asarray(im, dtype=np.float32) / 255.0          # (H, W, 3)
    gray = arr.mean(axis=2)
    gx = np.zeros_like(gray); gy = np.zeros_like(gray)
    gx[:, 1:] = np.abs(gray[:, 1:] - gray[:, :-1])
    gy[1:, :] = np.abs(gray[1:, :] - gray[:-1, :])
    grad = gx + gy
    feats = np.empty((_GRID * _GRID, _FEAT), dtype=np.float32)
    k = 0
    for i in range(_GRID):
        for j in range(_GRID):
            ys, xs = slice(i * _PATCH, (i + 1) * _PATCH), slice(j * _PATCH, (j + 1) * _PATCH)
            p = arr[ys, xs, :]
            g = grad[ys, xs]
            feats[k] = (
                p[..., 0].mean(), p[..., 1].mean(), p[..., 2].mean(),
                p[..., 0].std(), p[..., 1].std(), p[..., 2].std(),
                g.mean(), g.std(),
            )
            k += 1
    return feats


def _connected_boxes(mask: np.ndarray) -> list[tuple[int, int, int, int]]:
    """BFS connected components on a boolean grid → (row, col, h, w) boxes."""
    seen = np.zeros_like(mask, dtype=bool)
    boxes: list[tuple[int, int, int, int]] = []
    rows, cols = mask.shape
    for r in range(rows):
        for c in range(cols):
            if not mask[r, c] or seen[r, c]:
                continue
            stack = [(r, c)]
            seen[r, c] = True
            r0 = r1 = r; c0 = c1 = c
            while stack:
                y, x = stack.pop()
                r0, r1, c0, c1 = min(r0, y), max(r1, y), min(c0, x), max(c1, x)
                for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < rows and 0 <= nx < cols and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
            boxes.append((r0, c0, r1 - r0 + 1, c1 - c0 + 1))
    return boxes


@dataclass
class _FallbackModel:
    bank: np.ndarray        # (N, _FEAT) normalized normal-patch embeddings
    mean: np.ndarray        # (_FEAT,) feature mean for z-scoring
    std: np.ndarray         # (_FEAT,) feature std
    img_thresh: float       # image-level decision threshold
    patch_thresh: float     # per-patch threshold for localization
    score_scale: float      # for mapping score → 0..1 confidence


class FallbackDetector:
    family = "fallback"

    def _embed(self, img_bytes: bytes, mean=None, std=None) -> np.ndarray:
        f = _patch_features(img_bytes)
        if mean is not None:
            f = (f - mean) / std
        return f

    def _patch_scores(self, feats: np.ndarray, bank: np.ndarray) -> np.ndarray:
        # Nearest-neighbour distance from each query patch to the memory bank.
        # (P,1,F) - (1,N,F) -> (P,N) distances; min over N.
        d = np.sqrt(((feats[:, None, :] - bank[None, :, :]) ** 2).sum(axis=2))
        return d.min(axis=1)

    def fit(self, normal_imgs: list[bytes], anomaly_imgs: Optional[list[bytes]] = None) -> dict:
        if not normal_imgs:
            raise ValueError("fit requires at least one normal image")
        per_img = [_patch_features(b) for b in normal_imgs]   # list of (P, F) raw
        raw = np.concatenate(per_img, axis=0)
        mean = raw.mean(axis=0)
        std = raw.std(axis=0) + 1e-6
        norm_per_img = [(f - mean) / std for f in per_img]
        bank = np.concatenate(norm_per_img, axis=0)

        # Leave-one-out calibration: score each normal against a bank of the OTHERS,
        # so a known-good image isn't compared to its own patches (which would drive
        # the threshold to ~0 and false-fail every fresh good image). This is what
        # makes the threshold reflect real held-out normal variation.
        n = len(norm_per_img)
        if n >= 2:
            loo_img: list[float] = []
            loo_patch: list[np.ndarray] = []
            for i in range(n):
                others = np.concatenate([norm_per_img[j] for j in range(n) if j != i], axis=0)
                ps = self._patch_scores(norm_per_img[i], others)
                loo_img.append(float(ps.max()))
                loo_patch.append(ps)
            loo_patch_all = np.concatenate(loo_patch)
            img_mean = float(np.mean(loo_img))
            img_sd = float(np.std(loo_img) + 1e-6)
            patch_floor = float(np.percentile(loo_patch_all, 99.9))
            img_thresh = max(img_mean + 3.0 * img_sd, patch_floor)
            patch_thresh = max(patch_floor * 1.5, img_mean + 6.0 * img_sd, 1e-3)
        else:
            # Single normal: no leave-one-out possible. Use a conservative margin in
            # z-scored feature space (units are std-devs) to avoid false-failing.
            img_thresh, patch_thresh = 5.0, 10.0
        score_scale = img_thresh if img_thresh > 1e-6 else 1.0

        model = _FallbackModel(bank, mean, std, img_thresh, patch_thresh, score_scale)
        model_id = f"mdl_{uuid.uuid4()}"
        os.makedirs(MODELS_DIR, exist_ok=True)
        np.savez(
            os.path.join(MODELS_DIR, f"{model_id}.npz"),
            bank=bank, mean=mean, std=std,
            img_thresh=img_thresh, patch_thresh=patch_thresh, score_scale=score_scale,
        )

        metrics = self._evaluate(model, normal_imgs, anomaly_imgs)
        return {"modelId": model_id, "family": self.family, "metrics": metrics}

    def _evaluate(self, model: _FallbackModel, normals: list[bytes], anomalies) -> dict:
        # Honest, in-sample separation metrics. With real anomaly examples we report
        # how cleanly scores separate; otherwise just sample counts. NOT a holdout
        # AUROC — the route layer flags this so it never reads as production-validated.
        n_scores = [self.predict(model, b)["score"] for b in normals]
        out = {
            "nNormal": len(normals),
            "nAnomaly": len(anomalies or []),
            "meanNormalScore": round(float(np.mean(n_scores)), 4),
            "holdout": False,
        }
        if anomalies:
            a_scores = [self.predict(model, b)["score"] for b in anomalies]
            out["meanAnomalyScore"] = round(float(np.mean(a_scores)), 4)
            # Separation: fraction of anomalies scoring above the worst normal.
            cutoff = max(n_scores) if n_scores else 0.0
            out["separation"] = round(sum(s > cutoff for s in a_scores) / len(a_scores), 4)
        return out

    def predict(self, model: _FallbackModel, img_bytes: bytes) -> dict:
        feats = self._embed(img_bytes, model.mean, model.std)
        ps = self._patch_scores(feats, model.bank)
        score = float(ps.max())
        verdict = "fail" if score > model.img_thresh else "pass"
        # Calibrated 0..1 confidence = how far the score sits from the decision
        # boundary. Near the threshold → low, so the Next router can fall back to
        # the VLM for an explained second opinion.
        confidence = float(min(1.0, abs(score - model.img_thresh) / (model.img_thresh + 1e-6)))

        defects = []
        grid = ps.reshape(_GRID, _GRID)
        mask = grid > model.patch_thresh
        if verdict == "fail" and mask.any():
            for (r, c, h, w) in _connected_boxes(mask):
                region_max = float(grid[r:r + h, c:c + w].max())
                conf = min(1.0, region_max / (model.score_scale * 1.5))
                defects.append({
                    "label": "Anomaly",
                    "type": "anomaly",
                    "severity": _severity(region_max, model.img_thresh),
                    "confidence": round(conf, 3),
                    "reasoning": "Region deviates from the learned normal appearance (memory-bank distance above threshold).",
                    "bbox": {
                        "x": round(c / _GRID, 4), "y": round(r / _GRID, 4),
                        "width": round(w / _GRID, 4), "height": round(h / _GRID, 4),
                    },
                })
        return {"score": round(score, 4), "verdict": verdict, "confidence": round(confidence, 3), "defects": defects}

    @staticmethod
    def load(model_id: str) -> _FallbackModel:
        path = os.path.join(MODELS_DIR, f"{model_id}.npz")
        if not os.path.exists(path):
            raise FileNotFoundError(f"model {model_id} not found")
        z = np.load(path)
        return _FallbackModel(
            z["bank"], z["mean"], z["std"],
            float(z["img_thresh"]), float(z["patch_thresh"]), float(z["score_scale"]),
        )


def _severity(score: float, thresh: float) -> str:
    r = score / thresh if thresh > 0 else 0.0
    if r > 3.0:
        return "critical"
    if r > 2.0:
        return "high"
    if r > 1.3:
        return "medium"
    return "low"


# ──────────────────────────────────────────────────────────────────────────────
# Detector selection
# ──────────────────────────────────────────────────────────────────────────────

def has_anomalib() -> bool:
    try:
        import torch  # noqa: F401
        import anomalib  # noqa: F401
        return True
    except Exception:
        return False


def has_torch() -> bool:
    try:
        import torch  # noqa: F401
        import torchvision  # noqa: F401
        return True
    except Exception:
        return False


# Back-compat alias used by /health.
def has_patchcore() -> bool:
    return has_anomalib() or has_torch()


def get_detector(family: str = "auto"):
    """Resolve a detector. `family`: 'patchcore' | 'fallback' | 'auto' | 'dinov2'.

    Tiered, strongest-available first:
      1. Anomalib PatchCore  — when torch + anomalib import (Py >=3.10): adds
         export/edge deployment on top of PatchCore.
      2. Torch PatchCore     — when torch + torchvision import (Py 3.9+): the real
         PatchCore algorithm (WideResNet50 features + coreset + kNN), no anomalib.
      3. Fallback            — numpy/Pillow memory bank, always available.
    The response's `family` reports which actually ran.
    """
    # Supervised tier — only on explicit request, since it needs labeled defects.
    if family == "dinov2" and has_torch():
        from dinov2_backend import DinoV2Detector  # type: ignore
        return DinoV2Detector()

    if family in ("patchcore", "auto"):
        if has_anomalib():
            from patchcore_backend import PatchCoreDetector  # type: ignore
            return PatchCoreDetector()
        if has_torch():
            from torch_patchcore import TorchPatchCoreDetector  # type: ignore
            return TorchPatchCoreDetector()
    return FallbackDetector()
