# XXF (小旋风) — Browser Fingerprinting & Anti-AI Agent Risk SDK Specification (v1.1)

**Date**: 2026-12-18  
**Project**: `/Users/rong.zhu/Code/zhurong/xxf`  
**Status**: Production Spec (Aligned with v1.1 Implementation)

---

## 1. Goal & Scope

Build a standalone, zero-runtime-dependency browser fingerprinting and anti-AI Agent risk-control SDK (`xxf-risk-sdk`), paired with an interactive browser laboratory, isomorphic server-side verification & risk policy evaluation, and a hardened single-file obfuscated build pipeline.

### In Scope
- **11 fault-isolated browser & device fingerprint collectors**: Navigator (major-version stabilized UID kernel), Screen (rotation/theme-invariant UID kernel), Canvas 2D (with dual-render farbling detection), WebGL (trigonometric varying shader + software renderer detection), Fonts (zero-DOM Canvas `measureText` with DOM + `DOMContentLoaded` fallback), Plugins/MIME types, Media codecs, WebRTC SDP/ICE capabilities, Media device enumeration, Automation/Stealth/CDP detection (11-bit `riskMask`), and Web Audio (`OfflineAudioContext` + `DynamicsCompressorNode` + farbling check in production; live `AudioContext` graph in lab mode).
- **Cross-collector consistency & isomorphic RiskPolicy engine (`src/sdk/core/risk.ts`)**: Shared pure-function `evaluateRisk` / `evaluateRiskFromCodes` running identically in browser and Node.js server with customizable thresholds, per-code weights, and `disabledCodes`.
- **Behavior & slider kinematics (`src/sdk/behavior/`)**: Passive ring-buffered telemetry detecting untrusted events, cursor teleportation, clicks without approach, exact center clicks (scaled for small icons), CDP zero `movementX/Y`, low pointer entropy, OS Computer-Use `<=5ms` click holds, robotic typing cadence, zero key hold time, and CDP `insertText` injection (explicitly exempting touch/pen, MacBook Safari tap-to-click headroom, paste/autofill, and window blur/leave). Slider analyzer catches linear drags, instant teleports (with leading/trailing stationary trim), uniform `dtCv`, zero movement deltas, and linear-X + alternating white-noise Y evasion, plus server-side `reconstructSliderFromCompactTrail()`.
- **Authenticated token envelope & server-side verification (`src/sdk/crypto/`)**: Pure-TS SHA-256-CTR stream encryption + 128-bit constant-time HMAC-SHA256 (Encrypt-then-MAC) + canonical Base64URL + IEEE 802.3 CRC32 for `XXF1!`, `BH1!`, and `UID1.` headers. Supports zero-downtime key rotation (`string | string[] | Record<kid, string>`), context binding (`expectedKind`/`expectedScene`/`expectedAppKey`/`expectedChallenge`/`expectedBind`), 128-bit CSPRNG nonce replay defense (`decodeToken` / `decodeTokenAsync`), and combined `verifyRiskHeaders()`.
- **Production obfuscation & build-time secret injection**: `scripts/build.mjs` strips all decoder/verifier modules from `dist-entry.ts`, supports `--secret-key` / `--app-key` / `--key-id` build-time injection via esbuild `define`, and applies RC4 string/regex + sensitive-property bracket obfuscation (`--profile=hardened` / `--legacy` enables full control-flow flattening).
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
4. `npm test` — 14 suites / 108 tests covering collectors, risk policy, multi-key header verification, 500-drag downsampled fuzz, demo lab v1.1 UI, PBT bug history, 38 formal invariants, build-time secret injection, and NodeNext ESM+CJS type consumption.
5. `npm run bench:detection` — asserts `FPR = 0.0%` across 7 benign profiles and `TPR = 100.0%` across 8 adversarial profiles.
6. `npm run e2e:browsers` — Playwright cross-engine E2E across Chromium, Firefox, and WebKit (desktop + mobile touch).
7. `npm run redteam:browsers` — Chromium red-team gate driving the obfuscated production bundle with real Playwright/CDP automation: 6 adversarial scenarios (raw, stealth-patched, CDP agent, computer-use, form-filler, slider-evasion + live `verifyRiskHeaders` trail re-eval) must hit their calibrated `auto.*`/`bh.*`/`sl.*` codes, and a seeded humanized-bezier control must produce zero `bh.*`/`sl.*` codes. See `docs/superpowers/specs/2026-12-19-xxf-redteam-ci-design.md`.
