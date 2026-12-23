"""Stateless device fingerprint similarity comparison matching fingerprint.ts."""

from __future__ import annotations

import math
from typing import Any, Dict, List, Mapping, Optional, Tuple

from .slider import round_digits

ALL_COLLECTOR_IDS: Tuple[str, ...] = (
    "navigator",
    "screen",
    "canvas",
    "webgl",
    "fonts",
    "plugins",
    "mediaCodecs",
    "webrtc",
    "mediaDevices",
    "automation",
    "audio",
)

DEFAULT_FINGERPRINT_WEIGHTS: Dict[str, float] = {
    "webgl": 2.0,
    "audio": 2.0,
    "canvas": 1.8,
    "fonts": 1.5,
    "navigator": 1.2,
    "mediaCodecs": 1.0,
    "screen": 0.8,
    "plugins": 0.4,
    "webrtc": 0.4,
    "mediaDevices": 0.4,
    "automation": 0.2,
}


def compare_fingerprints(
    fp_a: Mapping[str, str],
    fp_b: Mapping[str, str],
    weights: Optional[Mapping[str, float]] = None,
) -> Dict[str, Any]:
    matched: List[str] = []
    changed: List[str] = []
    missing: List[str] = []
    matched_weight = 0.0
    total_weight = 0.0
    overrides = weights or {}

    for cid in ALL_COLLECTOR_IDS:
        a = fp_a.get(cid, "").strip() if isinstance(fp_a.get(cid), str) else ""
        b = fp_b.get(cid, "").strip() if isinstance(fp_b.get(cid), str) else ""
        if not a or not b:
            missing.append(cid)
            continue
        raw_w = overrides.get(cid)
        w = (
            float(raw_w)
            if isinstance(raw_w, (int, float)) and not isinstance(raw_w, bool) and math.isfinite(raw_w) and raw_w >= 0
            else DEFAULT_FINGERPRINT_WEIGHTS[cid]
        )
        total_weight += w
        if a == b:
            matched.append(cid)
            matched_weight += w
        else:
            changed.append(cid)

    comparable = len(matched) + len(changed)
    similarity = round_digits(matched_weight / total_weight, 4) if total_weight > 0 else 0.0
    if comparable >= 3 and similarity >= 0.8:
        likelihood = "high"
    elif comparable >= 2 and similarity >= 0.55:
        likelihood = "medium"
    else:
        likelihood = "low"

    return {
        "similarity": similarity,
        "comparableCount": comparable,
        "matched": matched,
        "changed": changed,
        "missing": missing,
        "sameDeviceLikelihood": likelihood,
    }
