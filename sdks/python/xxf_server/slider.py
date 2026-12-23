"""Slider trajectory reconstruction and kinematic scoring matching slider.ts."""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence

UNIFORM_DT_CV_THRESHOLD = 0.08


def js_round(x: float) -> int:
    return math.floor(x + 0.5)


def round_digits(n: float, digits: int = 2) -> float:
    return float(f"{n:.{digits}f}")


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def stddev(nums: Sequence[float]) -> float:
    if len(nums) < 2:
        return 0.0
    mean = sum(nums) / len(nums)
    return math.sqrt(sum((v - mean) ** 2 for v in nums) / len(nums))


def pick_indices(n: int, max_points: int) -> List[int]:
    if n <= max_points:
        return list(range(n))
    return [js_round((i * (n - 1)) / (max_points - 1)) for i in range(max_points)]


def _downsample_trail(pts: Sequence[Dict[str, Any]], max_points: int = 32) -> List[List[int]]:
    if not pts:
        return []
    picked = [pts[i] for i in pick_indices(len(pts), max_points)]
    acc_x, acc_y, acc_t = picked[0]["x"], picked[0]["y"], picked[0]["t"]
    out: List[List[int]] = []
    for i, p in enumerate(picked):
        if i == 0:
            out.append([0, 0, 0])
            continue
        dx = js_round(p["x"] - acc_x)
        dy = js_round(p["y"] - acc_y)
        dt = js_round(p["t"] - acc_t)
        acc_x += dx
        acc_y += dy
        acc_t += dt
        out.append([dx, dy, dt])
    return out


