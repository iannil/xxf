# XXF — Standalone Browser Fingerprinting & Risk Control SDK Design Spec

**Date**: 2026-12-18  
**Project**: `/Users/rong.zhu/Code/zhurong/xxf`  
**Status**: Draft for review  

---

## 1. Goal & Scope

Build a standalone, zero-runtime-dependency frontend browser fingerprinting and anti-bot risk-control SDK (`xxf`) modeled after Alibaba AWSC `fireyejs`, paired with an interactive browser demo laboratory and an optional single-file obfuscated build pipeline.

### In Scope
- **11 browser & device fingerprint collectors**: UA/Navigator, Screen/Display, Canvas 2D, WebGL, Font probing, Plugins/MIME types, Media codecs, WebRTC SDP/ICE capabilities, Media device enumeration, Automation/Headless detection, and **realtime Web Audio fingerprinting**.
- **Faithful replication of `fireyejs` realtime Web Audio graph**: `OscillatorNode (sawtooth) -> AnalyserNode -> ScriptProcessorNode (onaudioprocess capture) -> GainNode (gain = 0) -> AudioContext.destination`, intentionally keeping the `AudioContext` open (unclosed) by default after capture to reproduce the active silent audio stream phenomenon, while exposing explicit `releaseAudio()` / `destroy()` controls.
- **Behavior & slider captcha trajectory tracking**: Global passive interaction telemetry + dedicated slider drag trajectory recorder with kinematic/human-likeness metrics.
- **Token generation & risk header packaging**: Synchronous `getFyToken(scene?)`, `getUidToken()`, and `getRiskHeaders(scene?)` (`bx-ua`, `bx-pp`, `bx-umidtoken`, `fy-token`) plus a `fireyejs`-compatible global facade (`window.__fyModule`, `window.getFyToken`, `window.getUidToken`).
- **Debug token decoder**: Standalone decoder module (included in library/demo builds, excluded from obfuscated production entry) to verify CRC32 checksums and inspect plaintext token payloads.
- **Interactive visualization demo**: Live audio-stream status monitor (with manual resume & release), 11-collector telemetry cards (with Canvas thumbnail & captured audio waveform rendering), playable slider captcha with trajectory chart, token issuer, and live token decoder.
- **Build & optional obfuscation**: Clean ESM/IIFE library build + static demo build + `npm run build:obfuscated` producing a single obfuscated `fireye-clone.min.js`.

### Out of Scope
- Backend risk-scoring server or remote telemetry collection endpoints (pure frontend SDK + local demo).
- Bypassing browser security boundaries or requesting privileged camera/microphone permissions.
- External UI frameworks (React/Vue/Tailwind) or third-party runtime dependencies inside the SDK or demo.

---

## 2. Architecture & Project Structure

