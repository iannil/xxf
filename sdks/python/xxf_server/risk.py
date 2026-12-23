"""Risk policy evaluation and reason codes matching src/sdk/core/risk.ts."""

from __future__ import annotations

import math
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

from .slider import clamp, js_round

_RULES: Dict[str, Tuple[int, str]] = {
    "auto.webdriver": (45, "navigator.webdriver === true"),
    "auto.headless_ua": (40, "Headless / automation User-Agent"),
    "auto.globals": (45, "Automation globals"),
    "auto.cdp_runtime": (45, "CDP Runtime.enable side-channel triggered"),
    "auto.zero_outer": (25, "Zero outer window dimensions"),
    "auto.tostring_tamper": (30, "Function.prototype.toString tampered"),
    "auto.coarse_clock": (5, "Coarse performance.now() clock"),
    "auto.webdriver_own_prop": (35, "Stealth navigator.webdriver own-property override"),
    "auto.chrome_missing": (25, "Desktop Chrome UA missing window.chrome runtime"),
    "auto.empty_languages": (20, "Empty navigator.languages array"),
    "auto.iframe_mismatch": (40, "Top-window vs iframe navigator mismatch"),
    "auto.proto_hook": (35, "Native browser prototype getter/method hooked"),
    "auto.engine_ua_mismatch": (35, "JS engine contradicts claimed browser User-Agent"),
    "xcol.software_webgl": (20, "Software / virtual WebGL renderer"),
    "xcol.os_font_mismatch": (22, "Claimed OS contradicts detected system fonts"),
    "xcol.mobile_touch_mismatch": (20, "Mobile UA contradicts desktop pointer/touch hardware"),
    "xcol.screen_bounds": (20, "Impossible screen available bounds (> physical dimensions)"),
    "xcol.fp_noise_poisoned": (18, "Randomized Canvas/WebGL/Audio anti-fingerprint noise detected"),
    "xcol.gpu_os_mismatch": (24, "Claimed OS contradicts WebGL GPU/driver"),
    "xcol.ua_ch_mismatch": (24, "User-Agent contradicts platform or Client Hints"),
    "xcol.headless_peripherals": (16, "Desktop Chrome reports zero media devices and zero plugins"),
    "xcol.http_ua_mismatch": (28, "HTTP request headers contradict JS navigator claims"),
    "xcol.uid_drifted": (15, "Session persistedUid differs from current device hardware UID"),
    "xcol.core_collector_missing": (20, "Required browser probe missing or failed"),
    "bh.untrusted_events": (35, "Untrusted synthetic DOM events"),
    "bh.cursor_teleport": (22, "Cursor teleported without path"),
    "bh.no_approach_multi": (30, "Clicks without pointer approach"),
    "bh.no_approach_once": (18, "Clicked without prior pointer approach (1x)"),
    "bh.center_clicks": (28, "Exact element-center clicks"),
    "bh.zero_movement": (30, "CDP-like pointermove: movementX/Y=0"),
    "bh.low_pointer_entropy": (15, "Low pointer directional entropy"),
    "bh.short_click_hold": (16, "Programmatic <=5ms click holds"),
    "bh.uniform_key_cadence": (18, "Robotic uniform typing cadence"),
    "bh.zero_key_hold": (20, "Synthetic near-zero key hold time"),
    "bh.synthetic_input": (22, "DOM insertText without keydown"),
    "bh.zero_hover_dwell": (14, "Instant clicks with near-zero hover dwell"),
    "bh.programmatic_scroll": (14, "Programmatic scrolling without wheel/touch/key input"),
    "bh.ring_stuffing": (15, "Press timed like approach-ring stuffing"),
    "sl.uniform_dt": (20, "Uniform slider timing interval"),
    "sl.zero_movement": (20, "Slider drag missing hardware movementX/Y"),
    "sl.no_approach": (15, "Slider grabbed without pointer approach"),
    "sl.synthetic_trail": (30, "Slider trajectory synthetic"),
}

DEFAULT_RISK_WEIGHTS: Dict[str, int] = {k: v[0] for k, v in _RULES.items()}
REASON_CODE_LABELS: Dict[str, str] = {k: v[1] for k, v in _RULES.items()}
DEFAULT_RISK_POLICY: Dict[str, Any] = {
    "suspiciousThreshold": 25,
    "botThreshold": 50,
    "weights": DEFAULT_RISK_WEIGHTS,
}

