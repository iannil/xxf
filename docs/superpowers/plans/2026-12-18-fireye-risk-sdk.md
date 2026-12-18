# XXF Fireye-Like Risk SDK & Interactive Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone, zero-runtime-dependency TypeScript browser fingerprinting and anti-bot risk-control SDK (`xxf`) faithfully replicating `fireyejs`'s realtime Web Audio graph (`OscillatorNode(sawtooth) -> AnalyserNode -> ScriptProcessorNode -> GainNode(0) -> destination` without default `close()`), paired with an interactive visualization demo and an optional obfuscated single-file build.

**Architecture:** Modular collector pipeline (`src/sdk/collectors/*`) orchestrated by `RiskEngine` (`src/sdk/core/engine.ts`) with per-probe error/timeout isolation, passive behavior + slider trajectory tracking (`src/sdk/behavior/*`), zero-dep binary envelope + salted stream-cipher token codec (`src/sdk/crypto/*`), a `fireyejs`-compatible global facade (`window.__fyModule` / `getFyToken` / `getUidToken`), and a framework-free instrumentation demo (`src/demo/*`).

**Tech Stack:** TypeScript 5, Vite 6, `vite-plugin-dts`, Vitest 3 + jsdom, `javascript-obfuscator` (devDependency only). Node v24.14.0 (`/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin` on `PATH`).

**Spec:** [docs/superpowers/specs/2026-12-18-fireye-risk-sdk-design.md](file:///Users/rong.zhu/Code/zhurong/xxf/docs/superpowers/specs/2026-12-18-fireye-risk-sdk-design.md)

## Global Constraints

- Zero runtime third-party dependencies in `package.json` (`dependencies` must stay empty/omitted); only `devDependencies` allowed.
- Web Audio collector MUST use live `AudioContext` (`window.AudioContext || window.webkitAudioContext`), NEVER `OfflineAudioContext`, connected as `OscillatorNode(sawtooth) -> AnalyserNode -> ScriptProcessorNode -> GainNode(gain=0) -> AudioContext.destination`, and MUST leave `AudioContext` unclosed by default (`keepStreamAlive: true`) until explicit `releaseAudio()` or `destroy()`.
- `src/sdk/dist-entry.ts` MUST NOT import `src/sdk/crypto/decoder.ts` so the obfuscated single-file bundle contains no decoding logic.
- All Node/npm commands in subshells where `nvm` is not preloaded should prefix `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH"`.
- No UI framework dependencies in `src/demo/` — pure TypeScript + native CSS.

---

## File Structure

- **Build & Tooling:** `package.json`, `tsconfig.json`, `vite.config.ts`, `vite.sdk.config.ts`, `vite.obfuscated.config.ts`, `.gitignore`, `scripts/build-obfuscated.mjs`, `scripts/verify-obfuscated.mjs`
- **SDK Types & Crypto:** `src/sdk/types.ts`, `src/sdk/crypto/hash.ts`, `src/sdk/crypto/codec.ts`, `src/sdk/crypto/decoder.ts`
- **SDK Core:** `src/sdk/core/collector.ts`, `src/sdk/core/engine.ts`, `src/sdk/core/facade.ts`, `src/sdk/index.ts`, `src/sdk/dist-entry.ts`
- **SDK Collectors:** `src/sdk/collectors/audio.ts`, `navigator.ts`, `screen.ts`, `canvas.ts`, `webgl.ts`, `fonts.ts`, `plugins.ts`, `mediaCodecs.ts`, `webrtc.ts`, `mediaDevices.ts`, `automation.ts`, `index.ts`
- **SDK Behavior:** `src/sdk/behavior/tracker.ts`, `src/sdk/behavior/slider.ts`
- **Interactive Demo:** `index.html`, `src/demo/style.css`, `src/demo/main.ts`, `src/demo/components/audioBar.ts`, `collectorGrid.ts`, `sliderLab.ts`, `tokenPanel.ts`
- **Tests:** `tests/crypto.test.ts`, `tests/collector-runner.test.ts`, `tests/audio-collector.test.ts`, `tests/collectors-sync.test.ts`, `tests/collectors-async.test.ts`, `tests/tracker.test.ts`, `tests/slider.test.ts`, `tests/engine-facade.test.ts`

---

### Task 1: Project Scaffolding, Shared Types & Crypto Layer

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vite.config.ts`
- Create: `vite.sdk.config.ts`
- Create: `vite.obfuscated.config.ts`
- Create: `.gitignore`
- Create: `src/sdk/types.ts`
- Create: `src/sdk/crypto/hash.ts`
- Create: `src/sdk/crypto/codec.ts`
- Create: `src/sdk/crypto/decoder.ts`
- Test: `tests/crypto.test.ts`

**Interfaces:**
- Consumes: None (foundational layer).
- Produces:
  - `src/sdk/types.ts`: `CollectorId`, `CollectorStatus`, `CollectorResult<T>`, `AudioCollectorValue`, `BehaviorSummary`, `SliderPoint`, `SliderReport`, `SliderSession`, `RiskSnapshot`, `RiskHeaders`, `RiskSDKOptions`, `RiskSDK`, `FireyeModuleFacade`, `TokenKind`, `DecodedToken<T>`
  - `src/sdk/crypto/hash.ts`: `fnv1a32(input: string, seed?: number): number`, `murmur3_32(input: string, seed?: number): number`, `hash64(input: string): string`, `hash128(input: string): string`, `crc32(bytes: Uint8Array): number`
  - `src/sdk/crypto/codec.ts`: `DEFAULT_SECRET_KEY: string`, `encodeToken(kind: TokenKind, payload: Record<string, unknown>, secretKey?: string): string`, `base64UrlEncode(bytes: Uint8Array): string`, `base64UrlDecode(str: string): Uint8Array`, `streamCipher(data: Uint8Array, key: string, salt: Uint8Array): Uint8Array`
  - `src/sdk/crypto/decoder.ts`: `decodeToken<T = Record<string, unknown>>(token: string, secretKey?: string): DecodedToken<T>`

- [ ] **Step 1: Create project config files (`package.json`, `tsconfig.json`, Vite configs, `.gitignore`) and install devDependencies**

Write `.gitignore`:
```gitignore
node_modules/
dist/
coverage/
.DS_Store
```

Write `package.json`:
```json
{
  "name": "xxf-risk-sdk",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "description": "Standalone browser fingerprinting and anti-bot risk-control SDK replicating fireyejs realtime Web Audio fingerprinting",
  "scripts": {
    "dev": "vite",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit",
    "build:sdk": "vite build --config vite.sdk.config.ts",
    "build:demo": "vite build",
    "build": "npm run build:sdk && npm run build:demo",
    "build:obfuscated": "node scripts/build-obfuscated.mjs",
    "verify:obfuscated": "node scripts/verify-obfuscated.mjs"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "javascript-obfuscator": "^4.1.1",
    "jsdom": "^25.0.1",
    "typescript": "^5.7.2",
    "vite": "^6.0.7",
    "vite-plugin-dts": "^4.4.0",
    "vitest": "^3.0.2"
  }
}
```

Write `tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "declaration": true,
    "outDir": "dist/types"
  },
  "include": ["src", "tests", "vite*.ts"]
}
```

Write `vite.config.ts`:
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    outDir: 'dist/demo',
    emptyOutDir: true
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts']
  }
});
```

Write `vite.sdk.config.ts`:
```ts
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig({
  plugins: [
    dts({
      include: ['src/sdk/**/*.ts'],
      exclude: ['src/sdk/dist-entry.ts'],
      outDir: 'dist/sdk',
      rollupTypes: false
    })
  ],
  build: {
    outDir: 'dist/sdk',
    emptyOutDir: true,
    lib: {
      entry: 'src/sdk/index.ts',
      name: 'XXF',
      formats: ['es', 'iife'],
      fileName: (format) => (format === 'es' ? 'xxf.es.js' : 'xxf.iife.js')
    }
  }
});
```

Write `vite.obfuscated.config.ts`:
```ts
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist/obfuscated',
    emptyOutDir: true,
    minify: 'esbuild',
    lib: {
      entry: 'src/sdk/dist-entry.ts',
      name: '__XXF_BUNDLE__',
      formats: ['iife'],
      fileName: () => 'fireye-clone.raw.js'
    }
  }
});
```

Install dependencies:
Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm install` (outside sandbox if network required).
Expected: `node_modules/` installed with exit code 0.

- [ ] **Step 2: Create `src/sdk/types.ts`**

```ts
export const SDK_VERSION = '1.0.0-xxf';

export type CollectorId =
  | 'navigator'
  | 'screen'
  | 'canvas'
  | 'webgl'
  | 'fonts'
  | 'plugins'
  | 'mediaCodecs'
  | 'webrtc'
  | 'mediaDevices'
  | 'automation'
  | 'audio';

export const ALL_COLLECTOR_IDS: readonly CollectorId[] = [
  'navigator',
  'screen',
  'canvas',
  'webgl',
  'fonts',
  'plugins',
  'mediaCodecs',
  'webrtc',
  'mediaDevices',
  'automation',
  'audio'
] as const;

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
  hash: string;
  value: T | null;
  durationMs: number;
  error?: string;
}

export interface AudioCollectorOptions {
  frequency?: number;
  bufferSize?: 256 | 512 | 1024 | 2048 | 4096 | 8192 | 16384;
  fftSize?: number;
  autoResumeOnGesture?: boolean;
  keepStreamAlive?: boolean;
}

export interface AudioCollectorValue {
  state: AudioContextState | 'unsupported';
  sampleRate: number | null;
  baseLatency: number | null;
  outputLatency: number | null;
  maxChannelCount: number | null;
  frequency: number;
  bufferSize: number;
  fftSize: number;
  sampleSum: number | null;
  rms: number | null;
  sliceHash: string;
  analyserHash: string;
  waveformPreview: number[];
  framesCaptured: number;
  streamKeptAlive: boolean;
}

export interface BehaviorSummary {
  dwellMs: number;
  pointerMoves: number;
  clicks: number;
  keyPresses: number;
  scrolls: number;
  visibilityChanges: number;
  totalEvents: number;
  trustedRatio: number;
  pointerEntropy: number;
  keyIntervalStdMs: number;
}

export interface SliderPoint {
  x: number;
  y: number;
  t: number;
}

export interface SliderReport {
  pointCount: number;
  durationMs: number;
  distanceX: number;
  targetDistance: number;
  completed: boolean;
  avgSpeedPxPerMs: number;
  maxSpeedPxPerMs: number;
  accelerationJitter: number;
  yDeviationStd: number;
  linearity: number;
  overshootPx: number;
  humanScore: number;
  compactTrail: Array<[number, number, number]>;
  points: SliderPoint[];
}

export interface SliderSession {
  start(x: number, y: number, t?: number): void;
  move(x: number, y: number, t?: number): void;
  end(x: number, y: number, t?: number): SliderReport;
  getPoints(): SliderPoint[];
}

export interface RiskSnapshot {
  version: string;
  appKey: string;
  initialized: boolean;
  updatedAt: number;
  uid: string;
  persistedUid: string | null;
  compositeHash: string;
  automationMask: number;
  collectors: Record<CollectorId, CollectorResult>;
  behavior: BehaviorSummary;
  lastSlider: SliderReport | null;
}

export interface RiskHeaders {
  'bx-ua': string;
  'bx-pp': string;
  'bx-umidtoken': string;
  'fy-token': string;
}