```text
xxf/
├── index.html                        # Demo page entry
├── package.json                      # Scripts: dev, build, build:sdk, build:demo, build:obfuscated, verify:obfuscated, test
├── tsconfig.json                     # Strict TypeScript config
├── vite.config.ts                    # Demo + dev server config
├── vite.sdk.config.ts                # Library build config (ESM + IIFE + .d.ts)
├── vite.obfuscated.config.ts         # Single-file IIFE entry for obfuscation input
├── scripts/
│   ├── build-obfuscated.mjs          # Invokes Vite bundle + javascript-obfuscator
│   └── verify-obfuscated.mjs         # Loads obfuscated bundle in jsdom and asserts __fyModule works
├── docs/superpowers/specs/           # Design specifications
├── src/
│   ├── sdk/
│   │   ├── index.ts                  # Library entry (createRiskSDK, decodeToken, facade, types)
│   │   ├── dist-entry.ts             # Standalone script entry (auto-mounts __fyModule, no decoder)
│   │   ├── types.ts                  # Shared TypeScript interfaces & status enums
│   │   ├── core/
│   │   │   ├── collector.ts          # Collector runner with per-probe try/catch & timeout
│   │   │   ├── engine.ts             # RiskEngine lifecycle, snapshot store, subscriptions
│   │   │   └── facade.ts             # window.__fyModule & global helper attachment
│   │   ├── collectors/
│   │   │   ├── index.ts              # Collector registry
│   │   │   ├── navigator.ts          # UA, Client Hints, hardware, languages, timezone
│   │   │   ├── screen.ts             # Geometry, DPR, color depth, orientation, media queries
│   │   │   ├── canvas.ts             # 2D drawing fingerprint + dataURL preview + winding check
│   │   │   ├── webgl.ts              # Shader draw hash, unmasked vendor/renderer, limits
│   │   │   ├── fonts.ts              # Offscreen DOM span metric comparison (3 baselines)
│   │   │   ├── plugins.ts            # navigator.plugins, mimeTypes, pdfViewerEnabled
│   │   │   ├── mediaCodecs.ts        # video/audio canPlayType + MediaSource.isTypeSupported
│   │   │   ├── webrtc.ts             # Temporary RTCPeerConnection SDP & ICE candidate types
│   │   │   ├── mediaDevices.ts       # enumerateDevices() kind counts (no permission prompt)
│   │   │   ├── automation.ts         # webdriver, headless artifacts, native-fn tamper, timing
│   │   │   └── audio.ts              # Realtime AudioContext chain (fireyejs-faithful)
│   │   ├── behavior/
│   │   │   ├── tracker.ts            # Ring-buffered passive pointer/key/scroll/focus tracker
│   │   │   └── slider.ts             # Slider drag session, kinematic metrics, human score
│   │   └── crypto/
│   │       ├── hash.ts               # Zero-dep 32/64/128-bit hashes + CRC32
│   │       ├── codec.ts              # Binary envelope + salted RC4-like stream cipher + Base64URL
│   │       └── decoder.ts            # Token verification & plaintext inspection
│   └── demo/
│       ├── main.ts                   # Demo bootstrap & reactive DOM controller
│       ├── style.css                 # Security-lab dark instrumentation theme
│       └── components/
│           ├── audioBar.ts           # Live AudioContext state monitor & release controls
│           ├── collectorGrid.ts      # 11-collector cards, Canvas preview, audio waveform canvas
│           ├── sliderLab.ts          # Interactive slider captcha + live velocity/Y trajectory plot
│           └── tokenPanel.ts         # Token generator, header bundle & CRC32 decoder UI
└── tests/
    ├── crypto.test.ts                # Hash determinism, codec round-trip, tamper detection
    ├── slider.test.ts                # Human vs synthetic linear bot trajectories
    ├── tracker.test.ts               # Event ring buffer & trust ratio stats
    ├── collector-runner.test.ts      # Timeout & exception isolation
    ├── audio-collector.test.ts       # Exact AudioNode graph topology, no auto-close, resume, release
    ├── collectors.test.ts            # Deterministic probe coverage & graceful degradation
    └── engine-facade.test.ts         # RiskEngine snapshot updates, sync tokens, __fyModule facade
```

---

## 3. Public API & Facade Specification

### 3.1 Modern SDK API (`createRiskSDK`)

```ts
export interface RiskSDKOptions {
  appKey?: string;               // Default: 'xxf-demo'
  secretKey?: string;            // Stream cipher key override (default built-in key)
  autoMountFacade?: boolean;     // Attach window.__fyModule on init() (default: true)
  mountGlobalShortcuts?: boolean;// Attach window.getFyToken / getUidToken (default: true)
  persistUid?: boolean;          // Cache first-seen umid in localStorage (default: true)
  asyncTimeoutMs?: number;       // Per-async-collector timeout in ms (default: 1500)
  audio?: {
    frequency?: number;          // Sawtooth oscillator Hz (default: 10000)
    bufferSize?: 256 | 512 | 1024 | 2048 | 4096 | 8192 | 16384; // Default: 4096
    fftSize?: number;            // AnalyserNode fftSize (default: 2048)
    autoResumeOnGesture?: boolean; // Resume suspended AudioContext on first gesture (default: true)
    keepStreamAlive?: boolean;   // Faithfully omit close() after capture (default: true)
  };
  webrtc?: {
    iceServers?: RTCIceServer[]; // Default: [] (local SDP/ICE only, no external STUN traffic)
  };
}

export interface RiskSDK {
  init(): RiskSDK;
  ready(timeoutMs?: number): Promise<RiskSnapshot>;
  getSnapshot(): RiskSnapshot;
  subscribe(listener: (snapshot: RiskSnapshot) => void): () => void;
  getFyToken(scene?: string): string;
  getUidToken(): string;
  getRiskHeaders(scene?: string): RiskHeaders;
  createSliderSession(targetDistance: number): SliderSession;
  getLastSliderReport(): SliderReport | null;
  resumeAudio(): Promise<AudioContextState | 'unsupported'>;
  releaseAudio(): Promise<void>;
  destroy(): Promise<void>;
}
```

