# XXF (小旋风) — Browser Fingerprinting & Anti-AI Agent Risk SDK Specification (v1.2)

**Date**: 2026-12-18  
**Project**: `/Users/rong.zhu/Code/zhurong/xxf`  
**Status**: Production Spec (Aligned with v1.2 Implementation)

---

## 1. Goal & Scope

Build a standalone, zero-runtime-dependency browser fingerprinting and anti-AI Agent risk-control SDK (`xxf-risk-sdk`), paired with an interactive browser laboratory, isomorphic server-side verification & risk policy evaluation, and a hardened single-file obfuscated build pipeline.

### In Scope
- **11 fault-isolated browser & device fingerprint collectors**: Navigator (major-version stabilized UID kernel), Screen (rotation/theme/DPR-zoom-invariant UID kernel), Canvas 2D (dual-render farbling detection + production `dataUrl` slimming), WebGL (trigonometric varying shader + dual-read `readPixels` farbling detection + software renderer detection), Fonts (zero-DOM Canvas `measureText` with DOM + `DOMContentLoaded` fallback), Plugins/MIME types, Media codecs, WebRTC SDP/ICE capabilities (with configurable `timeoutMs` and `nonBlockingCollectors` opt-in), Media device enumeration, Automation/Stealth/CDP detection (13-bit `riskMask` including prototype getter/API hook integrity & JS-engine-vs-UA mismatch), and Web Audio (`OfflineAudioContext` + `DynamicsCompressorNode` + farbling check + production `waveformPreview` slimming in production; live `AudioContext` graph in lab mode).
- **Cross-collector, cross-layer consistency & isomorphic RiskPolicy engine (`src/sdk/core/risk.ts`, `src/sdk/core/fingerprint.ts`)**: Shared pure-function `evaluateRisk` / `evaluateRiskFromCodes` / `automationMaskToCodes` / `compareFingerprints` running identically in browser, Node.js, and Web-standard Edge runtimes with GPU-vs-OS, UA-vs-Client-Hints, bidirectional OS-vs-font, headless-peripherals, HTTP-vs-JS cross-layer, `persistedUid` drift, and core-collector completeness checks.
- **Behavior & slider kinematics (`src/sdk/behavior/`)**: Passive ring-buffered telemetry detecting untrusted events, CDP & OS single-hop cursor teleportation (`dt <= 30ms && dist > 320px`), clicks without approach (exempting desktop hover-pause-then-click reading behavior), exact center clicks (scaled for small icons), CDP zero `movementX/Y`, low pointer entropy, OS Computer-Use `<=5ms` click holds, near-zero hover dwell, programmatic scrolling without wheel/touch/pointer/key drivers, robotic typing cadence, zero key hold time, and CDP `insertText` / untrusted plain `Event('input')` injection (explicitly exempting touch/pen, MacBook Safari tap-to-click headroom, paste/autofill, and window blur/leave). Slider analyzer catches linear drags, instant teleports (with leading/trailing stationary trim), uniform `dtCv`, zero movement deltas, and linear-X + alternating white-noise Y evasion, plus server-side `reconstructSliderFromCompactTrail()`.
- **Authenticated token envelope & server-side verification (`src/sdk/crypto/`)**: Pure-TS SHA-256-CTR stream encryption + 128-bit constant-time HMAC-SHA256 (Encrypt-then-MAC) + canonical Base64URL + IEEE 802.3 CRC32 for `XXF1!`, `BH1!`, and `UID1.` headers. Supports `maxTokenBytes` CPU DoS cap (16 KB default), zero-downtime key rotation (`string | string[] | Record<kid, string>`), context binding (`expectedKind`/`expectedScene`/`expectedAppKey`/`expectedChallenge`/`expectedBind`), 128-bit CSPRNG nonce replay defense (`decodeToken` / `decodeTokenAsync`), independent `ua.am` bitmask reconciliation, HTTP↔JS header cross-layer verification, `persistedUid` drift surfacing, and combined `verifyRiskHeaders()`.
- **Dedicated subpath packages & production obfuscation**: Physical browser/server separation via `xxf-risk-sdk/client` (zero decoder) and `xxf-risk-sdk/server` (zero DOM collectors, Node/Cloudflare Workers/Edge/Deno/Bun ready). `scripts/build.mjs` strips all decoder/verifier modules and hides `window.__xxfModule.getSnapshot` scoring oracle by default in production builds, supports `--secret-key` / `--app-key` / `--key-id` build-time injection, and applies RC4 string/regex + sensitive-property bracket obfuscation (`--profile=hardened` / `--legacy` enables control-flow flattening).
- **Interactive lab (`src/demo/`)**: Zero-framework minimalist monochrome bilingual (ZH/EN) instrumentation lab.

