import type { DecodedToken, TokenKind } from '../types';
import {
  DEFAULT_SECRET_KEY,
  KIND_TO_BYTE,
  KIND_TO_PREFIX,
  TOKEN_VERSION,
  base64UrlDecode,
  streamCipher,
  utf8Decode
} from './codec';
import { crc32 } from './hash';

const PREFIX_LIST: Array<[TokenKind, string]> = [
  ['XXF', KIND_TO_PREFIX.XXF],
  ['UID', KIND_TO_PREFIX.UID],
  ['BH', KIND_TO_PREFIX.BH]
];

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function decodeToken<T = Record<string, unknown>>(
  token: string,
  secretKey = DEFAULT_SECRET_KEY
): DecodedToken<T> {
  const trimmed = token.trim();
  const matched = PREFIX_LIST.find(([, prefix]) => trimmed.startsWith(prefix));
  if (!matched) {
    return { valid: false, error: 'Unsupported token prefix (expected XXF1!, UID1., or BH1!)' };
  }

  const [kind, prefix] = matched;
  let packet: Uint8Array;
  try {
    packet = base64UrlDecode(trimmed.slice(prefix.length));
  } catch (err) {
    return {
      valid: false,
      error: `Base64URL decode failed: ${err instanceof Error ? err.message : String(err)}`
    };
  }

  if (packet.length < 11) {
    return { valid: false, error: 'Token packet too short' };
  }

  const version = packet[0];
  if (version !== TOKEN_VERSION) {
    return { valid: false, error: `Unsupported token version: ${version}` };
  }

  const kindByte = packet[1];
  if (kindByte !== KIND_TO_BYTE[kind]) {
    return { valid: false, error: `Token kind mismatch (prefix=${kind}, byte=${kindByte})` };
  }

  const bodyEnd = packet.length - 4;
  const expectedCrc =
    (((packet[bodyEnd] << 24) >>> 0) |
      (packet[bodyEnd + 1] << 16) |
      (packet[bodyEnd + 2] << 8) |
      packet[bodyEnd + 3]) >>>
    0;
  const actualCrc = crc32(packet.subarray(0, bodyEnd));
  if (actualCrc !== expectedCrc) {
    return {
      valid: false,
      kind,
      version,
      prefix,
      error: `CRC32 checksum mismatch (expected ${expectedCrc.toString(16)}, got ${actualCrc.toString(16)})`
    };
  }

  const salt = packet.subarray(2, 6);
  const cipherBytes = packet.subarray(6, bodyEnd);
  const plainBytes = streamCipher(cipherBytes, secretKey, salt);

  try {
    const jsonText = utf8Decode(plainBytes);
    const payload = JSON.parse(jsonText) as T;
    if (typeof payload !== 'object' || payload === null) {
      return { valid: false, error: 'Decoded payload is not a JSON object' };
    }
    return {
      valid: true,
      kind,
      version,
      prefix,
      saltHex: bytesToHex(salt),
      crc32Hex: actualCrc.toString(16).padStart(8, '0'),
      payload
    };
  } catch {
    return { valid: false, error: 'Decryption succeeded CRC check but JSON parse failed (wrong secret key?)' };
  }
}