### 3.2 `fireyejs`-Compatible Global Facade

When `autoMountFacade` is enabled (and automatically in `dist-entry.ts`), the SDK mounts:

- `window.__fyModule`:
  - `version: string` (e.g. `'1.0.0-xxf'`)
  - `getFyToken(scene?: string): string`
  - `getUidToken(): string`
  - `getRiskParams(scene?: string): RiskHeaders`
  - `getSnapshot(): RiskSnapshot`
  - `releaseAudio(): Promise<void>`
  - `destroy(): Promise<void>`
- `window.getFyToken(scene?: string): string` (when `mountGlobalShortcuts: true`)
- `window.getUidToken(): string` (when `mountGlobalShortcuts: true`)

### 3.3 `RiskHeaders`

```ts
export interface RiskHeaders {
  'bx-ua': string;        // Primary dynamic risk payload (same format as FY1!)
  'bx-pp': string;        // Behavior & slider trajectory payload (PP1!)
  'bx-umidtoken': string; // Stable device identity token (UID1.)
  'fy-token': string;     // Unified FY token alias (FY1!)
}
```

---

## 4. Collector & Realtime Web Audio Design

### 4.1 Uniform Collector Contract

Every collector produces a `CollectorResult<T>`:

```ts
export type CollectorStatus =
  | 'pending'
  | 'ok'
  | 'waiting-gesture'
  | 'unsupported'
  | 'timeout'
  | 'error';

export interface CollectorResult<T = unknown> {
  id: CollectorId;
  status: CollectorStatus;
  hash: string;          // 16-char hex digest of normalized value ('' if unavailable)
  value: T | null;
  durationMs: number;
  error?: string;
}
```

`runCollector()` wraps each collector invocation with `performance.now()` timing, `try/catch`, and `Promise.race` timeout (`asyncTimeoutMs`, default `1500ms`), guaranteeing that no single failing or blocked browser API can prevent snapshot completion or token issuance.

### 4.2 Realtime Web Audio Collector (`src/sdk/collectors/audio.ts`)

Strictly replicates the `fireyejs` realtime audio graph:

```text
OscillatorNode (type = 'sawtooth', frequency = 10000 Hz)
  └─> AnalyserNode (fftSize = 2048)
        └─> ScriptProcessorNode (bufferSize = 4096, inputChannels = 1, outputChannels = 1)
              │   [onaudioprocess captures time-domain PCM samples + AnalyserNode FFT snapshot]
              └─> GainNode (gain.value = 0)
                    └─> AudioContext.destination
```

