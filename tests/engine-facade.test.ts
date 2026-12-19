import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRiskSDK, decodeToken, uninstallGlobalFacade } from '../src/sdk';

function installSimpleMockAudioContext(
  initialState: AudioContextState = 'running',
  options: { hangResumeUntilAllowed?: boolean } = {}
) {
  let state: AudioContextState = initialState;
  let allowResume = !options.hangResumeUntilAllowed;
  let onProcess: ((ev: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null = null;

  class MockAudioContext {
    sampleRate = 48000;
    baseLatency = 0.005;
    outputLatency = 0.01;
    currentTime = 0;
    destination = { maxChannelCount: 2 };
    get state() {
      return state;
    }
    createOscillator() {
      return {
        type: 'sawtooth',
        frequency: { setValueAtTime: () => {}, value: 10000 },
        connect: (t: unknown) => t,
        start: () => {},
        stop: () => {},
        disconnect: () => {}
      };
    }
    createAnalyser() {
      return {
        fftSize: 2048,
        frequencyBinCount: 1024,
        getFloatFrequencyData: (arr: Float32Array) => arr.fill(-50),
        connect: (t: unknown) => t,
        disconnect: () => {}
      };
    }
    createScriptProcessor() {
      const node = {
        set onaudioprocess(fn: typeof onProcess) {
          onProcess = fn;
        },
        get onaudioprocess() {
          return onProcess;
        },
        connect: (t: unknown) => t,
        disconnect: () => {}
      };
      return node;
    }
    createGain() {
      return {
        gain: { setValueAtTime: () => {}, value: 0 },
        connect: (t: unknown) => t,
        disconnect: () => {}
      };
    }
    resume() {
      if (!allowResume) {
        return new Promise<void>(() => {});
      }
      if (state === 'suspended') {
        state = 'running';
      }
      return Promise.resolve();
    }
    async close() {
      state = 'closed';
    }
  }

  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    writable: true,
    value: MockAudioContext
  });

  return {
    getState: () => state,
    setAllowResume: (val: boolean) => {
      allowResume = val;
    },
    triggerAudioFrame: (val = 0.3) => {
      onProcess?.({
        inputBuffer: {
          getChannelData: () => new Float32Array(4096).fill(val)
        }
      });
    }
  };
}

afterEach(() => {
  uninstallGlobalFacade();
  localStorage.clear();
  // @ts-expect-error clean mock
  delete window.AudioContext;
});

