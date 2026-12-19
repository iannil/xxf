import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SESSION_SKEW_MS,
  DEFAULT_SESSION_WINDOW_MS,
  decodeToken,
  deriveSessionKey,
  encodeToken,
  issueSessionKey,
  parseSessionKid
} from '../src/sdk';

describe('session-derived keys — issuance & kid codec', () => {
  const T0 = 1_765_999_980_000; // grid-aligned to 60_000ms so windowStart assertions hold exactly

  it('issues deterministically: same inputs → same sessionKey and kid (64-hex key)', () => {
    const a = issueSessionKey({ serverSecret: 'ss', appKey: 'app', nc: 'n1', now: T0 });
    const b = issueSessionKey({ serverSecret: 'ss', appKey: 'app', nc: 'n1', now: T0 });
    expect(a.sessionKey).toBe(b.sessionKey);
    expect(a.kid).toBe(b.kid);
    expect(a.sessionKey).toMatch(/^[0-9a-f]{64}$/);
  });

  it('aligns windowStart to the window grid and sets expiresAt = windowStart + windowMs', () => {
    const k = issueSessionKey({ serverSecret: 'ss', appKey: 'app', nc: 'n1', windowMs: 60_000, now: T0 + 12_345 });
    expect(k.windowStart).toBe(T0);
    expect(k.expiresAt).toBe(T0 + 60_000);
    const dflt = issueSessionKey({ serverSecret: 'ss', appKey: 'app', nc: 'n1', now: T0 });
    expect(dflt.windowStart).toBe(Math.floor(T0 / DEFAULT_SESSION_WINDOW_MS) * DEFAULT_SESSION_WINDOW_MS);
  });

  it('kid round-trips through parseSessionKid, surviving hostile appKey/nc characters', () => {
    const cases: Array<[string, string]> = [
      ['a.b', 'n'],
      ['应用', 'nonce-值'],
      ['', ''],
      ['x'.repeat(300), 'y'.repeat(100)]
    ];
    for (const [appKey, nc] of cases) {
      const k = issueSessionKey({ serverSecret: 'ss', appKey, nc, now: T0 });
      const p = parseSessionKid(k.kid);
      expect(p).not.toBeNull();
      expect(p!.appKey).toBe(appKey);
      expect(p!.windowStart).toBe(k.windowStart);
      expect(p!.nc).toBe(nc);
    }
  });

  it('different nc or appKey in the same window → different keys (per-kid granularity)', () => {
    const a = issueSessionKey({ serverSecret: 'ss', appKey: 'app', nc: 'n1', now: T0 });
    const b = issueSessionKey({ serverSecret: 'ss', appKey: 'app', nc: 'n2', now: T0 });
    const c = issueSessionKey({ serverSecret: 'ss', appKey: 'app2', nc: 'n1', now: T0 });
    expect(a.sessionKey).not.toBe(b.sessionKey);
    expect(a.sessionKey).not.toBe(c.sessionKey);
    expect(a.kid).not.toBe(b.kid);
  });

  it('deriveSessionKey re-derives the issued key; malformed kids throw or parse to null', () => {
    const k = issueSessionKey({ serverSecret: 'ss', appKey: 'app', nc: 'n1', now: T0 });
    expect(deriveSessionKey('ss', k.kid)).toBe(k.sessionKey);
    expect(() => deriveSessionKey('ss', 'not-a-kid')).toThrow(/Malformed session kid/);
    expect(parseSessionKid('a.1')).toBeNull();          // 2 parts
    expect(parseSessionKid('a.1.b.c')).toBeNull();      // 4 parts
    expect(parseSessionKid('a.xx.b')).toBeNull();       // non-numeric window
    expect(parseSessionKid('@##.1.b')).toBeNull();      // invalid base64url char
    expect(parseSessionKid(k.kid)).not.toBeNull();
    expect(DEFAULT_SESSION_WINDOW_MS).toBe(1_800_000);
    expect(DEFAULT_SESSION_SKEW_MS).toBe(300_000);
  });

  it('a token signed with the issued key verifies only under that key (SecretKeyInput string branch)', () => {
    const k = issueSessionKey({ serverSecret: 'ss', appKey: 'app', nc: 'n1', now: T0 });
    const tok = encodeToken('XXF', { v: 1, ts: T0, kid: k.kid }, k.sessionKey);
    expect(decodeToken(tok, k.sessionKey).valid).toBe(true);
    expect(decodeToken(tok, 'wrong-key').valid).toBe(false);
  });
});