**Execution & Lifecycle Rules:**
1. Uses `window.AudioContext || window.webkitAudioContext` directly (never `OfflineAudioContext`).
2. Builds and connects the 4-node chain to `ctx.destination` and starts the oscillator (`oscillator.start(0)`).
3. Calls `ctx.resume().catch(() => {})` immediately.
4. **Autoplay Policy Handling**:
   - If `ctx.state === 'suspended'`, the collector immediately updates the snapshot with `status: 'waiting-gesture'` and partial metadata (`sampleRate`, `maxChannelCount`, `state: 'suspended'`), so `ready()` does not stall indefinitely.
   - When `autoResumeOnGesture` is true (default), registers one-shot passive listeners on `window` for `pointerdown`, `keydown`, and `touchstart` that invoke `resumeAudio()`.
   - When the context transitions to `'running'` and `onaudioprocess` receives a non-zero PCM frame (or after 10 frames fallback if environment produces silence), it computes:
     - `sampleSum`: $\sum_{i=0}^{N-1} |x_i|$ rounded to 8 decimal places
     - `rms`: $\sqrt{\frac{1}{N}\sum_{i=0}^{N-1} x_i^2}$
     - `sliceHash`: hash of fixed-precision sample slices (indices `0..255` and `2048..2303`)
     - `analyserHash`: hash of `AnalyserNode.getFloatFrequencyData` / `getByteTimeDomainData`
     - `waveformPreview`: 128 downsampled floats for the demo oscilloscope canvas
     - Context metadata: `sampleRate`, `baseLatency`, `outputLatency`, `maxChannelCount`, `state`, `streamKeptAlive`
     - `audioHash`: combined 64-bit hash of the above hardware/audio-stack features
   - Emits an updated snapshot (`status: 'ok'`) to `RiskEngine`.
5. **Intentional Stream Retention (`keepStreamAlive: true` by default)**:
   - After capturing the first valid frame, sets `captured = true` so subsequent `onaudioprocess` ticks return immediately without reallocating buffers, **while leaving the oscillator running, the audio graph connected to `ctx.destination`, and `ctx.close()` uncalled**.
   - This reproduces the exact CoreAudio / Bluetooth multipoint active-stream condition documented in `fireyejs`.
6. **Explicit Cleanup (`releaseAudio()` / `destroy()`)**:
   - Removes any pending gesture listeners.
   - Nulls `processor.onaudioprocess`.
   - Stops oscillator (`try { oscillator.stop(); } catch {}`), disconnects `oscillator`, `analyser`, `processor`, and `gain`.
   - Awaits `ctx.close()` if `ctx.state !== 'closed'`.
   - Updates collector value (`state: 'closed'`, `streamKeptAlive: false`) and notifies subscribers.

### 4.3 Summary of Remaining 10 Collectors

| ID | Signals Captured | Degradation |
|---|---|---|
| `navigator` | `userAgent`, `userAgentData` (brands/mobile/platform), `platform`, `language`, `languages`, `hardwareConcurrency`, `deviceMemory`, `maxTouchPoints`, `cookieEnabled`, `doNotTrack`, `vendor`, `timezone`, `timezoneOffset` | Missing fields default to `null` |
| `screen` | `width`, `height`, `availWidth`, `availHeight`, `colorDepth`, `pixelDepth`, `devicePixelRatio`, `orientation`, `prefersDark`, `pointerCoarse`, `hoverCapable` | Safe checks for `matchMedia` / `orientation` |
| `canvas` | Offscreen 300×80 canvas: linear gradient, overlapping alpha rectangles, arc/bezier curve, `evenodd` winding check, CJK + Latin + Emoji text across 2 fonts; captures `dataUrlHash`, `winding`, and `dataUrl` (preview) | `unsupported` if 2D context unavailable or `toDataURL` throws |
| `webgl` | Offscreen 128×128 WebGL context: renders simple shaded triangle (`readPixels` hash), `WEBGL_debug_renderer_info` (`vendor`, `renderer`), sorted extensions hash, `MAX_TEXTURE_SIZE`, `MAX_VERTEX_ATTRIBS`, `MAX_VIEWPORT_DIMS`, `ALIASED_LINE_WIDTH_RANGE`, fragment shader precision | `unsupported` when WebGL unavailable |
| `fonts` | Measures width & height of test string `'mmmmmmmmmmlli中文测试'` across 3 baselines (`monospace`, `sans-serif`, `serif`) against ~36 common macOS/Windows/Linux/CJK fonts using a single detached batch container to minimize layout thrashing | Returns empty list if `document.body` missing |
| `plugins` | `navigator.plugins` (name + filename + description), `navigator.mimeTypes` count & types, `pdfViewerEnabled` | Empty arrays when restricted |
| `mediaCodecs` | `HTMLVideoElement.canPlayType` (H.264, HEVC, VP8, VP9, AV1), `HTMLAudioElement.canPlayType` (AAC, MP3, Opus, Vorbis, FLAC, WAV), `MediaSource.isTypeSupported` matrix | Marks `MediaSource` unsupported if absent |
| `webrtc` | Creates temporary `RTCPeerConnection({ iceServers })` with a dummy data channel, calls `createOffer()` + `setLocalDescription()`, extracts SDP codec lines & gathered candidate types (`host`/`srflx`/`mdns`), then **always closes** the connection on gather end or 1500ms timeout | `unsupported` if `RTCPeerConnection` blocked/disabled |
| `mediaDevices` | Calls `navigator.mediaDevices.enumerateDevices()` without `getUserMedia()`, summarizes counts per kind (`audioinput`, `audiooutput`, `videoinput`) and hashed group structure | `unsupported` / `error` in insecure contexts or blocked APIs |
| `automation` | Bitmask + detail flags: `navigator.webdriver`, Playwright/Puppeteer/Selenium/Phantom globals (`__playwright`, `__puppeteer`, `_phantom`, `callPhantom`, `$cdc_*`), `HeadlessChrome` UA match, `outerWidth === 0 && outerHeight === 0`, `Function.prototype.toString` tamper probe, `performance.now()` coarse-granularity check | Always returns synchronous flags + `riskMask` |