_AUTOMATION_MASK_CODES: Tuple[str, ...] = (
    "auto.webdriver",
    "auto.headless_ua",
    "auto.zero_outer",
    "auto.globals",
    "auto.tostring_tamper",
    "auto.coarse_clock",
    "auto.cdp_runtime",
    "auto.webdriver_own_prop",
    "auto.chrome_missing",
    "auto.empty_languages",
    "auto.iframe_mismatch",
    "auto.proto_hook",
    "auto.engine_ua_mismatch",
)


def is_risk_reason_code(value: str) -> bool:
    return value in _RULES


def automation_mask_to_codes(mask: Any) -> List[str]:
    if not isinstance(mask, (int, float)) or isinstance(mask, bool) or not math.isfinite(mask) or mask <= 0:
        return []
    m = int(mask)
    return [code for i, code in enumerate(_AUTOMATION_MASK_CODES) if (m & (1 << i)) != 0]


def _weight(code: str, policy: Mapping[str, Any], disabled: set[str]) -> float:
    if code in disabled:
        return 0.0
    weights = policy.get("weights") or {}
    custom = weights.get(code)
    if isinstance(custom, (int, float)) and not isinstance(custom, bool) and math.isfinite(custom) and custom >= 0:
        return float(custom)
    return float(_RULES[code][0])


def _verdict(score: float, codes: List[str], reasons: List[str], policy: Mapping[str, Any]) -> Dict[str, Any]:
    bot_score = int(clamp(js_round(score), 0, 100))
    susp_th = policy.get("suspiciousThreshold", DEFAULT_RISK_POLICY["suspiciousThreshold"])
    bot_th = policy.get("botThreshold", DEFAULT_RISK_POLICY["botThreshold"])
    label = "BOT_OR_AI" if bot_score >= bot_th else "SUSPICIOUS" if bot_score >= susp_th else "HUMAN"
    return {"label": label, "botScore": bot_score, "codes": codes, "reasons": reasons}


def evaluate_risk_from_codes(
    input_codes: Sequence[str],
    policy: Optional[Mapping[str, Any]] = None,
    teleport_count: Optional[int] = None,
) -> Dict[str, Any]:
    pol = policy or {}
    disabled = set(pol.get("disabledCodes") or ())
    seen: set[str] = set()
    codes: List[str] = []
    reasons: List[str] = []
    score = 0.0
    slider_anom_pts = 0.0

    for code in input_codes:
        if not is_risk_reason_code(code) or code in disabled or code in seen:
            continue
        seen.add(code)
        if code == "sl.synthetic_trail":
            continue
        pts = _weight(code, pol, disabled)
        if code == "bh.cursor_teleport":
            tp = teleport_count if isinstance(teleport_count, int) and teleport_count > 1 else 1
            pts = min(max(40.0, pts), tp * pts)
        if code in ("sl.uniform_dt", "sl.zero_movement", "sl.no_approach"):
            slider_anom_pts += pts
        score += pts
        codes.append(code)
        reasons.append(_RULES[code][1])

    if "sl.synthetic_trail" in seen and "sl.synthetic_trail" not in disabled:
        score += max(0.0, _weight("sl.synthetic_trail", pol, disabled) - slider_anom_pts)
        codes.append("sl.synthetic_trail")
        reasons.append(_RULES["sl.synthetic_trail"][1])

    return _verdict(score, codes, reasons, pol)


def _num_or(mapping: Mapping[str, Any], key: str, default: float = 0.0) -> Tuple[float, bool]:
    val = mapping.get(key)
    if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val):
        return float(val), True
    return default, False


def _fmt_num(n: float) -> str:
    return str(int(n)) if float(n).is_integer() else str(n)


