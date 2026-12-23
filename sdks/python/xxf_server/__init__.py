"""Zero-dependency Python server-side verifier for XXF (小旋风) v1 risk headers."""

from .crypto import (
    DEFAULT_MAX_TOKEN_BYTES,
    DEFAULT_SESSION_SKEW_MS,
    DEFAULT_SESSION_WINDOW_MS,
    base64url_decode,
    base64url_encode,
    decode_token,
    derive_session_key,
    encode_token,
    issue_session_key,
    parse_session_kid,
)
from .fingerprint import DEFAULT_FINGERPRINT_WEIGHTS, compare_fingerprints
from .risk import (
    DEFAULT_RISK_POLICY,
    DEFAULT_RISK_WEIGHTS,
    REASON_CODE_LABELS,
    automation_mask_to_codes,
    evaluate_risk_from_codes,
    is_risk_reason_code,
)
from .slider import (
    UNIFORM_DT_CV_THRESHOLD,
    analyze_slider_trajectory,
    reconstruct_slider_from_compact_trail,
)
from .verifier import verify_risk_headers

__all__ = [
    "DEFAULT_MAX_TOKEN_BYTES",
    "DEFAULT_SESSION_SKEW_MS",
    "DEFAULT_SESSION_WINDOW_MS",
    "DEFAULT_FINGERPRINT_WEIGHTS",
    "DEFAULT_RISK_POLICY",
    "DEFAULT_RISK_WEIGHTS",
    "REASON_CODE_LABELS",
    "UNIFORM_DT_CV_THRESHOLD",
    "base64url_encode",
    "base64url_decode",
    "parse_session_kid",
    "derive_session_key",
    "issue_session_key",
    "encode_token",
    "decode_token",
    "compare_fingerprints",
    "automation_mask_to_codes",
    "is_risk_reason_code",
    "evaluate_risk_from_codes",
    "analyze_slider_trajectory",
    "reconstruct_slider_from_compact_trail",
    "verify_risk_headers",
]
