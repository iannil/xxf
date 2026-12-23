"""Full fail-closed XXF risk header verification matching decoder.ts."""

from __future__ import annotations

import math
import re
import time
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple, Union

from .crypto import (
    DEFAULT_CLOCK_SKEW_MS,
    DEFAULT_MAX_TOKEN_BYTES,
    DEFAULT_SESSION_SKEW_MS,
    DEFAULT_SESSION_WINDOW_MS,
    SecretKeyInput,
    decode_token,
    derive_session_key,
    parse_session_kid,
)
from .risk import automation_mask_to_codes, evaluate_risk_from_codes, evaluate_risk_merged, is_risk_reason_code
from .slider import UNIFORM_DT_CV_THRESHOLD, reconstruct_slider_from_compact_trail

_RE_HEADLESS_CLI = re.compile(
    r"HeadlessChrome|PhantomJS|Playwright|Puppeteer|curl/|python-requests|Go-http-client|node-fetch|undici|axios/",
    re.I,
)
_RE_EDGE = re.compile(r"Edg/", re.I)
_RE_OPERA = re.compile(r"OPR/|Opera", re.I)
_RE_FIREFOX = re.compile(r"Firefox/|FxiOS", re.I)
_RE_CHROME = re.compile(r"Chrome/|Chromium/|CriOS", re.I)
_RE_SAFARI = re.compile(r"Safari/", re.I)
_RE_JSDOM = re.compile(r"jsdom", re.I)
_RE_IOS = re.compile(r"iPhone|iPad|iPod|iOS", re.I)
_RE_ANDROID = re.compile(r"Android", re.I)
_RE_MAC = re.compile(r"Macintosh|Mac OS X|macOS", re.I)
_RE_WIN = re.compile(r"Windows", re.I)
_RE_LINUX = re.compile(r"Linux|X11|Ubuntu|Chrome\s*OS|CrOS", re.I)


def _read_header(headers: Mapping[str, Any], name: str) -> Tuple[Optional[str], bool]:
    target = name.lower()
    found: Optional[str] = None
    for k, raw in headers.items():
        if k.lower() != target or raw is None:
            continue
        vals = [raw] if isinstance(raw, str) else list(raw)
        for item in vals:
            if not isinstance(item, str):
                continue
            v = item.strip()
            if not v:
                continue
            if found is not None and found != v:
                return None, True
            found = v
    return found, False


def _parse_http_browser(ua: str) -> str:
    if _RE_EDGE.search(ua):
        return "edge"
    if _RE_OPERA.search(ua):
        return "opera"
    if _RE_FIREFOX.search(ua):
        return "firefox"
    if _RE_CHROME.search(ua):
        return "chrome"
    if _RE_SAFARI.search(ua) and not _RE_JSDOM.search(ua):
        return "safari"
    return "other"


def _parse_http_os(text: str) -> str:
    clean = text.strip().strip("\"'")
    if _RE_IOS.search(clean):
        return "ios"
    if _RE_ANDROID.search(clean):
        return "android"
    if _RE_MAC.search(clean):
        return "macos"
    if _RE_WIN.search(clean):
        return "windows"
    if _RE_LINUX.search(clean):
        return "linux"
    return "other"


