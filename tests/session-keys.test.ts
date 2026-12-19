import { describe, expect, it } from 'vitest';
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
