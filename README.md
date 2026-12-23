# XXF (小旋风)

English | [简体中文](./README.zh-CN.md)

**Zero-dependency browser fingerprinting SDK that catches stealth AI agents.**

[![CI](https://github.com/iannil/xxf/actions/workflows/ci.yml/badge.svg)](https://github.com/iannil/xxf/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/iannil/xxf?style=flat-square)](https://github.com/iannil/xxf/stargazers)
[![Version: v1.11.0](https://img.shields.io/badge/version-v1.11.0-3178c6?style=flat-square)](./package.json)
[![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)](./package.json)
[![Client Gzip: 21.7 KiB](https://img.shields.io/badge/client%20gzip-21.7%20KiB-0284c7?style=flat-square)](#verified-benchmarks)
[![Server Gzip: 13.2 KiB](https://img.shields.io/badge/server%20gzip-13.2%20KiB-0284c7?style=flat-square)](#verified-benchmarks)
[![Tests: 183 Passing](https://img.shields.io/badge/tests-183%20passing-22c55e?style=flat-square)](#verified-benchmarks)

![XXF v1.1 Risk Lab catching a white-noise slider bot and verifying signed risk headers](./assets/demo-preview.png)

Classic anti-bot scripts check `navigator.webdriver` and miss stealth AI browser agents running in real Chromium WebViews. **XXF (小旋风)** pairs 11 fault-isolated device probes with cross-collector consistency checks and cursor/slider kinematics, then signs `XXF1!` / `BH1!` / `UID1.` headers verified server-side with **zero third-party runtime dependencies**. Built for teams protecting login, checkout, and API endpoints without SaaS vendor lock-in. The detection engine is continuously red-teamed in CI with real Playwright/CDP automation — raw, stealth-patched, and humanized-bezier agents — so `100% TPR` is measured against live attack tooling, not only synthetic replays.

---

## Quick Start

**Prerequisites:** Node.js `>= 20` and `npm`.

### 1. Run the interactive lab (under 30 seconds)

```bash
git clone https://github.com/iannil/xxf.git
cd xxf
npm install
npm run dev
# → open http://localhost:5173 (11 live probes, noise-bot slider sim & bundle verifier)
```

### 2. Integrate in Browser + Node.js / Edge (Dedicated `./client` & `./server` Subpaths)

```ts
// Browser (decoder physically excluded, 21.7 KiB gzip)
import { createRiskSDK } from 'xxf-risk-sdk/client';

const sdk = createRiskSDK({
  appKey: 'my-web-app',
  profile: 'production',             // OfflineAudioContext + slim artifacts + hides facade scoring oracle
  secretKey: import.meta.env.VITE_XXF_TOKEN_KEY,
  keyId: 'k2026',
  nonBlockingCollectors: ['webrtc'], // Never block ready() on slow ICE gathering
  consent: true
}).init();

// Attach compact headers (xxf-ua, xxf-bh, xxf-uid) bound to a server challenge
await fetch('/api/checkout', sdk.attachHeaders(
  { method: 'POST', body: JSON.stringify(order) },
  'checkout',
  { challenge: serverNonce, bind: 'POST:/api/checkout' }
));

// Server / Edge (Node >= 20, Cloudflare Workers, Vercel Edge, Bun, Deno — 13.2 KiB gzip)
import { verifyRiskHeaders, compareFingerprints } from 'xxf-risk-sdk/server';

const res = await verifyRiskHeaders(
  req.headers, // Automatically verifies HTTP User-Agent / Sec-CH-UA-* vs JS navigator claims
  { k2026: process.env.XXF_KEY_CURRENT!, k2025: process.env.XXF_KEY_PREVIOUS! },
  {
    expectedAppKey: 'my-web-app', expectedScene: 'checkout', expectedChallenge: serverNonce,
    expectedBind: 'POST:/api/checkout', requireUid: true, requireBehavior: true, maxAgeMs: 60_000,
    requiredCollectors: ['automation', 'webgl'],
    consumeNonce: async (nc, ttlMs) => Boolean(await redis.set(`xxf:nc:${nc}`, '1', 'PX', ttlMs ?? 60_000, 'NX'))
  }
);
// → { valid: true, uid, persistedUid, uidDrifted, keyId: 'k2026', httpConsistency, verdict, serverSliderReport }

// Stateless device similarity (handles external-monitor / zoom partial drift)
const drift = compareFingerprints(prevFp, res.tokens.ua!.payload!.fp);
// → { similarity: 0.92, matched: [...], changed: ['screen'], sameDeviceLikelihood: 'high' }
```

> **P0 requirement (production):** integrate with `profile: 'production'` + a custom `secretKey` + server-side `verifyRiskHeaders`. The default key is publicly exported — without configuration, tokens are forgeable by anyone holding the page bundle (lab profile warns; production profile refuses to init). Higher tier: session-derived keys keep the master secret off the bundle — see [Session-derived keys](#session-derived-keys-production-deployment).

### 3. Drop-in `<script>` with build-time secret injection (strict CSP-safe)

```bash
# Encrypt secretKey/appKey/keyId into the RC4 string table at build time (add --profile=hardened for control-flow flattening)
node scripts/build-obfuscated.mjs --clean --secret-key="$XXF_KEY" --app-key="my-web-app" --key-id="k2026"
npm run verify:obfuscated
```

```html
<script src="./dist/obfuscated/xxf.min.js"></script>
<script>
  const headers = window.__xxfModule.getCompactHeaders('checkout', { challenge: 'srv-nonce' });
</script>
```

Works out of the box? ⭐ [Star `iannil/xxf`](https://github.com/iannil/xxf) — it takes 2 seconds and helps other engineers discover the project.

---

## Key Features

- **Catch stealth AI & OS computer-use agents** — flags `webdriver` own-property & prototype getter/API hooks, V8/Gecko engine-vs-UA contradictions, CDP `Runtime.enable`, GPU-vs-OS, UA-vs-Client-Hints, bidirectional OS-vs-font & zero-peripheral contradictions, OS single-hop cursor warps, `<=5ms` click holds, zero hover dwell, programmatic zero-wheel scrolls, CDP `insertText` / untrusted plain `Event('input')`, and white-noise evasion sliders.
- **Stop blocking real mobile, Safari, and desktop reading users** — exempts touch/pen taps, soft-keyboard (IME) key holds, desktop hover-pause-then-click reading pauses, MacBook Safari trackpad tap-to-click, Safari/Firefox 1ms clocks, password-manager autofill, and dual-monitor window blur.
- **Keep device UIDs stable + stateless drift similarity** — separates hardware kernels (`screen`, `navigator`, `canvas`, `webgl`, `audio`) from dark-mode toggles, phone rotation, browser DPR zoom, Dock resize, minor UA patches, and farbling noise, paired with stateless `compareFingerprints()`.
- **Production slimming, zero audio hijack & hidden scoring oracle** — production mode uses `OfflineAudioContext` + `DynamicsCompressorNode`, zero-DOM Canvas font probing, omits bulky `dataUrl`/`waveformPreview`, supports `nonBlockingCollectors`, and hides `window.__xxfModule.getSnapshot` by default so agents cannot read live scores. It also supports `enableCdpConsoleProbe: true` for high-security scenes (payment confirmation pages etc.): the CDP Runtime.enable side-channel probe (`auto.cdp_runtime`, 45 pts) stays off in production by default because real developers with DevTools open would trip it.
- **Fail-closed server verification & HTTP↔JS cross-layer checks** — pure-TS SHA-256-CTR + 128-bit HMAC-SHA256 + CRC32 with 16 KB `maxTokenBytes` CPU DoS guard, `{ k2, k1 }` key rotation, HTTP header vs JS environment verification, independent `ua.am` bitmask reconciliation, `persistedUid` drift surfacing, Redis replay defense, and slider trail recomputation.
- **Zero runtime dependencies, dedicated `./client` & `./server` edge subpaths** — empty `dependencies` in `package.json`, `21.7 KiB` gzipped `./client` (zero decoder) and `13.2 KiB` gzipped `./server` (zero DOM, Node 20+ / Cloudflare Workers / Vercel Edge / Bun / Deno ready).

---

## Architecture

```mermaid
flowchart LR
    P["11 Isolated Probes<br/>(Stable UID + Farbling)"] --> R["Isomorphic RiskPolicy<br/>(Cross-Collector + Kinematics)"]
    B["Behavior & Slider Tracker<br/>(Touch & Autofill Safe)"] --> R
    R --> E["RiskEngine<br/>(attachHeaders / SPA APIs)"]
    E --> K["SHA-256-CTR + HMAC-SHA256<br/>(XXF1! / BH1! / UID1.)"]
    K --> F["Browser Headers &<br/>window.__xxfModule"]
    K --> S["Server verifyRiskHeaders<br/>(Keyring + Trail Re-eval)"]
```

- Protocol & collector specification: [docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md](./docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md)
- Formal invariant matrix (41 audited invariants): [docs/formal-invariants.md](./docs/formal-invariants.md)

---

## Integration Modes

| Mode | Entry / Artifact | Best for |
|---|---|---|
| **Interactive Lab** | `npm run dev` (`http://localhost:5173`) | Inspecting waveforms, noise-bot sliders, reason codes & live `verifyRiskHeaders` |
| **Browser Subpath** | `import { createRiskSDK } from 'xxf-risk-sdk/client'` (`21.7 KiB` gzip) | Frontend apps with physical decoder exclusion |
| **Server / Edge Subpath** | `import { verifyRiskHeaders, compareFingerprints } from 'xxf-risk-sdk/server'` (`13.2 KiB` gzip) | Node 20+, Cloudflare Workers, Vercel Edge, Bun & Deno (zero DOM deps) |
| **Multi-language SDKs / Sidecar** | [`sdks/go`](./sdks/go) · [`sdks/python`](./sdks/python) · [`sdks/php`](./sdks/php) · [`sidecar/`](./sidecar/) | Zero-dep native verifiers for Go, Python, PHP, plus a zero-dep Node HTTP sidecar for any language (shared [`vectors.json`](./tests/conformance/vectors.json) — see [`sdks/README.md`](./sdks/README.md) and [`docs/protocol.md`](./docs/protocol.md)) |
| **Drop-in `<script>`** | `dist/obfuscated/xxf.min.js` (`~26.9 KiB` gzip) | Zero-build CDN deploy with build-time secret injection, stripped decoder & hidden scoring oracle |

> **Obfuscation tier:** the single-file bundle defaults to the RC4 fast tier (~2 ms build); high-friction deployments can opt into control-flow flattening with `--profile=hardened` at build time — measured cost in the [THREAT-MODEL ADR](./THREAT-MODEL.md).

---

## Verified Benchmarks

Self-reported measurements on **2026-12-20** (Node 24 / Apple Silicon & GitHub Actions `ubuntu-latest` CI):

| Metric | Result | Reproducible Command |
|---|---|---|
| **Clean full build** (`sdk` + `client/server` + `demo` + `obfuscated`) | `~38 ms` | `npm run build:all -- --clean` |
| **Bundle size (gzip)** | `./client` `21.7 KiB` · `./server` `13.2 KiB` · IIFE `~26.7 KiB` · obfuscated `~26.9 KiB` | `npm run build:all` |
| **Unit, PBT, 500-drag fuzz & invariants** | `17` files / `183` passing (Node 20, 22, 24) | `npm test` |
| **Adversarial TPR / FPR matrix (incl. real DOM event replays)** | `0.0% FPR` (`0/11` benign) · `100.0% TPR` (`15/15` attacks) | `npm run bench:detection` |
| **Real red-team matrix (live Playwright/CDP)** | `14/14` gate — 11 attack scenarios all closed live · v1.7.0 closed ring-stuffing-dom / entropy-dilution, v1.8.0 closed ring-stuffing-cdp (press-shape detection), see [THREAT-MODEL.md](THREAT-MODEL.md) · 2 humanized controls (mouse + touch): `0` behavioral codes · 1 flood control (FPR sentinel): `0` behavioral codes | `npm run redteam:browsers` |
| **Cross-browser E2E** (CI desktop + mobile touch) | `24` checks across Chromium, Firefox & WebKit (`0` hover false positives) | `npm run e2e:browsers` |

See [THREAT-MODEL.md](THREAT-MODEL.md) for adversary tiers (T0-T3), the evidence/claim matrix, mouse/touch semantics, and the 2026-12-20 production-readiness audit.

---

## Claude Code / AI Agent Integration

Reference this README directly in `CLAUDE.md` or agent instructions:

```markdown
@README.md
```

Run the full local verification gate in one command:

```bash
npm run prepublishOnly
```

Benchmark an AI browser agent against live detection:

1. Start the local lab: `npm run dev -- --port 5179`.
2. Direct your browser agent to `http://127.0.0.1:5179/`, click controls, and drag `#slider-thumb`.
3. Inspect `#verdict-bar-slot` (`verdict.label`, `botScore`, `codes`) and click `#btn-verify-bundle` to verify `serverSliderReport`.

---

## Security Boundary & Rollout

### Session-derived keys (production deployment)

The master key `serverSecret` stays on the server only; the client holds a session key derived per time window, rotating the master key does not affect already-deployed pages, and there is zero server-side key storage:

1. The app backend provides a key-issuance endpoint: request `{ appKey, nc }` → the server calls `issueSessionKey({ serverSecret, appKey, nc })` → returns `{ sessionKey, kid, expiresAt }`;
2. Client: `createRiskSDK({ secretKey: sessionKey, keyId: kid, profile: 'production' })` — engine helpers attach the `xxf-kid` header automatically (**hand-rolled header apps must add the header themselves**);
3. Server: `verifyRiskHeaders(headers, {}, { deriveSession: { serverSecret } })` — re-derives the key from the kid and verifies all three tokens; an expired window (`windowMs` default 30 min, `skewMs` default 5 min) rejects the request as a whole; When multiple apps share one serverSecret, always pass expectedAppKey as well to prevent cross-app token replay within the window.
4. Generate `nc` as hex from `crypto.getRandomValues(new Uint8Array(16))`; different `nc` values within the same window yield different keys (the granularity for per-kid rate-limiting/observability);
5. On receiving "Session key window out of range" → the app re-requests the issuance endpoint for a fresh session key.
6. Standalone decodeToken callers not using the header envelope: parse the kid with parseSessionKid(kid) and compare window activity yourself (acceptance band [windowStart − skewMs, windowStart + windowMs + skewMs]), then re-derive with deriveSessionKey(serverSecret, kid) and pass the result as secretKey.

Honest boundary: the issuance endpoint is public, so attackers can just as well fetch keys and mint tokens — client-side minting capability is not eliminated by this mechanism; the gains are operational (rotation / per-kid rate-limiting / observability / per-window invalidation).

Note: requests carrying two conflicting `xxf-kid` header values are rejected with a duplicate-header error even when `deriveSession` is not configured — the duplicate check is unconditional.

- **Browser trust boundary:** Any static `secretKey` embedded in client JS (even build-time injected and RC4-obfuscated) can be extracted via DevTools or instrumentation. Client signing + server `verifyRiskHeaders` provide integrity, key rotation, challenge/scene binding, and replay defense—not unforgeability against a reverse engineer who extracts the client key.
- **npm publish surface:** `files` excludes `dist/sdk/**/*.map` — the published tarball ships no sourcemaps (local builds still emit them for debugging); plain JS remains readable.
- **Use TTL-backed nonce stores:** Never pass an unbounded `seenNonces: new Set()` in long-running servers; use `verifyRiskHeaders` / `decodeTokenAsync` with Redis `SET NX PX` or an expiring DB key.
- **Start in shadow mode:** Log `verdict.codes` and `botScore` alongside IP/session/rate-limit signals first, tune weights via `RiskPolicy`, rotate keys via `{ k2, k1 }`, and call `sdk.resetBehavior()` on SPA route or account switches.
- **Privacy & cleanup:** Disclose telemetry in your privacy policy, respect `consent: false` / `disabledCollectors`, and call `sdk.releaseAudio()` or `sdk.destroy()` when audio capture is no longer needed.

---

## Contributing

PRs are welcome. Keep `package.json` free of runtime `dependencies` and run `npm run prepublishOnly` before opening a pull request — see [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup and guidelines.

## Community & Support

- **GitHub Issues** — bug reports and reproducible edge cases: [iannil/xxf/issues](https://github.com/iannil/xxf/issues)
- **GitHub Discussions** — integration questions, `RiskPolicy` tuning, and proposals: [iannil/xxf/discussions](https://github.com/iannil/xxf/discussions)

## License

Released under the [MIT License](./LICENSE).

## Version History

- **v1.11.0** — Real-device touch FPR evidence + soft-keyboard FP fix: 42 reps of genuine finger gestures on physical hardware (Redmi K60 Pro / Android 15 / Mi Browser) across four families under a pre-registered FP rule — A/B/C 32/32 zero behavior codes, D 10/10 `bh.zero_key_hold` (systematic IME defect, 10 hits triangulated). Fix: key-hold sampling is skipped under trusted touch/pen pointer modality or coarse-primary touch devices (`keyHoldSamples=0`, predicate and weight unchanged; 4 regression tests); real-device D-family retest is still pending. Also: `SDK_VERSION` unified with `package.json` (+ drift-guard test), published tarball excludes sourcemaps, and a production-readiness audit is recorded in [THREAT-MODEL.md](./THREAT-MODEL.md). Closes the v1.5.0 harness limitation; adds a dev-only measurement harness (never in CI).
- **v1.10.0** — obfuscation-tier decision: after full measurement (gate matrix + RE probe), the RC4 fast tier stays default — data in the THREAT-MODEL ADR; size badges re-measured and backfilled.
- **v1.9.0** — key-management hardening: explicit default-secretKey warnings (P0) + session-derived keys (issueSessionKey + deriveSession, master secret off the bundle, zero server-side key storage, per-kid rate-limiting/observability/rotation).
- **v1.8.0** — ring-stuffing press-shape detection (bh.ring_stuffing): the last pinned hole (ring-stuffing-cdp, trusted-channel stuffing) closed; stuffing cadence is now itself the signal.
- **v1.7.0** — tracker trust gate + trailing-window entropy: two event-flood laundering holes closed (`ring-stuffing-dom` / `entropy-dilution`); `ring-stuffing-cdp` stays pinned (see [THREAT-MODEL.md](./THREAT-MODEL.md)).

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=iannil/xxf&type=Date)](https://star-history.com/#iannil/xxf&Date)