---

## 5. Behavior Tracking & Slider Trajectory

### 5.1 Passive Behavior Tracker (`src/sdk/behavior/tracker.ts`)
- Attaches passive listeners on `window`/`document` during `init()` and removes all of them on `destroy()`.
- Maintains a bounded ring buffer (max 120 events) with 50ms throttling on `pointermove` and `scroll`.
- Computes compact telemetry summary:
  - `dwellMs`: elapsed time since `init()`
  - `pointerMoves`, `clicks`, `keyPresses`, `scrolls`, `visibilityChanges`
  - `trustedRatio`: fraction of captured events with `event.isTrusted === true`
  - `pointerEntropy`: directional angle entropy of recent pointer deltas
  - `keyIntervalStdMs`: standard deviation of inter-keystroke intervals

### 5.2 Slider Captcha Session (`src/sdk/behavior/slider.ts`)
- Stateful session created via `sdk.createSliderSession(targetDistance)`:
  - `start(x, y, t?)`, `move(x, y, t?)`, `end(x, y, t?)` -> produces `SliderReport` and stores it on `RiskEngine` as `lastSliderReport`.
- Extracted trajectory metrics:
  - `pointCount`, `durationMs`, `distanceX`, `targetDistance`, `completed` (within tolerance)
  - `avgSpeedPxPerMs`, `maxSpeedPxPerMs`, `accelerationJitter`
  - `yDeviationStd`: standard deviation of Y offsets from starting Y
  - `linearity`: straight-line displacement / total path length
  - `overshootPx`: max positive overshoot past final resting X
  - `humanScore` (0–100): transparent heuristic combining realistic duration (200–4000ms), non-zero acceleration variation, subtle Y jitter, and non-robotic start/end deceleration (explicitly penalizing zero-jitter constant-velocity linear drags and sub-80ms teleports).
  - `compactTrail`: downsampled delta-encoded `[dx, dy, dt]` tuples (up to 32 points) embedded into `bx-pp` and `FY1!` tokens.

---

## 6. Cryptography, Token Envelope & Decoder

### 6.1 Zero-Dependency Hash & Integrity (`src/sdk/crypto/hash.ts`)
- `fnv1a32(input: string, seed?: number): number`
- `murmur3_32(input: string, seed?: number): number`
- `hash64(input: string): string` — combines `fnv1a32` + `murmur3_32` into 16-char lowercase hex.
- `hash128(input: string): string` — 4 independently seeded 32-bit hashes into 32-char lowercase hex.
- `crc32(bytes: Uint8Array): number` — standard IEEE 802.3 CRC32 lookup table.

