# XXF Multi-Language Server SDKs

Verify `XXF1!` / `UID1.` / `BH1!` risk headers in **Node.js, Go, Python, PHP**, or **any other language** via the zero-dependency HTTP Sidecar. All native SDKs have **zero third-party runtime dependencies** and are verified against the same golden test suite at [`tests/conformance/vectors.json`](../tests/conformance/vectors.json).

See [`docs/protocol.md`](../docs/protocol.md) for the complete wire format and verification specification.

---

## Integration Matrix

| Runtime | Path / Package | Dependencies | Replay Store | Quick Start |
|---|---|---|---|---|
| **Node.js 20+ / Edge** | `xxf-risk-sdk/server` | Zero | `consumeNonce` callback (sync/async) | `import { verifyRiskHeaders } from 'xxf-risk-sdk/server'` |
| **Any language (Sidecar)** | [`sidecar/`](../sidecar/) | Zero (`node:http`) | Returned `nonces` array → Redis | `node sidecar/server.mjs` |
| **Go 1.21+** | [`sdks/go/`](./go/) | Zero (stdlib) | `VerifyOptions.ConsumeNonce` | `go test ./...` |
| **Python 3.9+** | [`sdks/python/`](./python/) | Zero (stdlib) | `consume_nonce=` kwarg | `python3 -m unittest discover -s tests` |
| **PHP 8.0+** | [`sdks/php/`](./php/) | Zero (`ext-json`, `ext-hash`) | `$options['consumeNonce']` | `php tests/conformance.php` |

> **All implementations support:** static key rotation (`{ k2026, k2025 }`), session-derived keys (`xxf-kid` / `deriveSession`), duplicate & `xxf-token` smuggling guards, cross-header UID / timestamp / scene checks, HTTP↔JS consistency checks, server-side slider `compactTrail` reconstruction (including `isTouch`, `approachRing`, `zeroMvFlags`, and 32-point downsampled `dtCv` rules), automation bitmask reconciliation, policy evaluation, and `compareFingerprints`.

---

## Quick Examples

### Go (`sdks/go`)

```go
package main

import (
    "net/http"
    xxf "github.com/iannil/xxf/sdks/go"
)

func handler(w http.ResponseWriter, r *http.Request) {
    appKey := "my-web-app"
    maxAge := int64(60_000)
    res := xxf.VerifyRiskHeaders(
        xxf.HeadersFromHTTP(r.Header),
        xxf.KeyMap(map[string]string{"k2026": currentKey, "k2025": prevKey}),
        xxf.VerifyOptions{
            ExpectedAppKey:  &appKey,
            ExpectedScenes:  []string{"checkout"},
            RequireUid:      true,
            RequireBehavior: true,
            MaxAgeMs:        &maxAge,
            ConsumeNonce: func(nc string, ttlMs int64) (bool, error) {
                return redisSetNX(r.Context(), "xxf:nc:"+nc, "1", ttlMs)
            },
        },
    )
    if !res.Valid || res.Verdict.Label == "BOT_OR_AI" {
        http.Error(w, "forbidden", http.StatusForbidden)
        return
    }
}
```

### Python (`sdks/python`)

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

### PHP (`sdks/php`)

```php
use Xxf\Server\Verifier;

$res = Verifier::verifyRiskHeaders(
    getallheaders(),
    ['k2026' => getenv('XXF_KEY_CURRENT'), 'k2025' => getenv('XXF_KEY_PREVIOUS')],
    [
        'expectedAppKey' => 'my-web-app',
        'expectedScene' => 'checkout',
        'requireUid' => true,
        'requireBehavior' => true,
        'maxAgeMs' => 60000,
        'consumeNonce' => fn (string $nc, mixed $ttl): bool => (bool) $redis->set("xxf:nc:{$nc}", '1', ['nx', 'px' => (int) ($ttl ?: 60000)]),
    ]
);
if (!$res['valid'] || $res['verdict']['label'] === 'BOT_OR_AI') {
    http_response_code(403);
    exit;
}
```

---

## Updating Conformance Vectors

Whenever server verification logic changes in `src/sdk/`, regenerate and verify the cross-language test vectors:

```bash
npm run build:sdk
node scripts/generate-conformance-vectors.mjs
npm test
(cd sdks/go && go test ./...)
python3 -m unittest discover -s sdks/python/tests -v
php sdks/php/tests/conformance.php
```