export interface RiskSDKOptions {
  appKey?: string;
  secretKey?: string;
  autoMountFacade?: boolean;
  mountGlobalShortcuts?: boolean;
  persistUid?: boolean;
  asyncTimeoutMs?: number;
  audio?: AudioCollectorOptions;
  webrtc?: {
    iceServers?: RTCIceServer[];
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

export interface FireyeModuleFacade {
  version: string;
  getFyToken(scene?: string): string;
  getUidToken(): string;
  getRiskParams(scene?: string): RiskHeaders;
  getSnapshot(): RiskSnapshot;
  resumeAudio(): Promise<AudioContextState | 'unsupported'>;
  releaseAudio(): Promise<void>;
  destroy(): Promise<void>;
}

export type TokenKind = 'FY' | 'UID' | 'PP';

export interface DecodedToken<T = Record<string, unknown>> {
  valid: boolean;
  kind?: TokenKind;
  version?: number;
  prefix?: string;
  saltHex?: string;
  crc32Hex?: string;
  payload?: T;
  error?: string;
}
```

- [ ] **Step 3: Write failing test `tests/crypto.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { crc32, fnv1a32, hash128, hash64, murmur3_32 } from '../src/sdk/crypto/hash';
import { encodeToken } from '../src/sdk/crypto/codec';
import { decodeToken } from '../src/sdk/crypto/decoder';

describe('crypto/hash', () => {
  it('produces deterministic 32/64/128-bit hashes and standard CRC32', () => {
    expect(fnv1a32('xxf-risk-sdk')).toBe(fnv1a32('xxf-risk-sdk'));
    expect(murmur3_32('xxf-risk-sdk')).toBe(murmur3_32('xxf-risk-sdk'));
    expect(hash64('abc')).toMatch(/^[0-9a-f]{16}$/);
    expect(hash64('abc')).toBe(hash64('abc'));
    expect(hash64('abc')).not.toBe(hash64('abd'));
    expect(hash128('abc')).toMatch(/^[0-9a-f]{32}$/);
    expect(hash128('abc')).toBe(hash128('abc'));

    // Standard IEEE 802.3 CRC32("123456789") === 0xcbf43926
    const vector = new TextEncoder().encode('123456789');
    expect(crc32(vector)).toBe(0xcbf43926);
  });
});

describe('crypto/codec + decoder', () => {
  it('round-trips FY token with unique salt per invocation', () => {
    const payload = { v: 1, app: 'demo', sc: 'login', uid: 'deadbeef' };
    const t1 = encodeToken('FY', payload);
    const t2 = encodeToken('FY', payload);

    expect(t1.startsWith('FY1!')).toBe(true);
    expect(t2.startsWith('FY1!')).toBe(true);
    expect(t1).not.toBe(t2);

    const decoded = decodeToken(t1);
    expect(decoded.valid).toBe(true);
    expect(decoded.kind).toBe('FY');
    expect(decoded.version).toBe(1);
    expect(decoded.payload).toEqual(payload);
  });

  it('produces deterministic UID token for identical payload', () => {
    const payload = { v: 1, uid: '0123456789abcdef0123456789abcdef', fpCount: 7 };
    const u1 = encodeToken('UID', payload);
    const u2 = encodeToken('UID', payload);

    expect(u1.startsWith('UID1.')).toBe(true);
    expect(u1).toBe(u2);

    const decoded = decodeToken(u1);
    expect(decoded.valid).toBe(true);
    expect(decoded.kind).toBe('UID');
    expect(decoded.payload).toEqual(payload);
  });

  it('round-trips PP token with UTF-8 Chinese characters', () => {
    const payload = { v: 1, sc: '滑块验证', hs: 92 };
    const token = encodeToken('PP', payload);
    expect(token.startsWith('PP1!')).toBe(true);

    const decoded = decodeToken(token);
    expect(decoded.valid).toBe(true);
    expect(decoded.kind).toBe('PP');
    expect(decoded.payload).toEqual(payload);
  });

  it('rejects tampered token via CRC32 mismatch', () => {
    const token = encodeToken('FY', { v: 1, sc: 'login' });
    const body = token.slice(4);
    const flippedChar = body[8] === 'A' ? 'B' : 'A';
    const tampered = 'FY1!' + body.slice(0, 8) + flippedChar + body.slice(9);

    const decoded = decodeToken(tampered);
    expect(decoded.valid).toBe(false);
    expect(decoded.error).toMatch(/checksum|crc/i);
  });

  it('rejects wrong secret key and invalid prefix', () => {
    const token = encodeToken('FY', { v: 1, ok: true }, 'custom-key-A');
    expect(decodeToken(token, 'custom-key-A').valid).toBe(true);
    expect(decodeToken(token, 'custom-key-B').valid).toBe(false);
    expect(decodeToken('BAD!1234').valid).toBe(false);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/crypto.test.ts`
Expected: FAIL because `src/sdk/crypto/hash.ts`, `codec.ts`, `decoder.ts` do not exist yet.

- [ ] **Step 5: Implement `src/sdk/crypto/hash.ts`, `src/sdk/crypto/codec.ts`, and `src/sdk/crypto/decoder.ts`**

Write `src/sdk/crypto/hash.ts`:
```ts
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function murmur3_32(input: string, seed = 0x9747b28c): number {
  let h = seed >>> 0;
  const len = input.length;
  let i = 0;

  while (i + 2 <= len) {
    let k = (input.charCodeAt(i) & 0xffff) | ((input.charCodeAt(i + 1) & 0xffff) << 16);
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
    i += 2;
  }

  if (i < len) {
    let k = input.charCodeAt(i) & 0xffff;
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
  }

  h ^= len;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function toHex8(n: number): string {
  return (n >>> 0).toString(16).padStart(8, '0');
}

export function hash64(input: string): string {
  const h1 = fnv1a32(input, 0x811c9dc5);
  const h2 = murmur3_32(input, 0x9747b28c ^ h1);
  return toHex8(h1) + toHex8(h2);
}

export function hash128(input: string): string {
  const h1 = fnv1a32(input, 0x811c9dc5);
  const h2 = murmur3_32(input, 0x9747b28c);
  const h3 = fnv1a32(input + '|#3', 0x243f6a88 ^ h2);
  const h4 = murmur3_32(input + '|#4', 0x85a308d3 ^ h1);
  return toHex8(h1) + toHex8(h2) + toHex8(h3) + toHex8(h4);
}

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
```

Write `src/sdk/crypto/codec.ts`:
```ts
import type { TokenKind } from '../types';
import { crc32, fnv1a32 } from './hash';

export const TOKEN_VERSION = 1;
export const DEFAULT_SECRET_KEY = 'xxf::awsc-fireye-clone::v1::k9x3';

export const KIND_TO_BYTE: Record<TokenKind, number> = {
  FY: 1,
  UID: 2,
  PP: 3
};

export const KIND_TO_PREFIX: Record<TokenKind, string> = {
  FY: 'FY1!',
  UID: 'UID1.',
  PP: 'PP1!'
};

export function utf8Encode(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const encoded = unescape(encodeURIComponent(text));
  const bytes = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) {
    bytes[i] = encoded.charCodeAt(i);
  }
  return bytes;
}

export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(bytes);
  }
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += String.fromCharCode(bytes[i]);
  }
  return decodeURIComponent(escape(raw));
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_ALPHABET.length; i++) {
  B64_LOOKUP[B64_ALPHABET.charCodeAt(i)] = i;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;

    out += B64_ALPHABET[(b0 >>> 2) & 63];
    out += B64_ALPHABET[((b0 & 3) << 4) | ((b1 >>> 4) & 15)];
    if (has1) {
      out += B64_ALPHABET[((b1 & 15) << 2) | ((b2 >>> 6) & 3)];
    }
    if (has2) {
      out += B64_ALPHABET[b2 & 63];
    }
  }
  return out;
}

export function base64UrlDecode(str: string): Uint8Array {
  if (str.length === 0) return new Uint8Array(0);
  if (str.length % 4 === 1) {
    throw new Error('Invalid base64url length');
  }
  const outLen = Math.floor((str.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let pos = 0;

  for (let i = 0; i < str.length; i += 4) {
    const c0 = str.charCodeAt(i);
    const c1 = str.charCodeAt(i + 1);
    const c2 = i + 2 < str.length ? str.charCodeAt(i + 2) : -1;
    const c3 = i + 3 < str.length ? str.charCodeAt(i + 3) : -1;

    const v0 = c0 < 128 ? B64_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? B64_LOOKUP[c1] : -1;
    const v2 = c2 === -1 ? 0 : c2 < 128 ? B64_LOOKUP[c2] : -1;
    const v3 = c3 === -1 ? 0 : c3 < 128 ? B64_LOOKUP[c3] : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error('Invalid base64url character');
    }

    out[pos++] = (v0 << 2) | (v1 >>> 4);
    if (c2 !== -1 && pos < outLen) {
      out[pos++] = ((v1 & 15) << 4) | (v2 >>> 2);
    }
    if (c3 !== -1 && pos < outLen) {
      out[pos++] = ((v2 & 3) << 6) | v3;
    }
  }

  return out;
}

export function streamCipher(data: Uint8Array, key: string, salt: Uint8Array): Uint8Array {
  const keyBytes = utf8Encode(key);
  const seed = new Uint8Array(keyBytes.length + salt.length);
  seed.set(keyBytes, 0);
  seed.set(salt, keyBytes.length);

  // RC4-style KSA + PRGA
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;

  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + seed[i % seed.length]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
  }

  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  // Drop initial 64 bytes of keystream
  for (let d = 0; d < 64; d++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
  }

  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
    const ks = s[(s[i] + s[j]) & 0xff];
    out[k] = data[k] ^ ks;
  }
  return out;
}

function generateSalt(kind: TokenKind, jsonText: string): Uint8Array {
  const salt = new Uint8Array(4);
  if (kind === 'UID') {
    const h = fnv1a32(jsonText, 0x517cc1b7);
    salt[0] = (h >>> 24) & 0xff;
    salt[1] = (h >>> 16) & 0xff;
    salt[2] = (h >>> 8) & 0xff;
    salt[3] = h & 0xff;
    return salt;
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(salt);
    return salt;
  }
  for (let i = 0; i < 4; i++) {
    salt[i] = Math.floor(Math.random() * 256) & 0xff;
  }
  return salt;
}

export function encodeToken(
  kind: TokenKind,
  payload: Record<string, unknown>,
  secretKey = DEFAULT_SECRET_KEY
): string {
  const jsonText = JSON.stringify(payload);
  const plainBytes = utf8Encode(jsonText);
  const salt = generateSalt(kind, jsonText);
  const cipherBytes = streamCipher(plainBytes, secretKey, salt);

  const packet = new Uint8Array(6 + cipherBytes.length + 4);
  packet[0] = TOKEN_VERSION;
  packet[1] = KIND_TO_BYTE[kind];
  packet.set(salt, 2);
  packet.set(cipherBytes, 6);

  const checksum = crc32(packet.subarray(0, 6 + cipherBytes.length));
  const crcOffset = 6 + cipherBytes.length;
  packet[crcOffset] = (checksum >>> 24) & 0xff;
  packet[crcOffset + 1] = (checksum >>> 16) & 0xff;
  packet[crcOffset + 2] = (checksum >>> 8) & 0xff;
  packet[crcOffset + 3] = checksum & 0xff;

  return KIND_TO_PREFIX[kind] + base64UrlEncode(packet);
}
```

Write `src/sdk/crypto/decoder.ts`:
```ts
import type { DecodedToken, TokenKind } from '../types';
import {
  DEFAULT_SECRET_KEY,
  KIND_TO_BYTE,
  KIND_TO_PREFIX,
  TOKEN_VERSION,
  base64UrlDecode,
  streamCipher,
  utf8Decode
} from './codec';
import { crc32 } from './hash';

const PREFIX_LIST: Array<[TokenKind, string]> = [
  ['FY', KIND_TO_PREFIX.FY],
  ['UID', KIND_TO_PREFIX.UID],
  ['PP', KIND_TO_PREFIX.PP]
];

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function decodeToken<T = Record<string, unknown>>(
  token: string,
  secretKey = DEFAULT_SECRET_KEY
): DecodedToken<T> {
  const trimmed = token.trim();
  const matched = PREFIX_LIST.find(([, prefix]) => trimmed.startsWith(prefix));
  if (!matched) {
    return { valid: false, error: 'Unsupported token prefix (expected FY1!, UID1., or PP1!)' };
  }

  const [kind, prefix] = matched;
  let packet: Uint8Array;
  try {
    packet = base64UrlDecode(trimmed.slice(prefix.length));
  } catch (err) {
    return {
      valid: false,
      error: `Base64URL decode failed: ${err instanceof Error ? err.message : String(err)}`
    };
  }

  if (packet.length < 11) {
    return { valid: false, error: 'Token packet too short' };
  }

  const version = packet[0];
  if (version !== TOKEN_VERSION) {
    return { valid: false, error: `Unsupported token version: ${version}` };
  }

  const kindByte = packet[1];
  if (kindByte !== KIND_TO_BYTE[kind]) {
    return { valid: false, error: `Token kind mismatch (prefix=${kind}, byte=${kindByte})` };
  }

  const bodyEnd = packet.length - 4;
  const expectedCrc =
    (((packet[bodyEnd] << 24) >>> 0) |
      (packet[bodyEnd + 1] << 16) |
      (packet[bodyEnd + 2] << 8) |
      packet[bodyEnd + 3]) >>>
    0;
  const actualCrc = crc32(packet.subarray(0, bodyEnd));
  if (actualCrc !== expectedCrc) {
    return {
      valid: false,
      kind,
      version,
      prefix,
      error: `CRC32 checksum mismatch (expected ${expectedCrc.toString(16)}, got ${actualCrc.toString(16)})`
    };
  }

  const salt = packet.subarray(2, 6);
  const cipherBytes = packet.subarray(6, bodyEnd);
  const plainBytes = streamCipher(cipherBytes, secretKey, salt);

  try {
    const jsonText = utf8Decode(plainBytes);
    const payload = JSON.parse(jsonText) as T;
    if (typeof payload !== 'object' || payload === null) {
      return { valid: false, error: 'Decoded payload is not a JSON object' };
    }
    return {
      valid: true,
      kind,
      version,
      prefix,
      saltHex: bytesToHex(salt),
      crc32Hex: actualCrc.toString(16).padStart(8, '0'),
      payload
    };
  } catch {
    return { valid: false, error: 'Decryption succeeded CRC check but JSON parse failed (wrong secret key?)' };
  }
}
```

- [ ] **Step 6: Run tests and typecheck**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/crypto.test.ts`
Expected: PASS (6 tests passing).

- [ ] **Step 7: Commit**

```bash
git add .gitignore package.json package-lock.json tsconfig.json vite.config.ts vite.sdk.config.ts vite.obfuscated.config.ts src/sdk/types.ts src/sdk/crypto/ tests/crypto.test.ts
git commit -m "feat: scaffold project, core SDK types, and token crypto codec"
```

---

### Task 2: Collector Runner & Realtime Web Audio Fingerprinting Collector

**Files:**
- Create: `src/sdk/core/collector.ts`
- Create: `src/sdk/collectors/audio.ts`
- Test: `tests/collector-runner.test.ts`
- Test: `tests/audio-collector.test.ts`

**Interfaces:**
- Consumes: `src/sdk/types.ts` (`CollectorId`, `CollectorResult`, `CollectorStatus`, `AudioCollectorOptions`, `AudioCollectorValue`), `src/sdk/crypto/hash.ts` (`hash64`)
- Produces:
  - `src/sdk/core/collector.ts`: `CollectorExecutionOutput<T>`, `runCollector<T>(id: CollectorId, fn: () => Promise<CollectorExecutionOutput<T>> | CollectorExecutionOutput<T>, timeoutMs?: number): Promise<CollectorResult<T>>`
  - `src/sdk/collectors/audio.ts`: `AudioCollectorController` (`start()`, `resume()`, `release()`, `getResult()`), `createRealtimeAudioCollector(options?: AudioCollectorOptions, onUpdate?: (result: CollectorResult<AudioCollectorValue>) => void): AudioCollectorController`

- [ ] **Step 1: Write failing tests `tests/collector-runner.test.ts` and `tests/audio-collector.test.ts`**

Write `tests/collector-runner.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { runCollector } from '../src/sdk/core/collector';

describe('core/collector runner', () => {
  it('wraps successful sync collector and computes hash and duration', async () => {
    const res = await runCollector('navigator', () => ({
      status: 'ok',
      value: { ua: 'test-agent' }
    }));
    expect(res.id).toBe('navigator');
    expect(res.status).toBe('ok');
    expect(res.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(res.value).toEqual({ ua: 'test-agent' });
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('isolates thrown errors into error status without rejecting', async () => {
    const res = await runCollector('webgl', () => {
      throw new Error('GL context lost');
    });
    expect(res.status).toBe('error');
    expect(res.value).toBeNull();
    expect(res.error).toContain('GL context lost');
  });

  it('enforces timeout on hung async collectors', async () => {
    const res = await runCollector(
      'webrtc',
      () => new Promise(() => { /* never resolves */ }),
      30
    );
    expect(res.status).toBe('timeout');
    expect(res.value).toBeNull();
    expect(res.error).toMatch(/timeout/i);
  });
});
```

Write `tests/audio-collector.test.ts`:
```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRealtimeAudioCollector } from '../src/sdk/collectors/audio';

interface MockGraphState {
  connections: Array<[string, string]>;
  oscType: string;
  oscFreq: number;
  oscStarted: boolean;
  oscStopped: boolean;
  gainValue: number;
  fftSize: number;
  bufferSize: number;
  state: AudioContextState;
  closedCount: number;
  resumedCount: number;
  disconnectedNodes: string[];
  triggerProcess: (samples: Float32Array) => void;
}

function installMockAudioContext(initialState: AudioContextState = 'running'): MockGraphState {
  const tracker: MockGraphState = {
    connections: [],
    oscType: '',
    oscFreq: 0,
    oscStarted: false,
    oscStopped: false,
    gainValue: 1,
    fftSize: 0,
    bufferSize: 0,
    state: initialState,
    closedCount: 0,
    resumedCount: 0,
    disconnectedNodes: [],
    triggerProcess: () => {}
  };

  class MockAudioContext {
    sampleRate = 48000;
    baseLatency = 0.005333;
    outputLatency = 0.012;
    currentTime = 0;
    destination = { __name: 'destination', maxChannelCount: 2 };

    get state(): AudioContextState {
      return tracker.state;
    }

    createOscillator() {
      const node = {
        __name: 'oscillator',
        _type: 'sine',
        get type() {
          return this._type;
        },
        set type(v: string) {
          this._type = v;
          tracker.oscType = v;
        },
        frequency: {
          setValueAtTime: (val: number) => {
            tracker.oscFreq = val;
          },
          set value(val: number) {
            tracker.oscFreq = val;
          },
          get value() {
            return tracker.oscFreq;
          }
        },
        connect: (target: { __name: string }) => {
          tracker.connections.push(['oscillator', target.__name]);
          return target;
        },
        start: () => {
          tracker.oscStarted = true;
        },
        stop: () => {
          tracker.oscStopped = true;
        },
        disconnect: () => {
          tracker.disconnectedNodes.push('oscillator');
        }
      };
      return node;
    }

    createAnalyser() {
      const node = {
        __name: 'analyser',
        frequencyBinCount: 1024,
        _fftSize: 2048,
        get fftSize() {
          return this._fftSize;
        },
        set fftSize(v: number) {
          this._fftSize = v;
          this.frequencyBinCount = v / 2;
          tracker.fftSize = v;
        },
        getFloatFrequencyData: (arr: Float32Array) => {
          for (let i = 0; i < arr.length; i++) arr[i] = -60 + (i % 17) * 0.5;
        },
        connect: (target: { __name: string }) => {
          tracker.connections.push(['analyser', target.__name]);
          return target;
        },
        disconnect: () => {
          tracker.disconnectedNodes.push('analyser');
        }
      };
      return node;
    }

    createScriptProcessor(bufferSize: number) {
      tracker.bufferSize = bufferSize;
      const node = {
        __name: 'scriptProcessor',
        onaudioprocess: null as ((ev: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null,
        connect: (target: { __name: string }) => {
          tracker.connections.push(['scriptProcessor', target.__name]);
          return target;
        },
        disconnect: () => {
          tracker.disconnectedNodes.push('scriptProcessor');
        }
      };
      tracker.triggerProcess = (samples: Float32Array) => {
        if (node.onaudioprocess) {
          node.onaudioprocess({
            inputBuffer: {
              getChannelData: () => samples
            }
          });
        }
      };
      return node;
    }

    createGain() {
      return {
        __name: 'gain',
        gain: {
          setValueAtTime: (val: number) => {
            tracker.gainValue = val;
          },
          set value(val: number) {
            tracker.gainValue = val;
          },
          get value() {
            return tracker.gainValue;
          }
        },
        connect: (target: { __name: string }) => {
          tracker.connections.push(['gain', target.__name]);
          return target;
        },
        disconnect: () => {
          tracker.disconnectedNodes.push('gain');
        }
      };
    }

    async resume() {
      tracker.resumedCount += 1;
      if (tracker.state === 'suspended') {
        tracker.state = 'running';
      }
    }

    async close() {
      tracker.closedCount += 1;
      tracker.state = 'closed';
    }
  }

  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    writable: true,
    value: MockAudioContext
  });
  return tracker;
}

afterEach(() => {
  vi.restoreAllMocks();
  // @ts-expect-error clean mock
  delete window.AudioContext;
});

describe('collectors/audio (realtime fireyejs chain)', () => {
  it('wires exact Oscillator(sawtooth)->Analyser->ScriptProcessor->Gain(0)->destination chain and keeps stream alive by default', async () => {
    const graph = installMockAudioContext('running');
    const updates: string[] = [];
    const controller = createRealtimeAudioCollector({}, (res) => {
      updates.push(res.status);
    });

    const startPromise = controller.start();

    // Verify exact fireyejs node topology
    expect(graph.oscType).toBe('sawtooth');
    expect(graph.oscFreq).toBe(10000);
    expect(graph.oscStarted).toBe(true);
    expect(graph.gainValue).toBe(0);
    expect(graph.bufferSize).toBe(4096);
    expect(graph.connections).toEqual([
      ['oscillator', 'analyser'],
      ['analyser', 'scriptProcessor'],
      ['scriptProcessor', 'gain'],
      ['gain', 'destination']
    ]);

    // Simulate non-zero sawtooth audio buffer from onaudioprocess
    const samples = new Float32Array(4096);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = ((i % 64) / 32) - 1;
    }
    graph.triggerProcess(samples);

    const result = await startPromise;
    expect(result.status).toBe('ok');
    expect(result.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(result.value?.sampleRate).toBe(48000);
    expect(result.value?.sampleSum).toBeGreaterThan(0);
    expect(result.value?.waveformPreview).toHaveLength(128);
    expect(result.value?.streamKeptAlive).toBe(true);

    // Crucial fireyejs fidelity: AudioContext is NOT closed automatically
    expect(graph.closedCount).toBe(0);
    expect(graph.oscStopped).toBe(false);
    expect(graph.state).toBe('running');

    // Explicit release disconnects graph and closes AudioContext
    await controller.release();
    expect(graph.closedCount).toBe(1);
    expect(graph.oscStopped).toBe(true);
    expect(graph.disconnectedNodes).toEqual(
      expect.arrayContaining(['oscillator', 'analyser', 'scriptProcessor', 'gain'])
    );
    expect(controller.getResult().value?.state).toBe('closed');
    expect(controller.getResult().value?.streamKeptAlive).toBe(false);
    expect(updates).toContain('ok');
  });

  it('reports waiting-gesture when AudioContext starts suspended and resumes on pointerdown', async () => {
    const graph = installMockAudioContext('suspended');
    // Keep suspended during initial auto-resume attempt to simulate autoplay block
    const origProtoResume = (window.AudioContext as unknown as { prototype: { resume: () => Promise<void> } }).prototype.resume;
    let blockFirst = true;
    (window.AudioContext as unknown as { prototype: { resume: () => Promise<void> } }).prototype.resume = async function () {
      if (blockFirst) {
        blockFirst = false;
        return;
      }
      return origProtoResume.call(this);
    };

    const statuses: string[] = [];
    const controller = createRealtimeAudioCollector({ autoResumeOnGesture: true }, (res) => {
      statuses.push(res.status);
    });

    const initial = await controller.start();
    expect(initial.status).toBe('waiting-gesture');
    expect(initial.value?.state).toBe('suspended');

    // User gesture triggers resume
    window.dispatchEvent(new Event('pointerdown'));
    await Promise.resolve();
    expect(graph.state).toBe('running');

    const samples = new Float32Array(4096).fill(0.25);
    graph.triggerProcess(samples);

    expect(controller.getResult().status).toBe('ok');
    expect(statuses).toContain('ok');
    await controller.release();
  });

  it('returns unsupported when AudioContext is unavailable', async () => {
    const controller = createRealtimeAudioCollector();
    const res = await controller.start();
    expect(res.status).toBe('unsupported');
    expect(res.value).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests to verify failure**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/collector-runner.test.ts tests/audio-collector.test.ts`
Expected: FAIL (missing modules).

- [ ] **Step 3: Implement `src/sdk/core/collector.ts` and `src/sdk/collectors/audio.ts`**

Write `src/sdk/core/collector.ts`:
```ts
import { hash64 } from '../crypto/hash';
import type { CollectorId, CollectorResult, CollectorStatus } from '../types';

export interface CollectorExecutionOutput<T> {
  status: CollectorStatus;
  value: T | null;
  hashInput?: string;
  error?: string;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => stableStringify(v)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

export async function runCollector<T>(
  id: CollectorId,
  fn: () => Promise<CollectorExecutionOutput<T>> | CollectorExecutionOutput<T>,
  timeoutMs = 1500
): Promise<CollectorResult<T>> {
  const started = nowMs();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const execPromise = Promise.resolve().then(() => fn());
    const timeoutPromise = new Promise<CollectorExecutionOutput<T>>((resolve) => {
      timer = setTimeout(() => {
        resolve({
          status: 'timeout',
          value: null,
          error: `Collector "${id}" timed out after ${timeoutMs}ms`
        });
      }, timeoutMs);
    });

    const output = await Promise.race([execPromise, timeoutPromise]);
    const durationMs = Math.round((nowMs() - started) * 100) / 100;
    const hash =
      output.status === 'ok' && output.value !== null
        ? hash64(output.hashInput ?? stableStringify(output.value))
        : '';

    return {
      id,
      status: output.status,
      hash,
      value: output.value,
      durationMs,
      ...(output.error ? { error: output.error } : {})
    };
  } catch (err) {
    const durationMs = Math.round((nowMs() - started) * 100) / 100;
    return {
      id,
      status: 'error',
      hash: '',
      value: null,
      durationMs,
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
```

Write `src/sdk/collectors/audio.ts`:
```ts
import { hash64 } from '../crypto/hash';
import type {
  AudioCollectorOptions,
  AudioCollectorValue,
  CollectorResult
} from '../types';

export interface AudioCollectorController {
  start(): Promise<CollectorResult<AudioCollectorValue>>;
  resume(): Promise<AudioContextState | 'unsupported'>;
  release(): Promise<void>;
  getResult(): CollectorResult<AudioCollectorValue>;
}

type AudioContextConstructor = new () => AudioContext;

function getAudioContextCtor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function createRealtimeAudioCollector(
  options: AudioCollectorOptions = {},
  onUpdate?: (result: CollectorResult<AudioCollectorValue>) => void
): AudioCollectorController {
  const frequency = options.frequency ?? 10000;
  const bufferSize = options.bufferSize ?? 4096;
  const fftSize = options.fftSize ?? 2048;
  const autoResumeOnGesture = options.autoResumeOnGesture ?? true;
  const keepStreamAlive = options.keepStreamAlive ?? true;

  let ctx: AudioContext | null = null;
  let oscillator: OscillatorNode | null = null;
  let analyser: AnalyserNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let gainNode: GainNode | null = null;
  let captured = false;
  let frameAttempts = 0;
  let released = false;
  let gestureBound = false;
  let startedAt = nowMs();

  let currentResult: CollectorResult<AudioCollectorValue> = {
    id: 'audio',
    status: 'pending',
    hash: '',
    value: null,
    durationMs: 0
  };

  let pendingResolve: ((res: CollectorResult<AudioCollectorValue>) => void) | null = null;

  const emit = (next: CollectorResult<AudioCollectorValue>) => {
    currentResult = next;
    onUpdate?.(next);
  };

  const buildMetadata = (overrides: Partial<AudioCollectorValue> = {}): AudioCollectorValue => {
    const ext = ctx as (AudioContext & { baseLatency?: number; outputLatency?: number }) | null;
    return {
      state: ctx ? ctx.state : 'unsupported',
      sampleRate: ctx ? ctx.sampleRate : null,
      baseLatency: ext && typeof ext.baseLatency === 'number' ? ext.baseLatency : null,
      outputLatency: ext && typeof ext.outputLatency === 'number' ? ext.outputLatency : null,
      maxChannelCount: ctx?.destination?.maxChannelCount ?? null,
      frequency,
      bufferSize,
      fftSize,
      sampleSum: currentResult.value?.sampleSum ?? null,
      rms: currentResult.value?.rms ?? null,
      sliceHash: currentResult.value?.sliceHash ?? '',
      analyserHash: currentResult.value?.analyserHash ?? '',
      waveformPreview: currentResult.value?.waveformPreview ?? [],
      framesCaptured: currentResult.value?.framesCaptured ?? 0,
      streamKeptAlive: currentResult.value?.streamKeptAlive ?? false,
      ...overrides
    };
  };

  const gestureEvents: ReadonlyArray<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];

  const unbindGestureResume = () => {
    if (!gestureBound || typeof window === 'undefined') return;
    gestureBound = false;
    for (const ev of gestureEvents) {
      window.removeEventListener(ev, handleGestureResume);
    }
  };

  const handleGestureResume = () => {
    unbindGestureResume();
    void resume();
  };

  const bindGestureResume = () => {
    if (!autoResumeOnGesture || gestureBound || typeof window === 'undefined') return;
    gestureBound = true;
    for (const ev of gestureEvents) {
      window.addEventListener(ev, handleGestureResume, { passive: true });
    }
  };

  const finishCapture = (channelData: Float32Array) => {
    captured = true;
    unbindGestureResume();

    let absSum = 0;
    let sqSum = 0;
    for (let i = 0; i < channelData.length; i++) {
      const s = channelData[i];
      absSum += Math.abs(s);
      sqSum += s * s;
    }
    const sampleSum = Number(absSum.toFixed(8));
    const rms = Number(Math.sqrt(sqSum / Math.max(1, channelData.length)).toFixed(8));

    // Fixed-precision sample slice fingerprint
    const sliceParts: string[] = [];
    const slice1End = Math.min(256, channelData.length);
    for (let i = 0; i < slice1End; i++) {
      sliceParts.push(channelData[i].toFixed(6));
    }
    if (channelData.length > 2304) {
      for (let i = 2048; i < 2304; i++) {
        sliceParts.push(channelData[i].toFixed(6));
      }
    }
    const sliceHash = hash64(sliceParts.join(','));

    // AnalyserNode frequency snapshot
    let analyserHash = '';
    if (analyser && typeof analyser.getFloatFrequencyData === 'function') {
      const freqBins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(freqBins);
      const binSample: string[] = [];
      const step = Math.max(1, Math.floor(freqBins.length / 64));
      for (let i = 0; i < freqBins.length; i += step) {
        const val = Number.isFinite(freqBins[i]) ? freqBins[i].toFixed(3) : '-inf';
        binSample.push(val);
      }
      analyserHash = hash64(binSample.join(','));
    }

    // 128-point downsampled waveform preview for oscilloscope visualization
    const previewLen = 128;
    const waveformPreview: number[] = [];
    const stride = Math.max(1, Math.floor(channelData.length / previewLen));
    for (let i = 0; i < previewLen; i++) {
      const idx = Math.min(channelData.length - 1, i * stride);
      waveformPreview.push(Number(channelData[idx].toFixed(5)));
    }

    const value = buildMetadata({
      state: ctx ? ctx.state : 'running',
      sampleSum,
      rms,
      sliceHash,
      analyserHash,
      waveformPreview,
      framesCaptured: frameAttempts,
      streamKeptAlive: keepStreamAlive
    });

    const hashSeed = [
      value.sampleRate,
      value.maxChannelCount,
      value.baseLatency,
      value.sampleSum,
      value.rms,
      value.sliceHash,
      value.analyserHash
    ].join('|');

    const nextResult: CollectorResult<AudioCollectorValue> = {
      id: 'audio',
      status: 'ok',
      hash: hash64(hashSeed),
      value,
      durationMs: Math.round((nowMs() - startedAt) * 100) / 100
    };

    emit(nextResult);
    if (pendingResolve) {
      const resolve = pendingResolve;
      pendingResolve = null;
      resolve(nextResult);
    }

    if (!keepStreamAlive) {
      void release();
    }
  };

  const start = async (): Promise<CollectorResult<AudioCollectorValue>> => {
    startedAt = nowMs();
    released = false;
    captured = false;
    frameAttempts = 0;

    const AudioContextCtor = getAudioContextCtor();
    if (!AudioContextCtor) {
      const unsupported: CollectorResult<AudioCollectorValue> = {
        id: 'audio',
        status: 'unsupported',
        hash: '',
        value: null,
        durationMs: Math.round((nowMs() - startedAt) * 100) / 100,
        error: 'AudioContext API unavailable'
      };
      emit(unsupported);
      return unsupported;
    }

    try {
      ctx = new AudioContextCtor();
      oscillator = ctx.createOscillator();
      oscillator.type = 'sawtooth';
      if (typeof oscillator.frequency.setValueAtTime === 'function') {
        oscillator.frequency.setValueAtTime(frequency, ctx.currentTime);
      } else {
        oscillator.frequency.value = frequency;
      }

      analyser = ctx.createAnalyser();
      analyser.fftSize = fftSize;

      if (typeof ctx.createScriptProcessor !== 'function') {
        throw new Error('ScriptProcessorNode unavailable on AudioContext');
      }
      processor = ctx.createScriptProcessor(bufferSize, 1, 1);

      gainNode = ctx.createGain();
      if (typeof gainNode.gain.setValueAtTime === 'function') {
        gainNode.gain.setValueAtTime(0, ctx.currentTime);
      } else {
        gainNode.gain.value = 0;
      }

      // Exact fireyejs realtime graph:
      // OscillatorNode(sawtooth) -> AnalyserNode -> ScriptProcessorNode -> GainNode(0) -> destination
      oscillator.connect(analyser);
      analyser.connect(processor);
      processor.connect(gainNode);
      gainNode.connect(ctx.destination);

      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (captured || released) return;
        frameAttempts += 1;
        const input = event.inputBuffer.getChannelData(0);
        let hasSignal = false;
        for (let i = 0; i < input.length; i++) {
          if (Math.abs(input[i]) > 1e-7) {
            hasSignal = true;
            break;
          }
        }
        if (hasSignal || frameAttempts >= 10) {
          finishCapture(input);
        }
      };

      oscillator.start(0);

      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        try {
          await ctx.resume();
        } catch {
          // Blocked by autoplay policy until user gesture
        }
      }

      if (ctx.state === 'suspended') {
        bindGestureResume();
        const waiting: CollectorResult<AudioCollectorValue> = {
          id: 'audio',
          status: 'waiting-gesture',
          hash: '',
          value: buildMetadata({ state: 'suspended', streamKeptAlive: false }),
          durationMs: Math.round((nowMs() - startedAt) * 100) / 100
        };
        emit(waiting);
        return waiting;
      }

      if (captured) {
        return currentResult;
      }

      // Wait briefly for first onaudioprocess frame while leaving graph alive
      return await new Promise<CollectorResult<AudioCollectorValue>>((resolve) => {
        pendingResolve = resolve;
        setTimeout(() => {
          if (pendingResolve) {
            const done = pendingResolve;
            pendingResolve = null;
            if (!captured) {
              const runningPending: CollectorResult<AudioCollectorValue> = {
                id: 'audio',
                status: 'waiting-gesture',
                hash: '',
                value: buildMetadata({ state: ctx?.state ?? 'running', streamKeptAlive: keepStreamAlive }),
                durationMs: Math.round((nowMs() - startedAt) * 100) / 100
              };
              emit(runningPending);
              done(runningPending);
            } else {
              done(currentResult);
            }
          }
        }, 1200);
      });
    } catch (err) {
      const failed: CollectorResult<AudioCollectorValue> = {
        id: 'audio',
        status: 'error',
        hash: '',
        value: null,
        durationMs: Math.round((nowMs() - startedAt) * 100) / 100,
        error: err instanceof Error ? err.message : String(err)
      };
      emit(failed);
      return failed;
    }
  };

  const resume = async (): Promise<AudioContextState | 'unsupported'> => {
    if (!ctx) return 'unsupported';
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        await ctx.resume();
      } catch {
        // Ignore resume rejection
      }
    }
    if (currentResult.value && currentResult.value.state !== ctx.state) {
      emit({
        ...currentResult,
        value: buildMetadata({ state: ctx.state, streamKeptAlive: keepStreamAlive && ctx.state === 'running' })
      });
    }
    return ctx.state;
  };

  const release = async (): Promise<void> => {
    released = true;
    unbindGestureResume();

    if (processor) {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {
        // Ignore disconnect error
      }
      processor = null;
    }
    if (oscillator) {
      try {
        oscillator.stop();
      } catch {
        // Ignore if already stopped
      }
      try {
        oscillator.disconnect();
      } catch {
        // Ignore disconnect error
      }
      oscillator = null;
    }
    if (analyser) {
      try {
        analyser.disconnect();
      } catch {
        // Ignore disconnect error
      }
      analyser = null;
    }
    if (gainNode) {
      try {
        gainNode.disconnect();
      } catch {
        // Ignore disconnect error
      }
      gainNode = null;
    }
    if (ctx) {
      if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
        try {
          await ctx.close();
        } catch {
          // Ignore close error
        }
      }
      emit({
        ...currentResult,
        value: buildMetadata({ state: 'closed', streamKeptAlive: false })
      });
      ctx = null;
    }
  };

  return {
    start,
    resume,
    release,
    getResult: () => currentResult
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/collector-runner.test.ts tests/audio-collector.test.ts`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add src/sdk/core/collector.ts src/sdk/collectors/audio.ts tests/collector-runner.test.ts tests/audio-collector.test.ts
git commit -m "feat: add collector runner and realtime fireyejs Web Audio collector"
```

---

### Task 3: Synchronous Browser Fingerprint Collectors (`navigator`, `screen`, `canvas`, `webgl`, `fonts`, `plugins`, `mediaCodecs`)

**Files:**
- Create: `src/sdk/collectors/navigator.ts`
- Create: `src/sdk/collectors/screen.ts`
- Create: `src/sdk/collectors/canvas.ts`
- Create: `src/sdk/collectors/webgl.ts`
- Create: `src/sdk/collectors/fonts.ts`
- Create: `src/sdk/collectors/plugins.ts`
- Create: `src/sdk/collectors/mediaCodecs.ts`
- Test: `tests/collectors-sync.test.ts`

**Interfaces:**
- Consumes: `src/sdk/core/collector.ts` (`CollectorExecutionOutput`), `src/sdk/crypto/hash.ts` (`hash64`)
- Produces:
  - `collectNavigator(): CollectorExecutionOutput<NavigatorFingerprint>`
  - `collectScreen(): CollectorExecutionOutput<ScreenFingerprint>`
  - `collectCanvas(): CollectorExecutionOutput<CanvasFingerprint>`
  - `collectWebGL(): CollectorExecutionOutput<WebGLFingerprint>`
  - `collectFonts(): CollectorExecutionOutput<FontsFingerprint>`
  - `collectPlugins(): CollectorExecutionOutput<PluginsFingerprint>`
  - `collectMediaCodecs(): CollectorExecutionOutput<MediaCodecsFingerprint>`

- [ ] **Step 1: Write failing test `tests/collectors-sync.test.ts`**

```ts
import { describe, expect, it, vi } from 'vitest';
import { runCollector } from '../src/sdk/core/collector';
import { collectNavigator } from '../src/sdk/collectors/navigator';
import { collectScreen } from '../src/sdk/collectors/screen';
import { collectCanvas } from '../src/sdk/collectors/canvas';
import { collectWebGL } from '../src/sdk/collectors/webgl';
import { collectFonts } from '../src/sdk/collectors/fonts';
import { collectPlugins } from '../src/sdk/collectors/plugins';
import { collectMediaCodecs } from '../src/sdk/collectors/mediaCodecs';

describe('synchronous collectors', () => {
  it('collects navigator and screen fingerprints with deterministic hashes', async () => {
    const nav1 = await runCollector('navigator', collectNavigator);
    const nav2 = await runCollector('navigator', collectNavigator);
    expect(nav1.status).toBe('ok');
    expect(nav1.hash).toBe(nav2.hash);
    expect(nav1.value?.userAgent).toBe(navigator.userAgent);

    const scr = await runCollector('screen', collectScreen);
    expect(scr.status).toBe('ok');
    expect(scr.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(typeof scr.value?.devicePixelRatio).toBe('number');
  });

  it('collects canvas fingerprint when 2d context exists and degrades cleanly otherwise', async () => {
    const mockCtx = {
      textBaseline: '',
      font: '',
      fillStyle: '',
      strokeStyle: '',
      globalCompositeOperation: '',
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      bezierCurveTo: vi.fn(),
      moveTo: vi.fn(),
      fillText: vi.fn(),
      rect: vi.fn(),
      isPointInPath: () => false
    };

    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D);
    const urlSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,MOCKDATA');

    const okRes = await runCollector('canvas', collectCanvas);
    expect(okRes.status).toBe('ok');
    expect(okRes.value?.winding).toBe(true);
    expect(okRes.value?.dataUrl).toBe('data:image/png;base64,MOCKDATA');
    expect(okRes.hash).toMatch(/^[0-9a-f]{16}$/);

    spy.mockReturnValue(null);
    const unsupported = await runCollector('canvas', collectCanvas);
    expect(unsupported.status).toBe('unsupported');

    spy.mockRestore();
    urlSpy.mockRestore();
  });

  it('collects webgl fingerprint with mocked gl context and degrades when unavailable', async () => {
    const mockGl = {
      VENDOR: 0x1f00,
      RENDERER: 0x1f01,
      VERSION: 0x1f02,
      SHADING_LANGUAGE_VERSION: 0x8b8c,
      MAX_TEXTURE_SIZE: 0x0d33,
      MAX_VERTEX_ATTRIBS: 0x8869,
      MAX_VIEWPORT_DIMS: 0x0d3a,
      FRAGMENT_SHADER: 0x8b30,
      HIGH_FLOAT: 0x8df2,
      getExtension: (name: string) =>
        name === 'WEBGL_debug_renderer_info'
          ? { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 }
          : null,
      getParameter: (param: number) => {
        if (param === 0x9245) return 'Apple';
        if (param === 0x9246) return 'Apple M3 GPU';
        if (param === 0x1f00) return 'WebKit';
        if (param === 0x1f01) return 'WebKit WebGL';
        if (param === 0x0d33) return 16384;
        if (param === 0x8869) return 16;
        if (param === 0x0d3a) return new Int32Array([16384, 16384]);
        return 'WebGL 1.0';
      },
      getSupportedExtensions: () => ['WEBGL_debug_renderer_info', 'OES_texture_float'],
      getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 })
    };

    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockGl as unknown as WebGLRenderingContext);
    const res = await runCollector('webgl', collectWebGL);
    expect(res.status).toBe('ok');
    expect(res.value?.unmaskedVendor).toBe('Apple');
    expect(res.value?.unmaskedRenderer).toBe('Apple M3 GPU');
    expect(res.value?.extensionCount).toBe(2);

    spy.mockReturnValue(null);
    const fallback = await runCollector('webgl', collectWebGL);
    expect(fallback.status).toBe('unsupported');
    spy.mockRestore();
  });

  it('collects fonts, plugins, and media codecs without throwing in jsdom', async () => {
    const fonts = await runCollector('fonts', collectFonts);
    expect(fonts.status).toBe('ok');
    expect(Array.isArray(fonts.value?.detected)).toBe(true);
    expect(fonts.value?.testedCount).toBeGreaterThan(20);

    const plugins = await runCollector('plugins', collectPlugins);
    expect(plugins.status).toBe('ok');
    expect(Array.isArray(plugins.value?.plugins)).toBe(true);

    const codecs = await runCollector('mediaCodecs', collectMediaCodecs);
    expect(codecs.status).toBe('ok');
    expect(Object.keys(codecs.value?.video ?? {}).length).toBeGreaterThan(0);
    expect(Object.keys(codecs.value?.audio ?? {}).length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/collectors-sync.test.ts`
Expected: FAIL (missing collector files).

- [ ] **Step 3: Implement the 7 synchronous collectors**

Write `src/sdk/collectors/navigator.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';

export interface NavigatorFingerprint {
  userAgent: string;
  platform: string;
  vendor: string;
  language: string;
  languages: string[];
  hardwareConcurrency: number | null;
  deviceMemory: number | null;
  maxTouchPoints: number;
  cookieEnabled: boolean;
  doNotTrack: string | null;
  timezone: string;
  timezoneOffset: number;
  uaBrands: string[];
  uaPlatform: string | null;
  uaMobile: boolean | null;
}

interface NavigatorWithExtras extends Navigator {
  deviceMemory?: number;
  userAgentData?: {
    brands?: Array<{ brand: string; version: string }>;
    mobile?: boolean;
    platform?: string;
  };
}

export function collectNavigator(): CollectorExecutionOutput<NavigatorFingerprint> {
  if (typeof navigator === 'undefined') {
    return { status: 'unsupported', value: null, error: 'navigator unavailable' };
  }

  const nav = navigator as NavigatorWithExtras;
  let timezone = 'unknown';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown';
  } catch {
    timezone = 'unknown';
  }

  const uad = nav.userAgentData;
  const value: NavigatorFingerprint = {
    userAgent: nav.userAgent || '',
    platform: nav.platform || '',
    vendor: nav.vendor || '',
    language: nav.language || '',
    languages: Array.isArray(nav.languages) ? [...nav.languages] : [],
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    maxTouchPoints: typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0,
    cookieEnabled: Boolean(nav.cookieEnabled),
    doNotTrack: nav.doNotTrack ?? null,
    timezone,
    timezoneOffset: new Date().getTimezoneOffset(),
    uaBrands: uad?.brands ? uad.brands.map((b) => `${b.brand}/${b.version}`) : [],
    uaPlatform: uad?.platform ?? null,
    uaMobile: typeof uad?.mobile === 'boolean' ? uad.mobile : null
  };

  return { status: 'ok', value };
}
```

Write `src/sdk/collectors/screen.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';

export interface ScreenFingerprint {
  width: number;
  height: number;
  availWidth: number;
  availHeight: number;
  colorDepth: number;
  pixelDepth: number;
  devicePixelRatio: number;
  orientation: string;
  prefersDark: boolean | null;
  pointerCoarse: boolean | null;
  hoverCapable: boolean | null;
}

function queryMatch(query: string): boolean | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  try {
    return window.matchMedia(query).matches;
  } catch {
    return null;
  }
}

export function collectScreen(): CollectorExecutionOutput<ScreenFingerprint> {
  if (typeof window === 'undefined' || typeof screen === 'undefined') {
    return { status: 'unsupported', value: null, error: 'screen unavailable' };
  }

  const value: ScreenFingerprint = {
    width: screen.width ?? 0,
    height: screen.height ?? 0,
    availWidth: screen.availWidth ?? 0,
    availHeight: screen.availHeight ?? 0,
    colorDepth: screen.colorDepth ?? 0,
    pixelDepth: screen.pixelDepth ?? 0,
    devicePixelRatio: typeof window.devicePixelRatio === 'number' ? window.devicePixelRatio : 1,
    orientation: screen.orientation?.type ?? 'unknown',
    prefersDark: queryMatch('(prefers-color-scheme: dark)'),
    pointerCoarse: queryMatch('(pointer: coarse)'),
    hoverCapable: queryMatch('(hover: hover)')
  };

  return { status: 'ok', value };
}
```

Write `src/sdk/collectors/canvas.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';
import { hash64 } from '../crypto/hash';

export interface CanvasFingerprint {
  winding: boolean;
  dataUrlHash: string;
  dataUrlLength: number;
  dataUrl: string;
}

export function collectCanvas(): CollectorExecutionOutput<CanvasFingerprint> {
  if (typeof document === 'undefined') {
    return { status: 'unsupported', value: null, error: 'document unavailable' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 300;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { status: 'unsupported', value: null, error: '2D canvas context unavailable' };
  }

  // Winding rule check
  let winding = false;
  try {
    ctx.rect(0, 0, 10, 10);
    ctx.rect(2, 2, 6, 6);
    winding = !ctx.isPointInPath(5, 5, 'evenodd');
  } catch {
    winding = false;
  }

  // Gradient background + overlapping translucent shapes + multi-script text
  const grad = ctx.createLinearGradient(0, 0, 300, 80);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(0.5, '#1d4ed8');
  grad.addColorStop(1, '#10b981');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 300, 80);

  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = 'rgba(244, 63, 94, 0.65)';
  ctx.beginPath();
  ctx.arc(64, 42, 26, 0, Math.PI * 2, true);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(250, 204, 21, 0.72)';
  ctx.beginPath();
  ctx.arc(92, 42, 26, 0, Math.PI * 2, true);
  ctx.closePath();
  ctx.fill();

  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = '#38bdf8';
  ctx.beginPath();
  ctx.moveTo(12, 68);
  ctx.bezierCurveTo(90, 8, 190, 76, 288, 18);
  ctx.stroke();

  ctx.textBaseline = 'alphabetic';
  ctx.font = '14px "Arial", sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('XXF-FP 0123456789 汉字指纹 🔊', 12, 34);
  ctx.font = '13px "Times New Roman", serif';
  ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
  ctx.fillText('Cwm fjordbank glyphs vext quiz!', 14, 58);

  const dataUrl = canvas.toDataURL('image/png');
  const dataUrlHash = hash64(dataUrl);

  return {
    status: 'ok',
    hashInput: `${winding}|${dataUrlHash}`,
    value: {
      winding,
      dataUrlHash,
      dataUrlLength: dataUrl.length,
      dataUrl
    }
  };
}
```

Write `src/sdk/collectors/webgl.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';
import { hash64 } from '../crypto/hash';

export interface WebGLFingerprint {
  vendor: string;
  renderer: string;
  unmaskedVendor: string | null;
  unmaskedRenderer: string | null;
  version: string;
  shadingLanguageVersion: string;
  maxTextureSize: number | null;
  maxVertexAttribs: number | null;
  maxViewportDims: number[];
  extensionCount: number;
  extensionsHash: string;
  fragmentHighFloatPrecision: string;
  renderHash: string;
}

function tryRenderHash(gl: WebGLRenderingContext): string {
  if (
    typeof gl.createShader !== 'function' ||
    typeof gl.createProgram !== 'function' ||
    typeof gl.readPixels !== 'function'
  ) {
    return 'no-shader-api';
  }
  try {
    const vsSource = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}';
    const fsSource = 'precision mediump float;void main(){gl_FragColor=vec4(0.23,0.67,0.89,1.0);}';
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) return 'no-program';

    gl.shaderSource(vs, vsSource);
    gl.compileShader(vs);
    gl.shaderSource(fs, fsSource);
    gl.compileShader(fs);
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.8, -0.7, 0.8, -0.5, 0.1, 0.85]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.clearColor(0.05, 0.08, 0.12, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const pixels = new Uint8Array(64 * 64 * 4);
    gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let sample = '';
    for (let i = 0; i < pixels.length; i += 64) {
      sample += pixels[i].toString(16);
    }
    return hash64(sample);
  } catch {
    return 'render-error';
  }
}

