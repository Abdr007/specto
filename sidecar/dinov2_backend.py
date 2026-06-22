"""Supervised DINOv2 tier — the model for HIGH-VARIABILITY profiles.

The Kaputt research is explicit: on retail-logistics-style data (huge item/pose
variation, no stable per-SKU "normal"), one-class memory banks like PatchCore
collapse (~55% AUROC) and only a SUPERVISED model works (DINOv2 ViT ~94%). This
backend is that path: frozen DINOv2 features + a trained linear head over a profile's
confirmed defects vs. its normals.

Unlike PatchCore/fallback (one-class, normals only), this REQUIRES labeled defects
— exactly the confirmed-defect corrections Specto's loop harvests. Same
fit()/predict()/load() contract as the other tiers.

Backbone: DINOv2 ViT-S/14 (frozen, torch.hub). Head: logistic regression on the
CLS embedding for the image verdict; the same head is applied to patch tokens for
a coarse defect heatmap → boxes.
"""

from __future__ import annotations

import io
import os
import uuid

import numpy as np
import torch
import torchvision.transforms as T
from PIL import Image

from detector import _connected_boxes, _severity, MODELS_DIR

_INPUT = 224                 # 224/14 = 16 → 16x16 = 256 patch tokens
_GRID = _INPUT // 14
_transform = T.Compose([
    T.Resize(256), T.CenterCrop(_INPUT), T.ToTensor(),
    T.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
])

_dino = None


def _get_dino():
    """Frozen DINOv2 ViT-S/14, cached process-wide (downloads weights on first use).

    Loaded via timm rather than torch.hub: the facebookresearch/dinov2 hub code uses
    Python-3.10 syntax (`float | None`) and fails on 3.9, while timm's port of the
    same weights runs on 3.9+.
    """
    global _dino
    if _dino is not None:
        return _dino
    import timm
    net = timm.create_model("vit_small_patch14_dinov2.lvd142m", pretrained=True,
                            num_classes=0, dynamic_img_size=True)
    net.eval()
    for p in net.parameters():
        p.requires_grad_(False)
    _dino = net
    return net


def _features(img_bytes: bytes):
    """Return (cls_embedding[D], patch_embeddings[N, D]) for one image."""
    net = _get_dino()
    x = _transform(Image.open(io.BytesIO(img_bytes)).convert("RGB")).unsqueeze(0)
    with torch.no_grad():
        toks = net.forward_features(x)       # (1, 1 + N, D) — CLS prefix + patch tokens
    cls = toks[0, 0]                          # (D,)
    patches = toks[0, 1:]                     # (N, D)
    return cls.numpy(), patches.numpy()


