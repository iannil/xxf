import { reconstructSliderFromCompactTrail, UNIFORM_DT_CV_THRESHOLD } from '../behavior/slider';
import { automationMaskToCodes, evaluateRisk, evaluateRiskFromCodes, isRiskReasonCode } from '../core/risk';
import { bytesToHex, errMsg, readU32BE, timingSafeEqual, toHex8 } from '../core/utils';
import type {
  BhTokenPayload, ClientEnvClaim, DecodeTokenAsyncOptions, DecodeTokenOptions, DecodedToken,
  HttpConsistencyReport, IssuedSessionKey, RiskHeaderInput, RiskReasonCode, SecretKeyInput, SessionKeyParts,
  SliderReport, TokenKind, UidTokenPayload,
  VerifiedRiskHeaders, VerifyRiskHeadersOptions, XxfTokenPayload
} from '../types';
import {
  DEFAULT_SECRET_KEY, KIND_TO_BYTE, KIND_TO_PREFIX, MAC_BYTES, TOKEN_VERSION,
  base64UrlDecode, base64UrlEncode, computeTokenMac, streamCipher, utf8Decode, utf8Encode
} from './codec';
import { crc32, hmacSha256 } from './hash';

export const DEFAULT_MAX_TOKEN_BYTES = 16_384;
let defaultKeyWarned = false;
const warnIfDefaultKey = (secretKey: SecretKeyInput): void => {
  if (!defaultKeyWarned && secretKey === DEFAULT_SECRET_KEY) {
    defaultKeyWarned = true;
    console.warn('[xxf] Verifying with the default secretKey: tokens are forgeable by anyone. Configure a custom secretKey (README production P0 section).');
  }
};
const PREFIXES = Object.entries(KIND_TO_PREFIX) as Array<[TokenKind, string]>;
type VerifiedBase<T> =
  | { ok: false; result: DecodedToken<T> }
  | { ok: true; result: DecodedToken<T> & { valid: true; kind: TokenKind; version: number; prefix: string; payload: T }; rec: Record<string, unknown> };

interface KeyCandidate { key: string; keyId?: string; }

function resolveKeyCandidates(input: SecretKeyInput): KeyCandidate[] {
  if (typeof input === 'string') return input.length > 0 ? [{ key: input }] : [];
  if (Array.isArray(input)) {
    return input.filter((k): k is string => typeof k === 'string' && k.length > 0).map((key) => ({ key }));
  }
  if (input && typeof input === 'object') {
    return Object.entries(input)
      .filter(([, v]) => typeof v === 'string' && v.length > 0)
      .map(([keyId, key]) => ({ keyId, key }));
  }
  return [];
}

const SESSION_KEY_DOMAIN = 'xxf-session-v1';
export const DEFAULT_SESSION_WINDOW_MS = 1_800_000;
export const DEFAULT_SESSION_SKEW_MS = 300_000;

const b64urlUtf8 = (text: string): string => base64UrlEncode(utf8Encode(text));

export function parseSessionKid(kid: string): SessionKeyParts | null {
  if (typeof kid !== 'string') return null;
  const parts = kid.split('.');
  if (parts.length !== 3) return null;
  if (!/^[0-9]+$/.test(parts[1])) return null;
  const windowStart = Number(parts[1]);
  if (!Number.isSafeInteger(windowStart) || windowStart < 0) return null;
  try {
    return { appKey: utf8Decode(base64UrlDecode(parts[0])), windowStart, nc: utf8Decode(base64UrlDecode(parts[2])) };
  } catch {
    return null;
  }
}

export function deriveSessionKey(serverSecret: string, kid: string): string {
  const parts = parseSessionKid(kid);
  if (!parts) throw new Error('Malformed session kid');
  return bytesToHex(hmacSha256(utf8Encode(serverSecret), utf8Encode(`${SESSION_KEY_DOMAIN}:${parts.appKey}:${parts.windowStart}:${parts.nc}`)));
}

export function issueSessionKey(options: { serverSecret: string; appKey: string; nc: string; windowMs?: number; now?: number }): IssuedSessionKey {
  const windowMs = typeof options.windowMs === 'number' && options.windowMs > 0 ? options.windowMs : DEFAULT_SESSION_WINDOW_MS;
  const now = typeof options.now === 'number' && options.now >= 0 ? options.now : Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const kid = `${b64urlUtf8(options.appKey)}.${windowStart}.${b64urlUtf8(options.nc)}`;
  return { sessionKey: deriveSessionKey(options.serverSecret, kid), kid, windowStart, expiresAt: windowStart + windowMs };
}