export function collectWebGL(): CollectorExecutionOutput<WebGLFingerprint> {
  if (typeof document === 'undefined') {
    return { status: 'unsupported', value: null, error: 'document unavailable' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const gl = (canvas.getContext('webgl') ||
    canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
  if (!gl) {
    return { status: 'unsupported', value: null, error: 'WebGL context unavailable' };
  }

  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
  const unmaskedVendor = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) ?? '') : null;
  const unmaskedRenderer = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? '') : null;

  const extensions = (gl.getSupportedExtensions() ?? []).slice().sort();
  const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as ArrayLike<number> | null;
  const precision =
    typeof gl.getShaderPrecisionFormat === 'function'
      ? gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)
      : null;

  const value: WebGLFingerprint = {
    vendor: String(gl.getParameter(gl.VENDOR) ?? ''),
    renderer: String(gl.getParameter(gl.RENDERER) ?? ''),
    unmaskedVendor,
    unmaskedRenderer,
    version: String(gl.getParameter(gl.VERSION) ?? ''),
    shadingLanguageVersion: String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION) ?? ''),
    maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? 0) || null,
    maxVertexAttribs: Number(gl.getParameter(gl.MAX_VERTEX_ATTRIBS) ?? 0) || null,
    maxViewportDims: dims ? [Number(dims[0] ?? 0), Number(dims[1] ?? 0)] : [],
    extensionCount: extensions.length,
    extensionsHash: hash64(extensions.join(',')),
    fragmentHighFloatPrecision: precision
      ? `${precision.rangeMin}/${precision.rangeMax}/${precision.precision}`
      : 'unknown',
    renderHash: tryRenderHash(gl)
  };

  return { status: 'ok', value };
}
```

Write `src/sdk/collectors/fonts.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';