class DinoV2Detector:
    family = "dinov2"

    def _embed_cls(self, imgs):
        return np.stack([_features(b)[0] for b in imgs]) if imgs else np.empty((0, 384))

    def fit(self, normal_imgs: list[bytes], anomaly_imgs=None) -> dict:
        if not normal_imgs:
            raise ValueError("fit requires normal images")
        if not anomaly_imgs:
            raise ValueError("DINOv2 is a SUPERVISED tier — it needs confirmed-defect examples. "
                             "Use the patchcore tier for normals-only profiles.")

        Xn = self._embed_cls(normal_imgs)
        Xa = self._embed_cls(anomaly_imgs)
        X = np.concatenate([Xn, Xa], axis=0)
        y = np.concatenate([np.zeros(len(Xn)), np.ones(len(Xa))])
        mean = X.mean(0); std = X.std(0) + 1e-6
        Xs = (X - mean) / std

        W, b = self._train_head(Xs, y)
        # Calibrate the threshold in the GAP between the two classes' score
        # distributions (precision-first). Base is the logistic boundary 0.5; if the
        # classes separate, place it between the normals' 95th pct and the defects'
        # 10th pct so we keep high specificity without dropping most defects.
        scores = 1 / (1 + np.exp(-(Xs @ W + b)))
        neg, pos = scores[y == 0], scores[y == 1]
        thr = 0.5
        if len(neg) and len(pos):
            hi, lo = float(np.quantile(neg, 0.95)), float(np.quantile(pos, 0.10))
            thr = max(0.5, min(hi, lo)) if hi < lo else 0.5
        elif len(neg):
            thr = max(0.5, float(np.quantile(neg, 0.95)))

        model_id = f"mdl_{uuid.uuid4()}"
        os.makedirs(MODELS_DIR, exist_ok=True)
        np.savez(os.path.join(MODELS_DIR, f"{model_id}.dinonpz"),
                 W=W, b=np.array([b]), mean=mean, std=std, thr=np.array([thr]))
        metrics = {
            "nNormal": len(Xn), "nAnomaly": len(Xa), "holdout": False,
            "backbone": "dinov2_vits14", "tier": "dinov2",
            "trainSeparation": round(float((pos > thr).mean()) if len(pos) else 0.0, 3),
        }
        return {"modelId": model_id, "family": self.family, "metrics": metrics}

    def _train_head(self, X: np.ndarray, y: np.ndarray):
        """Logistic-regression head in torch (class-weighted BCE, L2)."""
        Xt = torch.tensor(X, dtype=torch.float32)
        yt = torch.tensor(y, dtype=torch.float32)
        lin = torch.nn.Linear(X.shape[1], 1)
        opt = torch.optim.Adam(lin.parameters(), lr=1e-2, weight_decay=1e-3)
        pos_w = torch.tensor([(y == 0).sum() / max(1, (y == 1).sum())], dtype=torch.float32)
        lossf = torch.nn.BCEWithLogitsLoss(pos_weight=pos_w)
        for _ in range(400):
            opt.zero_grad()
            out = lin(Xt).squeeze(1)
            loss = lossf(out, yt)
            loss.backward(); opt.step()
        return lin.weight.detach().numpy()[0], float(lin.bias.detach().numpy()[0])

    def predict(self, model: dict, img_bytes: bytes) -> dict:
        W, b, mean, std, thr = model["W"], model["b"], model["mean"], model["std"], model["thr"]
        cls, patches = _features(img_bytes)
        score = float(1 / (1 + np.exp(-(((cls - mean) / std) @ W + b))))
        verdict = "fail" if score > thr else "pass"
        confidence = float(min(1.0, abs(score - thr) / (thr + 1e-6)))

        defects = []
        if verdict == "fail":
            # Apply the head to patch tokens for a coarse heatmap.
            ps = (patches - mean) / std
            pscore = 1 / (1 + np.exp(-(ps @ W + b)))            # (N,)
            g = int(np.sqrt(len(pscore)))
            grid = pscore[: g * g].reshape(g, g)
            mask = grid > max(thr, float(np.quantile(grid, 0.8)))
            for (r, c, h, w) in _connected_boxes(mask):
                defects.append({
                    "label": "Defect", "type": "defect",
                    "severity": _severity(float(grid[r:r + h, c:c + w].max()), thr),
                    "confidence": round(score, 3),
                    "reasoning": "DINOv2 supervised head: region classified as defective.",
                    "bbox": {"x": round(c / g, 4), "y": round(r / g, 4),
                             "width": round(w / g, 4), "height": round(h / g, 4)},
                })
            if not defects:  # whole-image positive without a localized peak
                defects.append({
                    "label": "Defect", "type": "defect", "severity": _severity(score, thr),
                    "confidence": round(score, 3),
                    "reasoning": "DINOv2 supervised head: image classified as defective.",
                    "bbox": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
                })
        return {"score": round(score, 4), "verdict": verdict, "confidence": round(confidence, 3), "defects": defects}

    @staticmethod
    def load(model_id: str) -> dict:
        path = os.path.join(MODELS_DIR, f"{model_id}.dinonpz.npz")
        if not os.path.exists(path):
            raise FileNotFoundError(f"model {model_id} not found")
        z = np.load(path)
        return {"W": z["W"], "b": float(z["b"][0]), "mean": z["mean"], "std": z["std"], "thr": float(z["thr"][0])}