function matchesExpected<V extends string>(actual: unknown, expected: V | readonly V[]): boolean {
  if (typeof actual !== 'string') return false;
  return Array.isArray(expected) ? expected.includes(actual as V) : actual === expected;
}

function verifyBase<T>(
  token: string,
  secretKey: SecretKeyInput,
  options: Pick<
    DecodeTokenOptions,
    'maxAgeMs' | 'nowMs' | 'clockSkewMs' | 'maxTokenBytes' | 'expectedKind' | 'expectedScene' | 'expectedAppKey' | 'expectedChallenge' | 'expectedBind'
  >
): VerifiedBase<T> {
  const err = (error: string, extra: Partial<DecodedToken<T>> = {}): VerifiedBase<T> => ({ ok: false, result: { valid: false, ...extra, error } });
  warnIfDefaultKey(secretKey);
  if (typeof token !== 'string' || !token.trim()) return err('Empty or non-string token');
  const maxBytes = typeof options.maxTokenBytes === 'number' && options.maxTokenBytes > 0 ? options.maxTokenBytes : DEFAULT_MAX_TOKEN_BYTES;
  if (token.length > maxBytes) return err(`Token exceeds maximum allowed size (${maxBytes} bytes)`);
  const trimmed = token.trim(), matched = PREFIXES.find(([, p]) => trimmed.startsWith(p));
  if (!matched) return err('Unsupported token prefix (expected XXF1!, UID1., or BH1!)');
  const [kind, prefix] = matched;
  let packet: Uint8Array;
  try { packet = base64UrlDecode(trimmed.slice(prefix.length)); } catch (e) { return err(`Base64URL decode failed: ${errMsg(e)}`); }
  if (packet.length < 6 + 1 + MAC_BYTES + 4) return err('Token packet too short');
  const [version, kindByte] = packet, meta = { kind, version, prefix };
  if (version !== TOKEN_VERSION) return err(`Unsupported token version: ${version}`);
  if (kindByte !== KIND_TO_BYTE[kind]) return err(`Token kind mismatch (prefix=${kind}, byte=${kindByte})`);
  if (options.expectedKind !== undefined && !matchesExpected(kind, options.expectedKind)) {
    return err(`Unexpected token kind: ${kind}`, meta);
  }
  const macEnd = packet.length - 4, cipherEnd = macEnd - MAC_BYTES;
  const expectedCrc = readU32BE(packet, macEnd), actualCrc = crc32(packet.subarray(0, macEnd));
  if (actualCrc !== expectedCrc) return err(`CRC32 checksum mismatch (expected ${expectedCrc.toString(16)}, got ${actualCrc.toString(16)})`, meta);

  const candidates = resolveKeyCandidates(secretKey);
  if (!candidates.length) return err('No secret keys configured for token verification', meta);

  const headerAndCipher = packet.subarray(0, cipherEnd);
  const macTag = packet.subarray(cipherEnd, macEnd);
  let matchedKey: KeyCandidate | null = null;
  for (const cand of candidates) {
    if (timingSafeEqual(macTag, computeTokenMac(headerAndCipher, cand.key))) {
      matchedKey = cand;
      break;
    }
  }
  if (!matchedKey) {
    return err('HMAC-SHA256 authentication failed (tampered payload or wrong secret key)', meta);
  }

  const salt = packet.subarray(2, 6);
  let payload: T;
  try { payload = JSON.parse(utf8Decode(streamCipher(packet.subarray(6, cipherEnd), matchedKey.key, salt))) as T; }
  catch { return err('Decryption succeeded auth check but JSON parse failed', meta); }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return err('Decoded payload is not a JSON object', meta);
  const rec = payload as Record<string, unknown>;

  if (matchedKey.keyId !== undefined && typeof rec.kid === 'string' && rec.kid !== matchedKey.keyId) {
    return err(`Token keyId mismatch (expected ${matchedKey.keyId}, got ${rec.kid})`, meta);
  }
  if (options.expectedScene !== undefined && !matchesExpected(rec.sc, options.expectedScene)) {
    return err(`Token scene mismatch (got ${String(rec.sc ?? 'missing')})`, meta);
  }
  if (options.expectedAppKey !== undefined && rec.app !== options.expectedAppKey) {
    return err(`Token appKey mismatch (got ${String(rec.app ?? 'missing')})`, meta);
  }
  if (options.expectedChallenge !== undefined && rec.ch !== options.expectedChallenge) {
    return err('Token challenge mismatch or missing', meta);
  }
  if (options.expectedBind !== undefined && rec.bd !== options.expectedBind) {
    return err('Token request binding (bd) mismatch or missing', meta);
  }
  if (typeof options.maxAgeMs === 'number') {
    if (typeof rec.ts !== 'number' || !Number.isFinite(rec.ts)) return err('Token missing timestamp (ts) required for maxAgeMs check', meta);
    const now = options.nowMs ?? Date.now(), skew = options.clockSkewMs ?? 5000;
    if (now - rec.ts > options.maxAgeMs || rec.ts - now > skew) return err('Token timestamp expired or out of skew window', meta);
  }

  const keyId = matchedKey.keyId ?? (typeof rec.kid === 'string' ? rec.kid : undefined);
  return {
    ok: true, rec,
    result: {
      valid: true, ...meta, ...(keyId ? { keyId } : {}),
      saltHex: bytesToHex(salt), macHex: bytesToHex(macTag), crc32Hex: toHex8(actualCrc), payload
    }
  };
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
  token: string, secretKey: SecretKeyInput = DEFAULT_SECRET_KEY, options: DecodeTokenOptions = {}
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
  token: string, secretKey: SecretKeyInput = DEFAULT_SECRET_KEY, options: DecodeTokenAsyncOptions = {}
): Promise<DecodedToken<T>> {
  const base = verifyBase<T>(token, secretKey, options);
  if (!base.ok) return base.result;
  if (!options.consumeNonce && !options.seenNonces) return base.result;
  const nc = resolveNonce(base, options.consumeNonce ? undefined : options.seenNonces);
  if (typeof nc !== 'string') return nc;
  try { return checkAccepted(base, await options.consumeNonce!(nc, options.maxAgeMs), false); }
  catch (err) { return failWith(base, `Nonce store error: ${errMsg(err)}`); }
}

