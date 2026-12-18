# XXF (小旋风)

English | [简体中文](./README.zh-CN.md)

**Zero-dependency browser fingerprinting and AI-agent risk SDK for web teams.**

![TypeScript 5](https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square)
![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)
![IIFE Gzip: 14.5 kB](https://img.shields.io/badge/IIFE%20gzip-14.5%20kB-0284c7?style=flat-square)
![Tests: 47 Passing](https://img.shields.io/badge/tests-47%20passing-22c55e?style=flat-square)

![XXF Interactive Risk SDK Lab](./assets/demo-preview.png)

Classic anti-bot scripts only check `navigator.webdriver` and miss stealth AI browser agents running in real Chromium WebViews. **XXF (小旋风)** collects 11 browser and hardware fingerprints—including a realtime `AudioContext` waveform graph—combines them with 4-layer CDP and cursor kinematics detection, and packages tamper-evident `XXF1!` / `BH1!` / `UID1.` risk headers with zero third-party runtime dependencies.

---

## Quick Start

**Prerequisites:** Node.js `>= 20` and `npm`.

### 1. Launch the interactive lab

```bash
npm install
npm run dev
# → open http://localhost:5173
```

### 2. Integrate the SDK (ESM / TypeScript)

```ts
import { createRiskSDK } from './src/sdk';

const sdk = createRiskSDK({ appKey: 'my-web-app' }).init();

// Available synchronously immediately; updates as async probes settle
const headers = sdk.getRiskHeaders('login');
// { 'xxf-ua': 'XXF1!...', 'xxf-bh': 'BH1!...', 'xxf-uid': 'UID1....', 'xxf-token': 'XXF1!...' }

// Inspect live human/bot verdict
const { verdict, uid } = await sdk.ready();
console.log(verdict.label, verdict.botScore, verdict.reasons, uid);

// Explicitly close the live AudioContext stream and unbind listeners
await sdk.destroy();
```

### 3. Drop-in obfuscated single-file script

```bash
npm run build && npm run build:obfuscated && npm run verify:obfuscated
```

```html
<script src="./dist/obfuscated/xxf.min.js"></script>
<script>
  const token = window.__xxfModule.getXxfToken('checkout');
  const uid = window.getUidToken();
</script>
```

---

## Key Features

- **Catch stealth AI browser agents, not just Selenium** — detects exact element-center click ratios (`≤ 1.5px`), cursor teleportation, missing hardware `movementX/Y` deltas, uniform drag timing (`dtCv`), and CDP `Runtime.enable` side-channels alongside `webdriver` and headless checks.
- **Zero third-party runtime bloat** — pure TypeScript with an empty `dependencies` list, compiling to `14.5 kB` gzipped (`dist/sdk/xxf.iife.js`) with full `.d.ts` declarations.
- **11 fault-isolated device & browser probes** — Navigator/UA-CH, Screen, Canvas 2D, WebGL (with `WEBGL_lose_context` cleanup), Fonts, Plugins, Media Codecs, WebRTC SDP/ICE, permission-free MediaDevices, Automation, and live Web Audio; privacy extensions degrade individual probes without breaking token generation.
- **Controllable realtime Web Audio fingerprinting** — wires a live `OscillatorNode(sawtooth) -> AnalyserNode -> ScriptProcessorNode -> GainNode(0) -> destination` chain (left unclosed by default via `keepStreamAlive: true` to reproduce silent CoreAudio/Bluetooth stream retention) with autoplay gesture resume and explicit `releaseAudio()` / `destroy()` teardown.
- **Synchronous tamper-evident risk headers** — encodes `xxf-ua` / `xxf-token` (`XXF1!`), `xxf-bh` (`BH1!`), and deterministic `xxf-uid` (`UID1.`) envelopes using a salted stream cipher and IEEE 802.3 CRC32 verification.
- **Visual lab in dev, decoder-stripped bundle in production** — inspect waveforms, drag trajectories, and decoded JSON in the zero-framework lab, while `scripts/build-obfuscated.mjs` enforces that `decoder.ts` is tree-shaken out before obfuscating `dist/obfuscated/xxf.min.js`.

---

## Architecture

```mermaid
flowchart LR
    C["11 Fingerprint Collectors<br/>(Canvas, WebGL, Live Audio...)"] --> E["RiskEngine"]
    B["Behavior & Slider Tracker<br/>(CDP / Kinematics)"] --> E
    E --> V["RiskVerdict Engine<br/>(HUMAN / SUSPICIOUS / BOT_OR_AI)"]
    E --> K["Salted CRC32 Codec<br/>(XXF1! / BH1! / UID1.)"]
    V --> K
    K --> F["window.__xxfModule<br/>& Risk Headers"]
    K --> L["Interactive Lab<br/>& Debug Decoder"]
```

For full protocol details (binary envelope layout, collector contracts, and audio lifecycle), see [docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md](./docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md).

---

## Build Targets & Commands

| Command | Output / Effect | When to use |
|---|---|---|
| `npm run dev` | Local Vite lab (`http://localhost:5173`) | Explore fingerprints, audio stream, slider & token decoder |
| `npm test` | Vitest suite (`8` files, `47` tests) | Verify crypto, collectors, audio topology & verdict logic |
| `npm run typecheck` | `tsc --noEmit` strict check | Validate TypeScript types |
| `npm run build` | `dist/sdk/*` (ESM, IIFE, `.d.ts`) & `dist/demo/*` | Build distributable library and static demo site |
| `npm run build:obfuscated` | `dist/obfuscated/xxf.min.js` | Build standalone obfuscated script (no decoder included) |
| `npm run verify:obfuscated` | JSDOM runtime & CRC32 check | Confirm obfuscated bundle mounts `__xxfModule` & omits decoder |

---

## Claude Code / AI Agent Integration

XXF is structured for automated coding and browser-testing agents:

Reference the project directly in `CLAUDE.md` or agent instructions:

```markdown
@README.md
```

Run end-to-end verification in one step:

```bash
npm run typecheck && npm test && npm run build && npm run build:obfuscated && npm run verify:obfuscated
```

Benchmark an AI browser-use agent against live behavioral detection:

1. Start the local lab with `npm run dev -- --port 5179`.
2. Direct your browser agent to open `http://127.0.0.1:5179/`, click controls, and drag `#slider-thumb`.
3. Read `#verdict-bar-slot` (`verdict.label`, `botScore`, `reasons`) and inspect `bs` / `vl` / `br` inside the decoded `XXF1!` token.

---

## Responsible Use

XXF is intended for defensive anti-bot engineering, risk-control prototyping, and researching browser fingerprinting behavior (including silent realtime `AudioContext` stream retention). Always call `sdk.releaseAudio()` or `sdk.destroy()` when audio capture is no longer needed, and disclose telemetry in accordance with your product's privacy policy.

## Contributing

PRs and issue reports are welcome. Keep `package.json` free of runtime third-party dependencies, add Vitest coverage for behavior changes, and verify `npm run typecheck`, `npm test`, and `npm run verify:obfuscated` pass before submitting.
