"""Crypto, strict Base64URL, session key derivation, and token codec for XXF v1."""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import struct
import time
import zlib
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple, Union

TOKEN_VERSION = 1
MAC_BYTES = 16
DEFAULT_MAX_TOKEN_BYTES = 16_384
DEFAULT_CLOCK_SKEW_MS = 5_000
DEFAULT_SESSION_WINDOW_MS = 1_800_000
DEFAULT_SESSION_SKEW_MS = 300_000
SESSION_KEY_DOMAIN = "xxf-session-v1"
MAX_SAFE_INT = 9_007_199_254_740_991

KIND_TO_BYTE: Dict[str, int] = {"XXF": 1, "UID": 2, "BH": 3}
KIND_PREFIXES: Tuple[Tuple[str, str], ...] = (
    ("XXF", "XXF1!"),
    ("UID", "UID1."),
    ("BH", "BH1!"),
)

_B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
_B64_LUT = [-1] * 128
for _i, _ch in enumerate(_B64):
    _B64_LUT[ord(_ch)] = _i

SecretKeyInput = Union[str, Sequence[str], Mapping[str, str]]


def base64url_encode(data: bytes) -> str:
    out: List[str] = []
    n = len(data)
    for i in range(0, n, 3):
        b0 = data[i]
        b1 = data[i + 1] if i + 1 < n else 0
        b2 = data[i + 2] if i + 2 < n else 0
        out.append(_B64[(b0 >> 2) & 63])
        out.append(_B64[((b0 & 3) << 4) | (b1 >> 4)])
        if i + 1 < n:
            out.append(_B64[((b1 & 15) << 2) | (b2 >> 6)])
        if i + 2 < n:
            out.append(_B64[b2 & 63])
    return "".join(out)


def base64url_decode(text: str) -> bytes:
    n = len(text)
    if n == 0:
        return b""
    if n % 4 == 1:
        raise ValueError("Invalid base64url length")
    out_len = (n * 3) >> 2
    out = bytearray(out_len)

    def val(idx: int) -> int:
        if idx >= n:
            return 0
        code = ord(text[idx])
        return _B64_LUT[code] if code < 128 else -1

    pos = 0
    for i in range(0, n, 4):
        v0, v1, v2, v3 = val(i), val(i + 1), val(i + 2), val(i + 3)
        if (v0 | v1 | v2 | v3) < 0:
            raise ValueError("Invalid base64url character")
        if i + 2 >= n and (v1 & 0x0F) != 0:
            raise ValueError("Non-canonical base64url padding")
        if i + 2 < n and i + 3 >= n and (v2 & 0x03) != 0:
            raise ValueError("Non-canonical base64url padding")
        out[pos] = ((v0 << 2) | (v1 >> 4)) & 0xFF
        pos += 1
        if i + 2 < n and pos < out_len:
            out[pos] = (((v1 & 15) << 4) | (v2 >> 2)) & 0xFF
            pos += 1
        if i + 3 < n and pos < out_len:
            out[pos] = (((v2 & 3) << 6) | v3) & 0xFF
            pos += 1
    return bytes(out)


def _stream_cipher(data: bytes, secret_key: str, salt: bytes) -> bytes:
    base_key = hashlib.sha256(secret_key.encode("utf-8") + b"\x00" + salt).digest()
    out = bytearray(len(data))
    ctr = 0
    for off in range(0, len(data), 32):
        ks = hashlib.sha256(base_key + struct.pack(">I", ctr)).digest()
        end = min(32, len(data) - off)
        for i in range(end):
            out[off + i] = data[off + i] ^ ks[i]
        ctr += 1
    return bytes(out)


def _compute_token_mac(header_and_cipher: bytes, secret_key: str) -> bytes:
    return hmac.new(secret_key.encode("utf-8"), header_and_cipher, hashlib.sha256).digest()[:MAC_BYTES]


def _resolve_key_candidates(secret_key: SecretKeyInput) -> List[Tuple[Optional[str], str]]:
    if isinstance(secret_key, str):
        return [(None, secret_key)] if secret_key else []
    if isinstance(secret_key, Mapping):
        return [(str(k), v) for k, v in secret_key.items() if isinstance(v, str) and v]
    if isinstance(secret_key, Sequence):
        return [(None, k) for k in secret_key if isinstance(k, str) and k]
    return []


