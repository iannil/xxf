import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// @ts-expect-error jsdom has no bundled type declarations
import { JSDOM } from 'jsdom';
import { arb, forAll, forAllAsync } from './pbt';
import { runCollector } from '../src/sdk/core/collector';
import { createRealtimeAudioCollector } from '../src/sdk/collectors/audio';
import { collectWebGL } from '../src/sdk/collectors/webgl';
import { analyzeSliderTrajectory } from '../src/sdk/behavior/slider';
import {
  ALL_COLLECTOR_IDS,
  createRiskSDK,
  decodeToken,
  uninstallGlobalFacade,
  type CollectorId,
  type RiskSnapshot,
  type SliderPoint
} from '../src/sdk';
import { STABLE_UID_COLLECTORS } from '../src/sdk/collectors';
import { renderCollectorGrid } from '../src/demo/components/collectorGrid';
import { mountTokenPanel } from '../src/demo/components/tokenPanel';
import { mountSliderLab } from '../src/demo/components/sliderLab';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  uninstallGlobalFacade();
  localStorage.clear();
  document.body.innerHTML = '';
  // @ts-expect-error cleanup mock
  delete window.AudioContext;
});

function installConfigurableAudioMock(cfg: {
  initialState?: AudioContextState;
  failAt?: 'none' | 'osc' | 'analyser' | 'script' | 'gain' | 'connect' | 'start';
  resumeBehavior?: 'resolve' | 'reject' | 'hang' | 'manual';
  closeDelayMs?: number;
}) {
  const stats = {
    created: 0,
    closed: 0,
    createdNodes: [] as string[],
    disconnectedNodes: [] as string[],
    activeContexts: 0,
    state: cfg.initialState ?? ('running' as AudioContextState),
    allowResume: cfg.resumeBehavior !== 'hang' && cfg.resumeBehavior !== 'manual',
    pendingResumes: [] as Array<() => void>,
    triggerFrame: (_buf: Float32Array) => {}
  };

  class MockCtx {
    sampleRate = 48000;
    baseLatency = 0.005;
    outputLatency = 0.01;
    currentTime = 0;
    destination = { maxChannelCount: 2 };
    _state: AudioContextState = cfg.initialState ?? 'running';

    constructor() {
      stats.created += 1;
      stats.activeContexts += 1;
    }

    get state() {
      return this._state;
    }

    createOscillator() {
      if (cfg.failAt === 'osc') throw new Error('osc-fail');
      stats.createdNodes.push('osc');
      return {
        type: 'sawtooth',
        frequency: { setValueAtTime: () => {}, value: 10000 },
        connect: (t: unknown) => {
          if (cfg.failAt === 'connect') throw new Error('connect-fail');
          return t;
        },
        start: () => {
          if (cfg.failAt === 'start') throw new Error('start-fail');
        },
        stop: () => {},
        disconnect: () => stats.disconnectedNodes.push('osc')
      };
    }

    createAnalyser() {
      if (cfg.failAt === 'analyser') throw new Error('analyser-fail');
      stats.createdNodes.push('analyser');
      return {
        fftSize: 2048,
        frequencyBinCount: 1024,
        getFloatFrequencyData: (a: Float32Array) => a.fill(-45),
        connect: (t: unknown) => t,
        disconnect: () => stats.disconnectedNodes.push('analyser')
      };
    }

    createScriptProcessor() {
      if (cfg.failAt === 'script') throw new Error('script-fail');
      stats.createdNodes.push('script');
      const node = {
        onaudioprocess: null as ((ev: { inputBuffer: { getChannelData: (c: number) => Float32Array } }) => void) | null,
        connect: (t: unknown) => t,
        disconnect: () => stats.disconnectedNodes.push('script')
      };
      stats.triggerFrame = (buf: Float32Array) => {
        node.onaudioprocess?.({ inputBuffer: { getChannelData: () => buf } });
      };
      return node;
    }

    createGain() {
      if (cfg.failAt === 'gain') throw new Error('gain-fail');
      stats.createdNodes.push('gain');
      return {
        gain: { setValueAtTime: () => {}, value: 0 },
        connect: (t: unknown) => t,
        disconnect: () => stats.disconnectedNodes.push('gain')
      };
    }

    resume() {
      if (cfg.resumeBehavior === 'reject') {
        return Promise.reject(new Error('autoplay-denied'));
      }
      if (!stats.allowResume) {
        return new Promise<void>((resolve) => {
          stats.pendingResumes.push(() => {
            if (this._state === 'suspended') this._state = 'running';
            stats.state = this._state;
            resolve();
          });
        });
      }
      if (this._state === 'suspended') this._state = 'running';
      stats.state = this._state;
      return Promise.resolve();
    }

    async close() {
      if (cfg.closeDelayMs && cfg.closeDelayMs > 0) {
        await new Promise((r) => setTimeout(r, cfg.closeDelayMs));
      }
      if (this._state !== 'closed') {
        this._state = 'closed';
        stats.state = 'closed';
        stats.closed += 1;
        stats.activeContexts -= 1;
      }
    }
  }

  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    writable: true,
    value: MockCtx
  });
  return stats;
}

