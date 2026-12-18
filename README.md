# XXF (小旋风)

English | [简体中文](./README.zh-CN.md)

**Zero-dependency browser fingerprinting and anti-bot SDK for catching stealth AI agents.**

[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/iannil/xxf?style=flat-square)](https://github.com/iannil/xxf/stargazers)
[![TypeScript 5](https://img.shields.io/badge/TypeScript-5.x%20ESM%2FCJS%2FIIFE-3178c6?style=flat-square)](#integration-modes)
[![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)](./package.json)
[![Browser Gzip: 18.8 kB](https://img.shields.io/badge/browser%20gzip-18.8%20kB-0284c7?style=flat-square)](#build-targets--commands)
[![Tests: 108 Passing](https://img.shields.io/badge/tests-108%20passing-22c55e?style=flat-square)](#build-targets--commands)

![XXF Interactive Risk SDK Lab](./assets/demo-preview.png)

Classic anti-bot scripts only check `navigator.webdriver` and miss stealth AI browser agents or OS computer-use agents running in real Chromium WebViews. **XXF (小旋风)** combines 11 fault-isolated hardware/browser probes (with UID hardware-kernel stabilization, Canvas/Audio farbling detection, and `OfflineAudioContext` + `DynamicsCompressorNode` in production), cross-collector consistency checks, and multi-layer CDP / OS-agent / slider kinematics detection—packaged into authenticated `XXF1!` / `BH1!` / `UID1.` headers with isomorphic server verification (`verifyRiskHeaders`) and **zero third-party runtime dependencies**.

---

## Quick Start

**Prerequisites:** Node.js `>= 20` and `npm`.

### 1. Launch the interactive lab (under 60 seconds)

```bash
git clone https://github.com/iannil/xxf.git
cd xxf
npm install
npm run dev
# → open http://localhost:5173 (live 11-probe grid, slider kinematics lab & token decoder)
```

### 2. Integrate in TypeScript / ESM / CommonJS

```ts
import { createRiskSDK, verifyRiskHeaders } from 'xxf-risk-sdk'; // or require('xxf-risk-sdk')

// Browser: production profile uses OfflineAudioContext + DynamicsCompressorNode, compact reason codes, and explicit secretKey
const sdk = createRiskSDK({
  appKey: 'my-web-app',
  profile: 'production',
  secretKey: import.meta.env.VITE_XXF_TOKEN_KEY,
  keyId: 'k2026',
  sliderFreshnessMs: 120_000,
  consent: true
}).init();

// Attach compact headers (xxf-ua, xxf-bh, xxf-uid) directly onto fetch(), optionally bound to a server challenge
await fetch('/api/checkout', sdk.attachHeaders(
  { method: 'POST', body: JSON.stringify(order) },
  'checkout',
  { challenge: serverNonce, bind: 'POST:/api/checkout' }
));

// Server (Node.js): zero-downtime keyring rotation + context binding + replay defense + slider trail recomputation + policy override
const result = await verifyRiskHeaders(
  req.headers,
  { k2026: process.env.XXF_KEY_CURRENT!, k2025: process.env.XXF_KEY_PREVIOUS! },
  {
    expectedAppKey: 'my-web-app',
    expectedScene: 'checkout',
    expectedChallenge: serverNonce,
    expectedBind: 'POST:/api/checkout',
    requireUid: true,
    requireBehavior: true,
    maxAgeMs: 60_000,
    consumeNonce: async (nonce, ttlMs) => Boolean(await redis.set(`xxf:nc:${nonce}`, '1', 'PX', ttlMs ?? 60_000, 'NX')),
    policy: { botThreshold: 45, weights: { 'xcol.software_webgl': 25 } }
  }
);
// → { valid: true, uid, keyId: 'k2026', verdict: { label, botScore, codes, reasons }, serverSliderReport, tokens }

await sdk.destroy();
```

### 3. Drop-in obfuscated `<script>` with build-time secret injection (safe inside `<head>`)

```bash
# Inject secretKey / appKey / keyId at build time (encrypted inside the RC4 string table, never exposed in HTML)
node scripts/build-obfuscated.mjs --clean --secret-key="$XXF_KEY" --app-key="my-web-app" --key-id="k2026"
# Optional hardened mode with full control-flow flattening: add --profile=hardened
npm run verify:obfuscated
```

```html
<script src="./dist/obfuscated/xxf.min.js"></script>
<script>
  const headers = window.__xxfModule.getCompactHeaders('checkout', { challenge: 'srv-nonce' });
  const uid = window.getUidToken();
</script>
```

Works out of the box? ⭐ [Star `iannil/xxf`](https://github.com/iannil/xxf) — it takes 2 seconds and helps other engineers find the project.

---

## Key Features

- **Catch stealth AI & OS computer-use agents, not just Selenium** — combines 11 automation/stealth checks (`webdriver` own-property shadowing, missing `window.chrome`, empty `languages`, opt-in iframe mismatch, CDP `Runtime.enable`) with cross-collector consistency (`SwiftShader/llvmpipe` WebGL, OS-vs-font contradictions, mobile-UA-vs-desktop-pointer mismatches, impossible screen bounds, Canvas/Audio farbling), behavioral kinematics (exact center clicks, cursor teleports, zero `movementX/Y`, low pointer entropy, `<=5ms` programmatic click holds, robotic typing cadence, zero key hold, CDP `insertText`), and anti-evasion slider checks (stationary trim + linear-X/white-noise-Y detection).
- **Zero third-party bloat, dual-module ready** — pure TypeScript with zero runtime `dependencies`, tree-shaking to `18.8 kB` gzipped for browser consumers (`22.6 kB` full isomorphic IIFE with verifier & policy engine), shipping ESM, CommonJS, IIFE, source maps, and strict `NodeNext` `.d.ts` / `.d.cts` declarations.
- **Stable device UIDs & low false-positive rates** — separates stable hardware kernels (`screen`, `navigator`, `canvas`, `audio`) from volatile runtime state (dark mode, rotation, Dock resize, minor UA patches, noise farbling); exempts touch/pen, Safari/Firefox 1ms clocks, MacBook Safari tap-to-click, password-manager paste/autofill, and dual-monitor window blur. Quantified via `npm run bench:detection` (`0.0% FPR` across 7 benign profiles, `100.0% TPR` across 8 adversarial profiles).
- **Silent high-entropy production audio & zero-reflow fonts** — `profile: 'production'` uses `OfflineAudioContext` + `DynamicsCompressorNode` (zero stream lock, zero autoplay block, zero `ScriptProcessorNode` warnings, built-in farbling check) and zero-DOM Canvas `measureText` font probing (working synchronously inside `<head>` with automatic DOM fallback). Lab mode (`keepStreamAlive: true`) preserves the live `AudioContext` chain with `releaseAudio()` / `destroy()`.
- **Fail-closed authenticated headers & server-side verification** — pure-TS SHA-256-CTR + 128-bit constant-time HMAC-SHA256 + canonical Base64URL + CRC32 across `XXF1!` / `BH1!` / `UID1.` tokens, with zero-downtime key rotation (`string[]` or `Record<kid, key>`), context binding (`expectedKind`/`expectedScene`/`expectedAppKey`/`expectedChallenge`/`expectedBind`), anti-smuggling `verifyRiskHeaders()`, server-side `compactTrail` recomputation (fuzz-verified across 500 30–240Hz human drags), and tunable `RiskPolicy`.
- **Formally audited invariants & millisecond builds** — 108 Vitest checks (19 bug-fix property tests + [38 audited formal invariants](./docs/formal-invariants.md)) backed by an `esbuild` pipeline (~25–35 ms clean full builds with sensitive-property bracket obfuscation).

---

## Integration Modes

| Mode | Entry / Artifact | Best for |
|---|---|---|
| **Interactive Lab** | `npm run dev` (`http://localhost:5173`) | Inspecting waveforms, drag kinematics, verdicts & live decoded JSON |
| **ESM + TypeScript** | `import { createRiskSDK, verifyRiskHeaders } from 'xxf-risk-sdk'` (`dist/sdk/xxf.es.js`, `.d.ts`) | Modern web apps & ESM Node backends (tree-shaken browser SDK: `18.8 kB` gzip) |
| **CommonJS / Node Backend** | `const { verifyRiskHeaders } = require('xxf-risk-sdk')` (`dist/sdk/xxf.cjs`, `.d.cts`) | Server-side keyring rotation, context binding, policy re-scoring & Redis replay defense (`Node >= 20`) |
| **Drop-in `<script>`** | `dist/obfuscated/xxf.min.js` (`23.7 kB` gzip) | Zero-build CDN injection with build-time secret injection & stripped decoder (strict CSP-safe) |

---

## Architecture

```mermaid
flowchart LR
    C["11 Fault-Isolated Probes<br/>(Stable UID Kernels, Farbling, Offline Compressor Audio)"] --> R["Isomorphic RiskPolicy Engine<br/>(Cross-Collector + Behavior + Slider)"]
    B["Behavior & Slider Tracker<br/>(CDP / OS-Agent / Touch & Autofill Safe)"] --> R
    R --> E["RiskEngine & SPA Helpers<br/>(attachHeaders / resetBehavior)"]
    E --> K["SHA-256-CTR + HMAC-SHA256<br/>(XXF1! / BH1! / UID1. + kid/ch/bd)"]
    K --> F["window.__xxfModule<br/>& Compact xxf-* Headers"]
    K --> S["Server verifyRiskHeaders<br/>(Keyring Rotation + Trail Re-eval + Policy)"]
```

- Protocol & collector contracts: [docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md](./docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md)
- Formal invariant proofs & remediation matrix: [docs/formal-invariants.md](./docs/formal-invariants.md)

---

## Build Targets & Commands

| Command | Output / Effect | When to use |
|---|---|---|
| `npm run dev` | Local Vite lab (`http://localhost:5173`) | Explore fingerprints, audio stream, slider & token decoder |
| `npm run prepublishOnly` | `typecheck` + clean `build:all` + `verify:obfuscated` + `test` + `bench:detection` | Full one-command verification gate before release |
| `npm test` | Vitest suite (`14` files, `108` tests incl. PBT, 500-drag fuzz, invariants & NodeNext TS) | Verify crypto, collectors, risk policy, header verifier & build parity |
| `npm run bench:detection` | Adversarial TPR / FPR benchmark matrix | Quantify false positives vs stealth/CDP/OS-agent/replay attacks |
| `npm run typecheck` | `tsc --noEmit` strict check | Validate TypeScript types |
| `npm run build` | `dist/sdk/*` (ESM, CJS, IIFE, `.map`, `.d.ts`, `.d.cts`) & `dist/demo/*` | Build distributable SDK and static demo site |
| `npm run build:obfuscated` | `dist/obfuscated/xxf.min.js` | Build obfuscated script (`--secret-key`, `--app-key`, `--key-id`, `--profile=hardened`) |
| `npm run verify:obfuscated` | JSDOM runtime, HMAC-SHA256 & plaintext-leakage check | Confirm obfuscated bundle mounts `__xxfModule`, omits decoders & hides probe APIs |
| `npm run e2e:browsers` | Playwright E2E across Chromium, Firefox & WebKit | Verify `<head>` fonts, `OfflineAudioContext`, `verifyRiskHeaders`, replay & touch |

---

## Claude Code / AI Agent Integration

Reference this README directly in your `CLAUDE.md` or agent instructions:

```markdown
@README.md
```

Run the complete local verification gate in one command:

```bash
npm run prepublishOnly
```

Benchmark an AI browser-use agent against live behavioral detection:

1. Start the local lab: `npm run dev -- --port 5179`.
2. Direct your browser agent to `http://127.0.0.1:5179/`, click controls, and drag `#slider-thumb`.
3. Read `#verdict-bar-slot` (`verdict.label`, `botScore`, `codes`, `reasons`) and inspect `bs` / `vl` / `br` in the decoded `XXF1!` payload.

---

## Security Boundary & Rollout

- **Browser trust boundary:** Any static `secretKey` bundled into browser JS (even build-time injected and RC4-obfuscated) can ultimately be extracted via DevTools or dynamic instrumentation. Client-side SHA-256-CTR + HMAC-SHA256 + server `verifyRiskHeaders` provide transport integrity, cross-scene/challenge binding, key rotation, and replay protection—not cryptographic unforgeability against a reverse engineer who extracts the client key.
- **Use TTL-backed nonce stores:** Do **not** pass an unbounded `seenNonces: new Set()` in long-running servers. Use `decodeTokenAsync` / `verifyRiskHeaders` with a TTL-expiring store such as Redis `SET NX PX`.
- **Roll out in shadow mode first:** Start by logging `verdict.codes` and `botScore` alongside server-side IP/session/rate-limit signals, tune weights via `RiskPolicy`, rotate keys zero-downtime via keyed keyrings (`{ k2, k1 }`), and call `sdk.resetBehavior()` on SPA route/account switches.
- **Privacy & cleanup:** Always disclose telemetry per your privacy policy, respect `consent: false` / `disabledCollectors`, and call `sdk.releaseAudio()` or `sdk.destroy()` when audio capture is no longer needed.

---

## Community & Support

- **GitHub Issues** — bug reports and reproducible edge cases: [iannil/xxf/issues](https://github.com/iannil/xxf/issues)
- **GitHub Discussions** — integration questions, threshold tuning, and feature proposals: [iannil/xxf/discussions](https://github.com/iannil/xxf/discussions)

## Contributing

PRs are welcome. Keep `package.json` free of runtime `dependencies`, add Vitest coverage for behavior changes, and verify `npm run prepublishOnly` passes before opening a pull request.

## License

Released under the [MIT License](./LICENSE).

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=iannil/xxf&type=Date)](https://star-history.com/#iannil/xxf&Date)
