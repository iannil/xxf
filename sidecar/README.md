# XXF Zero-Dependency HTTP Sidecar

Run the canonical `xxf-risk-sdk/server` verifier as a tiny internal HTTP service (pure Node.js `>= 20`, zero third-party dependencies). Any backend language (PHP, Go, Python, Java, Rust, C#) can call it over localhost or a Kubernetes pod sidecar without duplicating risk rules.

## Run Locally

```bash
# Build dist/sdk/xxf-server.es.js once if needed
npm run build:sdk

# Static key rotation mode
XXF_KEYS_JSON='{"k2026":"replace-with-strong-secret"}' \
  node sidecar/server.mjs

# Or session-derived key mode
XXF_SERVER_SECRET='replace-with-master-secret' \
  node sidecar/server.mjs
```

> By default the server binds to `127.0.0.1:8787`. In Docker/K8s set `HOST=0.0.0.0` and optionally `XXF_SIDECAR_TOKEN` for Bearer authentication. Optional runtime env vars: `REQUEST_TIMEOUT_MS` (default `10000`), `HEADERS_TIMEOUT_MS` (`5000`), `KEEP_ALIVE_TIMEOUT_MS` (`65000`), `SHUTDOWN_TIMEOUT_MS` (`10000`), `MAX_BODY_BYTES` (`262144`). Graceful shutdown handles `SIGTERM` and `SIGINT`, and emits structured JSON logs without logging secret keys or raw tokens.

## Build Container

```bash
npm run build:sdk
docker build -f sidecar/Dockerfile -t xxf-sidecar:latest .
docker run -p 127.0.0.1:8787:8787 \
  -e XXF_KEYS_JSON='{"k2026":"replace-with-strong-secret"}' \
  xxf-sidecar:latest
```

## Endpoints

### `GET /healthz`
Returns `{ "ok": true, "version": "1.11.0", "hasStaticKeys": true, "hasSessionSecret": false }`.

### `POST /v1/verify`
Request:
```json
{
  "headers": {
    "xxf-ua": "XXF1!...",
    "xxf-uid": "UID1....",
    "xxf-bh": "BH1!...",
    "user-agent": "Mozilla/5.0 ..."
  },
  "options": {
    "expectedAppKey": "my-web-app",
    "expectedScene": "checkout",
    "expectedChallenge": "srv-nonce",
    "expectedBind": "POST:/api/checkout",
    "requireUid": true,
    "requireBehavior": true,
    "maxAgeMs": 60000
  }
}
```
Response returns the exact `verifyRiskHeaders` JSON result plus `nonces: [{ "kind": "XXF", "nc": "..." }, { "kind": "BH", "nc": "..." }]` so the caller can atomically execute replay checks (`SET xxf:nc:<nc> 1 PX <ttlMs> NX` in Redis).

### `POST /v1/session-key`
Requires `XXF_SERVER_SECRET`. Request: `{ "appKey": "my-web-app", "nc": "optional-hex-nonce" }`. Response: `{ "sessionKey": "...", "kid": "...", "windowStart": 0, "expiresAt": 0 }`.

### `POST /v1/compare-fp`
Request: `{ "fpA": { ... }, "fpB": { ... } }`. Response: `{ "similarity": 0.92, "comparableCount": 11, "matched": [...], "changed": [...], "missing": [...], "sameDeviceLikelihood": "high" }`.

## Gateway / Edge Pattern

If you terminate traffic at Cloudflare Workers, Kong, APISIX, or a Node gateway, run `verifyRiskHeaders` at the edge, **strip any client-supplied `X-XXF-*` headers first**, and forward verified internal headers (`X-XXF-Valid`, `X-XXF-UID`, `X-XXF-Bot-Score`, `X-XXF-Codes`) to downstream PHP/Go/Python services.