describe('RiskEngine + XXF global facade', () => {
  it('supports synchronous getXxfToken/getUidToken/getRiskHeaders, mounts __xxfModule, and updates on slider completion', async () => {
    const sdk = createRiskSDK({ appKey: 'test-app', asyncTimeoutMs: 200 });
    const notifications: number[] = [];
    const unsubscribe = sdk.subscribe((snap) => notifications.push(snap.updatedAt));

    sdk.init();

    // Global XXF facade mounted immediately
    const w = window as unknown as {
      __xxfModule?: { getXxfToken: (s?: string) => string; getUidToken: () => string };
      getXxfToken?: (s?: string) => string;
      getUidToken?: () => string;
    };
    expect(w.__xxfModule).toBeDefined();
    expect(typeof w.getXxfToken).toBe('function');
    expect(typeof w.getUidToken).toBe('function');

    // Sync token available immediately before ready() resolves
    const earlyToken = sdk.getXxfToken('login');
    const decodedEarly = decodeToken<{ sc: string; app: string; uid: string }>(earlyToken);
    expect(decodedEarly.valid).toBe(true);
    expect(decodedEarly.payload?.sc).toBe('login');
    expect(decodedEarly.payload?.app).toBe('test-app');

    const snapshot = await sdk.ready(500);
    expect(snapshot.initialized).toBe(true);
    expect(snapshot.uid).toMatch(/^[0-9a-f]{32}$/);
    expect(snapshot.collectors.navigator.status).toBe('ok');
    expect(snapshot.collectors.screen.status).toBe('ok');
    expect(notifications.length).toBeGreaterThan(0);

    // Record a slider trajectory and verify it appears in subsequent XXF & xxf-bh tokens
    const session = sdk.createSliderSession(180);
    session.start(0, 20, 1000);
    for (let i = 1; i <= 15; i++) {
      session.move(i * 12, 20 + Math.sin(i) * 2, 1000 + i * 30);
    }
    session.end(180, 21, 1500);

    const headers = sdk.getRiskHeaders('slider_verify');
    expect(headers['xxf-ua'].startsWith('XXF1!')).toBe(true);
    expect(headers['xxf-bh'].startsWith('BH1!')).toBe(true);
    expect(headers['xxf-uid'].startsWith('UID1.')).toBe(true);
    expect(headers['xxf-token'].startsWith('XXF1!')).toBe(true);

    const decodedUa = decodeToken<{ sl: { ok: boolean; hs: number } | null }>(headers['xxf-ua']);
    expect(decodedUa.valid).toBe(true);
    expect(decodedUa.payload?.sl?.ok).toBe(true);
    expect((decodedUa.payload?.sl?.hs ?? 0) > 50).toBe(true);

    const decodedBh = decodeToken<{ sl: { compactTrail: unknown[] } | null }>(headers['xxf-bh']);
    expect(decodedBh.valid).toBe(true);
    expect((decodedBh.payload?.sl?.compactTrail.length ?? 0) > 0).toBe(true);

    const decodedUid = decodeToken<{ uid: string }>(w.getUidToken!());
    expect(decodedUid.valid).toBe(true);
    expect(decodedUid.payload?.uid).toBe(snapshot.uid);

    unsubscribe();
    await sdk.destroy();
    expect(w.__xxfModule).toBeUndefined();
  });

  it('respects autoMountFacade/mountGlobalShortcuts options and implicit init via ready()', async () => {
    const sdkNoMount = createRiskSDK({
      appKey: 'silent-app',
      autoMountFacade: false,
      persistUid: false,
      asyncTimeoutMs: 100
    });
    const snap = await sdkNoMount.ready(300);
    expect(snap.initialized).toBe(true);
    expect(snap.persistedUid).toBeNull();

    const w = window as unknown as {
      __xxfModule?: unknown;
      getXxfToken?: unknown;
      getUidToken?: unknown;
    };
    expect(w.__xxfModule).toBeUndefined();
    expect(w.getXxfToken).toBeUndefined();
    await sdkNoMount.destroy();

    const sdkNoShortcuts = createRiskSDK({
      appKey: 'facade-only',
      autoMountFacade: true,
      mountGlobalShortcuts: false,
      asyncTimeoutMs: 100
    });
    sdkNoShortcuts.init();
    sdkNoShortcuts.init(); // idempotent
    expect(w.__xxfModule).toBeDefined();
    expect(w.getXxfToken).toBeUndefined();
    expect(w.getUidToken).toBeUndefined();
    await sdkNoShortcuts.destroy();
  });

  it('dist-entry auto-initializes and exposes __XXF_CREATE__ without importing decoder', async () => {
    const w = window as unknown as {
      __XXF_NO_AUTO_INIT__?: boolean;
      __XXF_CREATE__?: unknown;
      __xxfModule?: { getXxfToken: (s?: string) => string; destroy: () => Promise<void> };
      getXxfToken?: (s?: string) => string;
    };
    delete w.__XXF_NO_AUTO_INIT__;
    await import('../src/sdk/dist-entry');
    expect(typeof w.__XXF_CREATE__).toBe('function');
    expect(w.__xxfModule).toBeDefined();
    expect(typeof w.getXxfToken).toBe('function');
    const tok = w.__xxfModule!.getXxfToken('dist');
    expect(tok.startsWith('XXF1!')).toBe(true);
    await w.__xxfModule!.destroy();
  });

  it('persists uid only after stable collectors settle and reuses it in subsequent SDK instances', async () => {
    const sdk1 = createRiskSDK({ appKey: 'persist-app-1', persistUid: true, asyncTimeoutMs: 200 });
    const seenDuringInit: Array<{ persistedUid: string | null; allStableSettled: boolean }> = [];
    const stableIds = ['navigator', 'screen', 'canvas', 'webgl', 'fonts', 'mediaCodecs', 'audio'] as const;

    const unsub = sdk1.subscribe((snap) => {
      const allStableSettled = stableIds.every((id) => snap.collectors[id].status !== 'pending');
      seenDuringInit.push({ persistedUid: snap.persistedUid, allStableSettled });
    });

    sdk1.init();
    // Immediately after synchronous init(), stable collectors have not settled yet
    expect(localStorage.getItem('__xxf_uid_v1')).toBeNull();

    const settled = await sdk1.ready(500);
    unsub();

    expect(settled.persistedUid).toBe(settled.uid);
    expect(localStorage.getItem('__xxf_uid_v1')).toBe(settled.uid);
    // No subscriber notification should observe a non-null persistedUid before all stable collectors settled
    for (const entry of seenDuringInit) {
      if (entry.persistedUid !== null) {
        expect(entry.allStableSettled).toBe(true);
        expect(entry.persistedUid).toBe(settled.uid);
      }
    }

    await sdk1.destroy();

    const sdk2 = createRiskSDK({ appKey: 'persist-app-2', persistUid: true, asyncTimeoutMs: 200 });
    expect(sdk2.getSnapshot().persistedUid).toBe(settled.uid);
    const settled2 = await sdk2.ready(500);
    expect(settled2.persistedUid).toBe(settled.uid);
    await sdk2.destroy();
  });

  it('ignores stale in-flight collector callbacks after destroy() and resets collectors on re-init()', async () => {
    const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    let resolveDevices!: (devices: MediaDeviceInfo[]) => void;
    let callCount = 0;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: () => {
          callCount += 1;
          if (callCount === 1) {
            return new Promise<MediaDeviceInfo[]>((resolve) => {
              resolveDevices = resolve;
            });
          }
          return Promise.resolve([]);
        }
      }
    });

    try {
      const sdk = createRiskSDK({ appKey: 'epoch-app', asyncTimeoutMs: 500, autoMountFacade: false });
      const postDestroyNotifications: boolean[] = [];

      sdk.init();
      // Destroy while mediaDevices is still in-flight
      await sdk.destroy();
      expect(sdk.getSnapshot().initialized).toBe(false);
      expect(sdk.getSnapshot().collectors.mediaDevices.status).toBe('pending');

      const unsub = sdk.subscribe((snap) => {
        postDestroyNotifications.push(snap.initialized);
      });

      // Resolve stale in-flight collector after destroy()
      resolveDevices([
        { deviceId: 'd1', groupId: 'g1', kind: 'audioinput', label: 'mic', toJSON: () => ({}) }
      ]);
      await new Promise((r) => setTimeout(r, 20));

      expect(postDestroyNotifications).toHaveLength(0);
      expect(sdk.getSnapshot().collectors.mediaDevices.status).toBe('pending');
      unsub();

      // Re-init after destroy() starts a new epoch with clean collectors and settles normally
      const reinitSnap = await sdk.ready(500);
      expect(reinitSnap.initialized).toBe(true);
      expect(reinitSnap.collectors.mediaDevices.status).toBe('ok');
      expect((reinitSnap.collectors.mediaDevices.value as { total: number }).total).toBe(0);
      await sdk.destroy();
    } finally {
      if (originalMediaDevices) {
        Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
      } else {
        delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
      }
    }
  });

  it('syncs closed audio state and streamKeptAlive=false to snapshot and subscribers on destroy()', async () => {
    const audioMock = installSimpleMockAudioContext('running');
    const sdk = createRiskSDK({ appKey: 'destroy-audio-app', asyncTimeoutMs: 200 });
    const updates: Array<{ initialized: boolean; state?: string; kept?: boolean }> = [];

    sdk.subscribe((snap) => {
      const av = snap.collectors.audio.value as { state?: string; streamKeptAlive?: boolean } | null;
      updates.push({
        initialized: snap.initialized,
        state: av?.state,
        kept: av?.streamKeptAlive
      });
    });

    sdk.init();
    audioMock.triggerAudioFrame(0.4);
    const readySnap = await sdk.ready(500);
    expect((readySnap.collectors.audio.value as { state: string; streamKeptAlive: boolean }).state).toBe('running');
    expect((readySnap.collectors.audio.value as { state: string; streamKeptAlive: boolean }).streamKeptAlive).toBe(true);

    await sdk.destroy();
    const postSnap = sdk.getSnapshot();
    expect(postSnap.initialized).toBe(false);
    expect((postSnap.collectors.audio.value as { state: string; streamKeptAlive: boolean }).state).toBe('closed');
    expect((postSnap.collectors.audio.value as { state: string; streamKeptAlive: boolean }).streamKeptAlive).toBe(false);
    expect(updates.some((u) => !u.initialized && u.state === 'closed' && u.kept === false)).toBe(true);
  });

  it('does not persist uid to localStorage while audio is waiting-gesture, and persists once audio settles to ok', async () => {
    const audioMock = installSimpleMockAudioContext('suspended', { hangResumeUntilAllowed: true });
    const sdk = createRiskSDK({ appKey: 'waiting-gesture-uid', persistUid: true, asyncTimeoutMs: 200 });

    const waitingSnap = await sdk.ready(500);
    expect(waitingSnap.collectors.audio.status).toBe('waiting-gesture');
    expect(waitingSnap.persistedUid).toBeNull();
    expect(localStorage.getItem('__xxf_uid_v1')).toBeNull();

    audioMock.setAllowResume(true);
    window.dispatchEvent(new Event('pointerdown'));
    await Promise.resolve();
    await Promise.resolve();
    audioMock.triggerAudioFrame(0.35);
    await Promise.resolve();

    const settledSnap = sdk.getSnapshot();
    expect(settledSnap.collectors.audio.status).toBe('ok');
    expect(settledSnap.persistedUid).toBe(settledSnap.uid);
    expect(localStorage.getItem('__xxf_uid_v1')).toBe(settledSnap.uid);
    await sdk.destroy();
  });

  it('preserves pre-existing shortcuts when mountGlobalShortcuts=false and checks ownership on destroy()', async () => {
    const w = window as unknown as {
      __xxfModule?: unknown;
      getXxfToken?: (scene?: string) => string;
      getUidToken?: () => string;
    };
    const customGetXxfToken = () => 'custom-xxf';
    const customGetUidToken = () => 'custom-uid';
    w.getXxfToken = customGetXxfToken;
    w.getUidToken = customGetUidToken;

    const sdkNoShortcuts = createRiskSDK({
      appKey: 'no-shortcuts-app',
      autoMountFacade: true,
      mountGlobalShortcuts: false,
      asyncTimeoutMs: 100
    });
    sdkNoShortcuts.init();
    expect(w.__xxfModule).toBeDefined();
    expect(w.getXxfToken).toBe(customGetXxfToken);
    expect(w.getUidToken).toBe(customGetUidToken);

    await sdkNoShortcuts.destroy();
    expect(w.__xxfModule).toBeUndefined();
    expect(w.getXxfToken).toBe(customGetXxfToken);
    expect(w.getUidToken).toBe(customGetUidToken);

    delete w.getXxfToken;
    delete w.getUidToken;

    const sdkA = createRiskSDK({
      appKey: 'sdk-a',
      autoMountFacade: true,
      mountGlobalShortcuts: true,
      asyncTimeoutMs: 100
    });
    sdkA.init();
    const facadeA = w.__xxfModule;
    const shortcutA = w.getXxfToken;

    const sdkB = createRiskSDK({
      appKey: 'sdk-b',
      autoMountFacade: true,
      mountGlobalShortcuts: true,
      asyncTimeoutMs: 100
    });
    sdkB.init();
    const facadeB = w.__xxfModule;
    const shortcutB = w.getXxfToken;
    expect(facadeB).not.toBe(facadeA);
    expect(shortcutB).not.toBe(shortcutA);

    await sdkA.destroy();
    expect(w.__xxfModule).toBe(facadeB);
    expect(w.getXxfToken).toBe(shortcutB);

    await sdkB.destroy();
    expect(w.__xxfModule).toBeUndefined();
    expect(w.getXxfToken).toBeUndefined();
  });

  it('computes BOT_OR_AI verdict when CDP Runtime.enable & synthetic behavior signals fire and embeds bs/br into XXF token', async () => {
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation((arg: unknown) => {
      if (arg instanceof Error) {
        void arg.stack;
      }
    });

    const sdk = createRiskSDK({ appKey: 'verdict-test', asyncTimeoutMs: 100 });
    sdk.init();
    await sdk.ready(300);

    // Simulate click without pointer approach on exact element center
    const btn = document.createElement('button');
    btn.getBoundingClientRect = () =>
      ({
        left: 50,
        top: 50,
        width: 100,
        height: 40,
        right: 150,
        bottom: 90,
        x: 50,
        y: 50,
        toJSON: () => ({})
      }) as DOMRect;
    document.body.appendChild(btn);
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 70, detail: 1 }));
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 70, detail: 1 }));

    const snap = sdk.getSnapshot();
    expect(snap.verdict.label).toBe('BOT_OR_AI');
    expect(snap.verdict.botScore).toBeGreaterThanOrEqual(50);
    expect(snap.verdict.reasons.some((r) => /CDP/i.test(r))).toBe(true);

    const decodedToken = decodeToken<{ bs: number; br: string[] }>(sdk.getXxfToken('login'));
    expect(decodedToken.valid).toBe(true);
    expect(decodedToken.payload?.bs).toBe(snap.verdict.botScore);
    expect(decodedToken.payload?.br.length).toBeGreaterThan(0);

    btn.remove();
    debugSpy.mockRestore();
    await sdk.destroy();
  });

  describe('default-secretKey P0 warnings', () => {
    it('warns on lab profile with absent or built-in default secretKey; stays silent for custom key and prod profile', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const sdks: Array<{ destroy(): Promise<void> }> = [];
      try {
        const s1 = createRiskSDK({ appKey: 'warn-absent', asyncTimeoutMs: 50, autoMountFacade: false, persistUid: false }).init();
        sdks.push(s1);
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(String(warnSpy.mock.calls[0][0])).toMatch(/default secretKey/i);
        warnSpy.mockClear();

        const s2 = createRiskSDK({ appKey: 'warn-explicit-default', secretKey: 'xxf::xiaoxuanfeng-risk-sdk::v1::k9x3', asyncTimeoutMs: 50, autoMountFacade: false, persistUid: false }).init();
        sdks.push(s2);
        expect(warnSpy).toHaveBeenCalledTimes(1);
        warnSpy.mockClear();

        const s3 = createRiskSDK({ appKey: 'warn-custom', secretKey: 'truly-custom-key', asyncTimeoutMs: 50, autoMountFacade: false, persistUid: false }).init();
        sdks.push(s3);
        expect(warnSpy).not.toHaveBeenCalled();
        warnSpy.mockClear();

        const s4 = createRiskSDK({ appKey: 'warn-prod-custom', profile: 'production', secretKey: 'prod-custom-key', asyncTimeoutMs: 50, autoMountFacade: false, persistUid: false }).init();
        sdks.push(s4);
        expect(warnSpy).not.toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
        for (const s of sdks.reverse()) await s.destroy().catch(() => {});
      }
    });
  });
});
