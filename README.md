# XXF (小旋风)

English | [简体中文](./README.zh-CN.md)

**Zero-dependency browser fingerprinting SDK that catches stealth AI agents.**

[![CI](https://github.com/iannil/xxf/actions/workflows/ci.yml/badge.svg)](https://github.com/iannil/xxf/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/iannil/xxf?style=flat-square)](https://github.com/iannil/xxf/stargazers)
[![Version: v1.1.0](https://img.shields.io/badge/version-v1.1.0-3178c6?style=flat-square)](./package.json)
[![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)](./package.json)
[![Browser Gzip: 18.8 kB](https://img.shields.io/badge/browser%20gzip-18.8%20kB-0284c7?style=flat-square)](#verified-benchmarks)
[![Tests: 120 Passing](https://img.shields.io/badge/tests-120%20passing-22c55e?style=flat-square)](#verified-benchmarks)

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

### 2. Integrate in Browser + Node.js (TypeScript / ESM / CJS)

```ts
import { createRiskSDK, verifyRiskHeaders } from 'xxf-risk-sdk'; // or require('xxf-risk-sdk')

// Browser: production mode uses OfflineAudioContext + compact reason codes + explicit secretKey
const sdk = createRiskSDK({
  appKey: 'my-web-app',
  profile: 'production',
  secretKey: import.meta.env.VITE_XXF_TOKEN_KEY,
  keyId: 'k2026',
  consent: true
}).init();

// Attach compact headers (xxf-ua, xxf-bh, xxf-uid) bound to a server challenge
await fetch('/api/checkout', sdk.attachHeaders(
  { method: 'POST', body: JSON.stringify(order) },
  'checkout',
  { challenge: serverNonce, bind: 'POST:/api/checkout' }
));

// Server (Node.js): zero-downtime keyring rotation + replay defense + trail recomputation
const res = await verifyRiskHeaders(
  req.headers,
  { k2026: process.env.XXF_KEY_CURRENT!, k2025: process.env.XXF_KEY_PREVIOUS! },
  {
    expectedAppKey: 'my-web-app', expectedScene: 'checkout', expectedChallenge: serverNonce,
    expectedBind: 'POST:/api/checkout', requireUid: true, requireBehavior: true, maxAgeMs: 60_000,
    consumeNonce: async (nc, ttlMs) => Boolean(await redis.set(`xxf:nc:${nc}`, '1', 'PX', ttlMs ?? 60_000, 'NX'))
  }
);
// → { valid: true, uid, keyId: 'k2026', verdict: { label, botScore, codes }, serverSliderReport }
```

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

- **Catch stealth AI & OS computer-use agents** — flags `webdriver` own-property stealth patches, CDP `Runtime.enable`, software WebGL (`SwiftShader`/`llvmpipe`), OS-vs-font contradictions, `<=5ms` programmatic click holds, CDP `insertText`, and white-noise evasion sliders.
- **Stop blocking real mobile, Safari, and privacy users** — exempts touch/pen taps, MacBook Safari trackpad tap-to-click, Safari/Firefox 1ms clocks, password-manager autofill, and dual-monitor window blur.
- **Keep device UIDs stable across theme & browser updates** — separates hardware kernels (`screen`, `navigator`, `canvas`, `audio`) from dark-mode toggles, phone rotation, Dock resize, minor UA patches, and random farbling noise.
- **Zero hardware audio hijack & zero-reflow `<head>` probes** — production mode uses `OfflineAudioContext` + `DynamicsCompressorNode` (no autoplay blocks, no active stream lock) and Canvas `measureText` font probing synchronously inside `<head>`.
- **Verify headers fail-closed on the server** — pure-TS SHA-256-CTR + 128-bit HMAC-SHA256 + CRC32 tokens with zero-downtime key rotation, cross-scene/challenge binding, Redis replay defense, slider trail recomputation, and tunable `RiskPolicy`.
- **Zero runtime dependencies, dual ESM/CJS/IIFE** — empty `dependencies` in `package.json`, `18.8 kB` gzipped tree-shaken browser bundle, strict `NodeNext` `.d.ts`/`.d.cts`, and stripped-decoder obfuscated `<script>` builds.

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
- Formal invariant matrix (38 audited invariants): [docs/formal-invariants.md](./docs/formal-invariants.md)

---

## Integration Modes

| Mode | Entry / Artifact | Best for |
|---|---|---|
| **Interactive Lab** | `npm run dev` (`http://localhost:5173`) | Inspecting waveforms, noise-bot sliders, reason codes & live `verifyRiskHeaders` |
| **ESM + TypeScript** | `import { createRiskSDK, verifyRiskHeaders } from 'xxf-risk-sdk'` (`dist/sdk/xxf.es.js`) | Modern frontend apps & ESM Node backends (`18.8 kB` browser gzip) |
| **CommonJS / Node** | `const { verifyRiskHeaders } = require('xxf-risk-sdk')` (`dist/sdk/xxf.cjs`) | Server-side keyring rotation, context binding & Redis replay defense (`Node >= 20`) |
| **Drop-in `<script>`** | `dist/obfuscated/xxf.min.js` (`23.7 kB` gzip) | Zero-build CDN deploy with build-time secret injection & stripped decoder |

---

## Verified Benchmarks

Self-reported measurements on **2026-12-19** (Node 24 / Apple Silicon & GitHub Actions `ubuntu-latest` CI):

| Metric | Result | Reproducible Command |
|---|---|---|
| **Clean full build** (`sdk` + `demo` + `obfuscated`) | `~30 ms` | `npm run build:all -- --clean` |
| **Bundle size (gzip)** | `18.8 kB` browser ESM · `22.6 kB` full IIFE · `23.7 kB` obfuscated | `npm run build:all` |
| **Unit, PBT, 500-drag fuzz & invariants** | `15` files / `120` passing (Node 20, 22, 24) | `npm test` |
| **Adversarial TPR / FPR matrix** | `0.0% FPR` (`0/7` benign) · `100.0% TPR` (`8/8` attacks) | `npm run bench:detection` |
| **Real red-team matrix (live Playwright/CDP)** | 6 attack scenarios flagged · humanized-bezier control: `0` behavioral codes | `npm run redteam:browsers` |
| **Cross-browser E2E** (desktop + mobile touch) | `21/21` checks on Chromium, Firefox & WebKit (`0` hover false positives) | `npm run e2e:browsers` |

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

- **Browser trust boundary:** Any static `secretKey` embedded in client JS (even build-time injected and RC4-obfuscated) can be extracted via DevTools or instrumentation. Client signing + server `verifyRiskHeaders` provide integrity, key rotation, challenge/scene binding, and replay defense—not unforgeability against a reverse engineer who extracts the client key.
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

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=iannil/xxf&type=Date)](https://star-history.com/#iannil/xxf&Date)