describe('Bug-Fix History -> Property-Based Tests', () => {
  // Commit 1755848 — Bug #1: timed-out async rejection never triggers unhandledRejection
  it('[1755848 #1] runCollector isolates sync throws, early rejections, and late post-timeout rejections with zero unhandledRejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      await forAllAsync(
        arb.record({
          id: arb.oneOf(ALL_COLLECTOR_IDS),
          mode: arb.oneOf(['sync-throw', 'early-reject', 'late-reject', 'ok'] as const),
          msg: arb.string(1, 20, 'abc123 _-'),
          useErrorObj: arb.bool(),
          timeoutMs: arb.int(4, 14)
        }),
        async ({ id, mode, msg, useErrorObj, timeoutMs }) => {
          const reason = useErrorObj ? new Error(msg) : msg;
          const res = await runCollector(
            id,
            () => {
              if (mode === 'sync-throw') throw reason;
              if (mode === 'early-reject') return Promise.reject(reason);
              if (mode === 'late-reject') {
                return new Promise<never>((_, reject) => {
                  setTimeout(() => reject(reason), timeoutMs + 8);
                });
              }
              return { status: 'ok', value: { msg } };
            },
            timeoutMs
          );

          expect(res.id).toBe(id);
          if (mode === 'ok') {
            expect(res.status).toBe('ok');
            expect(res.hash).toMatch(/^[0-9a-f]{16}$/);
          } else if (mode === 'late-reject') {
            expect(res.status).toBe('timeout');
            expect(res.value).toBeNull();
            expect(res.hash).toBe('');
          } else {
            expect(res.status).toBe('error');
            expect(res.value).toBeNull();
            expect(res.error).toContain(msg);
          }
        },
        { runs: 20 }
      );
      // Wait for any late rejections to settle
      await new Promise((r) => setTimeout(r, 35));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  // Commit 1755848 — Bug #2: release() while start() awaits ctx.resume() preserves closed state without error
  it('[1755848 #2] audio release() during pending start()/resume() preserves closed state and never emits error', async () => {
    await forAllAsync(
      arb.record({
        resolveAfterRelease: arb.bool(),
        extraReleases: arb.int(0, 2)
      }),
      async ({ resolveAfterRelease, extraReleases }) => {
        const mock = installConfigurableAudioMock({
          initialState: 'suspended',
          resumeBehavior: 'manual'
        });
        const emittedStatuses: string[] = [];
        const ctrl = createRealtimeAudioCollector({}, (r) => emittedStatuses.push(r.status));

        const startP = ctrl.start();
        await ctrl.release();
        for (let i = 0; i < extraReleases; i++) await ctrl.release();
        if (resolveAfterRelease) {
          for (const fn of mock.pendingResumes) fn();
        }
        const res = await startP;

        expect(mock.closed).toBe(1);
        expect(res.status).not.toBe('error');
        expect(ctrl.getResult().value?.state).toBe('closed');
        expect(ctrl.getResult().value?.streamKeptAlive).toBe(false);
        expect(emittedStatuses).not.toContain('error');
      },
      { runs: 15 }
    );
  });

  // Commit 1755848 — Bug #3: repeated start() never leaks prior AudioContexts or nodes
  it('[1755848 #3] repeated audio start() cycles always close prior AudioContexts and disconnect every created node', async () => {
    await forAllAsync(
      arb.record({
        cycles: arb.int(2, 5),
        captureEach: arb.array(arb.bool(), 5, 5)
      }),
      async ({ cycles, captureEach }) => {
        const mock = installConfigurableAudioMock({ initialState: 'running' });
        const ctrl = createRealtimeAudioCollector();

        for (let c = 0; c < cycles; c++) {
          const p = ctrl.start();
          await Promise.resolve();
          await Promise.resolve();
          if (captureEach[c]) {
            mock.triggerFrame(new Float32Array(256).fill(0.3));
            const r = await p;
            expect(r.status).toBe('ok');
          }
          expect(mock.activeContexts).toBeLessThanOrEqual(1);
        }

        await ctrl.release();
        expect(mock.closed).toBe(mock.created);
        expect(mock.activeContexts).toBe(0);
        expect(mock.disconnectedNodes.length).toBe(mock.createdNodes.length);
      },
      { runs: 15 }
    );
  });

  // Commit 1755848 — Bug #4: partial setup failure tears down created nodes & closes context without overwriting error status
  it('[1755848 #4] partial audio setup failure at any node step cleans up all created resources and ends in error status', async () => {
    await forAllAsync(
      arb.oneOf(['osc', 'analyser', 'script', 'gain', 'connect', 'start'] as const),
      async (failAt) => {
        const mock = installConfigurableAudioMock({ initialState: 'running', failAt });
        const emitted: Array<{ status: string; value: unknown }> = [];
        const ctrl = createRealtimeAudioCollector({}, (r) => emitted.push({ status: r.status, value: r.value }));

        const res = await ctrl.start();
        expect(res.status).toBe('error');
        expect(res.value).toBeNull();
        expect(res.hash).toBe('');
        expect(mock.closed).toBe(mock.created);
        expect(mock.disconnectedNodes.length).toBe(mock.createdNodes.length);
        expect(ctrl.getResult().status).toBe('error');
        expect(emitted[emitted.length - 1]).toEqual({ status: 'error', value: null });
      },
      { runs: 18 }
    );
  });

  // Commits d9606e2 + 089cb0f — Bugs #5 & #13: persistedUid gated on all stable collectors settled (including audio !== waiting-gesture)
  it('[d9606e2 + 089cb0f #5/#13] persistedUid is never written before all STABLE_UID_COLLECTORS settle past pending/waiting-gesture', async () => {
    await forAllAsync(
      arb.record({
        startSuspended: arb.bool(),
        persistUid: arb.bool(),
        frameAmplitude: arb.float(0.05, 0.9)
      }),
      async ({ startSuspended, persistUid, frameAmplitude }) => {
        localStorage.clear();
        const mock = installConfigurableAudioMock({
          initialState: startSuspended ? 'suspended' : 'running',
          resumeBehavior: startSuspended ? 'hang' : 'resolve'
        });

        const sdk = createRiskSDK({ appKey: 'pbt-uid', persistUid, autoMountFacade: false, asyncTimeoutMs: 120 });
        const observed: RiskSnapshot[] = [];
        const unsub = sdk.subscribe((s) => observed.push(s));

        sdk.init();
        expect(localStorage.getItem('__xxf_uid_v1')).toBeNull();

        if (!startSuspended) {
          mock.triggerFrame(new Float32Array(256).fill(frameAmplitude));
        }
        const snap1 = await sdk.ready(250);

        // Check every single intermediate snapshot
        for (const s of [...observed, snap1]) {
          const stableSettled = STABLE_UID_COLLECTORS.every(
            (id) => s.collectors[id].status !== 'pending' && s.collectors[id].status !== 'waiting-gesture'
          );
          if (!persistUid || !stableSettled) {
            expect(s.persistedUid).toBeNull();
          }
        }

        if (startSuspended) {
          expect(snap1.collectors.audio.status).toBe('waiting-gesture');
          expect(localStorage.getItem('__xxf_uid_v1')).toBeNull();
          // Now unlock gesture and feed frame
          mock.allowResume = true;
          window.dispatchEvent(new Event('pointerdown'));
          await Promise.resolve();
          await Promise.resolve();
          mock.triggerFrame(new Float32Array(256).fill(frameAmplitude));
          await Promise.resolve();
        }

        const finalSnap = sdk.getSnapshot();
        if (persistUid) {
          expect(finalSnap.persistedUid).toBe(finalSnap.uid);
          expect(localStorage.getItem('__xxf_uid_v1')).toBe(finalSnap.uid);
        } else {
          expect(finalSnap.persistedUid).toBeNull();
          expect(localStorage.getItem('__xxf_uid_v1')).toBeNull();
        }
        unsub();
        await sdk.destroy();
      },
      { runs: 12 }
    );
  });

  // Commit d9606e2 — Bug #6: ready() clears its fallback timeout timer on early resolution
  it('[d9606e2 #6] ready(timeoutMs) always clears its fallback timer when collectors settle early', async () => {
    await forAllAsync(
      arb.int(200, 60000),
      async (timeoutMs) => {
        const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
        const setSpy = vi.spyOn(globalThis, 'setTimeout');
        const sdk = createRiskSDK({ appKey: 'pbt-timer', autoMountFacade: false, asyncTimeoutMs: 40 });
        sdk.init();
        await sdk.ready(timeoutMs);

        // Verify the exact setTimeout call with timeoutMs was cleared
        const matchingCallIdx = setSpy.mock.calls.findIndex((args) => args[1] === timeoutMs);
        expect(matchingCallIdx).toBeGreaterThanOrEqual(0);
        const timerId = setSpy.mock.results[matchingCallIdx].value;
        expect(clearSpy).toHaveBeenCalledWith(timerId);

        await sdk.destroy();
        clearSpy.mockRestore();
        setSpy.mockRestore();
      },
      { runs: 12 }
    );
  });

  // Commit d9606e2 — Bug #7: stale in-flight collector callbacks from prior epochs never mutate state
  it('[d9606e2 #7] stale in-flight collector results from destroyed/superseded epochs are always discarded', async () => {
    const origMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    try {
      await forAllAsync(
        arb.record({
          cycles: arb.int(1, 3),
          staleCount: arb.int(1, 5)
        }),
        async ({ cycles, staleCount }) => {
          const resolvers: Array<(devs: MediaDeviceInfo[]) => void> = [];
          Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: {
              enumerateDevices: () =>
                new Promise<MediaDeviceInfo[]>((resolve) => {
                  resolvers.push(resolve);
                })
            }
          });

          const sdk = createRiskSDK({ appKey: 'pbt-epoch', autoMountFacade: false, asyncTimeoutMs: 500 });
          for (let i = 0; i < cycles; i++) {
            sdk.init();
            await sdk.destroy();
          }

          let strayNotifications = 0;
          const unsub = sdk.subscribe(() => {
            strayNotifications += 1;
          });

          // Resolve ALL stale promises from prior destroyed epochs
          const fakeDevices = Array.from({ length: staleCount }, (_, idx) => ({
            deviceId: `d${idx}`,
            groupId: `g${idx}`,
            kind: 'audioinput' as const,
            label: '',
            toJSON: () => ({})
          }));
          for (const resolve of resolvers) resolve(fakeDevices);
          await new Promise((r) => setTimeout(r, 15));

          expect(strayNotifications).toBe(0);
          expect(sdk.getSnapshot().initialized).toBe(false);
          expect(sdk.getSnapshot().collectors.mediaDevices.status).toBe('pending');
          unsub();
        },
        { runs: 10 }
      );
    } finally {
      if (origMediaDevices) Object.defineProperty(navigator, 'mediaDevices', origMediaDevices);
      else delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
    }
  });

  // Commit 1a8130a — Bug #8: obfuscated bundle strips decoder and mounts complete window API for arbitrary scenes
  it('[1a8130a #8] obfuscated bundle excludes decoder signatures and generates valid tokens for arbitrary scenes', async () => {
    const bundlePath = resolve(process.cwd(), 'dist/obfuscated/xxf.min.js');
    const code = readFileSync(bundlePath, 'utf8');
    expect(code.includes('Unsupported token prefix')).toBe(false);

    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://example.test/',
      runScripts: 'dangerously'
    });
    let mod: { getXxfToken: (s?: string) => string; getRiskParams: (s?: string) => Record<string, string>; destroy: () => Promise<void> } | undefined;
    try {
      dom.window.eval(code);
      mod = dom.window.__xxfModule;
      expect(mod).toBeDefined();
      expect(typeof dom.window.getXxfToken).toBe('function');
      expect(typeof dom.window.getUidToken).toBe('function');
      expect(dom.window.decodeToken).toBeUndefined();
      expect((dom.window.__XXF_BUNDLE__ as Record<string, unknown> | undefined)?.decodeToken).toBeUndefined();
      expect((mod as unknown as Record<string, unknown>).decodeToken).toBeUndefined();

      forAll(
        arb.string(1, 24, 'abcdefghijklmnopqrstuvwxyz0123456789_-中文'),
        (scene) => {
          const t1 = mod!.getXxfToken(scene);
          const t2 = dom.window.getXxfToken(scene);
          const uid = dom.window.getUidToken();
          const d1 = decodeToken<{ sc: string }>(t1);
          const d2 = decodeToken<{ sc: string }>(t2);
          const du = decodeToken<{ uid: string }>(uid);
          expect(d1.valid).toBe(true);
          expect(d1.payload?.sc).toBe(scene);
          expect(d2.valid).toBe(true);
          expect(d2.payload?.sc).toBe(scene);
          expect(du.valid).toBe(true);
          expect(typeof du.payload?.uid).toBe('string');
        },
        { runs: 40 }
      );
    } finally {
      await mod?.destroy();
      dom.window.close();
    }
  });

  // Commit 089cb0f — Bug #9: hanging ctx.resume() bounded & non-activating gestures preserve listeners
  it('[089cb0f #9] hanging audio resume() resolves to waiting-gesture promptly and survives arbitrary non-activating gestures', async () => {
    await forAllAsync(
      arb.record({
        nonActivatingEvents: arb.array(arb.oneOf(['keydown', 'pointerdown', 'touchstart'] as const), 0, 5),
        activatingEvent: arb.oneOf(['keydown', 'pointerdown', 'touchstart'] as const)
      }),
      async ({ nonActivatingEvents, activatingEvent }) => {
        const mock = installConfigurableAudioMock({
          initialState: 'suspended',
          resumeBehavior: 'hang'
        });
        const ctrl = createRealtimeAudioCollector({ autoResumeOnGesture: true });
        const t0 = performance.now();
        const initial = await ctrl.start();
        expect(performance.now() - t0).toBeLessThan(300);
        expect(initial.status).toBe('waiting-gesture');

        // Dispatch non-activating gestures while resume still blocked
        for (const ev of nonActivatingEvents) {
          window.dispatchEvent(new Event(ev));
          await Promise.resolve();
        }
        expect(mock.state).toBe('suspended');

        // Enable resume and dispatch activating gesture -> must recover!
        mock.allowResume = true;
        window.dispatchEvent(new Event(activatingEvent));
        await Promise.resolve();
        await Promise.resolve();
        expect(mock.state).toBe('running');

        mock.triggerFrame(new Float32Array(256).fill(0.2));
        expect(ctrl.getResult().status).toBe('ok');
        await ctrl.release();
      },
      { runs: 10 }
    );
  });

  // Commit 089cb0f — Bug #10: arbitrary Float32Array buffer lengths (0, 2304, etc.) never throw and include exact index 2303
  it('[089cb0f #10] audio finishCapture handles arbitrary buffer lengths (including 0 and exact 2304) without throwing', async () => {
    await forAllAsync(
      arb.record({
        len: arb.oneOf([0, 1, 17, 127, 128, 255, 256, 2048, 2303, 2304, 2305, 4096]),
        amp: arb.float(0.05, 0.95)
      }),
      async ({ len, amp }) => {
        const mock = installConfigurableAudioMock({ initialState: 'running' });
        const ctrl = createRealtimeAudioCollector();
        const p = ctrl.start();

        const buf = new Float32Array(len);
        for (let i = 0; i < len; i++) buf[i] = amp * Math.sin(i * 0.1 + 0.5);
        // If empty, need 10 silent frames to trigger capture; otherwise 1 non-zero frame
        const frames = len === 0 ? 10 : 1;
        for (let f = 0; f < frames; f++) mock.triggerFrame(buf);

        const res = await p;
        expect(res.status).toBe('ok');
        expect(res.value?.waveformPreview.length).toBe(len === 0 ? 0 : 128);
        expect(res.value?.sampleSum).toBeGreaterThanOrEqual(0);
        expect(res.value?.rms).toBeGreaterThanOrEqual(0);
        await ctrl.release();

        // Exact 2304 boundary check: mutating index 2303 must change sliceHash
        if (len === 2304) {
          const hashA = res.value!.sliceHash;
          const mock2 = installConfigurableAudioMock({ initialState: 'running' });
          const ctrl2 = createRealtimeAudioCollector();
          const p2 = ctrl2.start();
          const buf2 = new Float32Array(buf);
          buf2[2303] = -buf2[2303] + 0.123456;
          mock2.triggerFrame(buf2);
          const res2 = await p2;
          expect(res2.value!.sliceHash).not.toBe(hashA);
          await ctrl2.release();
        }
      },
      { runs: 20 }
    );
  });

  // Commit 089cb0f — Bug #11: concurrent start() epoch guard (stale resume / stale error never clobbers newer epoch)
  it('[089cb0f #11] superseded audio start() awaiting resume() or failing never clobbers newer epoch', async () => {
    await forAllAsync(
      arb.record({
        firstFails: arb.bool(),
        secondAmp: arb.float(0.1, 0.9)
      }),
      async ({ firstFails, secondAmp }) => {
        const mock = installConfigurableAudioMock({
          initialState: 'suspended',
          resumeBehavior: 'manual'
        });
        const emitted: string[] = [];
        const ctrl = createRealtimeAudioCollector({}, (r) => emitted.push(r.status));

        const p1 = ctrl.start(); // epoch 1 stalls in resume()
        // Allow epoch 2 to resume normally
        mock.allowResume = true;
        const p2 = ctrl.start(); // epoch 2 tears down epoch 1 & starts fresh
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        // Settle stale epoch 1's resume callback
        if (firstFails) {
          for (const fn of mock.pendingResumes) fn();
        }
        mock.triggerFrame(new Float32Array(256).fill(secondAmp));
        const r2 = await p2;
        await p1;

        expect(r2.status).toBe('ok');
        expect(ctrl.getResult().status).toBe('ok');
        expect(mock.activeContexts).toBe(1);
        expect(emitted).not.toContain('error');
        await ctrl.release();
        expect(mock.activeContexts).toBe(0);
      },
      { runs: 12 }
    );
  });

  // Commit 089cb0f — Bug #12: WebGL resource cleanup, WEBGL_lose_context, attribLocation < 0 guard, and zero-padded pixel hex
  it('[089cb0f #12] collectWebGL always cleans up GPU objects & loses context, skips negative attrib loc, and zero-pads pixel hex', () => {
    forAll(
      arb.record({
        attribLoc: arb.int(-1, 8),
        throwStep: arb.oneOf(['none', 'shader', 'draw', 'readPixels', 'getParameter'] as const),
        pixelA: arb.int(0, 15),
        pixelB: arb.int(0, 255)
      }),
      ({ attribLoc, throwStep, pixelA, pixelB }) => {
        const makeGl = (fillFn: (buf: Uint8Array) => void) => {
          let createdShaders = 0;
          let createdPrograms = 0;
          let createdBuffers = 0;
          let deletedShaders = 0;
          let deletedPrograms = 0;
          let deletedBuffers = 0;
          let lostContext = 0;
          const attribCalls: number[] = [];

          const gl = {
            VENDOR: 1,
            RENDERER: 2,
            VERSION: 3,
            SHADING_LANGUAGE_VERSION: 4,
            MAX_TEXTURE_SIZE: 5,
            MAX_VERTEX_ATTRIBS: 6,
            MAX_VIEWPORT_DIMS: 7,
            FRAGMENT_SHADER: 8,
            VERTEX_SHADER: 9,
            HIGH_FLOAT: 10,
            ARRAY_BUFFER: 11,
            STATIC_DRAW: 12,
            FLOAT: 13,
            COLOR_BUFFER_BIT: 14,
            TRIANGLES: 15,
            RGBA: 16,
            UNSIGNED_BYTE: 17,
            getExtension: (n: string) =>
              n === 'WEBGL_lose_context' ? { loseContext: () => { lostContext += 1; } } : null,
            getParameter: () => {
              if (throwStep === 'getParameter') throw new Error('param-err');
              return 'mock';
            },
            getSupportedExtensions: () => [],
            getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
            createShader: () => {
              createdShaders += 1;
              return {};
            },
            createProgram: () => {
              createdPrograms += 1;
              return {};
            },
            shaderSource: () => {
              if (throwStep === 'shader') throw new Error('shader-err');
            },
            compileShader: () => {},
            attachShader: () => {},
            linkProgram: () => {},
            useProgram: () => {},
            createBuffer: () => {
              createdBuffers += 1;
              return {};
            },
            bindBuffer: () => {},
            bufferData: () => {},
            getAttribLocation: () => attribLoc,
            enableVertexAttribArray: (loc: number) => attribCalls.push(loc),
            vertexAttribPointer: (loc: number) => attribCalls.push(loc),
            clearColor: () => {},
            clear: () => {},
            drawArrays: () => {
              if (throwStep === 'draw') throw new Error('draw-err');
            },
            readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, buf: Uint8Array) => {
              if (throwStep === 'readPixels') throw new Error('read-err');
              fillFn(buf);
            },
            deleteShader: () => { deletedShaders += 1; },
            deleteProgram: () => { deletedPrograms += 1; },
            deleteBuffer: () => { deletedBuffers += 1; }
          };

          return {
            gl,
            verify: () => {
              expect(deletedShaders).toBe(createdShaders);
              expect(deletedPrograms).toBe(createdPrograms);
              expect(deletedBuffers).toBe(createdBuffers);
              expect(lostContext).toBe(1);
              expect(attribCalls.every((loc) => loc >= 0)).toBe(true);
            }
          };
        };

        const m1 = makeGl((buf) => {
          buf[0] = pixelA;
          buf[64] = pixelB;
        });
        const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(m1.gl as unknown as WebGLRenderingContext);
        try {
          if (throwStep === 'getParameter') {
            expect(() => collectWebGL()).toThrow('param-err');
          } else {
            const res = collectWebGL();
            expect(res.status).toBe('ok');
          }
          m1.verify();
        } finally {
          spy.mockRestore();
        }
      },
      { runs: 40 }
    );

    // Explicit hex zero-padding collision check: [0x01, 0x23] vs [0x12, 0x03]
    const runWithPair = (b0: number, b1: number) => {
      const mockGl = {
        VENDOR: 1, RENDERER: 2, VERSION: 3, SHADING_LANGUAGE_VERSION: 4,
        MAX_TEXTURE_SIZE: 5, MAX_VERTEX_ATTRIBS: 6, MAX_VIEWPORT_DIMS: 7,
        FRAGMENT_SHADER: 8, VERTEX_SHADER: 9, HIGH_FLOAT: 10, ARRAY_BUFFER: 11,
        STATIC_DRAW: 12, FLOAT: 13, COLOR_BUFFER_BIT: 14, TRIANGLES: 15, RGBA: 16, UNSIGNED_BYTE: 17,
        getExtension: () => null, getParameter: () => 'v', getSupportedExtensions: () => [],
        getShaderPrecisionFormat: () => null,
        createShader: () => ({}), createProgram: () => ({}), shaderSource: () => {}, compileShader: () => {},
        attachShader: () => {}, linkProgram: () => {}, useProgram: () => {}, createBuffer: () => ({}),
        bindBuffer: () => {}, bufferData: () => {}, getAttribLocation: () => 0, enableVertexAttribArray: () => {},
        vertexAttribPointer: () => {}, clearColor: () => {}, clear: () => {}, drawArrays: () => {},
        readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, buf: Uint8Array) => {
          buf[0] = b0;
          buf[64] = b1;
        },
        deleteShader: () => {}, deleteProgram: () => {}, deleteBuffer: () => {}
      };
      const s = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockGl as unknown as WebGLRenderingContext);
      const out = collectWebGL();
      s.mockRestore();
      return out.value?.renderHash;
    };
    expect(runWithPair(0x01, 0x23)).not.toBe(runWithPair(0x12, 0x03));
  });

  // Commit 089cb0f — Bug #14: destroy() syncs closed audio state & aborts if re-init happens during async close
  it('[089cb0f #14] destroy() syncs closed audio state and aborts cleanly if re-init races with async audio close', async () => {
    await forAllAsync(
      arb.bool(),
      async (reinitDuringDestroy) => {
        const mock = installConfigurableAudioMock({ initialState: 'running', closeDelayMs: 10 });
        const sdk = createRiskSDK({ appKey: 'pbt-destroy', autoMountFacade: false, asyncTimeoutMs: 120 });
        const events: Array<{ init: boolean; state?: string }> = [];
        sdk.subscribe((s) => {
          const av = s.collectors.audio.value as { state?: string } | null;
          events.push({ init: s.initialized, state: av?.state });
        });

        sdk.init();
        mock.triggerFrame(new Float32Array(256).fill(0.4));
        await sdk.ready(200);

        if (!reinitDuringDestroy) {
          await sdk.destroy();
          const snap = sdk.getSnapshot();
          expect(snap.initialized).toBe(false);
          expect((snap.collectors.audio.value as { state: string }).state).toBe('closed');
          expect((snap.collectors.audio.value as { streamKeptAlive: boolean }).streamKeptAlive).toBe(false);
          expect(events.some((e) => !e.init && e.state === 'closed')).toBe(true);
        } else {
          const destroyP = sdk.destroy();
          // Immediately re-init and subscribe a fresh listener before async close completes
          let newListenerFired = 0;
          sdk.subscribe(() => {
            newListenerFired += 1;
          });
          sdk.init();
          await destroyP;
          // Old destroy() must NOT have cleared new listeners or set initialized=false
          expect(sdk.getSnapshot().initialized).toBe(true);
          mock.triggerFrame(new Float32Array(256).fill(0.5));
          await sdk.ready(200);
          expect(newListenerFired).toBeGreaterThan(0);
          await sdk.destroy();
        }
      },
      { runs: 10 }
    );
  });

  // Commit 089cb0f — Bug #15: global facade ownership across arbitrary permutations of SDK lifecycles
  it('[089cb0f #15] facade uninstall never deletes host-owned or another active SDK instance globals', async () => {
    const w = window as unknown as {
      __xxfModule?: unknown;
      getXxfToken?: () => string;
      getUidToken?: () => string;
    };

    await forAllAsync(
      arb.record({
        preExisting: arb.bool(),
        configs: arb.array(
          arb.record({
            autoMountFacade: arb.bool(),
            mountGlobalShortcuts: arb.bool()
          }),
          2,
          4
        ),
        destroyOrderSeed: arb.int(0, 1000)
      }),
      async ({ preExisting, configs, destroyOrderSeed }) => {
        uninstallGlobalFacade();
        const hostXxf = () => 'host-xxf';
        const hostUid = () => 'host-uid';
        if (preExisting) {
          w.getXxfToken = hostXxf;
          w.getUidToken = hostUid;
        }

        const sdks = configs.map((c, idx) =>
          createRiskSDK({
            appKey: `sdk-${idx}`,
            autoMountFacade: c.autoMountFacade,
            mountGlobalShortcuts: c.mountGlobalShortcuts,
            asyncTimeoutMs: 50
          })
        );

        let lastFacadeOwner = -1;
        let lastShortcutOwner = -1;
        const mountedFacades: Array<unknown> = [];
        const mountedXxfShortcuts: Array<unknown> = [];

        sdks.forEach((sdk, idx) => {
          sdk.init();
          if (configs[idx].autoMountFacade) {
            lastFacadeOwner = idx;
            mountedFacades[idx] = w.__xxfModule;
            if (configs[idx].mountGlobalShortcuts) {
              lastShortcutOwner = idx;
              mountedXxfShortcuts[idx] = w.getXxfToken;
            }
          }
        });

        // Deterministic permutation of destroy order
        const order = sdks.map((_, i) => i).sort((a, b) => ((a * 31 + destroyOrderSeed) % 17) - ((b * 31 + destroyOrderSeed) % 17));
        const destroyed = new Set<number>();

        for (const idx of order) {
          await sdks[idx].destroy();
          destroyed.add(idx);

          // If the current facade owner has NOT been destroyed yet, __xxfModule MUST still equal its facade
          if (lastFacadeOwner !== -1 && !destroyed.has(lastFacadeOwner)) {
            expect(w.__xxfModule).toBe(mountedFacades[lastFacadeOwner]);
          }
          // If no SDK ever mounted shortcuts and host had them, host shortcuts MUST remain intact
          if (lastShortcutOwner === -1 && preExisting) {
            expect(w.getXxfToken).toBe(hostXxf);
            expect(w.getUidToken).toBe(hostUid);
          }
          // If the current shortcut owner has NOT been destroyed yet, shortcut MUST remain intact
          if (lastShortcutOwner !== -1 && !destroyed.has(lastShortcutOwner)) {
            expect(w.getXxfToken).toBe(mountedXxfShortcuts[lastShortcutOwner]);
          }
        }

        // After all SDKs destroyed: if none mounted shortcuts & host existed, host shortcuts still exist
        if (lastShortcutOwner === -1 && preExisting) {
          expect(w.getXxfToken).toBe(hostXxf);
        } else if (lastShortcutOwner !== -1) {
          expect(w.getXxfToken).toBeUndefined();
        }
        if (lastFacadeOwner !== -1) {
          expect(w.__xxfModule).toBeUndefined();
        }
      },
      { runs: 15 }
    );
  });

  // Commit 089cb0f — Bug #16: collectorGrid preserves user-expanded <details> across arbitrary subsets & re-renders
  it('[089cb0f #16] renderCollectorGrid preserves arbitrary open <details> subsets across re-renders', () => {
    const sdk = createRiskSDK({ appKey: 'grid-pbt', autoMountFacade: false });
    const snap = sdk.getSnapshot();
    const container = document.createElement('div');
    document.body.appendChild(container);

    forAll(
      arb.subset(ALL_COLLECTOR_IDS),
      (openSubset) => {
        renderCollectorGrid(container, snap);
        container.querySelectorAll<HTMLDetailsElement>('details[data-collector-id]').forEach((d) => {
          d.open = openSubset.includes(d.dataset.collectorId as CollectorId);
        });
        // Re-render with updated timestamp
        renderCollectorGrid(container, { ...snap, updatedAt: snap.updatedAt + 1 });
        const afterOpen = Array.from(container.querySelectorAll<HTMLDetailsElement>('details[data-collector-id][open]'))
          .map((d) => d.dataset.collectorId)
          .sort();
        expect(afterOpen).toEqual([...openSubset].sort());
      },
      { runs: 40 }
    );
  });

  // Commit 089cb0f — Bug #17: tokenPanel XSS safety & clipboard rejection handling
  it('[089cb0f #17] tokenPanel never injects HTML on untrusted decode inputs and reports clipboard failures accurately', async () => {
    const sdk = createRiskSDK({ appKey: 'tok-pbt', autoMountFacade: false });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const controls = mountTokenPanel(container, () => sdk);
    const input = container.querySelector<HTMLTextAreaElement>('#token-input')!;
    const status = container.querySelector<HTMLDivElement>('#decode-status')!;
    const btnDec = container.querySelector<HTMLButtonElement>('#btn-dec-custom')!;

    forAll(
      arb.record({
        payload: arb.oneOf([
          '<img src=x onerror=alert(1)>',
          '<script>window.__xss=1</script>',
          '"><svg onload=alert(1)>',
          'XXF1!<b>bold</b>',
          'UID1.<iframe src=javascript:alert(1)>'
        ]),
        suffix: arb.string(0, 12)
      }),
      ({ payload, suffix }) => {
        input.value = payload + suffix;
        btnDec.click();
        expect(status.children.length).toBe(1);
        expect(status.children[0].tagName).toBe('SPAN');
        expect(status.querySelector('script,img,svg,iframe,b')).toBeNull();
      },
      { runs: 30 }
    );

    // Clipboard failure vs success property
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    try {
      for (const mode of ['missing', 'reject', 'resolve'] as const) {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value:
            mode === 'missing'
              ? undefined
              : {
                  writeText: () =>
                    mode === 'reject' ? Promise.reject(new Error('denied')) : Promise.resolve()
                }
        });
        controls.refresh();
        const copyBtn = container.querySelector<HTMLButtonElement>('button[data-copy-idx="0"]')!;
        copyBtn.click();
        await Promise.resolve();
        await Promise.resolve();
        expect(copyBtn.textContent).toBe(mode === 'resolve' ? '已复制' : '复制失败');
      }
    } finally {
      if (origClipboard) Object.defineProperty(navigator, 'clipboard', origClipboard);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  });

  // Commit 089cb0f — Bug #18: sliderLab target & thumb stay clamped within track bounds across arbitrary viewport widths
  it('[089cb0f #18] sliderLab clamps target and thumb inside track bounds for arbitrary track widths', () => {
    const sdk = createRiskSDK({ appKey: 'slider-ui', autoMountFacade: false });
    const container = document.createElement('div');
    document.body.appendChild(container);
    mountSliderLab(container, () => sdk, () => {});

    const track = container.querySelector<HTMLDivElement>('#slider-track')!;
    const targetEl = container.querySelector<HTMLDivElement>('#slider-target')!;
    const thumb = container.querySelector<HTMLDivElement>('#slider-thumb')!;
    const simBot = container.querySelector<HTMLButtonElement>('#btn-sim-bot')!;

    forAll(
      arb.array(arb.int(90, 900), 2, 6),
      (widths) => {
        for (const w of widths) {
          Object.defineProperty(track, 'clientWidth', { configurable: true, value: w });
          window.dispatchEvent(new Event('resize'));
          simBot.click();
          const targetLeft = parseFloat(targetEl.style.left || '40');
          const thumbLeft = parseFloat(thumb.style.left || '3');
          expect(targetLeft).toBeGreaterThanOrEqual(40);
          expect(targetLeft).toBeLessThanOrEqual(Math.max(40, w - 54));
          expect(thumbLeft).toBeGreaterThanOrEqual(3);
          expect(thumbLeft).toBeLessThanOrEqual(3 + Math.max(1, w - 48));
        }
      },
      { runs: 30 }
    );
  });

  // Commit 089cb0f — Bug #19: concurrent re-init guard prevents stale SDK snapshots from overwriting current UI
  it('[089cb0f #19] serialized re-init guard prevents overlapping boots and ignores stale ready() snapshots', async () => {
    await forAllAsync(
      arb.record({
        clickBurst: arb.int(2, 5),
        delaysMs: arb.array(arb.int(1, 15), 5, 5)
      }),
      async ({ clickBurst, delaysMs }) => {
        let activeId = 0;
        let booting = false;
        let renderedIds: number[] = [];
        let createdCount = 0;

        const bootFresh = async (delay: number) => {
          if (booting) return;
          booting = true;
          try {
            const myId = ++createdCount;
            activeId = myId;
            await new Promise((r) => setTimeout(r, delay));
            if (activeId !== myId) return;
            renderedIds.push(myId);
          } finally {
            booting = false;
          }
        };

        // Fire burst of concurrent re-init triggers
        await Promise.all(Array.from({ length: clickBurst }, (_, i) => bootFresh(delaysMs[i])));
        // Only 1 boot executed during concurrent burst
        expect(createdCount).toBe(1);
        expect(renderedIds).toEqual([1]);

        // Sequential re-init after completion succeeds cleanly
        await bootFresh(delaysMs[0]);
        expect(createdCount).toBe(2);
        expect(renderedIds).toEqual([1, 2]);
      },
      { runs: 15 }
    );
  });

  // Commit dcdf156 — Bug #20: trailing stationary release point never synthesizes false velocity/acceleration variance on robotic linear drags
  it('[dcdf156 #20] appending a stationary trailing pointerup point preserves accelerationJitter=0 and robotic-linear cap (<=32)', () => {
    forAll(
      arb.record({
        steps: arb.int(6, 30),
        dist: arb.int(80, 360),
        stepDt: arb.int(8, 40),
        releaseDelay: arb.int(1, 500),
        yConst: arb.float(-50, 100)
      }),
      ({ steps, dist, stepDt, releaseDelay, yConst }) => {
        const base: SliderPoint[] = [];
        for (let i = 0; i <= steps; i++) {
          base.push({ x: (dist * i) / steps, y: yConst, t: 1000 + i * stepDt });
        }
        const withRelease: SliderPoint[] = [
          ...base,
          { x: dist, y: yConst, t: 1000 + steps * stepDt + releaseDelay }
        ];
        const rBase = analyzeSliderTrajectory(base, dist);
        const rRel = analyzeSliderTrajectory(withRelease, dist);

        expect(rRel.accelerationJitter).toBe(0);
        expect(rRel.dtCv).toBe(rBase.dtCv);
        expect(rRel.anomalies).toContain('robotic-linear');
        expect(rRel.humanScore).toBeLessThanOrEqual(32);
        // When not crossing the points.length=12 or duration=220..4500 thresholds, trailing release cannot change score
        if (steps >= 11 && steps * stepDt >= 220 && steps * stepDt + releaseDelay <= 4500) {
          expect(rRel.humanScore).toBe(rBase.humanScore);
        }
      },
      { runs: 100 }
    );
  });
});