function readHeader(headers: RiskHeaderInput, name: string): { value?: string; duplicate?: boolean } {
  const target = name.toLowerCase();
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    const val = headers.get(target);
    return { value: val ?? undefined };
  }
  const rec = headers as Record<string, string | readonly string[] | undefined>;
  let found: string | undefined;
  for (const [k, raw] of Object.entries(rec)) {
    if (k.toLowerCase() !== target || raw === undefined) continue;
    const vals = (typeof raw === 'string' ? [raw] : raw).map((s) => s.trim()).filter(Boolean);
    for (const v of vals) {
      if (found !== undefined && found !== v) return { duplicate: true };
      found = v;
    }
  }
  return { value: found };
}

function parseHttpBrowser(ua: string): string {
  if (/Edg\//i.test(ua)) return 'edge';
  if (/OPR\/|Opera/i.test(ua)) return 'opera';
  if (/Firefox\/|FxiOS/i.test(ua)) return 'firefox';
  if (/Chrome\/|Chromium\/|CriOS/i.test(ua)) return 'chrome';
  if (/Safari\//i.test(ua) && !/jsdom/i.test(ua)) return 'safari';
  return 'other';
}

function parseHttpOs(text: string): string {
  const clean = text.replace(/^["']|["']$/g, '').trim();
  if (/iPhone|iPad|iPod|iOS/i.test(clean)) return 'ios';
  if (/Android/i.test(clean)) return 'android';
  if (/Macintosh|Mac OS X|macOS/i.test(clean)) return 'macos';
  if (/Windows/i.test(clean)) return 'windows';
  if (/Linux|X11|Ubuntu|Chrome\s*OS|CrOS/i.test(clean)) return 'linux';
  return 'other';
}

function verifyHttpConsistency(headers: RiskHeaderInput, env?: ClientEnvClaim): HttpConsistencyReport {
  if (!env) return { checked: false, mismatch: false, details: [] };
  const httpUa = readHeader(headers, 'user-agent').value;
  const chPlatform = readHeader(headers, 'sec-ch-ua-platform').value;
  const chMobile = readHeader(headers, 'sec-ch-ua-mobile').value;
  if (!httpUa && !chPlatform && !chMobile) return { checked: false, mismatch: false, details: [] };

  const details: string[] = [];
  if (httpUa) {
    if (/HeadlessChrome|PhantomJS|Playwright|Puppeteer|curl\/|python-requests|Go-http-client|node-fetch|undici|axios\//i.test(httpUa) && env.br !== 'other') {
      details.push('http-headless-or-cli-ua');
    }
    const hBr = parseHttpBrowser(httpUa);
    if (hBr !== 'other' && env.br !== 'other' && hBr !== env.br) details.push(`http-browser:${hBr}!=${env.br}`);
    const hOs = parseHttpOs(httpUa);
    if (hOs !== 'other' && env.os !== 'other' && hOs !== env.os && !(hOs === 'macos' && env.os === 'ios')) {
      details.push(`http-ua-os:${hOs}!=${env.os}`);
    }
  }
  if (chPlatform) {
    const chOs = parseHttpOs(chPlatform);
    if (chOs !== 'other' && env.os !== 'other' && chOs !== env.os) details.push(`http-ch-platform:${chOs}!=${env.os}`);
  }
  if (chMobile === '?1' || chMobile === '?0') {
    const mob = chMobile === '?1';
    if (mob !== env.mob) details.push(`http-ch-mobile:${mob}!=${env.mob}`);
  }
  return { checked: true, mismatch: details.length > 0, details };
}

function extractCodesFromUa(payload: XxfTokenPayload): RiskReasonCode[] {
  const raw = Array.isArray(payload.bc) ? payload.bc : Array.isArray(payload.br) ? payload.br : [];
  return raw.filter((c): c is RiskReasonCode => typeof c === 'string' && isRiskReasonCode(c));
}

export async function verifyRiskHeaders(
  headers: RiskHeaderInput,
  secretKey: SecretKeyInput = DEFAULT_SECRET_KEY,
  options: VerifyRiskHeadersOptions = {}
): Promise<VerifiedRiskHeaders> {
  const tokens: VerifiedRiskHeaders['tokens'] = {};
  const fail = (error: string): VerifiedRiskHeaders => ({ valid: false, error, tokens });

  const uaHdr = readHeader(headers, 'xxf-ua');
  const aliasHdr = readHeader(headers, 'xxf-token');
  const bhHdr = readHeader(headers, 'xxf-bh');
  const uidHdr = readHeader(headers, 'xxf-uid');
  const kidHdr = readHeader(headers, 'xxf-kid');
  if (uaHdr.duplicate || aliasHdr.duplicate || bhHdr.duplicate || uidHdr.duplicate || kidHdr.duplicate) {
    return fail('Duplicate conflicting risk headers detected');
  }

  const uaRaw = uaHdr.value ?? aliasHdr.value;
  if (!uaRaw) return fail('Missing required xxf-ua header');
  if (uaHdr.value && aliasHdr.value && uaHdr.value !== aliasHdr.value) {
    return fail('Header smuggling mismatch: xxf-token does not match xxf-ua');
  }

  let keyForTokens: SecretKeyInput = secretKey;
  if (options.deriveSession) {
    const ds = options.deriveSession;
    const kid = kidHdr.value;
    if (!kid) return fail('Missing xxf-kid header required by deriveSession');
    const parts = parseSessionKid(kid);
    if (!parts) return fail('Malformed xxf-kid header (expected <b64url appKey>.<windowStart>.<b64url nc>)');
    const windowMs = typeof ds.windowMs === 'number' && ds.windowMs > 0 ? ds.windowMs : DEFAULT_SESSION_WINDOW_MS;
    const skewMs = typeof ds.skewMs === 'number' && ds.skewMs >= 0 ? ds.skewMs : DEFAULT_SESSION_SKEW_MS;
    const now = options.nowMs ?? Date.now();
    if (now < parts.windowStart - skewMs || now > parts.windowStart + windowMs + skewMs) {
      return fail(`Session key window out of range (kid window ${parts.windowStart}, accepted ${parts.windowStart - skewMs}–${parts.windowStart + windowMs + skewMs}, now ${now})`);
    }
    keyForTokens = { [kid]: deriveSessionKey(ds.serverSecret, kid) };
  }

  const uaDec = await decodeTokenAsync<XxfTokenPayload>(uaRaw, keyForTokens, {
    ...options,
    expectedKind: 'XXF'
  });
  tokens.ua = uaDec;
  if (!uaDec.valid || !uaDec.payload) return fail(uaDec.error ?? 'Invalid xxf-ua token');
  const ua = uaDec.payload;

  // Verify xxf-uid if present or required
  let persistedUid: string | null | undefined;
  let uidDrifted: boolean | undefined;
  if (uidHdr.value) {
    const uidDec = await decodeTokenAsync<UidTokenPayload>(uidHdr.value, keyForTokens, {
      expectedKind: 'UID',
      maxTokenBytes: options.maxTokenBytes
    });
    tokens.uid = uidDec;
    if (!uidDec.valid || !uidDec.payload) return fail(uidDec.error ?? 'Invalid xxf-uid token');
    if (uidDec.payload.uid !== ua.uid) return fail('Cross-header UID mismatch between xxf-ua and xxf-uid');
    persistedUid = uidDec.payload.persistedUid ?? null;
    uidDrifted = Boolean(persistedUid && persistedUid !== ua.uid);
  } else if (options.requireUid) {
    return fail('Missing required xxf-uid header');
  }

  // Verify xxf-bh if present or required
  let serverSliderReport: SliderReport | null = null;
  if (bhHdr.value) {
    const { expectedAppKey: _dropApp, ...bhOpts } = options;
    const bhDec = await decodeTokenAsync<BhTokenPayload>(bhHdr.value, keyForTokens, {
      ...bhOpts,
      expectedKind: 'BH',
      expectedScene: options.expectedScene ?? ua.sc
    });
    tokens.bh = bhDec;
    if (!bhDec.valid || !bhDec.payload) return fail(bhDec.error ?? 'Invalid xxf-bh token');
    const bh = bhDec.payload;

    const maxDrift = options.maxHeaderDriftMs ?? 5000;
    if (typeof ua.ts === 'number' && typeof bh.ts === 'number' && Math.abs(bh.ts - ua.ts) > maxDrift) {
      return fail(`Cross-header timestamp drift exceeded ${maxDrift}ms`);
    }
    if (bh.sc !== ua.sc) return fail('Cross-header scene mismatch between xxf-ua and xxf-bh');

    // Independent server-side slider trail verification
    if (bh.sl && options.verifySliderTrail !== false) {
      const trail = Array.isArray(bh.sl.compactTrail) ? bh.sl.compactTrail : [];
      if (trail.length < 2) {
        if (bh.sl.completed || bh.sl.humanScore > 0) {
          return fail('Slider claims score or completion without compactTrail points');
        }
      } else {
        // Trails capped at 32 points were downsampled, and bucket-mean CV never exceeds raw CV,
        // so a human 60-240Hz drag (raw dtCv >= UNIFORM_DT_CV_THRESHOLD) can dip below the
        // threshold purely from averaging: suppress uniform-dt-cadence only in that case.
        // A raw cadence already uniform (payload dtCv < threshold) is real uniformity — keep the
        // check strict, closing the >=32-point evasion window where any long trail silenced the
        // server check outright. Payloads predating dtCv keep the legacy fail-open suppression.
        const isDownsampled = trail.length >= 32;
        const rawDtCv = bh.sl.dtCv;
        // isTouch === true skips the server-side uniform-dt re-derivation: touch dt is
        // compositor-cadence-driven, uniformity is not discriminative there (mouse-only
        // signal, touch-FPR spec §3.1). Absent/false = legacy client = check as today.
        const dtCadenceArtifact =
          bh.sl.isTouch === true ||
          (isDownsampled && (typeof rawDtCv !== 'number' || rawDtCv >= UNIFORM_DT_CV_THRESHOLD));
        // Re-derive approachedBeforeDrag from the serialized approach ring when present —
        // the exact tracker.hasRecentApproach predicate (>=2 entries within 600ms of the
        // pointerdown, one within 90px). Absent/null (touch, legacy payloads) falls back
        // to the client claim, preserving behavior for every existing integrator.
        let approachedBeforeDrag = bh.sl.approachedBeforeDrag;
        if (Array.isArray(bh.sl.approachRing)) {
          let recent = 0, near = false;
          for (const step of bh.sl.approachRing) {
            if (!Array.isArray(step) || step.length < 3) continue;
            const adx = Number(step[0]), ady = Number(step[1]), adt = Number(step[2]);
            if (!Number.isFinite(adx) || !Number.isFinite(ady) || !Number.isFinite(adt) || adt < 0 || adt > 600) continue;
            recent += 1;
            if (Math.hypot(adx, ady) <= 90) near = true;
          }
          approachedBeforeDrag = recent >= 2 && near;
        }
        serverSliderReport = reconstructSliderFromCompactTrail(
          trail,
          bh.sl.targetDistance,
          8,
          {
            approachedBeforeDrag,
            ignoreUniformDt: dtCadenceArtifact,
            ...(Array.isArray(bh.sl.zeroMvFlags) ? { zeroMvFlags: bh.sl.zeroMvFlags } : {})
          }
        );
        if (Math.abs(serverSliderReport.distanceX - bh.sl.distanceX) > 4) {
          return fail('Slider compactTrail distance mismatch (possible client tampering)');
        }
        if (bh.sl.completed && Math.abs(serverSliderReport.distanceX - bh.sl.targetDistance) > 12) {
          return fail('Slider completion claim contradicts compactTrail endpoint');
        }
        if (
          (bh.sl.humanScore >= 50 && serverSliderReport.humanScore < 45) ||
          bh.sl.humanScore - serverSliderReport.humanScore > 28
        ) {
          return fail('Slider humanScore inflated beyond compactTrail evidence');
        }
      }
    }
  } else if (options.requireBehavior) {
    return fail('Missing required xxf-bh header');
  }

  // Server-side cross-layer checks, bitmask reconciliation & policy evaluation
  const httpConsistency = options.verifyHttpHeaders !== false ? verifyHttpConsistency(headers, ua.env) : { checked: false, mismatch: false, details: [] };
  const serverExtraCodes: RiskReasonCode[] = [];
  if (httpConsistency.mismatch) serverExtraCodes.push('xcol.http_ua_mismatch');
  if (uidDrifted) serverExtraCodes.push('xcol.uid_drifted');
  if (options.requiredCollectors?.length) {
    const missingReq = options.requiredCollectors.some((id) => ua.st?.[id] !== 'ok');
    if (missingReq) serverExtraCodes.push('xcol.core_collector_missing');
  }

  const uaCodes = Array.from(new Set([...extractCodesFromUa(ua), ...automationMaskToCodes(ua.am), ...serverExtraCodes]));
  const uaTeleportCount = typeof ua.bh?.tp === 'number' ? ua.bh.tp : undefined;
  let verdict = uaCodes.length
    ? evaluateRiskFromCodes(uaCodes, options.policy, null, { teleportCount: uaTeleportCount })
    : {
        label: ua.vl,
        botScore: ua.bs,
        codes: uaCodes,
        reasons: Array.isArray(ua.br) ? [...ua.br] : []
      };

  if (tokens.bh?.valid && tokens.bh.payload) {
    const bh = tokens.bh.payload;
    const collectorCodes = uaCodes.filter((c) => c.startsWith('auto.') || c.startsWith('xcol.'));
    const mergedSlider = bh.sl
      ? {
          humanScore: serverSliderReport ? Math.min(bh.sl.humanScore, serverSliderReport.humanScore) : bh.sl.humanScore,
          dtCv: bh.sl.dtCv,
          anomalies: serverSliderReport
            ? Array.from(new Set([...bh.sl.anomalies, ...serverSliderReport.anomalies]))
            : bh.sl.anomalies
        }
      : null;
    verdict = evaluateRisk({ presetCodes: collectorCodes, behavior: bh.bh, slider: mergedSlider }, options.policy);
  }

  return {
    valid: true,
    uid: ua.uid,
    ...(persistedUid !== undefined ? { persistedUid } : {}),
    ...(uidDrifted !== undefined ? { uidDrifted } : {}),
    scene: ua.sc,
    appKey: ua.app,
    ...(uaDec.keyId ? { keyId: uaDec.keyId } : {}),
    verdict,
    httpConsistency,
    serverSliderReport,
    tokens
  };
}