### 6.2 Token Envelope Format (`src/sdk/crypto/codec.ts`)

Binary packet before Base64URL encoding:

```text
+---------+---------+----------------+---------------------------+------------------+
| Byte 0  | Byte 1  | Bytes 2..5     | Bytes 6 .. (6 + N - 1)    | Last 4 Bytes     |
+---------+---------+----------------+---------------------------+------------------+
| Version | Kind    | Salt (4 bytes) | Ciphertext (UTF-8 JSON)   | CRC32 (BE u32)   |
|  0x01   | 1/2/3   | rand or determ | XOR RC4-like(key + salt)  | over bytes 0..N+5|
+---------+---------+----------------+---------------------------+------------------+
```

- **Prefixes by Kind**:
  - Kind `1` (`FY` / `bx-ua`): `FY1!<base64url>` — 4-byte random salt (`crypto.getRandomValues` with `Math.random` fallback).
  - Kind `2` (`UID` / `bx-umidtoken`): `UID1.<base64url>` — 4-byte deterministic salt derived from `fnv1a32(plaintext)` so repeated calls for the same device fingerprint produce an identical UID token.
  - Kind `3` (`PP` / `bx-pp`): `PP1!<base64url>` — 4-byte random salt encoding behavior stats + last slider trajectory report.

### 6.3 Token Payloads
- **UID Payload**: `{ v: 1, uid: <hash128 of stable collectors>, persistedUid?: string, fpCount: number }`
  - Stable collectors for UID: `navigator` (static fields), `screen`, `canvas`, `webgl`, `fonts`, `mediaCodecs`, `audio`.
- **FY Payload**:
  ```json
  {
    "v": 1,
    "app": "xxf-demo",
    "sc": "login",
    "ts": 1797575000000,
    "nc": "a1b2c3d4",
    "uid": "<32-hex>",
    "au": "running",
    "am": 0,
    "fp": { "navigator": "...", "screen": "...", "canvas": "...", "audio": "..." },
    "st": { "navigator": "ok", "audio": "ok", "webrtc": "ok" },
    "bh": { "dw": 4200, "mv": 38, "ck": 2, "kp": 0, "tr": 1, "pe": 2.41 },
    "sl": { "ok": true, "ms": 680, "hs": 88, "yd": 2.1, "ln": 0.97 }
  }
  ```
- **PP Payload**: `{ v: 1, ts, sc, bh: <full behavior summary>, sl: <slider metrics + compactTrail> }`.

### 6.4 Decoder (`src/sdk/crypto/decoder.ts`)
- `decodeToken(token: string, secretKey?: string): DecodedToken`
- Validates prefix, Base64URL syntax, version byte, kind consistency, and CRC32 checksum before decrypting and parsing JSON; returns `{ valid: false, error }` on any tampering or malformed input.
- Explicitly NOT imported by `src/sdk/dist-entry.ts` so the obfuscated single-file bundle contains zero decoding logic.

---

## 7. Build & Obfuscation Pipeline

| Command | Output | Purpose |
|---|---|---|
| `npm run dev` | Local Vite dev server | Interactive demo development & live browser testing |
| `npm test` | Vitest test runner | Unit & integration test suite |
| `npm run build` | `dist/sdk/*` & `dist/demo/*` | Runs `build:sdk` (ESM + IIFE + `.d.ts`) and `build:demo` (static demo site) |
| `npm run build:obfuscated` | `dist/obfuscated/fireye-clone.min.js` | Single-file IIFE from `dist-entry.ts`, post-processed with `javascript-obfuscator` (string array RC4 encoding, control flow flattening, identifier mangling, self-defending off for broad compatibility) |
| `npm run verify:obfuscated` | Exit code 0 / diagnostics | Evaluates `dist/obfuscated/fireye-clone.min.js` in jsdom and verifies `__fyModule` + decodable tokens |

---

## 8. Interactive Demo Page Design (`src/demo/`)

