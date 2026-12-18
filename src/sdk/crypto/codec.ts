import type { TokenKind } from '../types';
import { stableStringify } from '../core/collector';
import { randomBytes, writeU32BE } from '../core/utils';
import { crc32, fnv1a32, hmacSha256, sha256 } from './hash';

export const TOKEN_VERSION = 1;
export const MAC_BYTES = 16;
export const DEFAULT_SECRET_KEY = 'xxf::xiaoxuanfeng-risk-sdk::v1::k9x3';
export const KIND_TO_BYTE: Record<TokenKind, number> = { XXF: 1, UID: 2, BH: 3 };
export const KIND_TO_PREFIX: Record<TokenKind, string> = { XXF: 'XXF1!', UID: 'UID1.', BH: 'BH1!' };

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LUT = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64_LUT[B64.charCodeAt(i)] = i;

export function utf8Encode(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const raw = text.codePointAt(i)!, cp = raw >= 0xd800 && raw <= 0xdfff ? 0xfffd : raw;
    if (cp > 0xffff) i++;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return new Uint8Array(out);
}
export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b0 = bytes[i++];
    if (b0 < 0x80) { out += String.fromCharCode(b0); continue; }
    const need = (b0 & 0xe0) === 0xc0 ? 1 : (b0 & 0xf0) === 0xe0 ? 2 : (b0 & 0xf8) === 0xf0 ? 3 : 0;
    let cp = b0 & (need === 1 ? 31 : need === 2 ? 15 : 7), ok = need > 0 && i + need <= bytes.length;
    for (let k = 0; ok && k < need; k++) { const c = bytes[i + k]; ok = (c & 0xc0) === 0x80; cp = (cp << 6) | (c & 63); }
    const min = need === 1 ? 0x80 : need === 2 ? 0x800 : 0x10000;
    if (!ok || cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) out += '\uFFFD';
    else { i += need; out += String.fromCodePoint(cp); }
  }
  return out;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[(b0 >>> 2) & 63] + B64[((b0 & 3) << 4) | (b1 >>> 4)];
    if (i + 1 < bytes.length) out += B64[((b1 & 15) << 2) | (b2 >>> 6)];
    if (i + 2 < bytes.length) out += B64[b2 & 63];
  }
  return out;
}

export function base64UrlDecode(str: string): Uint8Array {
  if (!str.length) return new Uint8Array(0);
  if (str.length % 4 === 1) throw new Error('Invalid base64url length');
  const outLen = (str.length * 3) >>> 2, out = new Uint8Array(outLen);
  const v = (i: number) => (i >= str.length ? 0 : str.charCodeAt(i) < 128 ? B64_LUT[str.charCodeAt(i)] : -1);
  for (let i = 0, pos = 0; i < str.length; i += 4) {
    const v0 = v(i), v1 = v(i + 1), v2 = v(i + 2), v3 = v(i + 3);
    if ((v0 | v1 | v2 | v3) < 0) throw new Error('Invalid base64url character');
    // Enforce canonical zero padding bits on final 2-char or 3-char block
    if (i + 2 >= str.length && (v1 & 0x0f) !== 0) throw new Error('Non-canonical base64url padding');
    if (i + 2 < str.length && i + 3 >= str.length && (v2 & 0x03) !== 0) throw new Error('Non-canonical base64url padding');
    out[pos++] = (v0 << 2) | (v1 >>> 4);
    if (i + 2 < str.length && pos < outLen) out[pos++] = ((v1 & 15) << 4) | (v2 >>> 2);
    if (i + 3 < str.length && pos < outLen) out[pos++] = ((v2 & 3) << 6) | v3;
  }
  return out;
}

// SHA-256-CTR stream cipher: full-length key & salt domain separation, zero 256B KSA truncation
export function streamCipher(data: Uint8Array, key: string, salt: Uint8Array): Uint8Array {
  const kb = utf8Encode(key);
  const seed = new Uint8Array(kb.length + 1 + salt.length);
  seed.set(kb); seed[kb.length] = 0; seed.set(salt, kb.length + 1);
  const baseKey = sha256(seed);
  const blockIn = new Uint8Array(36);
  blockIn.set(baseKey, 0);
  const out = new Uint8Array(data.length);
  for (let off = 0, ctr = 0; off < data.length; off += 32, ctr++) {
    writeU32BE(blockIn, 32, ctr);
    const ks = sha256(blockIn);
    const end = Math.min(32, data.length - off);
    for (let i = 0; i < end; i++) out[off + i] = data[off + i] ^ ks[i];
  }
  return out;
}

export function computeTokenMac(headerAndCipher: Uint8Array, secretKey: string): Uint8Array {
  return hmacSha256(utf8Encode(secretKey), headerAndCipher).subarray(0, MAC_BYTES);
}

export function encodeToken(kind: TokenKind, payload: Record<string, unknown>, secretKey = DEFAULT_SECRET_KEY): string {
  const jsonText = kind === 'UID' ? stableStringify(payload) : JSON.stringify(payload);
  const salt = new Uint8Array(4);
  if (kind === 'UID') writeU32BE(salt, 0, fnv1a32(jsonText, 0x517cc1b7));
  else salt.set(randomBytes(4));
  const cipher = streamCipher(utf8Encode(jsonText), secretKey, salt);
  const cipherEnd = 6 + cipher.length, macEnd = cipherEnd + MAC_BYTES;
  const pkt = new Uint8Array(macEnd + 4);
  pkt[0] = TOKEN_VERSION; pkt[1] = KIND_TO_BYTE[kind]; pkt.set(salt, 2); pkt.set(cipher, 6);
  pkt.set(computeTokenMac(pkt.subarray(0, cipherEnd), secretKey), cipherEnd);
  writeU32BE(pkt, macEnd, crc32(pkt.subarray(0, macEnd)));
  return KIND_TO_PREFIX[kind] + base64UrlEncode(pkt);
}