def _verify_http_consistency(headers: Mapping[str, Any], env: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    if not isinstance(env, Mapping):
        return {"checked": False, "mismatch": False, "details": []}
    http_ua, _ = _read_header(headers, "user-agent")
    ch_platform, _ = _read_header(headers, "sec-ch-ua-platform")
    ch_mobile, _ = _read_header(headers, "sec-ch-ua-mobile")
    if not http_ua and not ch_platform and not ch_mobile:
        return {"checked": False, "mismatch": False, "details": []}

    details: List[str] = []
    env_br = env.get("br", "")
    env_os = env.get("os", "")
    env_mob = env.get("mob")

    if http_ua:
        if _RE_HEADLESS_CLI.search(http_ua) and env_br != "other":
            details.append("http-headless-or-cli-ua")
        h_br = _parse_http_browser(http_ua)
        if h_br != "other" and env_br != "other" and h_br != env_br:
            details.append(f"http-browser:{h_br}!={env_br}")
        h_os = _parse_http_os(http_ua)
        if h_os != "other" and env_os != "other" and h_os != env_os and not (h_os == "macos" and env_os == "ios"):
            details.append(f"http-ua-os:{h_os}!={env_os}")
    if ch_platform:
        ch_os = _parse_http_os(ch_platform)
        if ch_os != "other" and env_os != "other" and ch_os != env_os:
            details.append(f"http-ch-platform:{ch_os}!={env_os}")
    if ch_mobile in ("?1", "?0"):
        mob = ch_mobile == "?1"
        if mob != env_mob:
            details.append(f"http-ch-mobile:{str(mob).lower()}!={str(bool(env_mob)).lower()}")
    return {"checked": True, "mismatch": len(details) > 0, "details": details}


def verify_risk_headers(
    headers: Mapping[str, Any],
    secret_key: SecretKeyInput = "",
    *,
    max_age_ms: Optional[float] = None,
    now_ms: Optional[float] = None,
    clock_skew_ms: float = DEFAULT_CLOCK_SKEW_MS,
    max_token_bytes: int = DEFAULT_MAX_TOKEN_BYTES,
    expected_app_key: Optional[str] = None,
    expected_scene: Optional[Union[str, Sequence[str]]] = None,
    expected_challenge: Optional[str] = None,
    expected_bind: Optional[str] = None,
    require_uid: bool = False,
    require_behavior: bool = False,
    max_header_drift_ms: float = 5_000,
    verify_slider_trail: bool = True,
    verify_http_headers: bool = True,
    required_collectors: Optional[Sequence[str]] = None,
    policy: Optional[Mapping[str, Any]] = None,
    derive_session: Optional[Mapping[str, Any]] = None,
    consume_nonce: Optional[Callable[[str, Optional[float]], bool]] = None,
) -> Dict[str, Any]:
    tokens: Dict[str, Any] = {}

    def fail(err: str) -> Dict[str, Any]:
        return {"valid": False, "error": err, "tokens": tokens}

    ua_val, ua_dup = _read_header(headers, "xxf-ua")
    alias_val, alias_dup = _read_header(headers, "xxf-token")
    bh_val, bh_dup = _read_header(headers, "xxf-bh")
    uid_val, uid_dup = _read_header(headers, "xxf-uid")
    kid_val, kid_dup = _read_header(headers, "xxf-kid")
    if ua_dup or alias_dup or bh_dup or uid_dup or kid_dup:
        return fail("Duplicate conflicting risk headers detected")

    ua_raw = ua_val or alias_val
    if not ua_raw:
        return fail("Missing required xxf-ua header")
    if ua_val and alias_val and ua_val != alias_val:
        return fail("Header smuggling mismatch: xxf-token does not match xxf-ua")

    key_for_tokens: SecretKeyInput = secret_key
    if derive_session is not None:
        if not kid_val:
            return fail("Missing xxf-kid header required by deriveSession")
        parts = parse_session_kid(kid_val)
        if parts is None:
            return fail("Malformed xxf-kid header (expected <b64url appKey>.<windowStart>.<b64url nc>)")
        window_ms = derive_session.get("windowMs")
        if not isinstance(window_ms, (int, float)) or window_ms <= 0:
            window_ms = DEFAULT_SESSION_WINDOW_MS
        skew_ms = derive_session.get("skewMs")
        if not isinstance(skew_ms, (int, float)) or skew_ms < 0:
            skew_ms = DEFAULT_SESSION_SKEW_MS
        now = time.time() * 1000 if now_ms is None else now_ms
        if now < parts["windowStart"] - skew_ms or now > parts["windowStart"] + window_ms + skew_ms:
            return fail(
                f"Session key window out of range (kid window {parts['windowStart']}, "
                f"accepted {parts['windowStart'] - skew_ms}–{parts['windowStart'] + window_ms + skew_ms}, now {now})"
            )
        key_for_tokens = {kid_val: derive_session_key(str(derive_session["serverSecret"]), kid_val)}

    ua_dec = decode_token(
        ua_raw,
        key_for_tokens,
        max_age_ms=max_age_ms,
        now_ms=now_ms,
        clock_skew_ms=clock_skew_ms,
        max_token_bytes=max_token_bytes,
        expected_kind="XXF",
        expected_app_key=expected_app_key,
        expected_scene=expected_scene,
        expected_challenge=expected_challenge,
        expected_bind=expected_bind,
        consume_nonce=consume_nonce,
    )
    tokens["ua"] = ua_dec
    if not ua_dec["valid"] or "payload" not in ua_dec:
        return fail(ua_dec.get("error", "Invalid xxf-ua token"))
    ua = ua_dec["payload"]

    persisted_uid: Optional[str] = None
    has_uid_token = False
    uid_drifted: Optional[bool] = None
    if uid_val:
        uid_dec = decode_token(
            uid_val,
            key_for_tokens,
            expected_kind="UID",
            max_token_bytes=max_token_bytes,
        )
        tokens["uid"] = uid_dec
        if not uid_dec["valid"] or "payload" not in uid_dec:
            return fail(uid_dec.get("error", "Invalid xxf-uid token"))
        if uid_dec["payload"].get("uid") != ua.get("uid"):
            return fail("Cross-header UID mismatch between xxf-ua and xxf-uid")
        has_uid_token = True
        persisted_uid = uid_dec["payload"].get("persistedUid") or None
        uid_drifted = bool(persisted_uid and persisted_uid != ua.get("uid"))
    elif require_uid:
        return fail("Missing required xxf-uid header")

    server_slider: Optional[Dict[str, Any]] = None
    if bh_val:
        bh_dec = decode_token(
            bh_val,
            key_for_tokens,
            max_age_ms=max_age_ms,
            now_ms=now_ms,
            clock_skew_ms=clock_skew_ms,
            max_token_bytes=max_token_bytes,
            expected_kind="BH",
            expected_scene=expected_scene if expected_scene is not None else ua.get("sc"),
            expected_challenge=expected_challenge,
            expected_bind=expected_bind,
            consume_nonce=consume_nonce,
        )
        tokens["bh"] = bh_dec
        if not bh_dec["valid"] or "payload" not in bh_dec:
            return fail(bh_dec.get("error", "Invalid xxf-bh token"))
        bh = bh_dec["payload"]
        ua_ts, bh_ts = ua.get("ts"), bh.get("ts")
        if isinstance(ua_ts, (int, float)) and isinstance(bh_ts, (int, float)) and abs(bh_ts - ua_ts) > max_header_drift_ms:
            return fail(f"Cross-header timestamp drift exceeded {int(max_header_drift_ms)}ms")
        if bh.get("sc") != ua.get("sc"):
            return fail("Cross-header scene mismatch between xxf-ua and xxf-bh")

        sl = bh.get("sl")
        if isinstance(sl, dict) and verify_slider_trail:
            trail = sl.get("compactTrail") if isinstance(sl.get("compactTrail"), list) else []
            if len(trail) < 2:
                if sl.get("completed") or (sl.get("humanScore") or 0) > 0:
                    return fail("Slider claims score or completion without compactTrail points")
            else:
                is_downsampled = len(trail) >= 32
                raw_dt_cv = sl.get("dtCv")
                is_touch = sl.get("isTouch") is True
                dt_artifact = is_touch or (
                    is_downsampled
                    and (not isinstance(raw_dt_cv, (int, float)) or isinstance(raw_dt_cv, bool) or raw_dt_cv >= UNIFORM_DT_CV_THRESHOLD)
                )
                approached = bool(sl.get("approachedBeforeDrag", True))
                ring = sl.get("approachRing")
                if isinstance(ring, list):
                    recent = 0
                    near = False
                    for step in ring:
                        if not isinstance(step, (list, tuple)) or len(step) < 3:
                            continue
                        try:
                            adx, ady, adt = float(step[0]), float(step[1]), float(step[2])
                        except (TypeError, ValueError):
                            continue
                        if not (math.isfinite(adx) and math.isfinite(ady) and math.isfinite(adt)) or adt < 0 or adt > 600:
                            continue
                        recent += 1
                        if math.hypot(adx, ady) <= 90:
                            near = True
                    approached = recent >= 2 and near
                zero_flags = sl.get("zeroMvFlags") if isinstance(sl.get("zeroMvFlags"), list) else None
                server_slider = reconstruct_slider_from_compact_trail(
                    trail,
                    float(sl.get("targetDistance", 0)),
                    8.0,
                    approached_before_drag=approached,
                    ignore_uniform_dt=dt_artifact,
                    zero_mv_flags=zero_flags,
                )
                claimed_dist = float(sl.get("distanceX", 0))
                target_dist = float(sl.get("targetDistance", 0))
                claimed_score = float(sl.get("humanScore", 0))
                if abs(server_slider["distanceX"] - claimed_dist) > 4:
                    return fail("Slider compactTrail distance mismatch (possible client tampering)")
                if sl.get("completed") and abs(server_slider["distanceX"] - target_dist) > 12:
                    return fail("Slider completion claim contradicts compactTrail endpoint")
                if (claimed_score >= 50 and server_slider["humanScore"] < 45) or claimed_score - server_slider["humanScore"] > 28:
                    return fail("Slider humanScore inflated beyond compactTrail evidence")
    elif require_behavior:
        return fail("Missing required xxf-bh header")

    http_consistency = (
        _verify_http_consistency(headers, ua.get("env"))
        if verify_http_headers
        else {"checked": False, "mismatch": False, "details": []}
    )
    extra_codes: List[str] = []
    if http_consistency["mismatch"]:
        extra_codes.append("xcol.http_ua_mismatch")
    if uid_drifted:
        extra_codes.append("xcol.uid_drifted")
    if required_collectors:
        st_map = ua.get("st") if isinstance(ua.get("st"), Mapping) else {}
        if any(st_map.get(cid) != "ok" for cid in required_collectors):
            extra_codes.append("xcol.core_collector_missing")

    raw_codes = ua.get("bc") if isinstance(ua.get("bc"), list) else (ua.get("br") if isinstance(ua.get("br"), list) else [])
    ua_codes: List[str] = []
    for c in [c for c in raw_codes if isinstance(c, str) and is_risk_reason_code(c)] + automation_mask_to_codes(ua.get("am", 0)) + extra_codes:
        if c not in ua_codes:
            ua_codes.append(c)

    ua_bh = ua.get("bh") if isinstance(ua.get("bh"), Mapping) else {}
    tp = ua_bh.get("tp")
    tp_int = int(tp) if isinstance(tp, (int, float)) and not isinstance(tp, bool) else None
    if ua_codes:
        verdict = evaluate_risk_from_codes(ua_codes, policy=policy, teleport_count=tp_int)
    else:
        verdict = {
            "label": ua.get("vl"),
            "botScore": ua.get("bs"),
            "codes": ua_codes,
            "reasons": list(ua.get("br") or []),
        }

    if tokens.get("bh") and tokens["bh"].get("valid") and tokens["bh"].get("payload"):
        bh = tokens["bh"]["payload"]
        collector_codes = [c for c in ua_codes if c.startswith("auto.") or c.startswith("xcol.")]
        merged_slider: Optional[Dict[str, Any]] = None
        if isinstance(bh.get("sl"), dict):
            sl = bh["sl"]
            anoms = list(sl.get("anomalies") or [])
            hs = sl.get("humanScore", 0)
            if server_slider is not None:
                hs = min(hs, server_slider["humanScore"])
                for a in server_slider["anomalies"]:
                    if a not in anoms:
                        anoms.append(a)
            merged_slider = {"humanScore": hs, "dtCv": sl.get("dtCv", 0), "anomalies": anoms}
        verdict = evaluate_risk_merged(collector_codes, bh.get("bh"), merged_slider, policy=policy)

    out: Dict[str, Any] = {
        "valid": True,
        "uid": ua.get("uid"),
        "scene": ua.get("sc"),
        "appKey": ua.get("app"),
        "verdict": verdict,
        "httpConsistency": http_consistency,
        "serverSliderReport": server_slider,
        "tokens": tokens,
    }
    if has_uid_token:
        out["persistedUid"] = persisted_uid
        out["uidDrifted"] = uid_drifted
    if ua_dec.get("keyId"):
        out["keyId"] = ua_dec["keyId"]
    return out
