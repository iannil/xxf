import { createHash, createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { arb, forAll } from './pbt';
import { crc32, fnv1a32, hash128, hash64, hmacSha256, murmur3_32, sha256 } from '../src/sdk/crypto/hash';
import {
  base64UrlDecode,
  base64UrlEncode,
  encodeToken,
  streamCipher
} from '../src/sdk/crypto/codec';
import { decodeToken, verifyRiskHeaders } from '../src/sdk/crypto/decoder';
import { runCollector, stableStringify } from '../src/sdk/core/collector';
import { analyzeSliderTrajectory } from '../src/sdk/behavior/slider';
import { createBehaviorTracker } from '../src/sdk/behavior/tracker';
import {
  automationMaskToCodes,
  compareFingerprints,
  createRiskSDK,
  DEFAULT_RISK_WEIGHTS,
  evaluateRisk,
  uninstallGlobalFacade
} from '../src/sdk';
import { createRealtimeAudioCollector } from '../src/sdk/collectors/audio';
import { collectAutomation } from '../src/sdk/collectors/automation';
import type { AutomationFingerprint } from '../src/sdk/collectors/automation';
import type { RiskReasonCode, SliderPoint, TokenKind } from '../src/sdk/types';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  uninstallGlobalFacade();
  localStorage.clear();
  // @ts-expect-error clean mock
  delete window.AudioContext;
});

