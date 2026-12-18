import type { DecodeTokenAsyncOptions, DecodeTokenOptions, DecodedToken, TokenKind } from '../types';
import { bytesToHex, errMsg, readU32BE, timingSafeEqual, toHex8 } from '../core/utils';
import {
  DEFAULT_SECRET_KEY, KIND_TO_BYTE, KIND_TO_PREFIX, MAC_BYTES, TOKEN_VERSION,
  base64UrlDecode, computeTokenMac, streamCipher, utf8Decode
} from './codec';
import { crc32 } from './hash';

const PREFIXES = Object.entries(KIND_TO_PREFIX) as Array<[TokenKind, string]>;
type VerifiedBase<T> = { ok: false; result: DecodedToken<T> } | { ok: true; result: DecodedToken<T> & { valid: true; kind: TokenKind; version: number; prefix: string; payload: T }; rec: Record<string, unknown> };

function verifyBase<T>(token: string, secretKey: string, options: Pick<DecodeTokenOptions, 'maxAgeMs' | 'nowMs' | 'clockSkewMs'>): VerifiedBase<T> {
  const err = (error: string, extra: Partial<DecodedToken<T>> = {}): VerifiedBase<T> => ({ ok: false, result: { valid: false, ...extra, error } });
  const trimmed = token.trim(), matched = PREFIXES.find(([, p]) => trimmed.startsWith(p));
  if (!matched) return err('Unsupported token prefix (expected XXF1!, UID1., or BH1!)');
  const [kind, prefix] = matched;
  let packet: Uint8Array;
  try { packet = base64UrlDecode(trimmed.slice(prefix.length)); } catch (e) { return err(`Base64URL decode failed: ${errMsg(e)}`); }
  if (packet.length < 6 + 1 + MAC_BYTES + 4) return err('Token packet too short');
  const [version, kindByte] = packet, meta = { kind, version, prefix };
  if (version !== TOKEN_VERSION) return err(`Unsupported token version: ${version}`);
  if (kindByte !== KIND_TO_BYTE[kind]) return err(`Token kind mismatch (prefix=${kind}, byte=${kindByte})`);
  const macEnd = packet.length - 4, cipherEnd = macEnd - MAC_BYTES;
  const expectedCrc = readU32BE(packet, macEnd), actualCrc = crc32(packet.subarray(0, macEnd));
  if (actualCrc !== expectedCrc) return err(`CRC32 checksum mismatch (expected ${expectedCrc.toString(16)}, got ${actualCrc.toString(16)})`, meta);
  const macTag = packet.subarray(cipherEnd, macEnd);
  if (!timingSafeEqual(macTag, computeTokenMac(packet.subarray(0, cipherEnd), secretKey))) {
    return err('HMAC-SHA256 authentication failed (tampered payload or wrong secret key)', meta);
  }
  const salt = packet.subarray(2, 6);
  let payload: T;
  try { payload = JSON.parse(utf8Decode(streamCipher(packet.subarray(6, cipherEnd), secretKey, salt))) as T; }
  catch { return err('Decryption succeeded auth check but JSON parse failed'); }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return err('Decoded payload is not a JSON object');
  const rec = payload as Record<string, unknown>;
  if (typeof options.maxAgeMs === 'number') {
    if (typeof rec.ts !== 'number' || !Number.isFinite(rec.ts)) return err('Token missing timestamp (ts) required for maxAgeMs check', meta);
    const now = options.nowMs ?? Date.now(), skew = options.clockSkewMs ?? 5000;
    if (now - rec.ts > options.maxAgeMs || rec.ts - now > skew) return err('Token timestamp expired or out of skew window', meta);
  }
  return { ok: true, rec, result: { valid: true, ...meta, saltHex: bytesToHex(salt), macHex: bytesToHex(macTag), crc32Hex: toHex8(actualCrc), payload } };
}

const failWith = <T>(b: Extract<VerifiedBase<T>, { ok: true }>, error: string): DecodedToken<T> =>
  ({ valid: false, kind: b.result.kind, version: b.result.version, prefix: b.result.prefix, error });

function resolveNonce<T>(base: Extract<VerifiedBase<T>, { ok: true }>, seen?: Set<string>): string | DecodedToken<T> {
  const nc = base.rec.nc;
  if (typeof nc !== 'string' || nc.length < 8) return failWith(base, 'Token missing nonce (nc) required for replay check');
  if (!seen) return nc;
  if (seen.has(nc)) return failWith(base, 'Replayed token nonce detected');
  seen.add(nc);
  return base.result;
}

function checkAccepted<T>(base: Extract<VerifiedBase<T>, { ok: true }>, accepted: unknown, sync: boolean): DecodedToken<T> {
  if (typeof accepted !== 'boolean') {
    if (sync && accepted && typeof (accepted as PromiseLike<unknown>).then === 'function') {
      void Promise.resolve(accepted).catch(() => {});
      return failWith(base, 'Async consumeNonce passed to sync decodeToken; use decodeTokenAsync instead');
    }
    return failWith(base, 'consumeNonce must return a boolean');
  }
  return accepted ? base.result : failWith(base, 'Replayed token nonce detected');
}

export function decodeToken<T = Record<string, unknown>>(
  token: string, secretKey = DEFAULT_SECRET_KEY, options: DecodeTokenOptions = {}
): DecodedToken<T> {
  const base = verifyBase<T>(token, secretKey, options);
  if (!base.ok) return base.result;
  if (!options.consumeNonce && !options.seenNonces) return base.result;
  const nc = resolveNonce(base, options.consumeNonce ? undefined : options.seenNonces);
  if (typeof nc !== 'string') return nc;
  try { return checkAccepted(base, options.consumeNonce!(nc, options.maxAgeMs), true); }
  catch (err) { return failWith(base, `Nonce store error: ${errMsg(err)}`); }
}

export async function decodeTokenAsync<T = Record<string, unknown>>(
  token: string, secretKey = DEFAULT_SECRET_KEY, options: DecodeTokenAsyncOptions = {}
): Promise<DecodedToken<T>> {
  const base = verifyBase<T>(token, secretKey, options);
  if (!base.ok) return base.result;
  if (!options.consumeNonce && !options.seenNonces) return base.result;
  const nc = resolveNonce(base, options.consumeNonce ? undefined : options.seenNonces);
  if (typeof nc !== 'string') return nc;
  try { return checkAccepted(base, await options.consumeNonce!(nc, options.maxAgeMs), false); }
  catch (err) { return failWith(base, `Nonce store error: ${errMsg(err)}`); }
}