export interface FontsFingerprint {
  detected: string[];
  detectedCount: number;
  testedCount: number;
}

const BASE_FONTS = ['monospace', 'sans-serif', 'serif'] as const;

const CANDIDATE_FONTS = [
  'Arial',
  'Arial Black',
  'Avenir',
  'Calibri',
  'Cambria',
  'Comic Sans MS',
  'Consolas',
  'Courier New',
  'Georgia',
  'Helvetica',
  'Helvetica Neue',
  'Impact',
  'Lucida Console',
  'Menlo',
  'Monaco',
  'Optima',
  'Palatino',
  'Segoe UI',
  'SF Pro Display',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
  'PingFang SC',
  'Hiragino Sans GB',
  'Heiti SC',
  'STSong',
  'Microsoft YaHei',
  'SimSun',
  'SimHei',
  'Noto Sans CJK SC',
  'Ubuntu',
  'DejaVu Sans',
  'Liberation Mono'
];

export function collectFonts(): CollectorExecutionOutput<FontsFingerprint> {
  if (typeof document === 'undefined' || !document.body) {
    return {
      status: 'ok',
      value: { detected: [], detectedCount: 0, testedCount: CANDIDATE_FONTS.length }
    };
  }

  const container = document.createElement('div');
  container.style.cssText =
    'position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;font-size:72px;line-height:normal;white-space:nowrap;';

  const sampleText = 'mmmmmmmmmmlli中文测试123';
  const baseSpans = BASE_FONTS.map((base) => {
    const span = document.createElement('span');
    span.style.fontFamily = base;
    span.textContent = sampleText;
    container.appendChild(span);
    return span;
  });

  const probeSpans: Array<{ font: string; spans: HTMLSpanElement[] }> = CANDIDATE_FONTS.map((font) => {
    const spans = BASE_FONTS.map((base) => {
      const span = document.createElement('span');
      span.style.fontFamily = `"${font}",${base}`;
      span.textContent = sampleText;
      container.appendChild(span);
      return span;
    });
    return { font, spans };
  });

  document.body.appendChild(container);
  try {
    const baseMetrics = baseSpans.map((s) => ({ w: s.offsetWidth, h: s.offsetHeight }));
    const detected: string[] = [];

    for (const entry of probeSpans) {
      let matched = false;
      for (let i = 0; i < BASE_FONTS.length; i++) {
        const s = entry.spans[i];
        if (s.offsetWidth !== baseMetrics[i].w || s.offsetHeight !== baseMetrics[i].h) {
          matched = true;
          break;
        }
      }
      if (matched) detected.push(entry.font);
    }

    return {
      status: 'ok',
      value: {
        detected,
        detectedCount: detected.length,
        testedCount: CANDIDATE_FONTS.length
      }
    };
  } finally {
    container.remove();
  }
}
```

Write `src/sdk/collectors/plugins.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';

export interface PluginsFingerprint {
  pdfViewerEnabled: boolean | null;
  pluginCount: number;
  plugins: string[];
  mimeTypeCount: number;
  mimeTypes: string[];
}

export function collectPlugins(): CollectorExecutionOutput<PluginsFingerprint> {
  if (typeof navigator === 'undefined') {
    return { status: 'unsupported', value: null, error: 'navigator unavailable' };
  }

  const plugins: string[] = [];
  if (navigator.plugins) {
    for (let i = 0; i < navigator.plugins.length; i++) {
      const p = navigator.plugins[i];
      if (p) plugins.push(`${p.name}::${p.filename}`);
    }
  }

  const mimeTypes: string[] = [];
  if (navigator.mimeTypes) {
    for (let i = 0; i < navigator.mimeTypes.length; i++) {
      const m = navigator.mimeTypes[i];
      if (m) mimeTypes.push(m.type);
    }
  }

  const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
  return {
    status: 'ok',
    value: {
      pdfViewerEnabled: typeof nav.pdfViewerEnabled === 'boolean' ? nav.pdfViewerEnabled : null,
      pluginCount: plugins.length,
      plugins: plugins.sort(),
      mimeTypeCount: mimeTypes.length,
      mimeTypes: mimeTypes.sort()
    }
  };
}
```

Write `src/sdk/collectors/mediaCodecs.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';

export interface MediaCodecsFingerprint {
  video: Record<string, string>;
  audio: Record<string, string>;
  mediaSourceSupported: boolean;
  mediaSource: Record<string, boolean>;
}

const VIDEO_PROBES: Record<string, string> = {
  h264: 'video/mp4; codecs="avc1.42E01E"',
  hevc: 'video/mp4; codecs="hvc1.1.6.L93.B0"',
  vp8: 'video/webm; codecs="vp8"',
  vp9: 'video/webm; codecs="vp9"',
  av1: 'video/mp4; codecs="av01.0.04M.08"'
};

const AUDIO_PROBES: Record<string, string> = {
  aac: 'audio/mp4; codecs="mp4a.40.2"',
  mp3: 'audio/mpeg',
  opus: 'audio/webm; codecs="opus"',
  vorbis: 'audio/ogg; codecs="vorbis"',
  flac: 'audio/flac',
  wav: 'audio/wav; codecs="1"'
};