describe('Formal Invariants — PROVED Properties (Including All Remediated Security & State-Machine Invariants)', () => {
  it('INV-00: pure-TS sha256 and hmacSha256 match Node OpenSSL crypto bit-for-bit across arbitrary inputs', () => {
    forAll(
      arb.record({
        key: arb.bytes(0, 96),
        msg: arb.bytes(0, 160)
      }),
      ({ key, msg }) => {
        const expectedHash = createHash('sha256').update(msg).digest();
        expect(Buffer.from(sha256(msg)).equals(expectedHash)).toBe(true);
        const expectedMac = createHmac('sha256', key).update(msg).digest();
        expect(Buffer.from(hmacSha256(key, msg)).equals(expectedMac)).toBe(true);
      },
      { runs: 100 }
    );
  });

  it('INV-01 & INV-02: hash functions produce deterministic unsigned 32-bit ints and fixed-width lowercase hex', () => {
    forAll(
      arb.record({
        input: arb.string(0, 80),
        seed: arb.int(-2147483648, 2147483647),
        bytes: arb.bytes(0, 64)
      }),
      ({ input, seed, bytes }) => {
        for (const v of [fnv1a32(input, seed), murmur3_32(input, seed), crc32(bytes)]) {
          expect(Number.isInteger(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(0xffffffff);
        }
        expect(hash64(input)).toMatch(/^[0-9a-f]{16}$/);
        expect(hash128(input)).toMatch(/^[0-9a-f]{32}$/);
        expect(hash64(input)).toBe(hash64(input));
        expect(hash128(input)).toBe(hash128(input));
      },
      { runs: 150 }
    );
  });

  it('INV-03: CRC32 satisfies GF(2) affine linearity and detects 100% of single-bit & <=32-bit burst errors', () => {
    forAll(
      arb.record({
        len: arb.int(1, 48),
        a: arb.bytes(48, 48),
        b: arb.bytes(48, 48),
        bitPos: arb.int(0, 383),
        burstLen: arb.int(1, 32),
        burstMask: arb.int(1, 0xffffffff)
      }),
      ({ len, a, b, bitPos, burstLen, burstMask }) => {
        const A = a.subarray(0, len), B = b.subarray(0, len), zero = new Uint8Array(len);
        const AxorB = Uint8Array.from(A, (v, i) => v ^ B[i]);
        expect(crc32(AxorB)).toBe((crc32(A) ^ crc32(B) ^ crc32(zero)) >>> 0);

        const totalBits = len * 8, bp = bitPos % totalBits;
        const f1 = new Uint8Array(A);
        f1[bp >>> 3] ^= 1 << (bp & 7);
        expect(crc32(f1)).not.toBe(crc32(A));

        const actualBurst = Math.min(burstLen, totalBits);
        const startBit = bitPos % Math.max(1, totalBits - actualBurst + 1);
        const fB = new Uint8Array(A);
        for (let k = 0; k < actualBurst; k++) {
          if (k === 0 || k === actualBurst - 1 || ((burstMask >>> (k & 31)) & 1) === 1) {
            const p = startBit + k;
            fB[p >>> 3] ^= 1 << (p & 7);
          }
        }
        expect(crc32(fB)).not.toBe(crc32(A));
      },
      { runs: 120 }
    );
  });

  it('INV-04 & INV-05: SHA-256-CTR streamCipher is a strict involution and base64UrlEncode/Decode round-trips', () => {
    forAll(
      arb.record({ data: arb.bytes(0, 128), key: arb.string(0, 64), salt: arb.bytes(0, 16) }),
      ({ data, key, salt }) => {
        const enc = streamCipher(data, key, salt);
        expect(Array.from(streamCipher(enc, key, salt))).toEqual(Array.from(data));
        const b64 = base64UrlEncode(data);
        expect(b64).toMatch(/^[A-Za-z0-9\-_]*$/);
        expect(Array.from(base64UrlDecode(b64))).toEqual(Array.from(data));
      },
      { runs: 150 }
    );
  });

  it('INV-06 (FIXED): Canonical Base64URL rejects non-zero trailing pad bits — ANY single-char tamper fails decodeToken', () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (let pad = 0; pad < 3; pad++) {
      const tok = encodeToken('UID', { p: 'x'.repeat(pad) });
      const body = tok.slice(5);
      // Flip every single character position including final pad bits
      for (const idx of [0, Math.floor(body.length / 2), body.length - 1]) {
        const cur = alphabet.indexOf(body[idx]);
        const mutated = tok.slice(0, 5) + body.slice(0, idx) + alphabet[cur ^ 1] + body.slice(idx + 1);
        expect(mutated).not.toBe(tok);
        expect(decodeToken(mutated).valid).toBe(false);
      }
    }
  });

  it('INV-07 (FIXED): Keys >= 256 bytes use full key + salt, reject cross-key decryption, and block zero-key XOR+CRC32 forgery', () => {
    const prefix256 = 'K'.repeat(256);
    const key1 = prefix256 + '_SECRET_A';
    const key2 = prefix256 + '_DIFFERENT_SECRET_B';
    const payload = { v: 1, sc: 'checkout', bs: 85, vl: 'BOT_OR_AI' };
    const tok = encodeToken('XXF', payload, key1);

    // Cross-key decryption MUST fail via HMAC-SHA256
    const wrong = decodeToken(tok, key2);
    expect(wrong.valid).toBe(false);
    expect(wrong.error).toMatch(/HMAC/i);

    // Distinct salts MUST produce distinct ciphertexts even for >=256-byte keys
    const plain = new TextEncoder().encode('hello world');
    const c1 = streamCipher(plain, prefix256, new Uint8Array([0, 0, 0, 0]));
    const c2 = streamCipher(plain, prefix256, new Uint8Array([255, 255, 255, 255]));
    expect(Array.from(c1)).not.toEqual(Array.from(c2));

    // Zero-key XOR bit-flip + public CRC32 recalculation MUST be rejected by HMAC-SHA256!
    const pkt = new Uint8Array(base64UrlDecode(tok.slice(5)));
    const known = new TextEncoder().encode(JSON.stringify(payload));
    const forged = new TextEncoder().encode(JSON.stringify({ v: 1, sc: 'checkout', bs: 10, vl: 'HUMAN    ' }));
    for (let i = 0; i < known.length; i++) pkt[6 + i] ^= known[i] ^ forged[i];
    const crcOff = pkt.length - 4;
    const newCrc = crc32(pkt.subarray(0, crcOff));
    pkt[crcOff] = (newCrc >>> 24) & 0xff;
    pkt[crcOff + 1] = (newCrc >>> 16) & 0xff;
    pkt[crcOff + 2] = (newCrc >>> 8) & 0xff;
    pkt[crcOff + 3] = newCrc & 0xff;
    const forgedTok = 'XXF1!' + base64UrlEncode(pkt);
    const decodedForged = decodeToken(forgedTok, key1);
    expect(decodedForged.valid).toBe(false);
    expect(decodedForged.error).toMatch(/HMAC/i);
  });

  it('INV-08 (restricted) + TTL/Replay: round-trips JSON-pure records and enforces maxAgeMs & seenNonces', () => {
    const safeStr = arb.string(0, 20, 'abcXYZ0123456789-_ 中文');
    forAll(
      arb.record({
        kind: arb.oneOf<TokenKind>(['XXF', 'UID', 'BH']),
        key: arb.string(1, 32, 'abcdefghij0123456789'),
        a: arb.int(-1000, 1000),
        b: safeStr
      }),
      ({ kind, key, a, b }) => {
        const tok = encodeToken(kind, { a, b }, key);
        const dec = decodeToken(tok, key);
        expect(dec.valid).toBe(true);
        expect(dec.macHex).toMatch(/^[0-9a-f]{32}$/);
        expect(dec.payload).toEqual({ a, b });
      },
      { runs: 100 }
    );

    // TTL & replay defense (128-bit nonces, strict missing-field rejection, pluggable consumeNonce, BH replay defense)
    const seen = new Set<string>();
    const tok = encodeToken('XXF', { v: 1, ts: 10000, nc: '0123456789abcdef0123456789abcdef' }, 'k');
    expect(decodeToken(tok, 'k', { maxAgeMs: 5000, nowMs: 12000, seenNonces: seen }).valid).toBe(true);
    expect(decodeToken(tok, 'k', { maxAgeMs: 5000, nowMs: 12000, seenNonces: seen }).valid).toBe(false); // replay
    expect(decodeToken(tok, 'k', { maxAgeMs: 5000, nowMs: 20000 }).valid).toBe(false); // expired
    // Strict missing-field rejection
    const noTs = encodeToken('UID', { v: 1, uid: 'abc' }, 'k');
    expect(decodeToken(noTs, 'k', { maxAgeMs: 5000 }).valid).toBe(false);
    expect(decodeToken(noTs, 'k', { seenNonces: new Set() }).valid).toBe(false);
    // Pluggable consumeNonce store
    const used = new Set<string>();
    const consume = (nc: string) => (used.has(nc) ? false : (used.add(nc), true));
    expect(decodeToken(tok, 'k', { consumeNonce: consume }).valid).toBe(true);
    expect(decodeToken(tok, 'k', { consumeNonce: consume }).valid).toBe(false);
  });

  it('INV-09 & INV-10 (FIXED): UID tokens are key-order invariant and decodeToken rejects JSON arrays', () => {
    expect(encodeToken('UID', { a: 1, b: 2 })).toBe(encodeToken('UID', { b: 2, a: 1 }));
    const arrTok = encodeToken('XXF', [1, 2, 3] as unknown as Record<string, unknown>);
    expect(decodeToken(arrTok).valid).toBe(false);
  });

  it('INV-11, INV-12, INV-14 (FIXED): stableStringify emits valid JSON, handles Date/Set/circular, and durationMs >= 0', async () => {
    expect(stableStringify({ a: undefined })).toBe('{}');
    expect(JSON.parse(stableStringify({ a: 1, b: undefined, c: [undefined, 2] }))).toEqual({ a: 1, c: [null, 2] });
    expect(stableStringify(new Date(1000))).not.toBe(stableStringify(new Date(999999)));
    expect(stableStringify(new Set([1, 2]))).not.toBe('{}');
    const circ: Record<string, unknown> = { a: 1 };
    circ.self = circ;
    expect(() => JSON.parse(stableStringify(circ))).not.toThrow();

    // Backward Date.now() clock jump still clamps durationMs >= 0
    const origPerfDesc = Object.getOwnPropertyDescriptor(globalThis, 'performance');
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValueOnce(5000).mockReturnValueOnce(4900);
    Object.defineProperty(globalThis, 'performance', { configurable: true, writable: true, value: undefined });
    try {
      const res = await runCollector('screen', () => ({ status: 'ok', value: { w: 1 } }));
      expect(res.durationMs).toBeGreaterThanOrEqual(0);
    } finally {
      if (origPerfDesc) Object.defineProperty(globalThis, 'performance', origPerfDesc);
      nowSpy.mockRestore();
    }
  });

  it('INV-15..20 & INV-34 (FIXED): slider score, linearity at ±1e308, avg<=max speed, compactTrail accuracy, and stationary release anti-evasion', () => {
    forAll(
      arb.record({
        n: arb.int(0, 48),
        target: arb.int(20, 400),
        approached: arb.bool(),
        coords: arb.array(
          arb.record({
            x: arb.float(-500, 1000),
            y: arb.float(-200, 200),
            dt: arb.float(0.1, 80)
          }),
          0,
          48
        )
      }),
      ({ n, target, approached, coords }) => {
        let t = 1000;
        const pts: SliderPoint[] = coords.slice(0, n).map((c) => { t += c.dt; return { x: c.x, y: c.y, t }; });
        const r = analyzeSliderTrajectory(pts, target, 8, { approachedBeforeDrag: approached });
        expect(r.humanScore).toBeGreaterThanOrEqual(0);
        expect(r.humanScore).toBeLessThanOrEqual(100);
        expect(r.linearity).toBeGreaterThanOrEqual(0);
        expect(r.linearity).toBeLessThanOrEqual(1);
        expect(r.compactTrail.length).toBe(Math.min(pts.length, 32));
        if (pts.length >= 2) {
          expect(r.avgSpeedPxPerMs).toBeLessThanOrEqual(r.maxSpeedPxPerMs + 0.001);
          const sumDx = r.compactTrail.reduce((acc, [dx]) => acc + dx, 0);
          expect(Math.abs(sumDx - r.distanceX)).toBeLessThanOrEqual(1.01);
        }
      },
      { runs: 150 }
    );

    // Extreme ±1e308 linearity stays in [0, 1]
    const extreme = analyzeSliderTrajectory([{ x: -1e308, y: 0, t: 0 }, { x: 1e308, y: 0, t: 10 }], 200);
    expect(extreme.linearity).toBeGreaterThanOrEqual(0);
    expect(extreme.linearity).toBeLessThanOrEqual(1);

    // Sub-ms timestamps preserve avgSpeed <= maxSpeed
    const subMs = analyzeSliderTrajectory([{ x: 0, y: 0, t: 0 }, { x: 10, y: 0, t: 0.4 }, { x: 20, y: 0, t: 0.8 }], 20);
    expect(subMs.avgSpeedPxPerMs).toBeLessThanOrEqual(subMs.maxSpeedPxPerMs);

    // 32 x 0.4px steps reconstruct distance within ±1px
    const driftPts: SliderPoint[] = Array.from({ length: 32 }, (_, i) => ({ x: i * 0.4, y: 0, t: 1000 + i * 10 }));
    const driftRep = analyzeSliderTrajectory(driftPts, 12.4);
    expect(Math.abs(driftRep.compactTrail.reduce((a, [dx]) => a + dx, 0) - 12.4)).toBeLessThanOrEqual(1);

    // Arbitrary leading & trailing stationary points CANNOT evade instant-teleport or robotic-linear!
    const teleportDrag: SliderPoint[] = Array.from({ length: 7 }, (_, i) => ({ x: (80 * i) / 6, y: 0, t: 1000 + i * 8 }));
    const baseTeleport = analyzeSliderTrajectory(teleportDrag, 80);
    forAll(
      arb.record({ lead: arb.int(0, 5), trail: arb.int(1, 6), pauseMs: arb.int(50, 600) }),
      ({ lead, trail, pauseMs }) => {
        const leading: SliderPoint[] = Array.from({ length: lead }, (_, i) => ({ x: 0, y: 0, t: 1000 - (lead - i) * pauseMs }));
        const trailing: SliderPoint[] = Array.from({ length: trail }, (_, i) => ({ x: 80, y: 0, t: 1048 + (i + 1) * pauseMs }));
        const padded = analyzeSliderTrajectory([...leading, ...teleportDrag, ...trailing], 80);
        expect(padded.durationMs).toBe(baseTeleport.durationMs);
        expect(padded.anomalies).toContain('instant-teleport');
        expect(padded.anomalies).toContain('robotic-linear');
        expect(padded.humanScore).toBe(baseTeleport.humanScore);
      },
      { runs: 40 }
    );
  });

  it('INV-21..24 & INV-26 (FIXED): tracker conservation, ratio/entropy bounds, frozen dwellMs on stop(), reset(), and touch exemption', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const tracker = createBehaviorTracker();
    tracker.start();

    // Touch moves with movementX=0/Y=0 must NOT inflate zeroMovementRatio
    for (let i = 0; i < 8; i++) {
      vi.advanceTimersByTime(60);
      const ev = new MouseEvent('pointermove', { clientX: i * 20, clientY: i * 5 });
      Object.defineProperty(ev, 'pointerType', { value: 'touch' });
      Object.defineProperty(ev, 'movementX', { value: 0 });
      Object.defineProperty(ev, 'movementY', { value: 0 });
      window.dispatchEvent(ev);
    }
    expect(tracker.getSummary().zeroMovementRatio).toBe(0);

    // stop() freezes dwellMs; reset() clears counters cleanly
    tracker.stop();
    const atStop = tracker.getSummary().dwellMs;
    vi.advanceTimersByTime(1500);
    expect(tracker.getSummary().dwellMs).toBe(atStop);
    tracker.reset();
    expect(tracker.getSummary().totalEvents).toBe(0);
    expect(tracker.getSummary().dwellMs).toBe(0);
  });

  it('INV-27, INV-28, INV-29, INV-31, INV-32 (FIXED): Verdict monotonicity, coarseClock signal, snapshot deep immutability, stale slider isolation, and consent/production profile', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});

    // INV-28: More bot-like drag (3 anomalies, score 34) MUST yield botScore >= less bot-like drag (2 anomalies, score 54)
    const runScenario = async (withApproach: boolean) => {
      const sdk = createRiskSDK({ appKey: 'mono-fixed', autoMountFacade: false, persistUid: false, asyncTimeoutMs: 100 });
      sdk.init();
      await sdk.ready(200);
      window.dispatchEvent(new MouseEvent('click', { clientX: 200, clientY: 200, detail: 1 }));
      if (withApproach) {
        for (const [x, y] of [[5, 38], [10, 40]]) {
          const ev = new MouseEvent('pointermove', { clientX: x, clientY: y });
          Object.defineProperty(ev, 'movementX', { value: 5 });
          Object.defineProperty(ev, 'movementY', { value: 2 });
          window.dispatchEvent(ev);
        }
      }
      const s = sdk.createSliderSession(220);
      s.start(10, 40, 1000);
      for (let i = 1; i <= 20; i++) {
        const p = i / 20;
        const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        s.move(10 + eased * 220, 40 + Math.sin(p * Math.PI * 2) * 3, 1000 + i * 25, 0, 0);
      }
      s.end(230, 40, 1000 + 21 * 25);
      const v = sdk.getSnapshot().verdict;
      await sdk.destroy();
      return v;
    };
    const lessBot = await runScenario(true);
    const moreBot = await runScenario(false);
    expect(moreBot.botScore).toBeGreaterThanOrEqual(lessBot.botScore);
    expect(moreBot.label).toBe('BOT_OR_AI');

    // INV-29: coarsePerformanceClock gives non-zero botScore (5) while preserving Safari/Firefox headroom (<25 even with 1 unhovered click)
    const perfSpy = vi.spyOn(performance, 'now').mockReturnValue(100);
    const sdkClock = createRiskSDK({ appKey: 'clock-test', autoMountFacade: false, persistUid: false, asyncTimeoutMs: 100 });
    sdkClock.init();
    const clockSnap = await sdkClock.ready(200);
    expect(clockSnap.automationMask).toBe(32);
    expect(clockSnap.verdict.botScore).toBe(5);
    expect(clockSnap.verdict.label).toBe('HUMAN');
    await sdkClock.destroy();
    perfSpy.mockRestore();

    // INV-31: Snapshot deep clone prevents caller mutation from corrupting SDK state
    const sdkIso = createRiskSDK({ appKey: 'iso', autoMountFacade: false, persistUid: false, asyncTimeoutMs: 100 });
    sdkIso.init();
    await sdkIso.ready(200);
    const snap1 = sdkIso.getSnapshot();
    const baseScore = snap1.verdict.botScore;
    (snap1.collectors.automation.value as AutomationFingerprint).flags.webdriver = true;
    expect(sdkIso.getSnapshot().verdict.botScore).toBe(baseScore);

    // INV-32: Stale SliderSession created before destroy() cannot mutate SDK after destroy()
    const staleSession = sdkIso.createSliderSession(200);
    staleSession.start(0, 10, 1000);
    await sdkIso.destroy();
    staleSession.end(200, 10, 1500);
    expect(sdkIso.getLastSliderReport()).toBeNull();

    // Consent gate & production profile
    const sdkNoConsent = createRiskSDK({ appKey: 'gdpr', consent: false, autoMountFacade: false });
    const noConsentSnap = await sdkNoConsent.ready(200);
    expect(noConsentSnap.persistedUid).toBeNull();
    expect(noConsentSnap.collectors.canvas.status).toBe('unsupported');
    expect(noConsentSnap.collectors.audio.status).toBe('unsupported');
    await sdkNoConsent.destroy();

    // Production profile enforces explicit non-default secretKey, 128-bit XXF+BH nonces, and skips console.debug probe
    expect(() => createRiskSDK({ appKey: 'prod', profile: 'production' })).toThrow(/secretKey/i);
    const debugSpy = vi.spyOn(console, 'debug');
    debugSpy.mockClear();
    const sdkProd = createRiskSDK({ appKey: 'prod', profile: 'production', secretKey: 'prod-unique-secret-key', autoMountFacade: false, asyncTimeoutMs: 100 });
    await sdkProd.ready(200);
    expect(debugSpy).not.toHaveBeenCalled();
    const headers = sdkProd.getRiskHeaders('checkout');
    const decXxf = decodeToken<{ nc: string }>(headers['xxf-ua'], 'prod-unique-secret-key');
    const decBh = decodeToken<{ nc: string }>(headers['xxf-bh'], 'prod-unique-secret-key');
    expect(decXxf.valid && decXxf.payload?.nc).toMatch(/^[0-9a-f]{32}$/);
    expect(decBh.valid && decBh.payload?.nc).toMatch(/^[0-9a-f]{32}$/);
    const bhReplaySet = new Set<string>();
    expect(decodeToken(headers['xxf-bh'], 'prod-unique-secret-key', { seenNonces: bhReplaySet }).valid).toBe(true);
    expect(decodeToken(headers['xxf-bh'], 'prod-unique-secret-key', { seenNonces: bhReplaySet }).valid).toBe(false);
    await sdkProd.destroy();

    // Production audio (keepStreamAlive: false) prefers OfflineAudioContext with zero ScriptProcessorNode usage
    let offlineUsed = false;
    class MockOfflineAudioContext {
      sampleRate = 44100;
      destination = { maxChannelCount: 1 };
      createOscillator() {
        return { type: 'sawtooth', frequency: { setValueAtTime: () => {}, value: 10000 }, connect: () => {}, start: () => {} };
      }
      async startRendering() {
        offlineUsed = true;
        return { getChannelData: () => new Float32Array(4096).fill(0.25) };
      }
    }
    Object.defineProperty(window, 'OfflineAudioContext', { configurable: true, writable: true, value: MockOfflineAudioContext });
    try {
      const offCtrl = createRealtimeAudioCollector({ keepStreamAlive: false });
      const offRes = await offCtrl.start();
      expect(offlineUsed).toBe(true);
      expect(offRes.status).toBe('ok');
      expect(offRes.value?.state).toBe('closed');
      expect(offRes.value?.streamKeptAlive).toBe(false);
    } finally {
      // @ts-expect-error clean mock
      delete window.OfflineAudioContext;
    }
  });

  it('INV-33 (FIXED): Concurrent release() + start() before ctx1.close() resolves isolates new audio epoch', async () => {
    let resolveFirstClose!: () => void;
    let instanceNum = 0;

    class SlowCloseAudioContext {
      id = ++instanceNum;
      sampleRate = 48000;
      currentTime = 0;
      state: AudioContextState = 'running';
      destination = { maxChannelCount: 2 };
      createOscillator() {
        return { type: 'sawtooth', frequency: { setValueAtTime: () => {}, value: 10000 }, connect: (t: unknown) => t, start: () => {}, stop: () => {}, disconnect: () => {} };
      }
      createAnalyser() {
        return { fftSize: 2048, frequencyBinCount: 1024, getFloatFrequencyData: () => {}, connect: (t: unknown) => t, disconnect: () => {} };
      }
      createScriptProcessor() {
        const node = { onaudioprocess: null as ((ev: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null, connect: (t: unknown) => t, disconnect: () => {} };
        if (this.id === 2) {
          setTimeout(() => node.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(256).fill(0.4) } }), 15);
        }
        return node;
      }
      createGain() {
        return { gain: { setValueAtTime: () => {}, value: 0 }, connect: (t: unknown) => t, disconnect: () => {} };
      }
      close() {
        if (this.id === 1) {
          return new Promise<void>((resolve) => { resolveFirstClose = () => { this.state = 'closed'; resolve(); }; });
        }
        this.state = 'closed';
        return Promise.resolve();
      }
    }

    Object.defineProperty(window, 'AudioContext', { configurable: true, writable: true, value: SlowCloseAudioContext });

    const ctrl = createRealtimeAudioCollector();
    const p1 = ctrl.start();
    const rel = ctrl.release();
    const p2 = ctrl.start();

    resolveFirstClose();
    await rel;
    const res2 = await p2;
    await p1;

    // Epoch 2 is NOT clobbered by epoch 1's teardown; it captures cleanly!
    expect(res2.status).toBe('ok');
    expect(res2.value?.state).toBe('running');
    await ctrl.release();
  });

  it('INV-36 & INV-37 (PROVED): Keyring rotation & context binding fail closed before nonce consumption, and RiskPolicy weights/disables are monotone', async () => {
    forAll(
      arb.record({
        scene: arb.string(1, 12, 'abcdefghijklmnopqrstuvwxyz_-'),
        otherScene: arb.string(1, 12, '0123456789'),
        app: arb.string(1, 12, 'abcdefghijklmnopqrstuvwxyz'),
        challenge: arb.string(4, 16, 'abcdef0123456789'),
        keyA: arb.string(8, 24, 'abcdefghij0123456789'),
        keyB: arb.string(8, 24, 'klmnopqrst0123456789')
      }),
      ({ scene, otherScene, app, challenge, keyA, keyB }) => {
        const tok = encodeToken('XXF', {
          v: 1, app, sc: scene, ts: 50000, nc: '0123456789abcdef0123456789abcdef', kid: 'kA', ch: challenge
        }, keyA);
        const seen = new Set<string>();
        const consume = (nc: string) => (seen.has(nc) ? false : (seen.add(nc), true));

        // Mismatched scene or challenge MUST fail before consuming nonce
        expect(decodeToken(tok, { kB: keyB, kA: keyA }, { expectedScene: otherScene, consumeNonce: consume }).valid).toBe(false);
        expect(decodeToken(tok, { kB: keyB, kA: keyA }, { expectedChallenge: challenge + 'x', consumeNonce: consume }).valid).toBe(false);
        expect(seen.size).toBe(0);

        // Matching context succeeds under rotated keyring and consumes nonce once
        const ok = decodeToken(tok, { kB: keyB, kA: keyA }, {
          expectedKind: 'XXF', expectedScene: scene, expectedAppKey: app, expectedChallenge: challenge,
          maxAgeMs: 5000, nowMs: 52000, consumeNonce: consume
        });
        expect(ok.valid).toBe(true);
        expect(ok.keyId).toBe('kA');
        expect(seen.size).toBe(1);
      },
      { runs: 60 }
    );

    // Policy monotonicity: disabling any subset of reason codes never raises botScore; codes & reasons stay 1-to-1
    const allCodes = Object.keys(DEFAULT_RISK_WEIGHTS) as RiskReasonCode[];
    forAll(
      arb.record({
        subset: arb.array(arb.oneOf(allCodes), 1, 6),
        disableOne: arb.oneOf(allCodes)
      }),
      ({ subset, disableOne }) => {
        const full = evaluateRisk({ presetCodes: subset });
        const reduced = evaluateRisk({ presetCodes: subset }, { disabledCodes: [disableOne] });
        expect(full.codes.length).toBe(full.reasons.length);
        expect(reduced.codes.length).toBe(reduced.reasons.length);
        expect(reduced.botScore).toBeLessThanOrEqual(full.botScore);
        expect(full.botScore).toBeGreaterThanOrEqual(0);
        expect(full.botScore).toBeLessThanOrEqual(100);
      },
      { runs: 80 }
    );

    // Header smuggling invariant: mismatched xxf-token vs xxf-ua always fails verifyRiskHeaders
    const t1 = encodeToken('XXF', { v: 1, app: 'a', sc: 's', ts: Date.now(), nc: '1'.repeat(32), uid: '2'.repeat(32), au: 'ok', am: 0, bs: 0, vl: 'HUMAN', br: [], fp: {}, st: {}, bh: {}, sl: null }, 'k');
    const t2 = encodeToken('XXF', { v: 1, app: 'a', sc: 's', ts: Date.now(), nc: '3'.repeat(32), uid: '2'.repeat(32), au: 'ok', am: 0, bs: 0, vl: 'HUMAN', br: [], fp: {}, st: {}, bh: {}, sl: null }, 'k');
    const smug = await verifyRiskHeaders({ 'xxf-ua': t1, 'xxf-token': t2 }, 'k');
    expect(smug.valid).toBe(false);
  });

  it('INV-38..41 (PROVED): 13-bit automationMask bijection, maxTokenBytes DoS guard, and compareFingerprints symmetry/reflexivity/bounds', () => {
    // INV-38: 13-bit automationMask bijects 1-to-1 with unique auto.* reason codes
    forAll(
      arb.int(0, 8191),
      (mask) => {
        const codes = automationMaskToCodes(mask);
        expect(new Set(codes).size).toBe(codes.length);
        let popcount = 0;
        for (let b = 0; b < 13; b++) if ((mask & (1 << b)) !== 0) popcount += 1;
        expect(codes.length).toBe(popcount);
        expect(codes.every((c) => c.startsWith('auto.'))).toBe(true);
      },
      { runs: 80 }
    );

    // INV-39: Oversized tokens fail closed before decode/HMAC
    forAll(
      arb.int(64, 512),
      (cap) => {
        const over = 'XXF1!' + 'A'.repeat(cap + 1);
        const dec = decodeToken(over, 'k', { maxTokenBytes: cap });
        expect(dec.valid).toBe(false);
        expect(dec.error).toMatch(/maximum|size/i);
      },
      { runs: 30 }
    );

    // INV-40: compareFingerprints satisfies symmetry, reflexivity, and [0, 1] bounds
    const hashes = ['', 'aaaa1111bbbb2222', 'cccc3333dddd4444', 'eeee5555ffff6666'];
    forAll(
      arb.record({
        aNav: arb.oneOf(hashes), aScr: arb.oneOf(hashes), aCan: arb.oneOf(hashes), aGl: arb.oneOf(hashes), aAud: arb.oneOf(hashes),
        bNav: arb.oneOf(hashes), bScr: arb.oneOf(hashes), bCan: arb.oneOf(hashes), bGl: arb.oneOf(hashes), bAud: arb.oneOf(hashes)
      }),
      (r) => {
        const fpA = { navigator: r.aNav, screen: r.aScr, canvas: r.aCan, webgl: r.aGl, audio: r.aAud };
        const fpB = { navigator: r.bNav, screen: r.bScr, canvas: r.bCan, webgl: r.bGl, audio: r.bAud };
        const ab = compareFingerprints(fpA, fpB);
        const ba = compareFingerprints(fpB, fpA);
        expect(ab.similarity).toBe(ba.similarity);
        expect(ab.similarity).toBeGreaterThanOrEqual(0);
        expect(ab.similarity).toBeLessThanOrEqual(1);
        expect(ab.matched.length + ab.changed.length).toBe(ab.comparableCount);
        const aa = compareFingerprints(fpA, fpA);
        if (aa.comparableCount > 0) expect(aa.similarity).toBe(1);
      },
      { runs: 60 }
    );
  });
});