A single-page **Risk SDK Instrumentation Lab** with zero UI framework dependencies:
1. **Live Audio Stream Banner (`audioBar.ts`)**:
   - Real-time badge for `AudioContext.state` (`running` / `suspended` / `closed` / `unsupported`) and `streamKeptAlive` warning pill (`Silent stream active — AudioContext unclosed, CoreAudio output held`).
   - Action buttons: **Resume AudioContext** (if autoplay-suspended), **Release Audio Stream (`releaseAudio()`)**, **Destroy SDK**, **Re-initialize SDK**.
2. **Overview & 11-Collector Telemetry Grid (`collectorGrid.ts`)**:
   - Summary bar: computed `UID`, composite fingerprint hash, active/ok collector count, automation risk flags.
   - 11 expandable probe cards displaying status pill, latency (`ms`), 16-char hash, and formatted raw JSON details.
   - Special visual widgets inside their cards:
     - `canvas` card renders the actual generated 300×80 fingerprint canvas preview.
     - `audio` card renders a live waveform oscilloscope of the captured `ScriptProcessorNode` samples alongside `sampleRate`, `baseLatency`, `sampleSum`, and `rms`.
3. **Interactive Slider Verification Lab (`sliderLab.ts`)**:
   - Draggable slider track with random target notch + mouse/touch pointer support.
   - Real-time mini canvas plotting drag velocity and Y-offset curve.
   - Displays computed `humanScore`, duration, Y-jitter, linearity, overshoot, plus a **"Simulate Bot Drag"** button so users can immediately compare human vs. linear synthetic trajectories.
4. **Token Issuer & Live Decoder (`tokenPanel.ts`)**:
   - Scene selector (`login`, `register`, `slider_verify`, `checkout`), buttons to invoke `getFyToken()`, `getUidToken()`, `getRiskHeaders()`, and live inspection of `window.__fyModule`.
   - Built-in Token Decoder textarea with "Decode Latest FY / UID / PP" quick-fill buttons showing CRC32 validity badge and syntax-colored decoded JSON.

---

## 9. Testing & Verification Plan

1. **Unit & Integration Tests (Vitest + jsdom)**:
   - `crypto.test.ts`: hash determinism, CRC32 check vectors, FY/UID/PP round-trip encoding/decoding, FY randomness (unique per call), UID determinism (identical for same payload), bit-flip tamper rejection.
   - `slider.test.ts`: human curved drag scores high (>70); linear constant-speed drag or instant teleport scores low (<40); `compactTrail` bounded size.
   - `tracker.test.ts`: ring buffer cap, `isTrusted` ratio calculation, listener cleanup on `destroy()`.
   - `collector-runner.test.ts`: exception isolation, timeout enforcement, duration reporting.
   - `audio-collector.test.ts`: mocks `AudioContext` and asserts exact node chain `OscillatorNode(sawtooth) -> AnalyserNode -> ScriptProcessorNode -> GainNode(0) -> destination`; asserts `onaudioprocess` produces stable hash and **does NOT call `ctx.close()`** when `keepStreamAlive: true`; asserts `suspended` state transitions to `waiting-gesture` and resumes on gesture; asserts `releaseAudio()` stops oscillator, disconnects all nodes, and calls `ctx.close()`.
   - `collectors.test.ts`: tests remaining collectors under normal and missing/throwing browser APIs.
   - `engine-facade.test.ts`: synchronous `getFyToken()` before & after async completion, `subscribe()` notifications, `getRiskHeaders()` structure, `window.__fyModule` & global shortcut mounting and cleanup.
   - `npm run verify:obfuscated` (`scripts/verify-obfuscated.mjs`): evaluates the built `dist/obfuscated/fireye-clone.min.js` in a jsdom VM context and asserts `window.__fyModule.getFyToken()` and `window.getUidToken()` return valid decodable tokens while no decoder symbol is exposed on the obfuscated bundle.
2. **Real Browser Verification**:
   - Start Vite dev server and inspect the interactive demo page in a real browser: verify all 11 collectors execute, realtime Web Audio waveform captures and keeps `AudioContext` running until "Release Audio Stream" is clicked, slider drag + bot simulation work, and token generation + CRC32 decoding work with zero console errors.