### Out of Scope
- Stateful backend risk-scoring databases, IP/ASN reputation feeds, or remote telemetry ingestion servers (server-side module remains stateless with pluggable `consumeNonce` and `RiskPolicy`).
- Requesting privileged browser permissions (camera, microphone, geolocation, clipboard read).
- External runtime dependencies or UI frameworks.

---

## 2. Architecture & Module Layout

```text
xxf/
├── src/sdk/
│   ├── index.ts                # Library entry (SDK, isomorphic risk policy, codec, decoder, verifyRiskHeaders)
│   ├── dist-entry.ts           # Standalone <script> entry (auto-mounts __xxfModule, build-time defines, NO decoder)
│   ├── types.ts                # Public TypeScript interfaces, RiskReasonCode, RiskPolicy, VerifiedRiskHeaders
│   ├── core/
│   │   ├── collector.ts        # Per-probe try/catch, timeout, deterministic stableStringify & hashInput
│   │   ├── risk.ts             # Isomorphic evaluateRisk / evaluateRiskFromCodes & cross-collector checks
│   │   ├── engine.ts           # RiskEngine lifecycle, SPA helpers (resetBehavior, attachHeaders, sliderFreshnessMs)
│   │   ├── facade.ts           # window.__xxfModule & global shortcut ownership management
│   │   └── utils.ts            # Constant-time compare, CSPRNG randomBytes, deep clone, stats helpers
│   ├── collectors/             # 11 isolated fingerprint & anti-stealth collectors
│   ├── behavior/
│   │   ├── tracker.ts          # Ring-buffered passive pointer/click/keyboard/input/blur tracker
│   │   └── slider.ts           # Slider drag analyzer + reconstructSliderFromCompactTrail
│   └── crypto/
│       ├── hash.ts             # Pure-TS FIPS 180-4 SHA-256, RFC 2104 HMAC-SHA256, FNV-1a, Murmur3, CRC32
│       ├── codec.ts            # SHA-256-CTR + 128-bit HMAC-SHA256 + canonical Base64URL + CRC32 envelope
│       └── decoder.ts          # decodeToken, decodeTokenAsync, verifyRiskHeaders (multi-key + context binding)
├── src/demo/                   # Zero-dep interactive bilingual risk laboratory
├── scripts/
│   ├── build.mjs               # Ultra-fast esbuild + .d.ts/.d.cts emitter + RC4/property obfuscator + cache
│   ├── build-obfuscated.mjs    # Standalone obfuscated CLI with --secret-key/--app-key/--key-id/--profile
│   ├── verify-obfuscated.mjs   # JSDOM runtime + plaintext leakage & decoder-stripping verification
│   ├── bench-detection.mjs     # Quantified TPR / FPR adversarial benchmark matrix
│   └── e2e-browser.mjs         # Cross-browser Playwright E2E (Chromium / Firefox / WebKit, desktop + touch)
└── tests/                      # 14 Vitest suites (108 tests incl. PBT, formal invariants, NodeNext TS parity)
```

---

## 3. Token Envelope & Wire Protocol (v1.1)

Binary packet before canonical Base64URL encoding:

