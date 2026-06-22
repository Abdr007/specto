"""Reproducible benchmark on REAL anomaly-detection data (no synthetic inputs).

Expects an MVTec-style category layout:
    <root>/train/good/*.png
    <root>/test/good/*.png
    <root>/test/<defect_type>/*.png

Reports image-level AUROC (the threshold-free metric anomaly-detection papers use)
plus operating points and per-defect recall, for the strongest detector tier
available (torch PatchCore > anomalib > fallback).

Usage:
    python3 benchmark.py /path/to/capsule [n_train]
"""

from __future__ import annotations

import glob
import os
import sys

import numpy as np

from detector import get_detector


def _auroc(neg: np.ndarray, pos: np.ndarray) -> float:
    """Tie-safe AUROC via the Mann-Whitney rank statistic (neg=good, pos=defect)."""
    s = np.r_[neg, pos]
    idx = np.argsort(s, kind="mergesort")
    r = np.empty(len(s))
    i = 0
    while i < len(s):
        j = i
        while j + 1 < len(s) and s[idx[j + 1]] == s[idx[i]]:
            j += 1
        r[idx[i : j + 1]] = (i + j) / 2.0 + 1
        i = j + 1
    return float((r[len(neg):].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg)))


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    root = sys.argv[1]
    n_train = int(sys.argv[2]) if len(sys.argv) > 2 else 60

    train = sorted(glob.glob(os.path.join(root, "train", "good", "*")))[:n_train]
    good = sorted(glob.glob(os.path.join(root, "test", "good", "*")))
    defect_dirs = sorted(
        d for d in glob.glob(os.path.join(root, "test", "*"))
        if os.path.isdir(d) and os.path.basename(d) != "good"
    )
    if not train or not good or not defect_dirs:
        print(f"No MVTec-style data found under {root}")
        return 2

    det = get_detector("auto")
    print(f"detector tier: {type(det).__name__}")
    print(f"fitting on {len(train)} real good images...")
    res = det.fit([open(p, "rb").read() for p in train])
    model = det.load(res["modelId"]) if hasattr(det, "load") else None

    def score(p: str) -> float:
        return det.predict(model, open(p, "rb").read())["score"]

    sg = np.array([score(p) for p in good])
    per_defect = {}
    pos_scores = []
    for d in defect_dirs:
        ps = sorted(glob.glob(os.path.join(d, "*")))
        s = np.array([score(p) for p in ps])
        per_defect[os.path.basename(d)] = s
        pos_scores.append(s)
    sd = np.concatenate(pos_scores)

    auc = _auroc(sg, sd)
    print(f"\n=== {os.path.basename(root.rstrip('/'))}: image-level AUROC = {auc:.3f} ===")
    print(f"  good n={len(sg)}  defect n={len(sd)}")
    for st in (0.90, 0.95):
        thr = np.quantile(sg, st)
        print(f"  @ specificity {st:.2f}: recall {(sd > thr).mean():.2f}")
    thr90 = np.quantile(sg, 0.90)
    for name, s in per_defect.items():
        print(f"    {name:16s} recall@90%spec {(s > thr90).mean():.2f}  (n={len(s)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
