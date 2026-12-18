# XXF (小旋风)

English | [简体中文](./README.zh-CN.md)

**Zero-dependency browser fingerprinting and anti-bot SDK for catching stealth AI agents.**

[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/iannil/xxf?style=flat-square)](https://github.com/iannil/xxf/stargazers)
[![TypeScript 5](https://img.shields.io/badge/TypeScript-5.x%20ESM%2FCJS%2FIIFE-3178c6?style=flat-square)](#integration-modes)
[![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)](./package.json)
[![IIFE Gzip: 16.7 kB](https://img.shields.io/badge/IIFE%20gzip-16.7%20kB-0284c7?style=flat-square)](#build-targets--commands)
[![Tests: 89 Passing](https://img.shields.io/badge/tests-89%20passing-22c55e?style=flat-square)](#build-targets--commands)

![XXF Interactive Risk SDK Lab](./assets/demo-preview.png)

Classic anti-bot scripts only check `navigator.webdriver` and miss stealth AI browser agents running inside real Chromium WebViews. **XXF (小旋风)** combines 11 fault-isolated hardware/browser probes (including `OfflineAudioContext` in production and realtime `AudioContext` telemetry in lab mode) with 4-layer CDP and cursor kinematics detection, then packages signed `XXF1!` / `BH1!` / `UID1.` risk headers with **zero third-party runtime dependencies**.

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
import { createRiskSDK, decodeTokenAsync } from 'xxf-risk-sdk'; // or require('xxf-risk-sdk')

// Browser: production profile uses OfflineAudioContext (zero hardware stream) and enforces an explicit secretKey
const sdk = createRiskSDK({
  appKey: 'my-web-app',
  profile: 'production',
  secretKey: import.meta.env.VITE_XXF_TOKEN_KEY,
  consent: true
}).init();

// Synchronous headers ready immediately; refreshed as async probes settle
const headers = sdk.getRiskHeaders('login');
// → { 'xxf-ua': 'XXF1!...', 'xxf-bh': 'BH1!...', 'xxf-uid': 'UID1....', 'xxf-token': 'XXF1!...' }

// Server (Node.js): verify HMAC-SHA256 + TTL + 128-bit nonce replay with an async store
const verified = await decodeTokenAsync(headers['xxf-ua'], process.env.XXF_TOKEN_KEY!, {
  maxAgeMs: 60_000,
  consumeNonce: async (nonce, ttlMs) => Boolean(await redis.set(`xxf:nc:${nonce}`, '1', 'PX', ttlMs ?? 60_000, 'NX'))
});
// → { valid: true, kind: 'XXF', payload: { bs, vl, br, fp, bh, sl, ... } }

await sdk.destroy();
```

### 3. Drop-in obfuscated `<script>` (safe inside `<head>`)

```bash
npm run build:all && npm run verify:obfuscated
# → dist/obfuscated/xxf.min.js (decoder stripped, strict CSP-safe, zero eval/escape)
```

```html
<script src="./dist/obfuscated/xxf.min.js"></script>
<script>
  const token = window.__xxfModule.getXxfToken('checkout');
  const uid = window.getUidToken();
</script>
```

Works out of the box? ⭐ [Star `iannil/xxf`](https://github.com/iannil/xxf) — it takes 2 seconds and helps other engineers find the project.

---

## Key Features

- **Catch stealth AI browser agents, not just Selenium** — detects exact element-center click ratios (`≤ 1.5px`), cursor teleportation, missing hardware `movementX/Y` deltas, uniform slider timing (`dtCv`), leading/trailing stationary drag pauses, and CDP `Runtime.enable` side-channels alongside `webdriver` and headless checks.
- **Zero third-party bloat, dual-module ready** — pure TypeScript with an empty `dependencies` list, compiling to `16.7 kB` gzipped (`dist/sdk/xxf.iife.js`) with ESM, CommonJS, IIFE, source maps, and strict `NodeNext` `.d.ts` / `.d.cts` declarations.
- **No mobile or Safari/Firefox false-positive traps** — exempts `touch`/`pen` taps and drags from desktop hover-approach and `movementX/Y === 0` penalties, calibrates 1ms coarse clocks (`+5` weight) for Safari/Firefox, and waits for `DOMContentLoaded` when loaded in `<head>` so font fingerprints stay intact.
- **Silent production audio without hardware hijack** — `profile: 'production'` and standalone bundles default to non-deprecated `OfflineAudioContext` (1200ms timeout guard, zero autoplay blocks, zero `ScriptProcessorNode` warnings), while lab mode (`keepStreamAlive: true`) runs a live `Oscillator -> Analyser -> ScriptProcessor -> Gain(0)` chain with explicit `releaseAudio()` / `destroy()`.
- **Fail-closed authenticated headers (`XXF1!` / `BH1!` / `UID1.`)** — pure-TS SHA-256-CTR encryption, 128-bit constant-time HMAC-SHA256, canonical Base64URL, outer IEEE 802.3 CRC32, and 128-bit CSPRNG nonces on both `XXF` and `BH`; sync `decodeToken` fails closed if mistakenly passed an async callback, while `decodeTokenAsync` supports Redis/DB stores natively.
- **Formally audited invariants & millisecond builds** — 89 Vitest checks (including 19 bug-fix property tests and [36 audited formal invariants](./docs/formal-invariants.md)) backed by an `esbuild` pipeline verified at `10.6 ms` clean full builds (`134.5×` vs Vite baseline, self-reported 2026-12-18 on Node 24 / Apple Silicon).

---

## Integration Modes

| Mode | Entry / Artifact | Best for |
|---|---|---|
| **Interactive Lab** | `npm run dev` (`http://localhost:5173`) | Inspecting waveforms, drag kinematics, verdicts & live decoded JSON |
| **ESM + TypeScript** | `import { createRiskSDK } from 'xxf-risk-sdk'` (`dist/sdk/xxf.es.js`, `.d.ts`) | Modern web apps (Vite, Next.js, Webpack, Rollup) |
| **CommonJS / Node Backend** | `const { decodeTokenAsync } = require('xxf-risk-sdk')` (`dist/sdk/xxf.cjs`, `.d.cts`) | Server-side HMAC + TTL + Redis nonce verification (`Node >= 20`) |
| **Drop-in `<script>`** | `dist/obfuscated/xxf.min.js` (`18.0 kB` gzip) | Zero-build CDN injection (decoder stripped, strict CSP-safe) |

---

## Architecture

```mermaid
flowchart LR
    C["11 Fault-Isolated Probes<br/>(Canvas, WebGL, Offline/Live Audio...)"] --> E["RiskEngine"]
    B["Behavior & Slider Tracker<br/>(CDP / Touch-Aware Kinematics)"] --> E
    E --> V["RiskVerdict Engine<br/>(HUMAN / SUSPICIOUS / BOT_OR_AI)"]
    E --> K["SHA-256-CTR + HMAC-SHA256 Codec<br/>(XXF1! / BH1! / UID1.)"]
    V --> K
    K --> F["window.__xxfModule<br/>& xxf-* Headers"]
    K --> L["Server decodeTokenAsync<br/>& Interactive Lab"]
```

- Protocol & collector contracts: [docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md](./docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md)
- Formal invariant proofs & remediation matrix: [docs/formal-invariants.md](./docs/formal-invariants.md)

---

## Build Targets & Commands

| Command | Output / Effect | When to use |
|---|---|---|
| `npm run dev` | Local Vite lab (`http://localhost:5173`) | Explore fingerprints, audio stream, slider & token decoder |
| `npm run prepublishOnly` | `typecheck` + clean `build:all` + `verify:obfuscated` + `test` | Full one-command verification gate before release |
| `npm test` | Vitest suite (`11` files, `89` tests incl. PBT, invariants & NodeNext TS) | Verify crypto, collectors, audio lifecycle, build parity & verdicts |
| `npm run typecheck` | `tsc --noEmit` strict check | Validate TypeScript types |
| `npm run build` | `dist/sdk/*` (ESM, CJS, IIFE, `.map`, `.d.ts`, `.d.cts`) & `dist/demo/*` | Build distributable SDK and static demo site |
| `npm run build:obfuscated` | `dist/obfuscated/xxf.min.js` | Build RC4-obfuscated production script (decoder stripped) |
| `npm run verify:obfuscated` | JSDOM runtime, HMAC-SHA256 & CRC32 check | Confirm obfuscated bundle mounts `__xxfModule` & omits decoders |
| `npm run e2e:browsers` | Playwright E2E across Chromium, Firefox & WebKit | Verify `<head>` fonts, `OfflineAudioContext`, replay & touch (`--serve-only` locally) |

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
3. Read `#verdict-bar-slot` (`verdict.label`, `botScore`, `reasons`) and inspect `bs` / `vl` / `br` in the decoded `XXF1!` payload.

---

## Security Boundary & Rollout

- **Browser trust boundary:** Any static `secretKey` bundled into browser JS can be extracted via DevTools. Client-side SHA-256-CTR + HMAC-SHA256 + server `decodeTokenAsync` provide integrity, obfuscated transport, per-deployment isolation, and replay protection—not cryptographic unforgeability against a reverse engineer who extracts the browser key.
- **Use TTL-backed nonce stores:** Do **not** pass an unbounded `seenNonces: new Set()` in long-running servers. Use `decodeTokenAsync` with a TTL-expiring store such as Redis `SET NX PX`.
- **Roll out in shadow mode first:** Start by logging verdicts (`vl`, `bs`, `br`, `am`) alongside server-side IP/session/rate-limit signals to calibrate thresholds before hard-blocking, and rotate keys periodically.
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