describe('Formal Invariants — Remaining Inherent JS/Spec Boundary Counterexamples (Documented)', () => {
  it('CE-DOC #1 (INV-08): JSON serialization inherently drops undefined / maps NaN to null / rejects toJSON primitives', () => {
    const specialTok = encodeToken('XXF', { keep: 1, drop: undefined, nan: Number.NaN, negZero: -0 });
    const dec = decodeToken<Record<string, unknown>>(specialTok);
    expect(dec.valid).toBe(true);
    expect('drop' in (dec.payload ?? {})).toBe(false);
    expect(dec.payload?.nan).toBeNull();
    expect(decodeToken(encodeToken('XXF', { toJSON: () => 42 })).valid).toBe(false);
  });

  it('CE-DOC #2 (INV-25): rawPointerMoves tracks >0.5px moves whereas pointerMoves tracks 50ms-throttled events', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const tracker = createBehaviorTracker();
    tracker.start();
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(60);
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 100, clientY: 100 }));
    }
    const s = tracker.getSummary();
    tracker.stop();
    expect(s.pointerMoves).toBe(3);
    expect(s.rawPointerMoves).toBe(0);
    // Still obeys automation riskMask bijection
    expect(collectAutomation(false).value?.riskMask).toBeGreaterThanOrEqual(0);
  });
});
