# xxf-risk-server (Python)

Zero-dependency Python (`>= 3.9`) server-side verifier SDK for [XXF (小旋风)](../../README.md) v1 risk-control headers (`XXF1!`, `UID1.`, `BH1!`).

## Install

```bash
pip install ./sdks/python
```

No third-party runtime dependencies are required (stdlib only).

## Quick Start

```python
from xxf_server import verify_risk_headers

res = verify_risk_headers(
    dict(request.headers),
    {"k2026": current_key, "k2025": prev_key},
    expected_app_key="my-web-app",
    expected_scene="checkout",
    require_uid=True,
    require_behavior=True,
    max_age_ms=60_000,
    consume_nonce=lambda nc, ttl_ms: bool(redis.set(f"xxf:nc:{nc}", "1", px=int(ttl_ms or 60_000), nx=True)),
)
if not res["valid"] or res["verdict"]["label"] == "BOT_OR_AI":
    raise PermissionError(res.get("error") or res["verdict"]["label"])
```

## Conformance Tests

```bash
python3 -m unittest discover -s tests -v
```
