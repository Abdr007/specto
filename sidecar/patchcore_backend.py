"""Production detector: PatchCore via Anomalib.

Only imported when torch + anomalib are present (see detector.get_detector). Kept
behind the same fit()/predict()/load() contract as FallbackDetector so the FastAPI
layer and the Next side don't care which tier is running.

This is the path the Kaputt research points to for CONSISTENT-object profiles
(solar, pharma, parts): PatchCore needs no GPU, fits from ~10-50 good images in
minutes, ~$0/image at inference. For HIGH-variability profiles (retail logistics /
recommerce) a supervised DINOv2 head is the right tool instead — wire that as a
third backend selected by family='dinov2'.

NOTE: this module is intentionally not exercised in the current environment
(anomalib needs Python >=3.10 + torch). The structure mirrors Anomalib's
documented Engine/export API; verify exact call signatures against the installed
anomalib version (pin in requirements-anomalib.txt) before relying on it.
"""

from __future__ import annotations

import io
import os
import uuid
from typing import Optional

import numpy as np
from PIL import Image

MODELS_DIR = os.environ.get("SPECTO_MODELS_DIR", os.path.join(os.path.dirname(__file__), "models"))
_IMG = 256  # PatchCore default input size


class PatchCoreDetector:
    family = "patchcore"

    def _load_rgb(self, img_bytes: bytes) -> "np.ndarray":
        im = Image.open(io.BytesIO(img_bytes)).convert("RGB").resize((_IMG, _IMG))
        return np.asarray(im)

    def fit(self, normal_imgs: list[bytes], anomaly_imgs: Optional[list[bytes]] = None) -> dict:
        """Build a PatchCore memory bank from the good images.

        Anomalib trains on a folder of 'normal' images (one-class). We materialize
        the in-memory bytes to a temp dataset dir, run the Engine, and export the
        fitted model (the export bundles the learned normalization + threshold).
        """
        import torch  # noqa: F401
        from anomalib.models import Patchcore
        from anomalib.engine import Engine
        from anomalib.data import Folder

        model_id = f"mdl_{uuid.uuid4()}"
        out_dir = os.path.join(MODELS_DIR, model_id)
        os.makedirs(os.path.join(out_dir, "normal"), exist_ok=True)
        for i, b in enumerate(normal_imgs):
            Image.open(io.BytesIO(b)).convert("RGB").save(os.path.join(out_dir, "normal", f"{i:04d}.png"))

        datamodule = Folder(
            name="specto_profile",
            root=out_dir,
            normal_dir="normal",
            # No labeled abnormal dir required for PatchCore (one-class).
        )
        model = Patchcore()
        engine = Engine()
        engine.fit(model=model, datamodule=datamodule)
        engine.export(model=model, export_type="torch", export_root=out_dir)

        # Holdout metrics: if labeled anomalies were supplied, score them vs the
        # normals and report precision-first separation (see _evaluate). PatchCore's
        # own validation metrics can also be surfaced from engine.test(...).
        metrics = self._evaluate(out_dir, normal_imgs, anomaly_imgs)
        return {"modelId": model_id, "family": self.family, "metrics": metrics}

    def _evaluate(self, model_dir: str, normals, anomalies) -> dict:
        out = {"nNormal": len(normals), "nAnomaly": len(anomalies or []), "holdout": bool(anomalies)}
        # Populate AUROC / recall@99%precision from engine.test on a held-out split
        # once anomaly samples accrue; left as the integration point.
        return out

    def load(self, model_id: str):
        from anomalib.deploy import TorchInferencer
        path = os.path.join(MODELS_DIR, model_id, "weights", "torch", "model.pt")
        if not os.path.exists(path):
            raise FileNotFoundError(f"model {model_id} not found at {path}")
        return TorchInferencer(path=path)

    def predict(self, model, img_bytes: bytes) -> dict:
        result = model.predict(image=self._load_rgb(img_bytes))
        score = float(getattr(result, "pred_score", 0.0))
        is_anomalous = bool(getattr(result, "pred_label", score > 0.5))
        defects = []
        if is_anomalous:
            for (x, y, w, h) in _boxes_from_anomaly_map(result):
                defects.append({
                    "label": "Anomaly", "type": "anomaly", "severity": "high",
                    "confidence": round(min(1.0, score), 3),
                    "reasoning": "PatchCore: region distant from the normal feature memory bank.",
                    "bbox": {"x": x, "y": y, "width": w, "height": h},
                })
        confidence = float(min(1.0, abs(score - 0.5) * 2.0))  # distance from the 0.5 boundary
        return {
            "score": round(score, 4),
            "verdict": "fail" if is_anomalous else "pass",
            "confidence": round(confidence, 3),
            "defects": defects,
        }


def _boxes_from_anomaly_map(result) -> list[tuple[float, float, float, float]]:
    """Threshold PatchCore's anomaly heatmap → normalized boxes. Implementation
    detail depends on the anomalib version's result object; integrate against the
    pinned version."""
    return [(0.0, 0.0, 1.0, 1.0)]  # placeholder until wired to the real heatmap
