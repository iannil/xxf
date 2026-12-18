import { describe, expect, it } from 'vitest';
import { crc32, fnv1a32, hash128, hash64, murmur3_32 } from '../src/sdk/crypto/hash';
import { encodeToken, utf8Decode, utf8Encode } from '../src/sdk/crypto/codec';
import { decodeToken, decodeTokenAsync } from '../src/sdk/crypto/decoder';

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
  it('round-trips XXF token with unique salt per invocation', () => {
    const payload = { v: 1, app: 'demo', sc: 'login', uid: 'deadbeef' };
    const t1 = encodeToken('XXF', payload);
    const t2 = encodeToken('XXF', payload);

    expect(t1.startsWith('XXF1!')).toBe(true);
    expect(t2.startsWith('XXF1!')).toBe(true);
    expect(t1).not.toBe(t2);

    const decoded = decodeToken(t1);
    expect(decoded.valid).toBe(true);
    expect(decoded.kind).toBe('XXF');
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

  it('round-trips BH token with UTF-8 Chinese characters', () => {
    const payload = { v: 1, sc: '滑块验证', hs: 92 };
    const token = encodeToken('BH', payload);
    expect(token.startsWith('BH1!')).toBe(true);

    const decoded = decodeToken(token);
    expect(decoded.valid).toBe(true);
    expect(decoded.kind).toBe('BH');
    expect(decoded.payload).toEqual(payload);
  });

  it('rejects tampered token via CRC32 mismatch', () => {
    const token = encodeToken('XXF', { v: 1, sc: 'login' });
    const body = token.slice(5);
    const flippedChar = body[8] === 'A' ? 'B' : 'A';
    const tampered = 'XXF1!' + body.slice(0, 8) + flippedChar + body.slice(9);

    const decoded = decodeToken(tampered);
    expect(decoded.valid).toBe(false);
    expect(decoded.error).toMatch(/checksum|crc/i);
  });

  it('rejects wrong secret key and invalid prefix', () => {
    const token = encodeToken('XXF', { v: 1, ok: true }, 'custom-key-A');
    expect(decodeToken(token, 'custom-key-A').valid).toBe(true);
    expect(decodeToken(token, 'custom-key-B').valid).toBe(false);
    expect(decodeToken('BAD!1234').valid).toBe(false);
  });

  it('fails closed on async/throwing consumeNonce in sync decodeToken and supports async replay stores in decodeTokenAsync', async () => {
    const tok = encodeToken('XXF', { v: 1, ts: Date.now(), nc: 'a'.repeat(32) }, 'k-replay');

    // Sync decodeToken MUST fail closed when accidentally given an async consumeNonce returning Promise<false>
    const badAsync = decodeToken(tok, 'k-replay', {
      consumeNonce: (async () => false) as unknown as (nc: string) => boolean
    });
    expect(badAsync.valid).toBe(false);
    expect(badAsync.error).toMatch(/decodeTokenAsync/i);

    // Sync decodeToken MUST surface store error clearly instead of masking as JSON parse failure
    const storeErr = decodeToken(tok, 'k-replay', {
      consumeNonce: () => { throw new Error('Redis ECONNREFUSED'); }
    });
    expect(storeErr.valid).toBe(false);
    expect(storeErr.error).toContain('Nonce store error: Redis ECONNREFUSED');

    // decodeTokenAsync cleanly handles async Redis-style replay store
    const seen = new Set<string>();
    const asyncConsume = async (nc: string) => {
      await Promise.resolve();
      if (seen.has(nc)) return false;
      seen.add(nc);
      return true;
    };
    const first = await decodeTokenAsync(tok, 'k-replay', { maxAgeMs: 60_000, consumeNonce: asyncConsume });
    expect(first.valid).toBe(true);
    const replay = await decodeTokenAsync(tok, 'k-replay', { maxAgeMs: 60_000, consumeNonce: asyncConsume });
    expect(replay.valid).toBe(false);
    expect(replay.error).toMatch(/Replayed/i);

    const asyncErr = await decodeTokenAsync(tok, 'k-replay', {
      consumeNonce: async () => { throw new Error('Redis timeout'); }
    });
    expect(asyncErr.valid).toBe(false);
    expect(asyncErr.error).toContain('Nonce store error: Redis timeout');
  });

  it('handles valid, truncated, overlong, and invalid UTF-8 safely when TextDecoder is unavailable', () => {
    const origTD = globalThis.TextDecoder;
    const origTE = globalThis.TextEncoder;
    try {
      // @ts-expect-error simulate environment without TextDecoder/TextEncoder
      globalThis.TextDecoder = undefined;
      // @ts-expect-error simulate environment without TextDecoder/TextEncoder
      globalThis.TextEncoder = undefined;
      expect(utf8Decode(utf8Encode('XXF 中文 🚀 café'))).toBe('XXF 中文 🚀 café');
      expect(Array.from(utf8Encode('\ud800'))).toEqual([0xef, 0xbf, 0xbd]);
      expect(utf8Decode(utf8Encode('a\ud800b'))).toBe('a\uFFFDb');
      expect(utf8Decode(new Uint8Array([0x41, 0xff, 0xf0, 0x9f, 0x42]))).toContain('\uFFFD');
      expect(utf8Decode(new Uint8Array([0xc0, 0xaf]))).toBe('\uFFFD\uFFFD');
      expect(utf8Decode(new Uint8Array([0xed, 0xa0, 0x80]))).toBe('\uFFFD\uFFFD\uFFFD');
    } finally {
      globalThis.TextDecoder = origTD;
      globalThis.TextEncoder = origTE;
    }
  });
});
