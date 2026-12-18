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
      __fyModule?: unknown;
      getFyToken?: unknown;
      getUidToken?: unknown;
    };
    expect(w.__fyModule).toBeUndefined();
    expect(w.getFyToken).toBeUndefined();
    await sdkNoMount.destroy();

    const sdkNoShortcuts = createRiskSDK({
      appKey: 'facade-only',
      autoMountFacade: true,
      mountGlobalShortcuts: false,
      asyncTimeoutMs: 100
    });
    sdkNoShortcuts.init();
    sdkNoShortcuts.init(); // idempotent
    expect(w.__fyModule).toBeDefined();
    expect(w.getFyToken).toBeUndefined();
    expect(w.getUidToken).toBeUndefined();
    await sdkNoShortcuts.destroy();
  });

  it('dist-entry auto-initializes and exposes __XXF_CREATE__ without importing decoder', async () => {
    const w = window as unknown as {
      __XXF_NO_AUTO_INIT__?: boolean;
      __XXF_CREATE__?: unknown;
      __fyModule?: { getFyToken: (s?: string) => string; destroy: () => Promise<void> };
      getFyToken?: (s?: string) => string;
    };
    delete w.__XXF_NO_AUTO_INIT__;
    await import('../src/sdk/dist-entry');
    expect(typeof w.__XXF_CREATE__).toBe('function');
    expect(w.__fyModule).toBeDefined();
    expect(typeof w.getFyToken).toBe('function');
    const tok = w.__fyModule!.getFyToken('dist');
    expect(tok.startsWith('FY1!')).toBe(true);
    await w.__fyModule!.destroy();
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
    expect(localStorage.getItem('__xxf_umid_v1')).toBeNull();

    const settled = await sdk1.ready(500);
    unsub();

    expect(settled.persistedUid).toBe(settled.uid);
    expect(localStorage.getItem('__xxf_umid_v1')).toBe(settled.uid);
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
});