import { createRiskSDK, uninstallGlobalFacade, verifyRiskHeaders } from '../src/sdk';
import type { IssuedSessionKey } from '../src/sdk';

describe('session-derived keys — verifyRiskHeaders deriveSession & xxf-kid header', () => {
  const SECRET = 'session-server-secret';
  const issue = (over: { nc?: string; windowMs?: number; now?: number } = {}): IssuedSessionKey =>
    issueSessionKey({ serverSecret: SECRET, appKey: 'shop', nc: over.nc ?? 'a'.repeat(32), windowMs: over.windowMs, now: over.now ?? Date.now() });
  const makeSdk = (issued: IssuedSessionKey) =>
    createRiskSDK({ appKey: 'shop', profile: 'production', secretKey: issued.sessionKey, keyId: issued.kid, autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50 }).init();

  afterEach(() => { uninstallGlobalFacade(); localStorage.clear(); });

  it('full round-trip: issue → engine headers (xxf-kid attached) → verifyRiskHeaders(deriveSession) passes with keyId', async () => {
    const issued = issue();
    const sdk = makeSdk(issued);
    try {
      const headers = sdk.getRiskHeaders('checkout', { challenge: 'ch-1', bind: 'order:9' });
      expect(headers['xxf-kid']).toBe(issued.kid);
      const v = await verifyRiskHeaders(headers, {}, { deriveSession: { serverSecret: SECRET }, expectedAppKey: 'shop', expectedScene: 'checkout', expectedChallenge: 'ch-1', expectedBind: 'order:9' });
      expect(v.valid).toBe(true);
      expect(v.keyId).toBe(issued.kid);
      expect(v.appKey).toBe('shop');
    } finally { await sdk.destroy().catch(() => {}); }
  });

  it('attachHeaders sets xxf-kid on Headers instances; SDKs without keyId emit no xxf-kid (pure additive)', async () => {
    const issued = issue();
    const sdk = makeSdk(issued);
    try {
      const init = sdk.attachHeaders({}, 'checkout');
      expect((init.headers as Headers).get('xxf-kid')).toBe(issued.kid);
    } finally { await sdk.destroy().catch(() => {}); }

    const plain = createRiskSDK({ appKey: 'no-kid', asyncTimeoutMs: 50, autoMountFacade: false, persistUid: false }).init();
    try {
      const headers = plain.getCompactHeaders();
      expect('xxf-kid' in headers).toBe(false);
    } finally { await plain.destroy().catch(() => {}); }
  });

  it('opt-in guard: session-keyed headers fail without deriveSession (default key path unchanged)', async () => {
    const issued = issue();
    const sdk = makeSdk(issued);
    try {
      const headers = sdk.getRiskHeaders('checkout');
      const v = await verifyRiskHeaders(headers);
      expect(v.valid).toBe(false);
      expect(v.error).toMatch(/HMAC-SHA256 authentication failed/);
    } finally { await sdk.destroy().catch(() => {}); }
  });

  it('expired window: kid window older than windowMs + skew → invalid with explicit range error', async () => {
    const issued = issue({ now: Date.now() - 7_200_000 }); // 2h ago, default 30min window
    const sdk = makeSdk(issued);
    try {
      const headers = sdk.getRiskHeaders('checkout');
      const v = await verifyRiskHeaders(headers, {}, { deriveSession: { serverSecret: SECRET } });
      expect(v.valid).toBe(false);
      expect(v.error).toMatch(/Session key window out of range/);
    } finally { await sdk.destroy().catch(() => {}); }
  });

  it('skew boundaries: ±skewMs inclusive passes, one ms beyond fails', async () => {
    const T0 = Math.floor(Date.now() / 60_000) * 60_000;
    const issued = issue({ windowMs: 60_000, now: T0 });
    const sdk = makeSdk(issued);
    try {
      const headers = sdk.getRiskHeaders('checkout');
      const ds = { serverSecret: SECRET, windowMs: 60_000 };
      expect((await verifyRiskHeaders(headers, {}, { deriveSession: ds, nowMs: T0 - 300_000 })).valid).toBe(true);
      expect((await verifyRiskHeaders(headers, {}, { deriveSession: ds, nowMs: T0 - 300_001 })).valid).toBe(false);
      expect((await verifyRiskHeaders(headers, {}, { deriveSession: ds, nowMs: T0 + 60_000 + 300_000 })).valid).toBe(true);
      expect((await verifyRiskHeaders(headers, {}, { deriveSession: ds, nowMs: T0 + 60_000 + 300_001 })).valid).toBe(false);
    } finally { await sdk.destroy().catch(() => {}); }
  });

  it('header-swap attack: valid tokens from session A verified under session B kid → HMAC failure', async () => {
    const issuedA = issue({ nc: 'a'.repeat(32) });
    const issuedB = issue({ nc: 'b'.repeat(32) });
    const sdk = makeSdk(issuedA);
    try {
      const headers = sdk.getRiskHeaders('checkout');
      const swapped = { ...headers, 'xxf-kid': issuedB.kid };
      const v = await verifyRiskHeaders(swapped, {}, { deriveSession: { serverSecret: SECRET } });
      expect(v.valid).toBe(false);
      expect(v.error).toMatch(/HMAC-SHA256 authentication failed/);
    } finally { await sdk.destroy().catch(() => {}); }
  });

  it('forged stamp: token signed with B but payload kid = A (header = B) → keyId mismatch', async () => {
    const issuedA = issue({ nc: 'a'.repeat(32) });
    const issuedB = issue({ nc: 'b'.repeat(32) });
    const forged = encodeToken('XXF', {
      v: 1, app: 'shop', sc: 'checkout', ts: Date.now(), nc: 'c'.repeat(32),
      kid: issuedA.kid, uid: 'u1', au: 'ok', am: 0, bs: 0, vl: 'HUMAN', br: [],
      fp: {}, st: {}, bh: {}, sl: null
    }, issuedB.sessionKey);
    const v = await verifyRiskHeaders({ 'xxf-ua': forged, 'xxf-kid': issuedB.kid }, {}, { deriveSession: { serverSecret: SECRET } });
    expect(v.valid).toBe(false);
    expect(v.tokens.ua?.error).toMatch(/keyId mismatch/i);
  });

  it('missing / malformed / duplicate xxf-kid header → explicit failures', async () => {
    const issued = issue();
    const sdk = makeSdk(issued);
    try {
      const headers = sdk.getRiskHeaders('checkout');
      const stripped = { 'xxf-ua': headers['xxf-ua'], 'xxf-bh': headers['xxf-bh'], 'xxf-uid': headers['xxf-uid'] };
      expect((await verifyRiskHeaders(stripped, {}, { deriveSession: { serverSecret: SECRET } })).error).toMatch(/Missing xxf-kid/);
      expect((await verifyRiskHeaders({ ...headers, 'xxf-kid': 'garbage' }, {}, { deriveSession: { serverSecret: SECRET } })).error).toMatch(/Malformed xxf-kid/);
      const issuedB = issue({ nc: 'b'.repeat(32) });
      const dup: Record<string, string | readonly string[]> = { ...headers, 'xxf-kid': [issued.kid, issuedB.kid] };
      expect((await verifyRiskHeaders(dup, {}, { deriveSession: { serverSecret: SECRET } })).error).toMatch(/Duplicate/);
    } finally { await sdk.destroy().catch(() => {}); }
  });
});