def parse_session_kid(kid: str) -> Optional[Dict[str, Any]]:
    if not isinstance(kid, str):
        return None
    parts = kid.split(".")
    if len(parts) != 3:
        return None
    if not parts[1] or not (parts[1].isascii() and parts[1].isdigit()):
        return None
    window_start = int(parts[1])
    if window_start < 0 or window_start > MAX_SAFE_INT:
        return None
    try:
        app_key = base64url_decode(parts[0]).decode("utf-8")
        nc = base64url_decode(parts[2]).decode("utf-8")
        return {"appKey": app_key, "windowStart": window_start, "nc": nc}
    except (ValueError, UnicodeDecodeError):
        return None


def derive_session_key(server_secret: str, kid: str) -> str:
    parts = parse_session_kid(kid)
    if parts is None:
        raise ValueError("Malformed session kid")
    msg = f"{SESSION_KEY_DOMAIN}:{parts['appKey']}:{parts['windowStart']}:{parts['nc']}"
    return hmac.new(server_secret.encode("utf-8"), msg.encode("utf-8"), hashlib.sha256).hexdigest()


def issue_session_key(
    server_secret: str,
    app_key: str,
    nc: str,
    window_ms: int = DEFAULT_SESSION_WINDOW_MS,
    now_ms: Optional[int] = None,
) -> Dict[str, Any]:
    if not isinstance(window_ms, int) or window_ms <= 0:
        window_ms = DEFAULT_SESSION_WINDOW_MS
    now = int(time.time() * 1000) if now_ms is None else int(now_ms)
    window_start = (now // window_ms) * window_ms
    kid = f"{base64url_encode(app_key.encode('utf-8'))}.{window_start}.{base64url_encode(nc.encode('utf-8'))}"
    return {
        "sessionKey": derive_session_key(server_secret, kid),
        "kid": kid,
        "windowStart": window_start,
        "expiresAt": window_start + window_ms,
    }


def encode_token(kind: str, payload: Mapping[str, Any], secret_key: str) -> str:
    if kind not in KIND_TO_BYTE:
        raise ValueError(f"Unsupported token kind: {kind}")
    prefix = dict(KIND_PREFIXES)[kind]
    raw_json = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    salt = os.urandom(4)
    cipher = _stream_cipher(raw_json, secret_key, salt)
    pkt = bytearray()
    pkt.append(TOKEN_VERSION)
    pkt.append(KIND_TO_BYTE[kind])
    pkt.extend(salt)
    pkt.extend(cipher)
    pkt.extend(_compute_token_mac(bytes(pkt), secret_key))
    crc = zlib.crc32(bytes(pkt)) & 0xFFFFFFFF
    pkt.extend(struct.pack(">I", crc))
    return prefix + base64url_encode(bytes(pkt))


def _is_finite_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)


def _matches_expected(actual: Any, expected: Union[str, Sequence[str]]) -> bool:
    if not isinstance(actual, str):
        return False
    if isinstance(expected, str):
        return actual == expected
    return actual in expected