```text
+---------+---------+----------------+---------------------------+-------------------+------------------+
| Byte 0  | Byte 1  | Bytes 2..5     | Bytes 6 .. (6 + N - 1)    | Next 16 Bytes     | Last 4 Bytes     |
+---------+---------+----------------+---------------------------+-------------------+------------------+
| Version | Kind    | Salt (4 bytes) | Ciphertext (UTF-8 JSON)   | HMAC-SHA256[:16]  | CRC32 (BE u32)   |
|  0x01   | 1/2/3   | CSPRNG / FNV32 | XOR SHA-256-CTR(K, S)     | over bytes 0..N+5 | over bytes 0..end|
+---------+---------+----------------+---------------------------+-------------------+------------------+
```

- **Prefixes**: `XXF1!` (kind `1`), `UID1.` (kind `2`, deterministic FNV32 salt + `stableStringify`), `BH1!` (kind `3`).
- **Headers**:
  - Standard (`getRiskHeaders()`): `xxf-ua`, `xxf-bh`, `xxf-uid`, `xxf-token` (alias of `xxf-ua`).
  - Compact (`getCompactHeaders()` / `attachHeaders()`): `xxf-ua`, `xxf-bh`, `xxf-uid` (omits duplicate `xxf-token` to minimize HTTP header size).
- **Compact Reason Codes**: `profile: 'production'` defaults `compactTokenReasons: true`, encoding concise `RiskReasonCode[]` (e.g. `['xcol.software_webgl', 'bh.zero_movement']`) instead of prose strings in `br`, shrinking header bytes and hiding rule wording.
- **Context Binding & Key Rotation**: Optional `kid` (key ID), `ch` (server challenge), and `bd` (request binding) fields verified before nonce consumption.

---

## 4. Web Audio Modes

1. **Production (`profile: 'production'` / `keepStreamAlive: false`)**:
   - Uses `OfflineAudioContext(1, bufferSize, 44100)` with `OscillatorNode(sawtooth) -> DynamicsCompressorNode -> destination`, bounded by a `1200ms` timeout and instant `release()` abort.
   - Runs a fast secondary render (`400ms` cap) to detect per-render audio farbling (`noisePoisoned`), stabilizing the UID hash when noise injection is active.
   - Zero hardware audio stream retention, zero autoplay block, zero deprecated `ScriptProcessorNode` warnings.
2. **Lab (`profile: 'lab'` / `keepStreamAlive: true`)**:
   - Preserves the live `OscillatorNode(sawtooth) -> AnalyserNode -> ScriptProcessorNode -> GainNode(0) -> AudioContext.destination` chain with `waiting-gesture` auto-resume and explicit `releaseAudio()` / `destroy()`.

---

## 5. Verification Gates

1. `npm run typecheck` — strict `tsc --noEmit`.
2. `npm run build:all -- --clean` — clean ESM, CJS, IIFE, `.d.ts`/`.d.cts`, demo, and obfuscated bundle.
3. `npm run verify:obfuscated` — verifies `__xxfModule`, decoder stripping, and zero plaintext probe/API symbol leakage.
4. `npm test` — 14 suites / 120 tests covering collectors, risk policy, multi-key/cross-layer header verification, DoS guards, fingerprint comparison, 500-drag downsampled fuzz, demo lab UI, PBT bug history, 41 formal invariants, build-time secret injection, and NodeNext ESM+CJS type consumption across `.`, `./client`, and `./server`.
5. `npm run bench:detection` — asserts `FPR = 0.0%` across 10 benign profiles (including real DOM event-stream replay & external-monitor drift) and `TPR = 100.0%` across 14 adversarial profiles.
6. `npm run e2e:browsers` — Playwright cross-engine E2E across Chromium, Firefox, and WebKit (desktop + mobile touch, 24 checks incl. prototype/engine zero-FPR and production oracle stripping).

7. `npm run redteam:browsers` — Chromium red-team gate driving the obfuscated production bundle with real Playwright/CDP automation: 8 adversarial scenarios (raw, stealth-patched, CDP agent, computer-use, form-filler, slider-evasion, touch-drag-slider, synthetic-tap + live `verifyRiskHeaders` trail re-eval) must hit their calibrated `auto.*`/`bh.*`/`sl.*` codes, and a seeded humanized-bezier control must produce zero `bh.*`/`sl.*` codes. See `docs/superpowers/specs/2026-12-19-xxf-redteam-ci-design.md`.
