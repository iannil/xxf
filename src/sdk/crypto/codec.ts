import type { TokenKind } from '../types';
import { crc32, fnv1a32 } from './hash';

export const TOKEN_VERSION = 1;
export const DEFAULT_SECRET_KEY = 'xxf::xiaoxuanfeng-risk-sdk::v1::k9x3';

export const KIND_TO_BYTE: Record<TokenKind, number> = {
  XXF: 1,
  UID: 2,
  BH: 3
};

export const KIND_TO_PREFIX: Record<TokenKind, string> = {
  XXF: 'XXF1!',
  UID: 'UID1.',
  BH: 'BH1!'
};

export function utf8Encode(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const encoded = unescape(encodeURIComponent(text));
  const bytes = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) {
    bytes[i] = encoded.charCodeAt(i);
  }
  return bytes;
}

export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(bytes);
  }
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += String.fromCharCode(bytes[i]);
  }
  return decodeURIComponent(escape(raw));
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_ALPHABET.length; i++) {
  B64_LOOKUP[B64_ALPHABET.charCodeAt(i)] = i;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;

    out += B64_ALPHABET[(b0 >>> 2) & 63];
    out += B64_ALPHABET[((b0 & 3) << 4) | ((b1 >>> 4) & 15)];
    if (has1) {
      out += B64_ALPHABET[((b1 & 15) << 2) | ((b2 >>> 6) & 3)];
    }
    if (has2) {
      out += B64_ALPHABET[b2 & 63];
    }
  }
  return out;
}

export function base64UrlDecode(str: string): Uint8Array {
  if (str.length === 0) return new Uint8Array(0);
  if (str.length % 4 === 1) {
    throw new Error('Invalid base64url length');
  }
  const outLen = Math.floor((str.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let pos = 0;

  for (let i = 0; i < str.length; i += 4) {
    const c0 = str.charCodeAt(i);
    const c1 = str.charCodeAt(i + 1);
    const c2 = i + 2 < str.length ? str.charCodeAt(i + 2) : -1;
    const c3 = i + 3 < str.length ? str.charCodeAt(i + 3) : -1;

    const v0 = c0 < 128 ? B64_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? B64_LOOKUP[c1] : -1;
    const v2 = c2 === -1 ? 0 : c2 < 128 ? B64_LOOKUP[c2] : -1;
    const v3 = c3 === -1 ? 0 : c3 < 128 ? B64_LOOKUP[c3] : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error('Invalid base64url character');
    }

    out[pos++] = (v0 << 2) | (v1 >>> 4);
    if (c2 !== -1 && pos < outLen) {
      out[pos++] = ((v1 & 15) << 4) | (v2 >>> 2);
    }
    if (c3 !== -1 && pos < outLen) {
      out[pos++] = ((v2 & 3) << 6) | v3;
    }
  }

  return out;
}

export function streamCipher(data: Uint8Array, key: string, salt: Uint8Array): Uint8Array {
  const keyBytes = utf8Encode(key);
  const seed = new Uint8Array(keyBytes.length + salt.length);
  seed.set(keyBytes, 0);
  seed.set(salt, keyBytes.length);

  // RC4-style KSA + PRGA
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;

  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + seed[i % seed.length]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
  }

  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  // Drop initial 64 bytes of keystream
  for (let d = 0; d < 64; d++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
  }

  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
    const ks = s[(s[i] + s[j]) & 0xff];
    out[k] = data[k] ^ ks;
  }
  return out;
}

function generateSalt(kind: TokenKind, jsonText: string): Uint8Array {
  const salt = new Uint8Array(4);
  if (kind === 'UID') {
    const h = fnv1a32(jsonText, 0x517cc1b7);
    salt[0] = (h >>> 24) & 0xff;
    salt[1] = (h >>> 16) & 0xff;
    salt[2] = (h >>> 8) & 0xff;
    salt[3] = h & 0xff;
    return salt;
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(salt);
    return salt;
  }
  for (let i = 0; i < 4; i++) {
    salt[i] = Math.floor(Math.random() * 256) & 0xff;
  }
  return salt;
}

export function encodeToken(
  kind: TokenKind,
  payload: Record<string, unknown>,
  secretKey = DEFAULT_SECRET_KEY
): string {
  const jsonText = JSON.stringify(payload);
  const plainBytes = utf8Encode(jsonText);
  const salt = generateSalt(kind, jsonText);
  const cipherBytes = streamCipher(plainBytes, secretKey, salt);

  const packet = new Uint8Array(6 + cipherBytes.length + 4);
  packet[0] = TOKEN_VERSION;
  packet[1] = KIND_TO_BYTE[kind];
  packet.set(salt, 2);
  packet.set(cipherBytes, 6);

  const checksum = crc32(packet.subarray(0, 6 + cipherBytes.length));
  const crcOffset = 6 + cipherBytes.length;
  packet[crcOffset] = (checksum >>> 24) & 0xff;
  packet[crcOffset + 1] = (checksum >>> 16) & 0xff;
  packet[crcOffset + 2] = (checksum >>> 8) & 0xff;
  packet[crcOffset + 3] = checksum & 0xff;

  return KIND_TO_PREFIX[kind] + base64UrlEncode(packet);
}