export function collectMediaCodecs(): CollectorExecutionOutput<MediaCodecsFingerprint> {
  if (typeof document === 'undefined') {
    return { status: 'unsupported', value: null, error: 'document unavailable' };
  }

  const videoEl = document.createElement('video');
  const audioEl = document.createElement('audio');

  const video: Record<string, string> = {};
  for (const [label, mime] of Object.entries(VIDEO_PROBES)) {
    video[label] = typeof videoEl.canPlayType === 'function' ? videoEl.canPlayType(mime) : '';
  }

  const audio: Record<string, string> = {};
  for (const [label, mime] of Object.entries(AUDIO_PROBES)) {
    audio[label] = typeof audioEl.canPlayType === 'function' ? audioEl.canPlayType(mime) : '';
  }

  const ms = typeof window !== 'undefined' ? window.MediaSource : undefined;
  const mediaSourceSupported = Boolean(ms && typeof ms.isTypeSupported === 'function');
  const mediaSource: Record<string, boolean> = {};
  if (mediaSourceSupported && ms) {
    for (const [label, mime] of Object.entries(VIDEO_PROBES)) {
      mediaSource[`video_${label}`] = ms.isTypeSupported(mime);
    }
    for (const [label, mime] of Object.entries(AUDIO_PROBES)) {
      mediaSource[`audio_${label}`] = ms.isTypeSupported(mime);
    }
  }

  return {
    status: 'ok',
    value: {
      video,
      audio,
      mediaSourceSupported,
      mediaSource
    }
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/collectors-sync.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sdk/collectors/navigator.ts src/sdk/collectors/screen.ts src/sdk/collectors/canvas.ts src/sdk/collectors/webgl.ts src/sdk/collectors/fonts.ts src/sdk/collectors/plugins.ts src/sdk/collectors/mediaCodecs.ts tests/collectors-sync.test.ts
git commit -m "feat: implement 7 synchronous browser fingerprint collectors"
```

---

### Task 4: Async & Anti-Automation Collectors (`webrtc`, `mediaDevices`, `automation`) + Registry

**Files:**
- Create: `src/sdk/collectors/webrtc.ts`
- Create: `src/sdk/collectors/mediaDevices.ts`
- Create: `src/sdk/collectors/automation.ts`
- Create: `src/sdk/collectors/index.ts`
- Test: `tests/collectors-async.test.ts`

**Interfaces:**
- Consumes: `src/sdk/core/collector.ts` (`CollectorExecutionOutput`), `src/sdk/crypto/hash.ts` (`hash64`), all sync collectors from Task 3.
- Produces:
  - `collectWebRTC(iceServers?: RTCIceServer[]): Promise<CollectorExecutionOutput<WebRTCFingerprint>>`
  - `collectMediaDevices(): Promise<CollectorExecutionOutput<MediaDevicesFingerprint>>`
  - `collectAutomation(): CollectorExecutionOutput<AutomationFingerprint>` (exposes `riskMask: number` bitmask)
  - `src/sdk/collectors/index.ts`: exports all collector functions + `STABLE_UID_COLLECTORS`

- [ ] **Step 1: Write failing test `tests/collectors-async.test.ts`**

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCollector } from '../src/sdk/core/collector';
import { collectWebRTC } from '../src/sdk/collectors/webrtc';
import { collectMediaDevices } from '../src/sdk/collectors/mediaDevices';
import { collectAutomation } from '../src/sdk/collectors/automation';

afterEach(() => {
  vi.restoreAllMocks();
  // @ts-expect-error cleanup mock
  delete window.RTCPeerConnection;
  // @ts-expect-error cleanup mock
  delete (window as Record<string, unknown>).__playwright;
});

describe('async & automation collectors', () => {
  it('collects WebRTC SDP codecs & candidate types and always closes peer connection', async () => {
    let closed = false;
    class MockPeerConnection {
      onicecandidate: ((e: { candidate: { candidate: string; type?: string } | null }) => void) | null = null;
      createDataChannel() {
        return {};
      }
      async createOffer() {
        return {
          type: 'offer' as RTCSdpType,
          sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=rtpmap:96 VP8/90000\r\n'
        };
      }
      async setLocalDescription() {
        queueMicrotask(() => {
          this.onicecandidate?.({
            candidate: { candidate: 'candidate:1 1 udp 2113937151 abc.local 54321 typ host', type: 'host' }
          });
          this.onicecandidate?.({ candidate: null });
        });
      }
      close() {
        closed = true;
      }
    }

    Object.defineProperty(window, 'RTCPeerConnection', {
      configurable: true,
      writable: true,
      value: MockPeerConnection
    });

    const res = await runCollector('webrtc', () => collectWebRTC([]));
    expect(res.status).toBe('ok');
    expect(res.value?.rtpCodecs).toContain('opus/48000/2');
    expect(res.value?.candidateTypes).toContain('host');
    expect(res.value?.hasMdns).toBe(true);
    expect(closed).toBe(true);
  });

  it('collects mediaDevices counts without requesting permissions', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: '', groupId: 'g1', label: '' },
          { kind: 'audiooutput', deviceId: '', groupId: 'g1', label: '' },
          { kind: 'videoinput', deviceId: '', groupId: 'g2', label: '' }
        ]
      }
    });

    const res = await runCollector('mediaDevices', collectMediaDevices);
    expect(res.status).toBe('ok');
    expect(res.value?.counts).toEqual({ audioinput: 1, audiooutput: 1, videoinput: 1 });
    expect(res.value?.total).toBe(3);
  });

  it('detects automation artifacts in riskMask', async () => {
    (window as unknown as Record<string, unknown>).__playwright = {};
    const res = await runCollector('automation', collectAutomation);
    expect(res.status).toBe('ok');
    expect(res.value?.flags.automationGlobals).toContain('__playwright');
    expect((res.value?.riskMask ?? 0) > 0).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/collectors-async.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `webrtc.ts`, `mediaDevices.ts`, `automation.ts`, and `collectors/index.ts`**

Write `src/sdk/collectors/webrtc.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';
import { hash64 } from '../crypto/hash';

export interface WebRTCFingerprint {
  supported: boolean;
  rtpCodecs: string[];
  candidateTypes: string[];
  hasMdns: boolean;
  sdpHash: string;
}

export async function collectWebRTC(
  iceServers: RTCIceServer[] = []
): Promise<CollectorExecutionOutput<WebRTCFingerprint>> {
  if (typeof window === 'undefined' || typeof window.RTCPeerConnection !== 'function') {
    return { status: 'unsupported', value: null, error: 'RTCPeerConnection unavailable' };
  }

  let pc: RTCPeerConnection | null = null;
  try {
    pc = new window.RTCPeerConnection({ iceServers });
    pc.createDataChannel('xxf-fp');

    const candidateTypes = new Set<string>();
    let hasMdns = false;

    const gatherDone = new Promise<void>((resolve) => {
      const fallbackTimer = setTimeout(resolve, 900);
      if (!pc) {
        clearTimeout(fallbackTimer);
        resolve();
        return;
      }
      pc.onicecandidate = (ev) => {
        if (!ev.candidate) {
          clearTimeout(fallbackTimer);
          resolve();
          return;
        }
        const raw = ev.candidate.candidate || '';
        if (raw.includes('.local')) hasMdns = true;
        const typeMatch = /\btyp\s+(\w+)/.exec(raw);
        if (typeMatch?.[1]) {
          candidateTypes.add(typeMatch[1]);
        } else if (ev.candidate.type) {
          candidateTypes.add(ev.candidate.type);
        }
      };
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await gatherDone;

    const sdp = offer.sdp || '';
    const codecSet = new Set<string>();
    for (const line of sdp.split(/\r?\n/)) {
      const m = /^a=rtpmap:\d+\s+([^\s]+)/.exec(line);
      if (m?.[1]) codecSet.add(m[1]);
    }
    const rtpCodecs = Array.from(codecSet).sort();
    const sortedTypes = Array.from(candidateTypes).sort();
    const sdpHash = hash64(rtpCodecs.join(',') + '|' + sortedTypes.join(','));

    return {
      status: 'ok',
      value: {
        supported: true,
        rtpCodecs,
        candidateTypes: sortedTypes,
        hasMdns,
        sdpHash
      }
    };
  } catch (err) {
    return {
      status: 'error',
      value: null,
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}
```

Write `src/sdk/collectors/mediaDevices.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';
import { hash64 } from '../crypto/hash';

export interface MediaDevicesFingerprint {
  counts: {
    audioinput: number;
    audiooutput: number;
    videoinput: number;
  };
  total: number;
  hasLabels: boolean;
  structureHash: string;
}

export async function collectMediaDevices(): Promise<CollectorExecutionOutput<MediaDevicesFingerprint>> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== 'function'
  ) {
    return { status: 'unsupported', value: null, error: 'navigator.mediaDevices.enumerateDevices unavailable' };
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const counts = { audioinput: 0, audiooutput: 0, videoinput: 0 };
    let hasLabels = false;
    const structure: string[] = [];

    for (const dev of devices) {
      if (dev.kind === 'audioinput' || dev.kind === 'audiooutput' || dev.kind === 'videoinput') {
        counts[dev.kind] += 1;
      }
      if (dev.label && dev.label.length > 0) hasLabels = true;
      structure.push(`${dev.kind}:${dev.groupId ? hash64(dev.groupId).slice(0, 6) : 'none'}`);
    }

    structure.sort();
    return {
      status: 'ok',
      value: {
        counts,
        total: devices.length,
        hasLabels,
        structureHash: hash64(structure.join('|'))
      }
    };
  } catch (err) {
    return {
      status: 'error',
      value: null,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
```

Write `src/sdk/collectors/automation.ts`:
```ts
import type { CollectorExecutionOutput } from '../core/collector';

export interface AutomationFingerprint {
  riskMask: number;
  flags: {
    webdriver: boolean;
    headlessUa: boolean;
    zeroOuterSize: boolean;
    automationGlobals: string[];
    nativeToStringTampered: boolean;
    coarsePerformanceClock: boolean;
  };
}

const KNOWN_AUTOMATION_GLOBALS = [
  '__playwright',
  '__pw_manual',
  '__puppeteer_evaluation_script__',
  '_phantom',
  'callPhantom',
  '__nightmare',
  '_Selenium_IDE_Recorder',
  'domAutomation',
  'domAutomationController'
];

export function collectAutomation(): CollectorExecutionOutput<AutomationFingerprint> {
  const webdriver = typeof navigator !== 'undefined' && Boolean((navigator as Navigator & { webdriver?: boolean }).webdriver);
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const headlessUa = /HeadlessChrome|PhantomJS|Playwright|Puppeteer/i.test(ua);

  const zeroOuterSize =
    typeof window !== 'undefined' &&
    window.outerWidth === 0 &&
    window.outerHeight === 0 &&
    (window.innerWidth > 0 || window.innerHeight > 0);

  const automationGlobals: string[] = [];
  if (typeof window !== 'undefined') {
    const winRec = window as unknown as Record<string, unknown>;
    for (const key of KNOWN_AUTOMATION_GLOBALS) {
      if (key in winRec && winRec[key] !== undefined) {
        automationGlobals.push(key);
      }
    }
    for (const key of Object.keys(winRec)) {
      if (/^cdc_|\$cdc_/.test(key)) {
        automationGlobals.push(key);
      }
    }
  }

  let nativeToStringTampered = false;
  try {
    const str = Function.prototype.toString.call(Function.prototype.toString);
    nativeToStringTampered = !str.includes('[native code]');
  } catch {
    nativeToStringTampered = true;
  }

  let coarsePerformanceClock = false;
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    const t0 = performance.now();
    const t1 = performance.now();
    coarsePerformanceClock = Number.isInteger(t0) && Number.isInteger(t1);
  }

  let riskMask = 0;
  if (webdriver) riskMask |= 1 << 0;
  if (headlessUa) riskMask |= 1 << 1;
  if (zeroOuterSize) riskMask |= 1 << 2;
  if (automationGlobals.length > 0) riskMask |= 1 << 3;
  if (nativeToStringTampered) riskMask |= 1 << 4;
  if (coarsePerformanceClock) riskMask |= 1 << 5;

  return {
    status: 'ok',
    value: {
      riskMask,
      flags: {
        webdriver,
        headlessUa,
        zeroOuterSize,
        automationGlobals: automationGlobals.sort(),
        nativeToStringTampered,
        coarsePerformanceClock
      }
    }
  };
}
```

Write `src/sdk/collectors/index.ts`:
```ts
import type { CollectorId } from '../types';

export { collectNavigator } from './navigator';
export { collectScreen } from './screen';
export { collectCanvas } from './canvas';
export { collectWebGL } from './webgl';
export { collectFonts } from './fonts';
export { collectPlugins } from './plugins';
export { collectMediaCodecs } from './mediaCodecs';
export { collectWebRTC } from './webrtc';
export { collectMediaDevices } from './mediaDevices';
export { collectAutomation } from './automation';
export { createRealtimeAudioCollector } from './audio';

export const STABLE_UID_COLLECTORS: readonly CollectorId[] = [
  'navigator',
  'screen',
  'canvas',
  'webgl',
  'fonts',
  'mediaCodecs',
  'audio'
] as const;
```

- [ ] **Step 4: Run tests to verify pass**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/collectors-async.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sdk/collectors/webrtc.ts src/sdk/collectors/mediaDevices.ts src/sdk/collectors/automation.ts src/sdk/collectors/index.ts tests/collectors-async.test.ts
git commit -m "feat: add webrtc, mediaDevices, automation collectors and registry"
```

---

### Task 5: Behavior Tracker & Slider Captcha Trajectory Engine

**Files:**
- Create: `src/sdk/behavior/tracker.ts`
- Create: `src/sdk/behavior/slider.ts`
- Test: `tests/tracker.test.ts`
- Test: `tests/slider.test.ts`

**Interfaces:**
- Consumes: `src/sdk/types.ts` (`BehaviorSummary`, `SliderPoint`, `SliderReport`, `SliderSession`)
- Produces:
  - `src/sdk/behavior/tracker.ts`: `BehaviorTracker` (`start()`, `stop()`, `getSummary(): BehaviorSummary`), `createBehaviorTracker(): BehaviorTracker`
  - `src/sdk/behavior/slider.ts`: `createSliderSession(targetDistance: number, onComplete?: (report: SliderReport) => void): SliderSession`, `analyzeSliderTrajectory(points: SliderPoint[], targetDistance: number): SliderReport`

- [ ] **Step 1: Write failing tests `tests/tracker.test.ts` and `tests/slider.test.ts`**

Write `tests/tracker.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { createBehaviorTracker } from '../src/sdk/behavior/tracker';

describe('behavior/tracker', () => {
  it('tracks clicks, keys, scrolls and cleans up listeners on stop()', () => {
    const tracker = createBehaviorTracker();
    tracker.start();

    window.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 60 }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' }));
    window.dispatchEvent(new Event('scroll'));

    const summary = tracker.getSummary();
    expect(summary.clicks).toBe(1);
    expect(summary.keyPresses).toBe(2);
    expect(summary.scrolls).toBe(1);
    expect(summary.totalEvents).toBeGreaterThanOrEqual(4);
    expect(summary.trustedRatio).toBe(0); // Synthetic jsdom events have isTrusted === false

    tracker.stop();
    window.dispatchEvent(new MouseEvent('click', { clientX: 70, clientY: 80 }));
    expect(tracker.getSummary().clicks).toBe(1);
  });
});
```

Write `tests/slider.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { createSliderSession } from '../src/sdk/behavior/slider';
import type { SliderReport } from '../src/sdk/types';

describe('behavior/slider', () => {
  it('scores a realistic curved human drag high (>70)', () => {
    let reported: SliderReport | null = null;
    const session = createSliderSession(220, (r) => {
      reported = r;
    });

    // Ease-in-out curve with slight natural Y drift & slight overshoot
    session.start(10, 40, 1000);
    const totalSteps = 28;
    for (let i = 1; i <= totalSteps; i++) {
      const p = i / totalSteps;
      const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      const overshoot = i === totalSteps - 2 ? 4 : i === totalSteps - 1 ? 2 : 0;
      const x = 10 + eased * 220 + overshoot;
      const y = 40 + Math.sin(p * Math.PI * 2.5) * 3.5 + (i % 3 === 0 ? 0.8 : -0.4);
      const t = 1000 + i * 24 + (i % 4) * 3;
      session.move(x, y, t);
    }
    const report = session.end(230, 41.2, 1740);

    expect(reported).toEqual(report);
    expect(report.completed).toBe(true);
    expect(report.humanScore).toBeGreaterThanOrEqual(70);
    expect(report.yDeviationStd).toBeGreaterThan(0.5);
    expect(report.compactTrail.length).toBeLessThanOrEqual(32);
  });

  it('penalizes robotic constant-speed zero-jitter linear drag (<45)', () => {
    const session = createSliderSession(220);
    session.start(0, 50, 1000);
    for (let i = 1; i <= 20; i++) {
      session.move(i * 11, 50, 1000 + i * 10);
    }
    const report = session.end(220, 50, 1210);

    expect(report.completed).toBe(true);
    expect(report.yDeviationStd).toBe(0);
    expect(report.humanScore).toBeLessThan(45);
  });

  it('penalizes instant teleport drag (<30)', () => {
    const session = createSliderSession(200);
    session.start(0, 0, 1000);
    const report = session.end(200, 0, 1015);
    expect(report.durationMs).toBe(15);
    expect(report.humanScore).toBeLessThan(30);
  });
});
```

- [ ] **Step 2: Run tests to verify failure**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/tracker.test.ts tests/slider.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/sdk/behavior/tracker.ts` and `src/sdk/behavior/slider.ts`**

Write `src/sdk/behavior/tracker.ts`:
```ts
import type { BehaviorSummary } from '../types';

export interface BehaviorTracker {
  start(): void;
  stop(): void;
  getSummary(): BehaviorSummary;
}

interface PointerSample {
  x: number;
  y: number;
}

const MAX_POINTER_SAMPLES = 120;
const MAX_KEY_INTERVALS = 60;

export function createBehaviorTracker(): BehaviorTracker {
  let startedAt = Date.now();
  let active = false;
  let pointerMoves = 0;
  let clicks = 0;
  let keyPresses = 0;
  let scrolls = 0;
  let visibilityChanges = 0;
  let totalEvents = 0;
  let trustedEvents = 0;
  let lastPointerTs = 0;
  let lastScrollTs = 0;
  let lastKeyTs = 0;

  const pointerRing: PointerSample[] = [];
  const keyIntervals: number[] = [];

  const recordTrust = (ev: Event) => {
    totalEvents += 1;
    if (ev.isTrusted) trustedEvents += 1;
  };

  const onPointerMove = (ev: Event) => {
    const now = Date.now();
    if (now - lastPointerTs < 50) return;
    lastPointerTs = now;
    pointerMoves += 1;
    recordTrust(ev);
    const pe = ev as PointerEvent;
    if (pointerRing.length >= MAX_POINTER_SAMPLES) pointerRing.shift();
    pointerRing.push({ x: pe.clientX ?? 0, y: pe.clientY ?? 0 });
  };

  const onClick = (ev: Event) => {
    clicks += 1;
    recordTrust(ev);
  };

  const onKeyDown = (ev: Event) => {
    const now = Date.now();
    if (lastKeyTs > 0) {
      const dt = now - lastKeyTs;
      if (dt > 0 && dt < 5000) {
        if (keyIntervals.length >= MAX_KEY_INTERVALS) keyIntervals.shift();
        keyIntervals.push(dt);
      }
    }
    lastKeyTs = now;
    keyPresses += 1;
    recordTrust(ev);
  };

  const onScroll = (ev: Event) => {
    const now = Date.now();
    if (now - lastScrollTs < 50) return;
    lastScrollTs = now;
    scrolls += 1;
    recordTrust(ev);
  };

  const onVisibility = (ev: Event) => {
    visibilityChanges += 1;
    recordTrust(ev);
  };

  const computePointerEntropy = (): number => {
    if (pointerRing.length < 3) return 0;
    const bins = new Array<number>(8).fill(0);
    let count = 0;
    for (let i = 1; i < pointerRing.length; i++) {
      const dx = pointerRing[i].x - pointerRing[i - 1].x;
      const dy = pointerRing[i].y - pointerRing[i - 1].y;
      if (dx === 0 && dy === 0) continue;
      const angle = Math.atan2(dy, dx) + Math.PI; // [0, 2pi]
      const bin = Math.min(7, Math.floor((angle / (Math.PI * 2)) * 8));
      bins[bin] += 1;
      count += 1;
    }
    if (count === 0) return 0;
    let entropy = 0;
    for (const b of bins) {
      if (b > 0) {
        const p = b / count;
        entropy -= p * Math.log2(p);
      }
    }
    return Number(entropy.toFixed(3));
  };

  const computeStd = (values: number[]): number => {
    if (values.length < 2) return 0;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
    return Number(Math.sqrt(variance).toFixed(2));
  };

  const start = () => {
    if (active || typeof window === 'undefined') return;
    active = true;
    startedAt = Date.now();
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('click', onClick, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility, { passive: true });
    }
  };

  const stop = () => {
    if (!active || typeof window === 'undefined') return;
    active = false;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('click', onClick);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('scroll', onScroll);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
  };

  const getSummary = (): BehaviorSummary => ({
    dwellMs: Math.max(0, Date.now() - startedAt),
    pointerMoves,
    clicks,
    keyPresses,
    scrolls,
    visibilityChanges,
    totalEvents,
    trustedRatio: totalEvents === 0 ? 0 : Number((trustedEvents / totalEvents).toFixed(3)),
    pointerEntropy: computePointerEntropy(),
    keyIntervalStdMs: computeStd(keyIntervals)
  });

  return { start, stop, getSummary };
}
```

Write `src/sdk/behavior/slider.ts`:
```ts
import type { SliderPoint, SliderReport, SliderSession } from '../types';

function stddev(nums: number[]): number {
  if (nums.length < 2) return 0;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((acc, v) => acc + (v - mean) ** 2, 0) / nums.length;
  return Math.sqrt(variance);
}

function downsampleTrail(points: SliderPoint[], maxPoints = 32): Array<[number, number, number]> {
  if (points.length === 0) return [];
  const picked: SliderPoint[] = [];
  if (points.length <= maxPoints) {
    picked.push(...points);
  } else {
    for (let i = 0; i < maxPoints; i++) {
      const idx = Math.round((i * (points.length - 1)) / (maxPoints - 1));
      picked.push(points[idx]);
    }
  }
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i < picked.length; i++) {
    const prev = i === 0 ? picked[0] : picked[i - 1];
    out.push([
      Math.round(picked[i].x - prev.x),
      Math.round(picked[i].y - prev.y),
      Math.round(picked[i].t - prev.t)
    ]);
  }
  return out;
}

export function analyzeSliderTrajectory(
  points: SliderPoint[],
  targetDistance: number,
  tolerancePx = 8
): SliderReport {
  if (points.length < 2) {
    return {
      pointCount: points.length,
      durationMs: 0,
      distanceX: 0,
      targetDistance,
      completed: false,
      avgSpeedPxPerMs: 0,
      maxSpeedPxPerMs: 0,
      accelerationJitter: 0,
      yDeviationStd: 0,
      linearity: 1,
      overshootPx: 0,
      humanScore: 0,
      compactTrail: downsampleTrail(points),
      points: [...points]
    };
  }

  const first = points[0];
  const last = points[points.length - 1];
  const durationMs = Math.max(1, Math.round(last.t - first.t));
  const distanceX = Number((last.x - first.x).toFixed(2));
  const completed = Math.abs(distanceX - targetDistance) <= tolerancePx;

  const speeds: number[] = [];
  const accels: number[] = [];
  const yOffsets: number[] = [];
  let pathLength = 0;
  let maxX = first.x;

  for (let i = 0; i < points.length; i++) {
    yOffsets.push(points[i].y - first.y);
    if (points[i].x > maxX) maxX = points[i].x;
    if (i > 0) {
      const dx = points[i].x - points[i - 1].x;
      const dy = points[i].y - points[i - 1].y;
      const dt = Math.max(1, points[i].t - points[i - 1].t);
      const seg = Math.hypot(dx, dy);
      pathLength += seg;
      const speed = seg / dt;
      speeds.push(speed);
      if (speeds.length >= 2) {
        accels.push((speeds[speeds.length - 1] - speeds[speeds.length - 2]) / dt);
      }
    }
  }

  const avgSpeedPxPerMs = Number((Math.abs(distanceX) / durationMs).toFixed(4));
  const maxSpeedPxPerMs = Number(Math.max(...speeds, 0).toFixed(4));
  const accelerationJitter = Number(stddev(accels).toFixed(5));
  const yDeviationStd = Number(stddev(yOffsets).toFixed(3));
  const straightDist = Math.hypot(last.x - first.x, last.y - first.y);
  const linearity = pathLength > 0 ? Number((straightDist / pathLength).toFixed(4)) : 1;
  const overshootPx = Number(Math.max(0, maxX - last.x).toFixed(2));

  // Transparent heuristic score (0..100) for behavioral risk feature
  let score = 15;
  // 1. Realistic duration window (200ms..4500ms)
  if (durationMs >= 220 && durationMs <= 4500) score += 22;
  else if (durationMs >= 120 && durationMs < 220) score += 8;
  else if (durationMs < 80) score -= 12;

  // 2. Sample density
  if (points.length >= 12) score += 15;
  else if (points.length >= 6) score += 7;

  // 3. Natural Y micro-jitter (robots often have yDeviationStd === 0)
  if (yDeviationStd >= 0.4 && yDeviationStd <= 18) score += 22;
  else if (yDeviationStd > 0 && yDeviationStd < 0.4) score += 8;

  // 4. Velocity/acceleration variance (ease-in / ease-out vs constant velocity)
  const speedStd = stddev(speeds);
  if (speedStd > 0.05 && accelerationJitter > 0.0005) score += 20;
  else if (speedStd > 0.01) score += 8;

  // 5. Mild non-linearity or micro-overshoot
  if (linearity < 0.9995 || overshootPx > 0.5) score += 10;

  // Hard penalty for completely uniform zero-Y robotic line
  if (yDeviationStd === 0 && speedStd < 0.02) {
    score = Math.min(score, 32);
  }

  const humanScore = Math.max(0, Math.min(100, Math.round(score)));

  return {
    pointCount: points.length,
    durationMs,
    distanceX,
    targetDistance,
    completed,
    avgSpeedPxPerMs,
    maxSpeedPxPerMs,
    accelerationJitter,
    yDeviationStd,
    linearity,
    overshootPx,
    humanScore,
    compactTrail: downsampleTrail(points),
    points: [...points]
  };
}

export function createSliderSession(
  targetDistance: number,
  onComplete?: (report: SliderReport) => void
): SliderSession {
  const points: SliderPoint[] = [];
  let started = false;

  const now = (t?: number) => (typeof t === 'number' ? t : Date.now());

  return {
    start(x: number, y: number, t?: number) {
      points.length = 0;
      started = true;
      points.push({ x, y, t: now(t) });
    },
    move(x: number, y: number, t?: number) {
      if (!started) return;
      points.push({ x, y, t: now(t) });
    },
    end(x: number, y: number, t?: number) {
      if (!started) {
        points.push({ x, y, t: now(t) });
      } else {
        points.push({ x, y, t: now(t) });
        started = false;
      }
      const report = analyzeSliderTrajectory(points, targetDistance);
      onComplete?.(report);
      return report;
    },
    getPoints: () => [...points]
  };
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/tracker.test.ts tests/slider.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sdk/behavior/tracker.ts src/sdk/behavior/slider.ts tests/tracker.test.ts tests/slider.test.ts
git commit -m "feat: add passive behavior tracker and slider trajectory analyzer"
```

---

### Task 6: RiskEngine, `fireyejs` Global Facade & SDK Entrypoints

**Files:**
- Create: `src/sdk/core/engine.ts`
- Create: `src/sdk/core/facade.ts`
- Create: `src/sdk/index.ts`
- Create: `src/sdk/dist-entry.ts`
- Test: `tests/engine-facade.test.ts`

**Interfaces:**
- Consumes: `src/sdk/types.ts`, `src/sdk/core/collector.ts`, `src/sdk/collectors/index.ts`, `src/sdk/behavior/tracker.ts`, `src/sdk/behavior/slider.ts`, `src/sdk/crypto/hash.ts`, `src/sdk/crypto/codec.ts`
- Produces:
  - `src/sdk/core/engine.ts`: `SDK_VERSION`, `createRiskSDK(options?: RiskSDKOptions): RiskSDK`
  - `src/sdk/core/facade.ts`: `installGlobalFacade(sdk: RiskSDK, mountShortcuts?: boolean): FireyeModuleFacade`, `uninstallGlobalFacade(): void`
  - `src/sdk/index.ts`: full library exports (`createRiskSDK`, `decodeToken`, `installGlobalFacade`, `uninstallGlobalFacade`, `ALL_COLLECTOR_IDS`, `SDK_VERSION`, all types)
  - `src/sdk/dist-entry.ts`: standalone script entry WITHOUT `decodeToken` that auto-initializes and installs `window.__fyModule`, `window.getFyToken`, `window.getUidToken`

- [ ] **Step 1: Write failing test `tests/engine-facade.test.ts`**

```ts
import { afterEach, describe, expect, it } from 'vitest';
import { createRiskSDK, decodeToken, uninstallGlobalFacade } from '../src/sdk';

afterEach(() => {
  uninstallGlobalFacade();
  localStorage.clear();
});

describe('RiskEngine + fireyejs facade', () => {
  it('supports synchronous getFyToken/getUidToken/getRiskHeaders, mounts __fyModule, and updates on slider completion', async () => {
    const sdk = createRiskSDK({ appKey: 'test-app', asyncTimeoutMs: 200 });
    const notifications: number[] = [];
    const unsubscribe = sdk.subscribe((snap) => notifications.push(snap.updatedAt));

    sdk.init();

    // Global fireyejs facade mounted immediately
    const w = window as unknown as {
      __fyModule?: { getFyToken: (s?: string) => string; getUidToken: () => string };
      getFyToken?: (s?: string) => string;
      getUidToken?: () => string;
    };
    expect(w.__fyModule).toBeDefined();
    expect(typeof w.getFyToken).toBe('function');
    expect(typeof w.getUidToken).toBe('function');

    // Sync token available immediately before ready() resolves
    const earlyFy = sdk.getFyToken('login');
    const decodedEarly = decodeToken<{ sc: string; app: string; uid: string }>(earlyFy);
    expect(decodedEarly.valid).toBe(true);
    expect(decodedEarly.payload?.sc).toBe('login');
    expect(decodedEarly.payload?.app).toBe('test-app');

    const snapshot = await sdk.ready(500);
    expect(snapshot.initialized).toBe(true);
    expect(snapshot.uid).toMatch(/^[0-9a-f]{32}$/);
    expect(snapshot.collectors.navigator.status).toBe('ok');
    expect(snapshot.collectors.screen.status).toBe('ok');
    expect(notifications.length).toBeGreaterThan(0);

    // Record a slider trajectory and verify it appears in subsequent FY & bx-pp tokens
    const session = sdk.createSliderSession(180);
    session.start(0, 20, 1000);
    for (let i = 1; i <= 15; i++) {
      session.move(i * 12, 20 + Math.sin(i) * 2, 1000 + i * 30);
    }
    session.end(180, 21, 1500);

    const headers = sdk.getRiskHeaders('slider_verify');
    expect(headers['bx-ua'].startsWith('FY1!')).toBe(true);
    expect(headers['bx-pp'].startsWith('PP1!')).toBe(true);
    expect(headers['bx-umidtoken'].startsWith('UID1.')).toBe(true);
    expect(headers['fy-token'].startsWith('FY1!')).toBe(true);

    const decodedUa = decodeToken<{ sl: { ok: boolean; hs: number } | null }>(headers['bx-ua']);
    expect(decodedUa.valid).toBe(true);
    expect(decodedUa.payload?.sl?.ok).toBe(true);
    expect((decodedUa.payload?.sl?.hs ?? 0) > 50).toBe(true);

    const decodedPp = decodeToken<{ sl: { compactTrail: unknown[] } | null }>(headers['bx-pp']);
    expect(decodedPp.valid).toBe(true);
    expect((decodedPp.payload?.sl?.compactTrail.length ?? 0) > 0).toBe(true);

    const decodedUid = decodeToken<{ uid: string }>(w.getUidToken!());
    expect(decodedUid.valid).toBe(true);
    expect(decodedUid.payload?.uid).toBe(snapshot.uid);

    unsubscribe();
    await sdk.destroy();
    expect(w.__fyModule).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npx vitest run tests/engine-facade.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `facade.ts`, `engine.ts`, `index.ts`, and `dist-entry.ts`**

Write `src/sdk/core/facade.ts`:
```ts
import { SDK_VERSION, type FireyeModuleFacade, type RiskSDK } from '../types';

interface WindowWithFireye extends Window {
  __fyModule?: FireyeModuleFacade;
  getFyToken?: (scene?: string) => string;
  getUidToken?: () => string;
}

export function installGlobalFacade(sdk: RiskSDK, mountShortcuts = true): FireyeModuleFacade {
  const facade: FireyeModuleFacade = {
    version: SDK_VERSION,
    getFyToken: (scene?: string) => sdk.getFyToken(scene),
    getUidToken: () => sdk.getUidToken(),
    getRiskParams: (scene?: string) => sdk.getRiskHeaders(scene),
    getSnapshot: () => sdk.getSnapshot(),
    resumeAudio: () => sdk.resumeAudio(),
    releaseAudio: () => sdk.releaseAudio(),
    destroy: () => sdk.destroy()
  };

  if (typeof window !== 'undefined') {
    const w = window as WindowWithFireye;
    w.__fyModule = facade;
    if (mountShortcuts) {
      w.getFyToken = (scene?: string) => sdk.getFyToken(scene);
      w.getUidToken = () => sdk.getUidToken();
    }
  }

  return facade;
}

export function uninstallGlobalFacade(): void {
  if (typeof window === 'undefined') return;
  const w = window as WindowWithFireye;
  delete w.__fyModule;
  delete w.getFyToken;
  delete w.getUidToken;
}
```

Write `src/sdk/core/engine.ts`:
```ts
import { createBehaviorTracker } from '../behavior/tracker';
import { createSliderSession as buildSliderSession } from '../behavior/slider';
import {
  STABLE_UID_COLLECTORS,
  collectAutomation,
  collectCanvas,
  collectFonts,
  collectMediaCodecs,
  collectMediaDevices,
  collectNavigator,
  collectPlugins,
  collectScreen,
  collectWebGL,
  collectWebRTC,
  createRealtimeAudioCollector
} from '../collectors';
import type { AutomationFingerprint } from '../collectors/automation';
import type { AudioCollectorController } from '../collectors/audio';
import { DEFAULT_SECRET_KEY, encodeToken } from '../crypto/codec';
import { hash128, hash64 } from '../crypto/hash';
import {
  ALL_COLLECTOR_IDS,
  SDK_VERSION,
  type AudioCollectorValue,
  type CollectorId,
  type CollectorResult,
  type RiskHeaders,
  type RiskSDK,
  type RiskSDKOptions,
  type RiskSnapshot,
  type SliderReport,
  type SliderSession
} from '../types';
import { runCollector } from './collector';
import { installGlobalFacade, uninstallGlobalFacade } from './facade';

const UMID_STORAGE_KEY = '__xxf_umid_v1';

function createInitialCollectors(): Record<CollectorId, CollectorResult> {
  const map = {} as Record<CollectorId, CollectorResult>;
  for (const id of ALL_COLLECTOR_IDS) {
    map[id] = {
      id,
      status: 'pending',
      hash: '',
      value: null,
      durationMs: 0
    };
  }
  return map;
}

function readPersistedUid(): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(UMID_STORAGE_KEY);
    }
  } catch {
    // Ignore restricted storage
  }
  return null;
}

function writePersistedUid(uid: string): void {
  try {
    if (typeof localStorage !== 'undefined' && !localStorage.getItem(UMID_STORAGE_KEY)) {
      localStorage.setItem(UMID_STORAGE_KEY, uid);
    }
  } catch {
    // Ignore restricted storage
  }
}

function randomNonceHex(): string {
  const arr = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < 4; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createRiskSDK(options: RiskSDKOptions = {}): RiskSDK {
  const appKey = options.appKey ?? 'xxf-demo';
  const secretKey = options.secretKey ?? DEFAULT_SECRET_KEY;
  const autoMountFacade = options.autoMountFacade ?? true;
  const mountGlobalShortcuts = options.mountGlobalShortcuts ?? true;
  const persistUid = options.persistUid ?? true;
  const asyncTimeoutMs = options.asyncTimeoutMs ?? 1500;

  const collectors = createInitialCollectors();
  const tracker = createBehaviorTracker();
  const listeners = new Set<(snapshot: RiskSnapshot) => void>();

  let audioController: AudioCollectorController | null = null;
  let initialized = false;
  let lastSlider: SliderReport | null = null;
  let readyPromise: Promise<RiskSnapshot> | null = null;
  let persistedUid: string | null = persistUid ? readPersistedUid() : null;

  const computeUid = (): string => {
    const seed = STABLE_UID_COLLECTORS.map((id) => `${id}:${collectors[id].hash || collectors[id].status}`).join('|');
    return hash128(seed);
  };

  const computeCompositeHash = (): string => {
    const seed = ALL_COLLECTOR_IDS.map((id) => `${id}:${collectors[id].hash || collectors[id].status}`).join('|');
    return hash64(seed);
  };

  const getAutomationMask = (): number => {
    const val = collectors.automation.value as AutomationFingerprint | null;
    return val?.riskMask ?? 0;
  };

  const buildSnapshot = (): RiskSnapshot => {
    const uid = computeUid();
    if (persistUid && initialized && collectors.navigator.status === 'ok') {
      if (!persistedUid) {
        writePersistedUid(uid);
        persistedUid = readPersistedUid() ?? uid;
      }
    }
    const copy = {} as Record<CollectorId, CollectorResult>;
    for (const id of ALL_COLLECTOR_IDS) {
      copy[id] = { ...collectors[id] };
    }
    return {
      version: SDK_VERSION,
      appKey,
      initialized,
      updatedAt: Date.now(),
      uid,
      persistedUid,
      compositeHash: computeCompositeHash(),
      automationMask: getAutomationMask(),
      collectors: copy,
      behavior: tracker.getSummary(),
      lastSlider
    };
  };

  const notify = () => {
    const snap = buildSnapshot();
    for (const fn of listeners) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors
      }
    }
  };

  const updateCollector = (result: CollectorResult) => {
    collectors[result.id] = result;
    notify();
  };

  const getFyToken = (scene = 'default'): string => {
    const snap = buildSnapshot();
    const fp: Record<string, string> = {};
    const st: Record<string, string> = {};
    for (const id of ALL_COLLECTOR_IDS) {
      fp[id] = snap.collectors[id].hash;
      st[id] = snap.collectors[id].status;
    }

    const audioVal = snap.collectors.audio.value as AudioCollectorValue | null;
    const payload = {
      v: 1,
      app: appKey,
      sc: scene,
      ts: Date.now(),
      nc: randomNonceHex(),
      uid: snap.uid,
      au: audioVal?.state ?? snap.collectors.audio.status,
      am: snap.automationMask,
      fp,
      st,
      bh: {
        dw: snap.behavior.dwellMs,
        mv: snap.behavior.pointerMoves,
        ck: snap.behavior.clicks,
        kp: snap.behavior.keyPresses,
        tr: snap.behavior.trustedRatio,
        pe: snap.behavior.pointerEntropy
      },
      sl: snap.lastSlider
        ? {
            ok: snap.lastSlider.completed,
            ms: snap.lastSlider.durationMs,
            hs: snap.lastSlider.humanScore,
            yd: snap.lastSlider.yDeviationStd,
            ln: snap.lastSlider.linearity
          }
        : null
    };

    return encodeToken('FY', payload, secretKey);
  };

  const getUidToken = (): string => {
    const snap = buildSnapshot();
    let fpCount = 0;
    for (const id of STABLE_UID_COLLECTORS) {
      if (snap.collectors[id].status === 'ok') fpCount += 1;
    }
    const payload: Record<string, unknown> = {
      v: 1,
      uid: snap.uid,
      fpCount
    };
    if (snap.persistedUid) {
      payload.persistedUid = snap.persistedUid;
    }
    return encodeToken('UID', payload, secretKey);
  };

  const getPpToken = (scene = 'default'): string => {
    const snap = buildSnapshot();
    const payload = {
      v: 1,
      ts: Date.now(),
      sc: scene,
      bh: snap.behavior,
      sl: snap.lastSlider
        ? {
            completed: snap.lastSlider.completed,
            durationMs: snap.lastSlider.durationMs,
            distanceX: snap.lastSlider.distanceX,
            targetDistance: snap.lastSlider.targetDistance,
            avgSpeedPxPerMs: snap.lastSlider.avgSpeedPxPerMs,
            maxSpeedPxPerMs: snap.lastSlider.maxSpeedPxPerMs,
            accelerationJitter: snap.lastSlider.accelerationJitter,
            yDeviationStd: snap.lastSlider.yDeviationStd,
            linearity: snap.lastSlider.linearity,
            overshootPx: snap.lastSlider.overshootPx,
            humanScore: snap.lastSlider.humanScore,
            compactTrail: snap.lastSlider.compactTrail
          }
        : null
    };
    return encodeToken('PP', payload, secretKey);
  };

  const getRiskHeaders = (scene = 'default'): RiskHeaders => {
    const fy = getFyToken(scene);
    return {
      'bx-ua': fy,
      'bx-pp': getPpToken(scene),
      'bx-umidtoken': getUidToken(),
      'fy-token': fy
    };
  };

  const sdk: RiskSDK = {
    init() {
      if (initialized) return sdk;
      initialized = true;
      tracker.start();

      if (autoMountFacade) {
        installGlobalFacade(sdk, mountGlobalShortcuts);
      }

      const syncTasks: Array<Promise<void>> = [
        runCollector('navigator', collectNavigator, asyncTimeoutMs).then(updateCollector),
        runCollector('screen', collectScreen, asyncTimeoutMs).then(updateCollector),
        runCollector('canvas', collectCanvas, asyncTimeoutMs).then(updateCollector),
        runCollector('webgl', collectWebGL, asyncTimeoutMs).then(updateCollector),
        runCollector('fonts', collectFonts, asyncTimeoutMs).then(updateCollector),
        runCollector('plugins', collectPlugins, asyncTimeoutMs).then(updateCollector),
        runCollector('mediaCodecs', collectMediaCodecs, asyncTimeoutMs).then(updateCollector),
        runCollector('automation', collectAutomation, asyncTimeoutMs).then(updateCollector)
      ];

      const asyncTasks: Array<Promise<void>> = [
        runCollector('webrtc', () => collectWebRTC(options.webrtc?.iceServers), asyncTimeoutMs).then(updateCollector),
        runCollector('mediaDevices', collectMediaDevices, asyncTimeoutMs).then(updateCollector)
      ];

      audioController = createRealtimeAudioCollector(options.audio, (res) => {
        updateCollector(res);
      });
      asyncTasks.push(audioController.start().then(() => undefined));

      readyPromise = Promise.all([...syncTasks, ...asyncTasks]).then(() => buildSnapshot());
      return sdk;
    },

    async ready(timeoutMs = asyncTimeoutMs + 500): Promise<RiskSnapshot> {
      if (!initialized) sdk.init();
      if (!readyPromise) return buildSnapshot();
      await Promise.race([
        readyPromise,
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
      ]);
      return buildSnapshot();
    },

    getSnapshot: () => buildSnapshot(),

    subscribe(listener: (snapshot: RiskSnapshot) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getFyToken,
    getUidToken,
    getRiskHeaders,

    createSliderSession(targetDistance: number): SliderSession {
      return buildSliderSession(targetDistance, (report) => {
        lastSlider = report;
        notify();
      });
    },

    getLastSliderReport: () => lastSlider,

    async resumeAudio() {
      if (!audioController) return 'unsupported';
      return audioController.resume();
    },

    async releaseAudio() {
      if (!audioController) return;
      await audioController.release();
    },

    async destroy() {
      tracker.stop();
      if (audioController) {
        await audioController.release();
        audioController = null;
      }
      if (autoMountFacade) {
        uninstallGlobalFacade();
      }
      initialized = false;
      notify();
      listeners.clear();
    }
  };

  return sdk;
}
```

Write `src/sdk/index.ts`:
```ts
export { createRiskSDK } from './core/engine';
export { installGlobalFacade, uninstallGlobalFacade } from './core/facade';
export { decodeToken } from './crypto/decoder';
export { encodeToken, DEFAULT_SECRET_KEY } from './crypto/codec';
export { hash64, hash128, crc32, fnv1a32, murmur3_32 } from './crypto/hash';
export { analyzeSliderTrajectory } from './behavior/slider';
export { ALL_COLLECTOR_IDS, SDK_VERSION } from './types';
export type * from './types';
```

Write `src/sdk/dist-entry.ts` (NOTE: deliberately omits `decodeToken` so obfuscated builds contain no decoder!):
```ts
import { createRiskSDK } from './core/engine';
import type { RiskSDK, RiskSDKOptions } from './types';

declare global {
  interface Window {
    __XXF_NO_AUTO_INIT__?: boolean;
    __XXF_OPTIONS__?: RiskSDKOptions;
    __XXF_CREATE__?: (options?: RiskSDKOptions) => RiskSDK;
  }
}

if (typeof window !== 'undefined') {
  window.__XXF_CREATE__ = createRiskSDK;
  if (!window.__XXF_NO_AUTO_INIT__) {
    const sdk = createRiskSDK({
      autoMountFacade: true,
      mountGlobalShortcuts: true,
      ...(window.__XXF_OPTIONS__ ?? {})
    });
    sdk.init();
  }
}

export { createRiskSDK };
```

- [ ] **Step 4: Run full Vitest suite and TypeScript typecheck**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm test && PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm run typecheck`
Expected: ALL tests pass and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/sdk/core/facade.ts src/sdk/core/engine.ts src/sdk/index.ts src/sdk/dist-entry.ts tests/engine-facade.test.ts
git commit -m "feat: add RiskEngine, fireyejs global facade, and SDK entrypoints"
```

---

### Task 7: Interactive Demo Laboratory (`index.html`, `src/demo/*`)

**Files:**
- Create: `index.html`
- Create: `src/demo/style.css`
- Create: `src/demo/components/audioBar.ts`
- Create: `src/demo/components/collectorGrid.ts`
- Create: `src/demo/components/sliderLab.ts`
- Create: `src/demo/components/tokenPanel.ts`
- Create: `src/demo/main.ts`

**Interfaces:**
- Consumes: `src/sdk/index.ts` (`createRiskSDK`, `decodeToken`, `ALL_COLLECTOR_IDS`, `RiskSDK`, `RiskSnapshot`, `AudioCollectorValue`, `SliderReport`)
- Produces: Interactive web demo at `/` rendered by Vite (`npm run dev` and `npm run build:demo`).

- [ ] **Step 1: Create `index.html` and `src/demo/style.css`**

Write `index.html`:
```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>XXF — Fireye-Style Browser Fingerprint &amp; Risk SDK Lab</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/demo/main.ts"></script>
  </body>
</html>
```

Write `src/demo/style.css`:
```css
:root {
  --bg: #0a0e14;
  --surface: #111822;
  --surface-elevated: #17202e;
  --border: #253247;
  --text: #e6edf5;
  --muted: #8fa3bd;
  --accent: #38bdf8;
  --ok: #22c55e;
  --warn: #f59e0b;
  --danger: #ef4444;
  --mono: ui-monospace, 'SFMono-Regular', Menlo, Monaco, Consolas, monospace;
  --sans: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  background: radial-gradient(circle at top right, #111d2e 0%, var(--bg) 52%);
  color: var(--text);
  font-family: var(--sans);
  line-height: 1.5;
  min-height: 100vh;
}

.lab-shell {
  max-width: 1320px;
  margin: 0 auto;
  padding: 24px 20px 64px;
  display: grid;
  gap: 20px;
}

.lab-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-end;
  gap: 12px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 16px;
}

.lab-header h1 {
  margin: 0;
  font-size: 1.55rem;
  letter-spacing: -0.02em;
}

.lab-header p {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 0.92rem;
}

.panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 18px;
}

.panel-title {
  margin: 0 0 12px;
  font-size: 1.02rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.audio-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  border-left: 4px solid var(--warn);
}

.audio-bar.is-running { border-left-color: var(--danger); }
.audio-bar.is-closed { border-left-color: var(--ok); }

.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 0.78rem;
  font-family: var(--mono);
  font-weight: 600;
  border: 1px solid transparent;
}

.badge.ok { background: rgba(34, 197, 94, 0.14); color: #86efac; border-color: rgba(34, 197, 94, 0.35); }
.badge.warn { background: rgba(245, 158, 11, 0.14); color: #fcd34d; border-color: rgba(245, 158, 11, 0.35); }
.badge.danger { background: rgba(239, 68, 68, 0.16); color: #fca5a5; border-color: rgba(239, 68, 68, 0.4); }
.badge.neutral { background: rgba(143, 163, 189, 0.14); color: var(--muted); border-color: var(--border); }

.btn-row { display: flex; flex-wrap: wrap; gap: 8px; }

button, select {
  background: var(--surface-elevated);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 7px 13px;
  font-size: 0.85rem;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

button:hover:not(:disabled) {
  border-color: var(--accent);
  background: #1d2a3d;
}

button.primary {
  background: #0284c7;
  border-color: #38bdf8;
  color: #fff;
}

button.danger {
  background: rgba(239, 68, 68, 0.18);
  border-color: rgba(239, 68, 68, 0.5);
  color: #fecaca;
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 12px;
}

.metric-box {
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
}

.metric-label { font-size: 0.75rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
.metric-value { font-family: var(--mono); font-size: 0.9rem; margin-top: 4px; word-break: break-all; }

.collector-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
  gap: 12px;
}

.collector-card {
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.collector-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.collector-name { font-family: var(--mono); font-weight: 600; font-size: 0.92rem; }
.collector-meta { font-family: var(--mono); font-size: 0.78rem; color: var(--muted); display: flex; gap: 10px; }

.canvas-preview {
  width: 100%;
  max-width: 300px;
  height: auto;
  border-radius: 6px;
  border: 1px solid var(--border);
}

.wave-canvas {
  width: 100%;
  height: 72px;
  background: #0b121c;
  border-radius: 6px;
  border: 1px solid var(--border);
}

details pre, .json-out {
  margin: 6px 0 0;
  padding: 10px;
  background: #080c12;
  border: 1px solid var(--border);
  border-radius: 8px;
  font-family: var(--mono);
  font-size: 0.76rem;
  color: #cbd5e1;
  overflow: auto;
  max-height: 240px;
  white-space: pre-wrap;
  word-break: break-all;
}

.split-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(420px, 1fr));
  gap: 20px;
}

.slider-track {
  position: relative;
  height: 48px;
  background: #0d1420;
  border: 1px solid var(--border);
  border-radius: 10px;
  user-select: none;
  touch-action: none;
  overflow: hidden;
  margin: 12px 0;
}

.slider-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: rgba(56, 189, 248, 0.22);
  width: 0;
}

.slider-target {
  position: absolute;
  top: 4px;
  bottom: 4px;
  width: 48px;
  border: 2px dashed var(--warn);
  border-radius: 8px;
  pointer-events: none;
}

.slider-thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 42px;
  height: 40px;
  background: linear-gradient(135deg, #38bdf8, #0284c7);
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  cursor: grab;
  color: #fff;
}

.slider-thumb:active { cursor: grabbing; }

.trail-canvas {
  width: 100%;
  height: 110px;
  background: #080c12;
  border: 1px solid var(--border);
  border-radius: 8px;
}

textarea.token-input {
  width: 100%;
  min-height: 76px;
  background: #080c12;
  color: #e2e8f0;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px;
  font-family: var(--mono);
  font-size: 0.78rem;
  resize: vertical;
}

.token-line {
  display: grid;
  grid-template-columns: 120px 1fr auto;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}

.token-line code {
  font-family: var(--mono);
  font-size: 0.76rem;
  background: #080c12;
  border: 1px solid var(--border);
  padding: 6px 8px;
  border-radius: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
```

- [ ] **Step 2: Create demo components (`audioBar.ts`, `collectorGrid.ts`, `sliderLab.ts`, `tokenPanel.ts`) and `src/demo/main.ts`**

Write `src/demo/components/audioBar.ts`:
```ts
import type { AudioCollectorValue, RiskSnapshot } from '../../sdk';

export interface AudioBarHandlers {
  onResume: () => void;
  onRelease: () => void;
  onReinit: () => void;
}

export function renderAudioBar(
  container: HTMLElement,
  snapshot: RiskSnapshot,
  handlers: AudioBarHandlers
): void {
  const audioRes = snapshot.collectors.audio;
  const val = audioRes.value as AudioCollectorValue | null;
  const state = val?.state ?? (audioRes.status === 'unsupported' ? 'unsupported' : 'pending');
  const alive = Boolean(val?.streamKeptAlive && state === 'running');

  const barClass = alive ? 'is-running' : state === 'closed' ? 'is-closed' : '';
  const stateBadgeClass = alive ? 'danger' : state === 'closed' ? 'ok' : 'warn';
  const statusCopy = alive
    ? '实时静音流占流中（Oscillator -> Analyser -> ScriptProcessor -> Gain(0) -> destination 未调用 close()，macOS CoreAudio / 蓝牙多点耳机将视为活跃播放）'
    : state === 'suspended'
      ? 'AudioContext 被浏览器自动播放策略挂起（suspended），点击页面或点击右侧按钮即可恢复并触发波形采样'
      : state === 'closed'
        ? 'AudioContext 已显式关闭（closed），系统音频输出流已释放'
        : `当前状态：${audioRes.status}`;

  container.className = `panel audio-bar ${barClass}`;
  container.innerHTML = `
    <div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <strong>Realtime Web Audio 音频流状态</strong>
        <span class="badge ${stateBadgeClass}">AudioContext: ${state}</span>
        ${alive ? '<span class="badge danger">STREAM ACTIVE (UNCLOSED)</span>' : ''}
      </div>
      <div style="color:var(--muted);font-size:0.84rem;margin-top:6px;">${statusCopy}</div>
    </div>
    <div class="btn-row">
      <button id="btn-resume-audio" ${state !== 'suspended' ? 'disabled' : ''}>唤醒 AudioContext</button>
      <button id="btn-release-audio" class="danger" ${state === 'closed' || state === 'unsupported' ? 'disabled' : ''}>释放音频流 releaseAudio()</button>
      <button id="btn-reinit-sdk" class="primary">重新初始化 SDK</button>
    </div>
  `;

  container.querySelector('#btn-resume-audio')?.addEventListener('click', handlers.onResume);
  container.querySelector('#btn-release-audio')?.addEventListener('click', handlers.onRelease);
  container.querySelector('#btn-reinit-sdk')?.addEventListener('click', handlers.onReinit);
}
```

Write `src/demo/components/collectorGrid.ts`:
```ts
import { ALL_COLLECTOR_IDS, type AudioCollectorValue, type RiskSnapshot } from '../../sdk';
import type { CanvasFingerprint } from '../../sdk/collectors/canvas';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

function statusBadge(status: string): string {
  const cls =
    status === 'ok'
      ? 'ok'
      : status === 'waiting-gesture' || status === 'pending'
        ? 'warn'
        : status === 'error' || status === 'timeout'
          ? 'danger'
          : 'neutral';
  return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
}

function drawWaveform(canvas: HTMLCanvasElement, samples: number[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || samples.length === 0) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(143, 163, 189, 0.25)';
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const x = (i / Math.max(1, samples.length - 1)) * w;
    const y = h / 2 - samples[i] * (h * 0.42);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

export function renderCollectorGrid(container: HTMLElement, snapshot: RiskSnapshot): void {
  const okCount = ALL_COLLECTOR_IDS.filter((id) => snapshot.collectors[id].status === 'ok').length;

  const cardsHtml = ALL_COLLECTOR_IDS.map((id) => {
    const res = snapshot.collectors[id];
    let extraVisual = '';
    if (id === 'canvas' && res.status === 'ok' && res.value) {
      const cv = res.value as CanvasFingerprint;
      extraVisual = `<img class="canvas-preview" src="${cv.dataUrl}" alt="Canvas fingerprint preview" />`;
    }
    if (id === 'audio' && res.value) {
      const av = res.value as AudioCollectorValue;
      extraVisual = `
        <canvas class="wave-canvas" data-audio-wave="1" width="320" height="72"></canvas>
        <div class="collector-meta">
          <span>rate=${av.sampleRate ?? '-'}Hz</span>
          <span>sum=${av.sampleSum ?? '-'}</span>
          <span>rms=${av.rms ?? '-'}</span>
        </div>
      `;
    }

    const displayValue =
      id === 'canvas' && res.value
        ? { ...(res.value as Record<string, unknown>), dataUrl: '<omitted image preview>' }
        : res.value;

    return `
      <div class="collector-card">
        <div class="collector-head">
          <span class="collector-name">${id}</span>
          ${statusBadge(res.status)}
        </div>
        <div class="collector-meta">
          <span>hash: ${res.hash || '—'}</span>
          <span>${res.durationMs}ms</span>
        </div>
        ${extraVisual}
        ${res.error ? `<div style="color:#fca5a5;font-size:0.78rem;">${escapeHtml(res.error)}</div>` : ''}
        <details>
          <summary style="cursor:pointer;font-size:0.8rem;color:var(--muted);">查看采集详情</summary>
          <pre>${escapeHtml(JSON.stringify(displayValue, null, 2))}</pre>
        </details>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="panel-title">
      <span>11 项设备与浏览器指纹探针（${okCount}/${ALL_COLLECTOR_IDS.length} 就绪）</span>
      <span class="badge ${snapshot.automationMask === 0 ? 'ok' : 'danger'}">
        automationMask: 0x${snapshot.automationMask.toString(16)}
      </span>
    </div>
    <div class="summary-strip" style="margin-bottom:14px;">
      <div class="metric-box">
        <div class="metric-label">Device UID (128-bit)</div>
        <div class="metric-value">${snapshot.uid}</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Composite Fingerprint Hash</div>
        <div class="metric-value">${snapshot.compositeHash}</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Behavior Telemetry</div>
        <div class="metric-value">moves=${snapshot.behavior.pointerMoves} clicks=${snapshot.behavior.clicks} trusted=${Math.round(snapshot.behavior.trustedRatio * 100)}%</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Global Facade</div>
        <div class="metric-value">${typeof (window as unknown as { __fyModule?: unknown }).__fyModule !== 'undefined' ? 'window.__fyModule ✓' : 'unmounted'}</div>
      </div>
    </div>
    <div class="collector-grid">${cardsHtml}</div>
  `;

  const waveCanvas = container.querySelector<HTMLCanvasElement>('canvas[data-audio-wave="1"]');
  const audioVal = snapshot.collectors.audio.value as AudioCollectorValue | null;
  if (waveCanvas && audioVal?.waveformPreview?.length) {
    drawWaveform(waveCanvas, audioVal.waveformPreview);
  }
}
```

Write `src/demo/components/sliderLab.ts`:
```ts
import type { RiskSDK, SliderReport } from '../../sdk';

function drawTrail(canvas: HTMLCanvasElement, report: SliderReport | null): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!report || report.points.length < 2) {
    ctx.fillStyle = '#64748b';
    ctx.font = '12px monospace';
    ctx.fillText('拖动滑块或点击“模拟脚本直线拖动”以绘制轨迹', 12, h / 2);
    return;
  }

  const pts = report.points;
  const t0 = pts[0].t;
  const dur = Math.max(1, pts[pts.length - 1].t - t0);
  const y0 = pts[0].y;
  const maxX = Math.max(1, report.targetDistance + 30);

  // X progress curve (cyan)
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const px = ((p.t - t0) / dur) * (w - 20) + 10;
    const py = h - 14 - Math.min(1, Math.max(0, (p.x - pts[0].x) / maxX)) * (h - 28);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();

  // Y deviation curve (amber)
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const px = ((p.t - t0) / dur) * (w - 20) + 10;
    const dy = Math.max(-25, Math.min(25, p.y - y0));
    const py = h / 2 + dy * 1.4;
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
}

export function mountSliderLab(
  container: HTMLElement,
  getSdk: () => RiskSDK,
  onReport: (report: SliderReport) => void
): void {
  let targetDistance = 210;

  container.innerHTML = `
    <div class="panel-title">
      <span>滑块验证码轨迹采集实验室</span>
      <div class="btn-row">
        <button id="btn-sim-bot">模拟脚本直线拖动</button>
        <button id="btn-reset-slider">重置目标</button>
      </div>
    </div>
    <div style="font-size:0.84rem;color:var(--muted);">
      将滑块拖入黄色虚线框内，实时采集 (x, y, t) 序列并注入下一份 <code>FY token</code> 与 <code>bx-pp</code>。
    </div>
    <div class="slider-track" id="slider-track">
      <div class="slider-fill" id="slider-fill"></div>
      <div class="slider-target" id="slider-target"></div>
      <div class="slider-thumb" id="slider-thumb">➜</div>
    </div>
    <canvas class="trail-canvas" id="trail-canvas" width="520" height="110"></canvas>
    <div class="summary-strip" id="slider-metrics" style="margin-top:10px;"></div>
  `;

  const track = container.querySelector<HTMLDivElement>('#slider-track')!;
  const fill = container.querySelector<HTMLDivElement>('#slider-fill')!;
  const targetEl = container.querySelector<HTMLDivElement>('#slider-target')!;
  const thumb = container.querySelector<HTMLDivElement>('#slider-thumb')!;
  const trailCanvas = container.querySelector<HTMLCanvasElement>('#trail-canvas')!;
  const metricsEl = container.querySelector<HTMLDivElement>('#slider-metrics')!;

  const positionTarget = () => {
    const maxTrack = Math.max(160, track.clientWidth - 54);
    targetDistance = Math.round(maxTrack * (0.55 + Math.random() * 0.35));
    targetEl.style.left = `${targetDistance}px`;
    thumb.style.left = '3px';
    fill.style.width = '0px';
  };

  const renderReport = (report: SliderReport | null) => {
    drawTrail(trailCanvas, report);
    if (!report) {
      metricsEl.innerHTML = '';
      return;
    }
    const scoreCls = report.humanScore >= 70 ? 'ok' : report.humanScore >= 45 ? 'warn' : 'danger';
    metricsEl.innerHTML = `
      <div class="metric-box">
        <div class="metric-label">Human Score</div>
        <div class="metric-value"><span class="badge ${scoreCls}">${report.humanScore} / 100</span></div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Duration / Points</div>
        <div class="metric-value">${report.durationMs}ms / ${report.pointCount} pts</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Y-Jitter / Linearity</div>
        <div class="metric-value">std=${report.yDeviationStd}px · lin=${report.linearity}</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Status / Overshoot</div>
        <div class="metric-value">${report.completed ? 'ALIGNED ✓' : 'MISSED'} · +${report.overshootPx}px</div>
      </div>
    `;
  };

  let dragging = false;
  let startClientX = 0;
  let activeSession: ReturnType<RiskSDK['createSliderSession']> | null = null;

  thumb.addEventListener('pointerdown', (ev) => {
    dragging = true;
    startClientX = ev.clientX;
    thumb.setPointerCapture(ev.pointerId);
    activeSession = getSdk().createSliderSession(targetDistance);
    activeSession.start(ev.clientX, ev.clientY, ev.timeStamp);
  });

  thumb.addEventListener('pointermove', (ev) => {
    if (!dragging || !activeSession) return;
    const maxOffset = Math.max(1, track.clientWidth - 48);
    const dx = Math.max(0, Math.min(maxOffset, ev.clientX - startClientX));
    thumb.style.left = `${3 + dx}px`;
    fill.style.width = `${dx + 20}px`;
    activeSession.move(ev.clientX, ev.clientY, ev.timeStamp);
  });

  const finishDrag = (ev: PointerEvent) => {
    if (!dragging || !activeSession) return;
    dragging = false;
    const report = activeSession.end(ev.clientX, ev.clientY, ev.timeStamp);
    activeSession = null;
    renderReport(report);
    onReport(report);
  };

  thumb.addEventListener('pointerup', finishDrag);
  thumb.addEventListener('pointercancel', finishDrag);

  container.querySelector('#btn-reset-slider')?.addEventListener('click', () => {
    positionTarget();
    renderReport(null);
  });

  container.querySelector('#btn-sim-bot')?.addEventListener('click', () => {
    const session = getSdk().createSliderSession(targetDistance);
    const t0 = performance.now();
    session.start(0, 24, t0);
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
      session.move((targetDistance * i) / steps, 24, t0 + i * 9);
    }
    const report = session.end(targetDistance, 24, t0 + (steps + 1) * 9);
    thumb.style.left = `${3 + targetDistance}px`;
    fill.style.width = `${targetDistance + 20}px`;
    renderReport(report);
    onReport(report);
  });

  requestAnimationFrame(() => {
    positionTarget();
    drawTrail(trailCanvas, null);
  });
}
```

Write `src/demo/components/tokenPanel.ts`:
```ts
import { decodeToken, type RiskHeaders, type RiskSDK } from '../../sdk';

export function mountTokenPanel(container: HTMLElement, getSdk: () => RiskSDK): { refresh: () => void } {
  let latestHeaders: RiskHeaders | null = null;

  container.innerHTML = `
    <div class="panel-title">
      <span>风控 Token 签发 &amp; 反解检视器</span>
      <div class="btn-row">
        <select id="scene-select">
          <option value="login">scene: login</option>
          <option value="register">scene: register</option>
          <option value="slider_verify">scene: slider_verify</option>
          <option value="checkout">scene: checkout</option>
        </select>
        <button id="btn-gen-tokens" class="primary">生成风控参数</button>
      </div>
    </div>
    <div id="token-outputs"></div>
    <div style="margin-top:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:0.88rem;">Token 反解器（CRC32 校验 + 解密明文）</strong>
        <div class="btn-row">
          <button id="btn-dec-fy">反解 bx-ua / FY</button>
          <button id="btn-dec-pp">反解 bx-pp</button>
          <button id="btn-dec-uid">反解 bx-umidtoken</button>
          <button id="btn-dec-custom" class="primary">反解输入</button>
        </div>
      </div>
      <textarea class="token-input" id="token-input" placeholder="粘贴任意 FY1! / PP1! / UID1. token..."></textarea>
      <div id="decode-status" style="margin-top:8px;"></div>
      <pre class="json-out" id="decode-output"></pre>
    </div>
  `;

  const sceneSelect = container.querySelector<HTMLSelectElement>('#scene-select')!;
  const outputsEl = container.querySelector<HTMLDivElement>('#token-outputs')!;
  const tokenInput = container.querySelector<HTMLTextAreaElement>('#token-input')!;
  const decodeStatus = container.querySelector<HTMLDivElement>('#decode-status')!;
  const decodeOutput = container.querySelector<HTMLPreElement>('#decode-output')!;

  const runDecode = (raw: string) => {
    tokenInput.value = raw;
    const decoded = decodeToken(raw);
    decodeStatus.innerHTML = decoded.valid
      ? `<span class="badge ok">CRC32 VALID (${decoded.crc32Hex}) · kind=${decoded.kind} · salt=${decoded.saltHex}</span>`
      : `<span class="badge danger">INVALID: ${decoded.error}</span>`;
    decodeOutput.textContent = JSON.stringify(decoded.valid ? decoded.payload : decoded, null, 2);
  };

  const refresh = () => {
    const sdk = getSdk();
    latestHeaders = sdk.getRiskHeaders(sceneSelect.value);
    const rows: Array<[string, string]> = [
      ['bx-ua / FY', latestHeaders['bx-ua']],
      ['bx-pp', latestHeaders['bx-pp']],
      ['bx-umidtoken', latestHeaders['bx-umidtoken']]
    ];
    outputsEl.innerHTML = rows
      .map(
        ([label, val], idx) => `
          <div class="token-line">
            <span style="font-family:var(--mono);font-size:0.8rem;color:var(--muted);">${label}</span>
            <code title="${val}">${val}</code>
            <button data-copy-idx="${idx}">复制</button>
          </div>
        `
      )
      .join('');

    outputsEl.querySelectorAll<HTMLButtonElement>('button[data-copy-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.copyIdx);
        const text = rows[idx]?.[1] ?? '';
        void navigator.clipboard?.writeText(text);
        btn.textContent = '已复制';
        setTimeout(() => {
          btn.textContent = '复制';
        }, 1200);
      });
    });

    runDecode(latestHeaders['bx-ua']);
  };

  container.querySelector('#btn-gen-tokens')?.addEventListener('click', refresh);
  container.querySelector('#btn-dec-fy')?.addEventListener('click', () => {
    if (latestHeaders) runDecode(latestHeaders['bx-ua']);
  });
  container.querySelector('#btn-dec-pp')?.addEventListener('click', () => {
    if (latestHeaders) runDecode(latestHeaders['bx-pp']);
  });
  container.querySelector('#btn-dec-uid')?.addEventListener('click', () => {
    if (latestHeaders) runDecode(latestHeaders['bx-umidtoken']);
  });
  container.querySelector('#btn-dec-custom')?.addEventListener('click', () => {
    runDecode(tokenInput.value);
  });

  return { refresh };
}
```

Write `src/demo/main.ts`:
```ts
import './style.css';
import { createRiskSDK, type RiskSDK, type RiskSnapshot } from '../sdk';
import { renderAudioBar } from './components/audioBar';
import { renderCollectorGrid } from './components/collectorGrid';
import { mountSliderLab } from './components/sliderLab';
import { mountTokenPanel } from './components/tokenPanel';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <div class="lab-shell">
    <header class="lab-header">
      <div>
        <h1>XXF · Browser Fingerprinting &amp; Risk Control SDK Lab</h1>
        <p>独立复刻 AWSC / fireyejs 风格前端风控采集体系（含实时 AudioContext 静音占流链路、11 项设备指纹、滑块轨迹与风控 Token 封包）</p>
      </div>
      <span class="badge neutral">Zero Runtime Deps · window.__fyModule</span>
    </header>
    <section id="audio-bar-slot"></section>
    <section class="split-grid">
      <div class="panel" id="slider-lab-slot"></div>
      <div class="panel" id="token-panel-slot"></div>
    </section>
    <section class="panel" id="collector-grid-slot"></section>
  </div>
`;

const audioBarSlot = document.querySelector<HTMLElement>('#audio-bar-slot')!;
const sliderLabSlot = document.querySelector<HTMLElement>('#slider-lab-slot')!;
const tokenPanelSlot = document.querySelector<HTMLElement>('#token-panel-slot')!;
const collectorGridSlot = document.querySelector<HTMLElement>('#collector-grid-slot')!;

let sdk: RiskSDK = createRiskSDK({ appKey: 'xxf-lab' });
let unsubscribe: (() => void) | null = null;

const tokenControls = mountTokenPanel(tokenPanelSlot, () => sdk);

const renderAll = (snapshot: RiskSnapshot) => {
  renderAudioBar(audioBarSlot, snapshot, {
    onResume: () => {
      void sdk.resumeAudio();
    },
    onRelease: () => {
      void sdk.releaseAudio();
    },
    onReinit: () => {
      void bootFreshSdk();
    }
  });
  renderCollectorGrid(collectorGridSlot, snapshot);
};

async function bootFreshSdk() {
  unsubscribe?.();
  await sdk.destroy();
  sdk = createRiskSDK({ appKey: 'xxf-lab' });
  unsubscribe = sdk.subscribe((snap) => renderAll(snap));
  sdk.init();
  renderAll(sdk.getSnapshot());
  await sdk.ready();
  renderAll(sdk.getSnapshot());
  tokenControls.refresh();
}

mountSliderLab(sliderLabSlot, () => sdk, () => {
  tokenControls.refresh();
});

unsubscribe = sdk.subscribe((snap) => renderAll(snap));
sdk.init();
renderAll(sdk.getSnapshot());
void sdk.ready().then((snap) => {
  renderAll(snap);
  tokenControls.refresh();
});
```

- [ ] **Step 3: Verify typecheck and demo build**

Run: `PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm run typecheck && PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm run build:demo`
Expected: Exit code 0, `dist/demo/index.html` and JS/CSS assets created cleanly.

- [ ] **Step 4: Commit**

```bash
git add index.html src/demo/
git commit -m "feat: add interactive security lab demo for fingerprints, audio stream, slider and token decoder"
```

---

### Task 8: Obfuscated Single-File Build, Full Build Verification & Live Browser QA

**Files:**
- Create: `scripts/build-obfuscated.mjs`
- Create: `scripts/verify-obfuscated.mjs`

**Interfaces:**
- Consumes: `vite.obfuscated.config.ts`, `src/sdk/dist-entry.ts`, `dist/sdk/xxf.es.js` (for decoding verification)
- Produces:
  - `dist/obfuscated/fireye-clone.min.js` (heavily obfuscated standalone script mounting `window.__fyModule`, `window.getFyToken`, `window.getUidToken`, with no decoder logic)
  - `npm run verify:obfuscated` automated verification script

- [ ] **Step 1: Create `scripts/build-obfuscated.mjs` and `scripts/verify-obfuscated.mjs`**

Write `scripts/build-obfuscated.mjs`:
```js
import { execSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JavaScriptObfuscator from 'javascript-obfuscator';

const root = process.cwd();
const rawPath = resolve(root, 'dist/obfuscated/fireye-clone.raw.js');
const outPath = resolve(root, 'dist/obfuscated/fireye-clone.min.js');

console.log('[xxf] Building standalone IIFE bundle from src/sdk/dist-entry.ts...');
execSync('npx vite build --config vite.obfuscated.config.ts', {
  stdio: 'inherit',
  cwd: root
});

const rawCode = readFileSync(rawPath, 'utf8');
console.log(`[xxf] Obfuscating bundle (${rawCode.length} bytes)...`);

const obfuscated = JavaScriptObfuscator.obfuscate(rawCode, {
  compact: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.65,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.25,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  rotateStringArray: true,
  selfDefending: false,
  shuffleStringArray: true,
  splitStrings: true,
  splitStringsChunkLength: 8,
  stringArray: true,
  stringArrayEncoding: ['rc4'],
  stringArrayThreshold: 0.85,
  transformObjectKeys: true,
  unicodeEscapeSequence: false
});

const outputCode = obfuscated.getObfuscatedCode();
writeFileSync(outPath, outputCode, 'utf8');
rmSync(rawPath, { force: true });

console.log(`[xxf] Obfuscated bundle written to ${outPath} (${outputCode.length} bytes).`);
```

Write `scripts/verify-obfuscated.mjs`:
```js
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const bundlePath = resolve(process.cwd(), 'dist/obfuscated/fireye-clone.min.js');
const sdkEsPath = resolve(process.cwd(), 'dist/sdk/xxf.es.js');

const code = readFileSync(bundlePath, 'utf8');

// Verify no plaintext decoder error string leaked into obfuscated bundle
if (code.includes('Unsupported token prefix')) {
  throw new Error('Obfuscated bundle unexpectedly contains decoder code!');
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://example.test/',
  runScripts: 'dangerously'
});

dom.window.eval(code);

const fyMod = dom.window.__fyModule;
if (!fyMod || typeof fyMod.getFyToken !== 'function' || typeof dom.window.getUidToken !== 'function') {
  throw new Error('Obfuscated bundle did not mount window.__fyModule / getFyToken / getUidToken');
}

const fyToken = fyMod.getFyToken('obf_verify');
const uidToken = dom.window.getUidToken();
const params = fyMod.getRiskParams('obf_verify');

const { decodeToken } = await import(pathToFileURL(sdkEsPath).href);
const decodedFy = decodeToken(fyToken);
const decodedUid = decodeToken(uidToken);
const decodedPp = decodeToken(params['bx-pp']);

if (!decodedFy.valid || decodedFy.payload?.sc !== 'obf_verify') {
  throw new Error(`Invalid FY token from obfuscated bundle: ${JSON.stringify(decodedFy)}`);
}
if (!decodedUid.valid || typeof decodedUid.payload?.uid !== 'string') {
  throw new Error(`Invalid UID token from obfuscated bundle: ${JSON.stringify(decodedUid)}`);
}
if (!decodedPp.valid) {
  throw new Error(`Invalid PP token from obfuscated bundle: ${JSON.stringify(decodedPp)}`);
}

await fyMod.destroy();
dom.window.close();

console.log('[xxf] Obfuscated bundle verification PASSED:', {
  bundleBytes: code.length,
  fyPrefix: fyToken.slice(0, 12),
  uidPrefix: uidToken.slice(0, 12),
  scene: decodedFy.payload.sc
});
```

- [ ] **Step 2: Run full verification suite (`test`, `typecheck`, `build`, `build:obfuscated`, `verify:obfuscated`)**

Run:
```bash
PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm test
PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm run typecheck
PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm run build
PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm run build:obfuscated
PATH="/Users/rong.zhu/.nvm/versions/node/v24.14.0/bin:$PATH" npm run verify:obfuscated
```
Expected: Every command exits 0; `dist/sdk/xxf.es.js`, `dist/sdk/xxf.iife.js`, `dist/sdk/index.d.ts`, `dist/demo/index.html`, and `dist/obfuscated/fireye-clone.min.js` are all produced and verified.

- [ ] **Step 3: Live browser verification of interactive demo**

Start Vite dev server (`npm run dev -- --port 5179`) and verify in a real browser:
1. All 11 collectors render; Canvas preview renders; Web Audio state badge shows active or suspended -> clicking/resuming renders waveform and displays `STREAM ACTIVE (UNCLOSED)`.
2. Clicking **释放音频流 releaseAudio()** transitions `AudioContext` badge to `closed`.
3. Dragging the slider & clicking **模拟脚本直线拖动** updates the trajectory canvas and human score.
4. Generated `bx-ua`, `bx-pp`, `bx-umidtoken` decode with `CRC32 VALID` and zero console errors.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-obfuscated.mjs scripts/verify-obfuscated.mjs
git commit -m "feat: add obfuscated single-file build and verification pipeline"
```