def evaluate_risk_merged(
    preset_codes: Sequence[str],
    behavior: Optional[Mapping[str, Any]],
    slider: Optional[Mapping[str, Any]],
    policy: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    pol = policy or {}
    disabled = set(pol.get("disabledCodes") or ())
    seen: set[str] = set()
    codes: List[str] = []
    reasons: List[str] = []
    score = 0.0

    def add(cond: bool, code: str, detail: str = "", override_pts: Optional[float] = None) -> float:
        nonlocal score
        if not cond or code in disabled or code in seen:
            return 0.0
        pts = _weight(code, pol, disabled) if override_pts is None else override_pts
        seen.add(code)
        score += pts
        codes.append(code)
        reasons.append(f"{_RULES[code][1]} {detail}" if detail else _RULES[code][1])
        return pts

    for c in preset_codes:
        if is_risk_reason_code(c):
            add(True, c)

    if behavior:
        total_events, _ = _num_or(behavior, "totalEvents", 0)
        trusted_ratio, _ = _num_or(behavior, "trustedRatio", 1)
        teleport_count, _ = _num_or(behavior, "teleportCount", 0)
        no_app, _ = _num_or(behavior, "clickWithoutApproachCount", 0)
        clicks, _ = _num_or(behavior, "clicks", 0)
        cc, _ = _num_or(behavior, "centerClickCount", 0)
        cc_ratio, _ = _num_or(behavior, "centerClickRatio", 0)
        raw_mv, _ = _num_or(behavior, "rawPointerMoves", 0)
        zm, _ = _num_or(behavior, "zeroMovementRatio", 0)
        pm, _ = _num_or(behavior, "pointerMoves", 0)
        pe, has_pe = _num_or(behavior, "pointerEntropy", 0)
        sh, _ = _num_or(behavior, "shortHoldClickCount", 0)
        kp, _ = _num_or(behavior, "keyPresses", 0)
        kc, has_kc = _num_or(behavior, "keyIntervalCv", 0)
        kis, has_kis = _num_or(behavior, "keyIntervalSamples", 0)
        khs, _ = _num_or(behavior, "keyHoldSamples", 0)
        kh, _ = _num_or(behavior, "keyHoldAvgMs", 0)
        si, _ = _num_or(behavior, "syntheticInputCount", 0)
        hds, _ = _num_or(behavior, "hoverDwellSamples", 0)
        hd, _ = _num_or(behavior, "avgHoverDwellMs", 0)
        psc, _ = _num_or(behavior, "programmaticScrollCount", 0)
        rs, _ = _num_or(behavior, "ringStuffingCount", 0)

        add(total_events >= 3 and trusted_ratio < 0.5, "bh.untrusted_events", f"({js_round(trusted_ratio * 100)}% trusted)")
        if teleport_count > 0:
            unit = _weight("bh.cursor_teleport", pol, disabled)
            add(True, "bh.cursor_teleport", f"({_fmt_num(teleport_count)}x)", min(max(40.0, unit), teleport_count * unit))
        add(no_app >= 2, "bh.no_approach_multi", f"({_fmt_num(no_app)}x)")
        add(no_app == 1, "bh.no_approach_once")
        add(rs >= 1, "bh.ring_stuffing", f"({_fmt_num(rs)})")
        add(clicks >= 2 and cc_ratio >= 0.6, "bh.center_clicks", f"({_fmt_num(cc)}/{_fmt_num(clicks)})")
        add(raw_mv >= 8 and zm >= 0.75, "bh.zero_movement", f"({js_round(zm * 100)}%)")
        add(has_pe and raw_mv >= 15 and pm >= 20 and 0 <= pe < 0.35, "bh.low_pointer_entropy", f"({_fmt_num(pe)})")
        add(clicks >= 3 and sh >= 3 and sh / clicks >= 0.6, "bh.short_click_hold", f"({_fmt_num(sh)}/{_fmt_num(clicks)})")
        has_key_cadence = has_kc and (kis >= 5 if has_kis else kc > 0)
        add(kp >= 8 and has_key_cadence and 0 <= kc < 0.08, "bh.uniform_key_cadence", f"(cv={_fmt_num(kc)})")
        add(khs >= 5 and 0 <= kh < 8, "bh.zero_key_hold", f"({_fmt_num(kh)}ms)")
        add(si >= 2, "bh.synthetic_input", f"({_fmt_num(si)}x)")
        add(hds >= 3 and 0 <= hd <= 12, "bh.zero_hover_dwell", f"({_fmt_num(hd)}ms)")
        add(psc >= 5, "bh.programmatic_scroll", f"({_fmt_num(psc)}x)")

    if slider:
        anomalies = slider.get("anomalies") or []
        dt_cv = slider.get("dtCv", 0)
        human_score = slider.get("humanScore", 0)
        anom_pts = 0.0
        anom_pts += add("uniform-dt-cadence" in anomalies, "sl.uniform_dt", f"(dtCv={_fmt_num(dt_cv)})")
        anom_pts += add("zero-movement-delta" in anomalies, "sl.zero_movement")
        anom_pts += add("no-approach-before-drag" in anomalies, "sl.no_approach")
        if human_score < 45:
            detail = f"({_fmt_num(human_score)}/100: {', '.join(anomalies)})" if anomalies else f"({_fmt_num(human_score)}/100)"
            add(True, "sl.synthetic_trail", detail, max(0.0, _weight("sl.synthetic_trail", pol, disabled) - anom_pts))

    return _verdict(score, codes, reasons, pol)