def analyze_slider_trajectory(
    points: Sequence[Dict[str, Any]],
    target_distance: float,
    tolerance_px: float = 8.0,
    *,
    approached_before_drag: bool = True,
    ignore_uniform_dt: bool = False,
    is_touch: bool = False,
) -> Dict[str, Any]:
    if len(points) < 2:
        return {
            "pointCount": len(points),
            "durationMs": 0,
            "distanceX": 0.0,
            "targetDistance": target_distance,
            "completed": False,
            "avgSpeedPxPerMs": 0.0,
            "maxSpeedPxPerMs": 0.0,
            "accelerationJitter": 0.0,
            "yDeviationStd": 0.0,
            "linearity": 1.0,
            "overshootPx": 0.0,
            "dtCv": 0.0,
            "zeroMovementRatio": 0.0,
            "xSpeedCv": 0.0,
            "ySignFlipRatio": 0.0,
            "approachedBeforeDrag": approached_before_drag,
            "anomalies": ["insufficient-points"],
            "humanScore": 0,
            "compactTrail": _downsample_trail(points),
        }

    start_idx, end_idx = 0, len(points) - 1
    while end_idx > start_idx and math.hypot(
        points[end_idx]["x"] - points[end_idx - 1]["x"],
        points[end_idx]["y"] - points[end_idx - 1]["y"],
    ) == 0:
        end_idx -= 1
    while start_idx < end_idx and math.hypot(
        points[start_idx + 1]["x"] - points[start_idx]["x"],
        points[start_idx + 1]["y"] - points[start_idx]["y"],
    ) == 0:
        start_idx += 1

    first, last = points[start_idx], points[end_idx]
    active_count = end_idx - start_idx + 1
    duration_ms = max(1, js_round(last["t"] - first["t"]))
    distance_x = round_digits(last["x"] - first["x"], 2)

    speeds: List[float] = []
    x_speeds: List[float] = []
    accels: List[float] = []
    dts: List[float] = []
    y_offsets: List[float] = []
    path_len = 0.0
    max_x = first["x"]
    mv_checked = 0
    zero_mv = 0
    prev_dy_sign = 0
    dy_sign_checks = 0
    dy_sign_flips = 0

    for i in range(start_idx, end_idx + 1):
        p = points[i]
        y_offsets.append(p["y"] - first["y"])
        if p["x"] > max_x:
            max_x = p["x"]
        if i == start_idx:
            continue
        prev = points[i - 1]
        dt = max(1.0, p["t"] - prev["t"])
        dx, dy = p["x"] - prev["x"], p["y"] - prev["y"]
        seg = math.hypot(dx, dy)
        path_len += seg
        dts.append(dt)
        sp = seg / dt
        speeds.append(sp)
        if abs(dx) > 0.2:
            x_speeds.append(abs(dx) / dt)
        if abs(dy) > 0.05:
            sign = 1 if dy > 0 else -1
            if prev_dy_sign != 0:
                dy_sign_checks += 1
                if sign != prev_dy_sign:
                    dy_sign_flips += 1
            prev_dy_sign = sign
        if len(speeds) >= 2:
            accels.append((sp - speeds[-2]) / dt)
        if seg > 1 and "mx" in p and "my" in p:
            mv_checked += 1
            if p["mx"] == 0 and p["my"] == 0:
                zero_mv += 1

    effective_dur = max(float(duration_ms), sum(dts))
    accel_jitter = round_digits(stddev(accels), 5)
    y_dev_std = round_digits(stddev(y_offsets), 3)
    straight_dist = math.hypot(last["x"] - first["x"], last["y"] - first["y"])
    linearity = (
        clamp(round_digits(straight_dist / path_len, 4), 0.0, 1.0)
        if math.isfinite(straight_dist) and math.isfinite(path_len) and path_len > 0
        else 1.0
    )
    overshoot_px = round_digits(max(0.0, max_x - last["x"]), 2)
    mean_dt = sum(dts) / len(dts) if dts else 0.0
    dt_cv = round_digits(stddev(dts) / mean_dt, 4) if mean_dt > 0 else 0.0
    mean_x_sp = sum(x_speeds) / len(x_speeds) if x_speeds else 0.0
    x_speed_cv = round_digits(stddev(x_speeds) / mean_x_sp, 4) if mean_x_sp > 0 else 0.0
    y_sign_flip_ratio = round_digits(dy_sign_flips / dy_sign_checks, 3) if dy_sign_checks >= 6 else 0.0
    zero_mv_ratio = round_digits(zero_mv / mv_checked, 3) if mv_checked >= 6 else 0.0
    speed_std = stddev(speeds)

    anomalies: List[str] = []
    score = (
        15.0
        + (15.0 if active_count >= 12 else 7.0 if active_count >= 6 else 0.0)
        + (20.0 if (speed_std > 0.05 and accel_jitter > 0.0005) else 8.0 if speed_std > 0.01 else 0.0)
        + (10.0 if (linearity < 0.9995 or overshoot_px > 0.5) else 0.0)
    )
    if 220 <= duration_ms <= 4500:
        score += 22.0
    elif 120 <= duration_ms < 220:
        score += 8.0
    elif duration_ms < 80:
        score -= 12.0
        anomalies.append("instant-teleport")

    if 0.4 <= y_dev_std <= 18:
        score += 22.0
    elif 0 < y_dev_std < 0.4:
        score += 8.0
    elif y_dev_std == 0 and active_count >= 6:
        anomalies.append("zero-y-jitter")

    if not ignore_uniform_dt and not is_touch and len(dts) >= 8 and dt_cv < UNIFORM_DT_CV_THRESHOLD:
        score -= 26.0
        anomalies.append("uniform-dt-cadence")
    if mv_checked >= 6 and zero_mv_ratio >= 0.8:
        score -= 24.0
        anomalies.append("zero-movement-delta")
    if not approached_before_drag:
        score -= 20.0
        anomalies.append("no-approach-before-drag")
    if active_count >= 12 and len(x_speeds) >= 10 and x_speed_cv < 0.12 and y_sign_flip_ratio >= 0.65:
        score = min(score - 26.0, 38.0)
        anomalies.append("synthetic-y-noise")
    if y_dev_std == 0 and speed_std < 0.02:
        score = min(score, 32.0)
        anomalies.append("robotic-linear")

    return {
        "pointCount": len(points),
        "durationMs": duration_ms,
        "distanceX": distance_x,
        "targetDistance": target_distance,
        "completed": abs(distance_x - target_distance) <= tolerance_px,
        "avgSpeedPxPerMs": round_digits(abs(distance_x) / effective_dur, 4),
        "maxSpeedPxPerMs": round_digits(max(speeds) if speeds else 0.0, 4),
        "accelerationJitter": accel_jitter,
        "yDeviationStd": y_dev_std,
        "linearity": linearity,
        "overshootPx": overshoot_px,
        "dtCv": dt_cv,
        "zeroMovementRatio": zero_mv_ratio,
        "xSpeedCv": x_speed_cv,
        "ySignFlipRatio": y_sign_flip_ratio,
        "approachedBeforeDrag": approached_before_drag,
        "anomalies": anomalies,
        "humanScore": int(clamp(js_round(score), 0, 100)),
        "compactTrail": _downsample_trail(points),
    }


def reconstruct_slider_from_compact_trail(
    compact_trail: Sequence[Sequence[Any]],
    target_distance: float,
    tolerance_px: float = 8.0,
    *,
    approached_before_drag: bool = True,
    ignore_uniform_dt: bool = False,
    zero_mv_flags: Optional[Sequence[Any]] = None,
) -> Dict[str, Any]:
    x, y, t = 0.0, 0.0, 0.0
    pts: List[Dict[str, Any]] = []
    for i, step in enumerate(compact_trail):
        if not isinstance(step, (list, tuple)) or len(step) < 3:
            continue
        try:
            dx, dy, dt = float(step[0]), float(step[1]), float(step[2])
        except (TypeError, ValueError):
            continue
        if not (math.isfinite(dx) and math.isfinite(dy) and math.isfinite(dt)):
            continue
        if i > 0:
            x += dx
            y += dy
            t += max(0.0, dt)
        pt: Dict[str, Any] = {"x": x, "y": y, "t": t}
        if zero_mv_flags is not None and i < len(zero_mv_flags):
            flag = zero_mv_flags[i]
            if isinstance(flag, (int, float)) and not isinstance(flag, bool) and math.isfinite(flag):
                val = 0 if flag == 1 else 1
                pt["mx"] = val
                pt["my"] = val
        pts.append(pt)
    return analyze_slider_trajectory(
        pts,
        target_distance,
        tolerance_px,
        approached_before_drag=approached_before_drag,
        ignore_uniform_dt=ignore_uniform_dt,
    )
