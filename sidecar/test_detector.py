"""Hermetic checks for the fallback detector. Synthetic images only — no network,
no torch. Run: python3 test_detector.py  (exit 0 = pass)."""

import io
import os
import sys
import glob

import numpy as np
from PIL import Image

from detector import FallbackDetector, MODELS_DIR


def _png(arr):
    b = io.BytesIO()
    Image.fromarray(np.clip(arr, 0, 255).astype("uint8")).save(b, format="PNG")
    return b.getvalue()


def _good(rng):
    a = np.zeros((128, 128, 3), dtype=float)
    a[..., 1] = 180
    return _png(a + rng.normal(0, 4, a.shape))


def _defect(rng):
    a = np.zeros((128, 128, 3), dtype=float)
    a[..., 1] = 180
    a += rng.normal(0, 4, a.shape)
    a[20:45, 80:110, 0] = 200  # red blob, top-right
    a[20:45, 80:110, 1] = 30
    return _png(a)


def main() -> int:
    rng = np.random.default_rng(7)
    det = FallbackDetector()
    res = det.fit([_good(rng) for _ in range(6)], [_defect(rng) for _ in range(3)])
    model = FallbackDetector.load(res["modelId"])

    fresh_good = [det.predict(model, _good(rng)) for _ in range(5)]
    false_pos = sum(g["verdict"] == "fail" for g in fresh_good)
    d = det.predict(model, _defect(rng))

    checks = {
        "no false positives on fresh good": false_pos == 0,
        "defect flagged fail": d["verdict"] == "fail",
        "defect scores above good": d["score"] > max(g["score"] for g in fresh_good),
        "defect localized": len(d["defects"]) >= 1,
        "box near true region (top-right)": bool(
            d["defects"] and d["defects"][0]["bbox"]["x"] > 0.4 and d["defects"][0]["bbox"]["y"] < 0.4
        ),
        "separation metric == 1.0": res["metrics"].get("separation") == 1.0,
    }

    for f in glob.glob(os.path.join(MODELS_DIR, "*.npz")):
        os.remove(f)

    ok = all(checks.values())
    for name, passed in checks.items():
        print(f"  [{'PASS' if passed else 'FAIL'}] {name}")
    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
