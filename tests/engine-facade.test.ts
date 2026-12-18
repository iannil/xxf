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
});