def decode_token(
    token: str,
    secret_key: SecretKeyInput,
    *,
    max_age_ms: Optional[float] = None,
    now_ms: Optional[float] = None,
    clock_skew_ms: float = DEFAULT_CLOCK_SKEW_MS,
    max_token_bytes: int = DEFAULT_MAX_TOKEN_BYTES,
    expected_kind: Optional[Union[str, Sequence[str]]] = None,
    expected_scene: Optional[Union[str, Sequence[str]]] = None,
    expected_app_key: Optional[str] = None,
    expected_challenge: Optional[str] = None,
    expected_bind: Optional[str] = None,
    consume_nonce: Optional[Callable[[str, Optional[float]], bool]] = None,
) -> Dict[str, Any]:
    if not isinstance(token, str) or not token.strip():
        return {"valid": False, "error": "Empty or non-string token"}
    max_bytes = max_token_bytes if max_token_bytes > 0 else DEFAULT_MAX_TOKEN_BYTES
    if len(token) > max_bytes:
        return {"valid": False, "error": f"Token exceeds maximum allowed size ({max_bytes} bytes)"}

    trimmed = token.strip()
    matched_kind: Optional[str] = None
    matched_prefix = ""
    for k, p in KIND_PREFIXES:
        if trimmed.startswith(p):
            matched_kind, matched_prefix = k, p
            break
    if matched_kind is None:
        return {"valid": False, "error": "Unsupported token prefix (expected XXF1!, UID1., or BH1!)"}

    try:
        packet = base64url_decode(trimmed[len(matched_prefix) :])
    except ValueError as exc:
        return {"valid": False, "error": f"Base64URL decode failed: {exc}"}

    if len(packet) < 6 + 1 + MAC_BYTES + 4:
        return {"valid": False, "error": "Token packet too short"}

    version, kind_byte = packet[0], packet[1]
    meta: Dict[str, Any] = {"kind": matched_kind, "version": version, "prefix": matched_prefix}
    if version != TOKEN_VERSION:
        return {"valid": False, **meta, "error": f"Unsupported token version: {version}"}
    if kind_byte != KIND_TO_BYTE[matched_kind]:
        return {"valid": False, **meta, "error": f"Token kind mismatch (prefix={matched_kind}, byte={kind_byte})"}
    if expected_kind is not None and not _matches_expected(matched_kind, expected_kind):
        return {"valid": False, **meta, "error": f"Unexpected token kind: {matched_kind}"}

    mac_end = len(packet) - 4
    cipher_end = mac_end - MAC_BYTES
    expected_crc = struct.unpack(">I", packet[mac_end:])[0]
    actual_crc = zlib.crc32(packet[:mac_end]) & 0xFFFFFFFF
    if actual_crc != expected_crc:
        return {"valid": False, **meta, "error": f"CRC32 checksum mismatch (expected {expected_crc:x}, got {actual_crc:x})"}

    candidates = _resolve_key_candidates(secret_key)
    if not candidates:
        return {"valid": False, **meta, "error": "No secret keys configured for token verification"}

    header_and_cipher = packet[:cipher_end]
    mac_tag = packet[cipher_end:mac_end]
    matched_key_id: Optional[str] = None
    matched_secret: Optional[str] = None
    for cand_id, cand_secret in candidates:
        if hmac.compare_digest(mac_tag, _compute_token_mac(header_and_cipher, cand_secret)):
            matched_key_id = cand_id
            matched_secret = cand_secret
            break
    if matched_secret is None:
        return {"valid": False, **meta, "error": "HMAC-SHA256 authentication failed (tampered payload or wrong secret key)"}

    salt = packet[2:6]
    try:
        plain = _stream_cipher(packet[6:cipher_end], matched_secret, salt).decode("utf-8")
        payload = json.loads(plain)
    except Exception:
        return {"valid": False, **meta, "error": "Decryption succeeded auth check but JSON parse failed"}
    if not isinstance(payload, dict):
        return {"valid": False, **meta, "error": "Decoded payload is not a JSON object"}

    if matched_key_id is not None and isinstance(payload.get("kid"), str) and payload["kid"] != matched_key_id:
        return {"valid": False, **meta, "error": f"Token keyId mismatch (expected {matched_key_id}, got {payload['kid']})"}
    if expected_scene is not None and not _matches_expected(payload.get("sc"), expected_scene):
        return {"valid": False, **meta, "error": f"Token scene mismatch (got {payload.get('sc', 'missing')})"}
    if expected_app_key is not None and payload.get("app") != expected_app_key:
        return {"valid": False, **meta, "error": f"Token appKey mismatch (got {payload.get('app', 'missing')})"}
    if expected_challenge is not None and payload.get("ch") != expected_challenge:
        return {"valid": False, **meta, "error": "Token challenge mismatch or missing"}
    if expected_bind is not None and payload.get("bd") != expected_bind:
        return {"valid": False, **meta, "error": "Token request binding (bd) mismatch or missing"}
    if max_age_ms is not None:
        ts = payload.get("ts")
        if not _is_finite_number(ts):
            return {"valid": False, **meta, "error": "Token missing timestamp (ts) required for maxAgeMs check"}
        now = time.time() * 1000 if now_ms is None else now_ms
        if now - ts > max_age_ms or ts - now > clock_skew_ms:
            return {"valid": False, **meta, "error": "Token timestamp expired or out of skew window"}

    if consume_nonce is not None:
        nc = payload.get("nc")
        if not isinstance(nc, str) or len(nc) < 8:
            return {"valid": False, **meta, "error": "Token missing nonce (nc) required for replay check"}
        try:
            accepted = consume_nonce(nc, max_age_ms)
        except Exception as exc:
            return {"valid": False, **meta, "error": f"Nonce store error: {exc}"}
        if not isinstance(accepted, bool):
            return {"valid": False, **meta, "error": "consumeNonce must return a boolean"}
        if not accepted:
            return {"valid": False, **meta, "error": "Replayed token nonce detected"}

    key_id = matched_key_id if matched_key_id is not None else (payload.get("kid") if isinstance(payload.get("kid"), str) else None)
    out: Dict[str, Any] = {
        "valid": True,
        **meta,
        "saltHex": salt.hex(),
        "macHex": mac_tag.hex(),
        "crc32Hex": f"{actual_crc:08x}",
        "payload": payload,
    }
    if key_id:
        out["keyId"] = key_id
    return out
