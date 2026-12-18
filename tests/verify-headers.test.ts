import { afterEach, describe, expect, it } from 'vitest';
import {
  createRiskSDK,
  decodeToken,
  decodeTokenAsync,
  encodeToken,
  uninstallGlobalFacade,
  verifyRiskHeaders
} from '../src/sdk';

afterEach(() => {
  uninstallGlobalFacade();
  localStorage.clear();
});

describe('Multi-key rotation, context binding & verifyRiskHeaders', () => {
  it('supports zero-downtime key rotation via array and keyed-map keyrings with kid anti-confusion', async () => {
    const OLD_KEY = 'secret-v1-old-key';
    const NEW_KEY = 'secret-v2-new-key';

    const sdkOld = createRiskSDK({
      appKey: 'shop', profile: 'production', secretKey: OLD_KEY, keyId: 'k1',
      autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50
    }).init();
    const sdkNew = createRiskSDK({
      appKey: 'shop', profile: 'production', secretKey: NEW_KEY, keyId: 'k2',
      autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50
    }).init();

    const oldHeaders = sdkOld.getRiskHeaders('checkout', { challenge: 'ch-old', bind: 'order:1' });
    const newHeaders = sdkNew.getRiskHeaders('checkout', { challenge: 'ch-new', bind: 'order:2' });

    // Array keyring accepts both old and new tokens
    expect(decodeToken(oldHeaders['xxf-ua'], [NEW_KEY, OLD_KEY]).valid).toBe(true);
    expect(decodeToken(newHeaders['xxf-ua'], [NEW_KEY, OLD_KEY]).valid).toBe(true);
    expect(decodeToken(newHeaders['xxf-ua'], []).valid).toBe(false);

    // Keyed keyring resolves matched keyId and rejects key-confusion (signed with k1, stamped kid=k2)
    const keyring = { k2: NEW_KEY, k1: OLD_KEY };
    const vOld = await verifyRiskHeaders(oldHeaders, keyring, { expectedAppKey: 'shop', expectedScene: 'checkout', expectedChallenge: 'ch-old', expectedBind: 'order:1' });
    expect(vOld.valid).toBe(true);
    expect(vOld.keyId).toBe('k1');

    const vNew = await verifyRiskHeaders(newHeaders, keyring, { expectedAppKey: 'shop', expectedScene: 'checkout', expectedChallenge: 'ch-new', expectedBind: 'order:2' });
    expect(vNew.valid).toBe(true);
    expect(vNew.keyId).toBe('k2');

    const confused = encodeToken('XXF', { v: 1, app: 'shop', sc: 'checkout', ts: Date.now(), nc: 'a'.repeat(32), kid: 'k2' }, OLD_KEY);
    const decConfused = decodeToken(confused, keyring);
    expect(decConfused.valid).toBe(false);
    expect(decConfused.error).toMatch(/keyId mismatch/i);

    await sdkOld.destroy();
    await sdkNew.destroy();
  });

  it('enforces expectedKind, expectedScene, expectedAppKey, expectedChallenge, expectedBind BEFORE consuming nonces', async () => {
    const KEY = 'ctx-bind-secret';
    const tok = encodeToken('XXF', {
      v: 1, app: 'app-a', sc: 'browse', ts: Date.now(), nc: '0123456789abcdef0123456789abcdef', ch: 'ch-1', bd: 'POST:/buy'
    }, KEY);

    const seen = new Set<string>();
    const consume = (nc: string) => (seen.has(nc) ? false : (seen.add(nc), true));

    // Wrong kind / scene / app / challenge / bind MUST fail without consuming nonce!
    expect(decodeToken(tok, KEY, { expectedKind: 'BH', consumeNonce: consume }).valid).toBe(false);
    expect(decodeToken(tok, KEY, { expectedScene: 'checkout', consumeNonce: consume }).valid).toBe(false);
    expect(decodeToken(tok, KEY, { expectedAppKey: 'app-b', consumeNonce: consume }).valid).toBe(false);
    expect(decodeToken(tok, KEY, { expectedChallenge: 'ch-2', consumeNonce: consume }).valid).toBe(false);
    expect(decodeToken(tok, KEY, { expectedBind: 'POST:/other', consumeNonce: consume }).valid).toBe(false);
    expect(seen.size).toBe(0);

    // Matching context succeeds once and rejects replay
    const ok = await decodeTokenAsync(tok, KEY, {
      expectedKind: 'XXF', expectedScene: ['browse', 'login'], expectedAppKey: 'app-a',
      expectedChallenge: 'ch-1', expectedBind: 'POST:/buy', maxAgeMs: 60_000, consumeNonce: async (nc) => consume(nc)
    });
    expect(ok.valid).toBe(true);
    expect(seen.size).toBe(1);

    const replay = await decodeTokenAsync(tok, KEY, {
      expectedScene: 'browse', consumeNonce: async (nc) => consume(nc)
    });
    expect(replay.valid).toBe(false);
    expect(replay.error).toMatch(/Replayed/i);
  });

  it('verifies full header bundles, blocks smuggling/drift/UID mismatch, recomputes slider trails, and applies server policy', async () => {
    const KEY = 'server-verify-secret';
    const sdk = createRiskSDK({
      appKey: 'pay-app', profile: 'production', secretKey: KEY,
      autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50
    }).init();

    // Natural human curved slider
    const s = sdk.createSliderSession(200);
    s.start(10, 40, 1000);
    for (let i = 1; i <= 24; i++) {
      const p = i / 24;
      const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      s.move(10 + eased * 200, 40 + Math.sin(p * Math.PI * 2) * 3, 1000 + i * 24 + (i % 4) * 3);
    }
    s.end(210, 41, 1620);

    const headers = sdk.getRiskHeaders('checkout', { challenge: 'srv-ch-9' });
    const seen = new Set<string>();
    const asyncConsume = async (nc: string) => { if (seen.has(nc)) return false; seen.add(nc); return true; };

    // 1. Valid verification with Web Fetch Headers object (case-insensitive)
    const webHeaders = new Headers({
      'XXF-UA': headers['xxf-ua'],
      'Xxf-Bh': headers['xxf-bh'],
      'XXF-UID': headers['xxf-uid'],
      'XXF-TOKEN': headers['xxf-token']
    });
    const ok = await verifyRiskHeaders(webHeaders, KEY, {
      expectedAppKey: 'pay-app', expectedScene: 'checkout', expectedChallenge: 'srv-ch-9',
      maxAgeMs: 60_000, requireUid: true, requireBehavior: true, consumeNonce: asyncConsume
    });
    expect(ok.valid).toBe(true);
    expect(ok.uid).toMatch(/^[0-9a-f]{32}$/);
    expect(ok.serverSliderReport?.completed).toBe(true);
    expect(ok.serverSliderReport?.humanScore).toBeGreaterThanOrEqual(70);

    // Replay of same headers MUST fail
    const replayed = await verifyRiskHeaders(headers, KEY, { maxAgeMs: 60_000, consumeNonce: asyncConsume });
    expect(replayed.valid).toBe(false);
    expect(replayed.error).toMatch(/Replayed/i);

    // 2. Header smuggling: xxf-token !== xxf-ua MUST fail
    const h2 = sdk.getRiskHeaders('checkout');
    const h3 = sdk.getRiskHeaders('checkout');
    const smuggled = await verifyRiskHeaders({ ...h2, 'xxf-token': h3['xxf-ua'] }, KEY);
    expect(smuggled.valid).toBe(false);
    expect(smuggled.error).toMatch(/smuggling|mismatch/i);

    // 3. Duplicate conflicting header values MUST fail
    const dup = await verifyRiskHeaders({ 'xxf-ua': [h2['xxf-ua'], h3['xxf-ua']] }, KEY);
    expect(dup.valid).toBe(false);
    expect(dup.error).toMatch(/Duplicate/i);

    // 4. Cross-header UID mismatch MUST fail
    const fakeUid = encodeToken('UID', { v: 1, uid: 'f'.repeat(32), fpCount: 7 }, KEY);
    const badUid = await verifyRiskHeaders({ 'xxf-ua': h2['xxf-ua'], 'xxf-uid': fakeUid }, KEY, { requireUid: true });
    expect(badUid.valid).toBe(false);
    expect(badUid.error).toMatch(/UID mismatch/i);

    // 5. Cross-header timestamp drift > maxHeaderDriftMs MUST fail
    const decBh = decodeToken<Record<string, unknown>>(h2['xxf-bh'], KEY);
    const driftedBh = encodeToken('BH', { ...decBh.payload!, ts: (decBh.payload!.ts as number) - 10_000, nc: 'b'.repeat(32) }, KEY);
    const drifted = await verifyRiskHeaders({ 'xxf-ua': h2['xxf-ua'], 'xxf-bh': driftedBh }, KEY, { maxHeaderDriftMs: 3000 });
    expect(drifted.valid).toBe(false);
    expect(drifted.error).toMatch(/drift/i);

    // 6. Tampered slider humanScore inflated above robotic compactTrail MUST fail
    const roboticTrail = Array.from({ length: 16 }, (_, i) => (i === 0 ? [0, 0, 0] : [13, 0, 10]));
    const tamperedBh = encodeToken('BH', {
      ...decBh.payload!,
      nc: 'c'.repeat(32),
      sl: { ...(decBh.payload!.sl as Record<string, unknown>), humanScore: 95, distanceX: 195, targetDistance: 195, compactTrail: roboticTrail }
    }, KEY);
    const tampered = await verifyRiskHeaders({ 'xxf-ua': h2['xxf-ua'], 'xxf-bh': tamperedBh }, KEY);
    expect(tampered.valid).toBe(false);
    expect(tampered.error).toMatch(/inflated|compactTrail/i);

    // 7. Tampered slider distance mismatch MUST fail
    const badDistBh = encodeToken('BH', {
      ...decBh.payload!,
      nc: 'd'.repeat(32),
      sl: { ...(decBh.payload!.sl as Record<string, unknown>), distanceX: 250, compactTrail: roboticTrail }
    }, KEY);
    const badDist = await verifyRiskHeaders({ 'xxf-ua': h2['xxf-ua'], 'xxf-bh': badDistBh }, KEY);
    expect(badDist.valid).toBe(false);
    expect(badDist.error).toMatch(/distance mismatch/i);

    // 8. Server-side policy re-scoring overrides client threshold dynamically
    const uaBot = encodeToken('XXF', {
      v: 1, app: 'pay-app', sc: 'checkout', ts: Date.now(), nc: 'e'.repeat(32), uid: '1'.repeat(32),
      au: 'closed', am: 0, bs: 20, vl: 'HUMAN', br: ['xcol.software_webgl'], fp: {}, st: {}, bh: {}, sl: null
    }, KEY);
    const strictRes = await verifyRiskHeaders({ 'xxf-ua': uaBot }, KEY, {
      policy: { botThreshold: 20, weights: { 'xcol.software_webgl': 25 } }
    });
    expect(strictRes.valid).toBe(true);
    expect(strictRes.verdict?.botScore).toBe(25);
    expect(strictRes.verdict?.label).toBe('BOT_OR_AI');

    // 9. Single-header xxf-ua preserves multi-teleport score parity (tp=2 -> 40 pts, matching evaluateRisk)
    const uaMultiTp = encodeToken('XXF', {
      v: 1, app: 'pay-app', sc: 'checkout', ts: Date.now(), nc: 'f'.repeat(32), uid: '1'.repeat(32),
      au: 'closed', am: 0, bs: 40, vl: 'SUSPICIOUS', br: ['bh.cursor_teleport'], fp: {}, st: {}, bh: { tp: 2 }, sl: null
    }, KEY);
    const singleTpRes = await verifyRiskHeaders({ 'xxf-ua': uaMultiTp }, KEY);
    expect(singleTpRes.valid).toBe(true);
    expect(singleTpRes.verdict?.botScore).toBe(40);
    expect(singleTpRes.verdict?.label).toBe('SUSPICIOUS');

    // 10. Completion spoofing (claims completed=true while compactTrail stops at 40px of 220px) MUST fail
    const shortTrail = Array.from({ length: 12 }, (_, i) => (i === 0 ? [0, 0, 0] : [3, i % 2, 24]));
    const spoofCompleteBh = encodeToken('BH', {
      ...decBh.payload!,
      nc: '9'.repeat(32),
      sl: { ...(decBh.payload!.sl as Record<string, unknown>), completed: true, distanceX: 33, targetDistance: 220, compactTrail: shortTrail }
    }, KEY);
    const spoofComplete = await verifyRiskHeaders({ 'xxf-ua': h2['xxf-ua'], 'xxf-bh': spoofCompleteBh }, KEY);
    expect(spoofComplete.valid).toBe(false);
    expect(spoofComplete.error).toMatch(/completion/i);

    await sdk.destroy();
  });

  it('never falsely rejects 500 diverse 30-240Hz human drags after compactTrail downsampling', async () => {
    const KEY = 'fuzz-slider-secret';
    const sdk = createRiskSDK({
      appKey: 'fuzz-app', profile: 'production', secretKey: KEY,
      autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50
    }).init();

    for (let trial = 0; trial < 500; trial++) {
      const n = 15 + (trial % 105); // 15..119 points (spans non-downsampled & 60/120/240Hz downsampled)
      const baseDt = 5 + (trial % 26);
      const yAmp = 0.25 + ((trial * 17) % 85) / 10;
      const s = sdk.createSliderSession(220);
      let t = 1000;
      s.start(10, 40, t);
      for (let i = 1; i < n; i++) {
        const p = i / n;
        const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        t += baseDt + (((i * 13 + trial * 7) % 9) - 4);
        s.move(10 + eased * 220, 40 + Math.sin(p * Math.PI * (1 + (trial % 3))) * yAmp, t, 2, 1);
      }
      t += baseDt + 6;
      s.end(230, 40.5, t);
      const headers = sdk.getCompactHeaders('slider_fuzz');
      const verified = await verifyRiskHeaders(headers, KEY, { expectedScene: 'slider_fuzz', requireBehavior: true });
      expect(verified.valid).toBe(true);
    }
    await sdk.destroy();
  });
});
