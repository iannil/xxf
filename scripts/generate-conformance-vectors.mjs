#!/usr/bin/env node
/**
 * Generates deterministic cross-language conformance vectors in
 * tests/conformance/vectors.json directly from dist/sdk/xxf-server.es.js.
 *
 * Run after `npm run build:sdk`:
 *   node scripts/generate-conformance-vectors.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_RISK_POLICY,
  DEFAULT_RISK_WEIGHTS,
  REASON_CODE_LABELS,
  automationMaskToCodes,
  compareFingerprints,
  decodeToken,
  deriveSessionKey,
  encodeToken,
  evaluateRiskFromCodes,
  issueSessionKey,
  parseSessionKid,
  reconstructSliderFromCompactTrail,
  verifyRiskHeaders
} from '../dist/sdk/xxf-server.es.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'tests/conformance/vectors.json');

// Fixed epoch aligned to 30m grid (2026-12-20T00:00:00.000Z)
const NOW = 1_797_724_800_000;
const KEY_NEW = 'xxf-conformance-key-2026-new-secret!';
const KEY_OLD = 'xxf-conformance-key-2025-old-secret!';
const SERVER_SECRET = 'xxf-conformance-master-server-secret';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const b64Encode = (buf) => Buffer.from(buf).toString('base64url');
const b64Decode = (str) => Buffer.from(str, 'base64url');

// Helper: deterministic token builder by replacing the random salt in encodeToken output
// Actually encodeToken uses randomBytes(4) for XXF/BH, so we just emit the exact token string
// generated here into vectors.json — every language verifies the exact emitted token.

function mutatePacketByte(token, prefix, byteOffsetFromEnd, xorMask) {
  const raw = b64Decode(token.slice(prefix.length));
  raw[raw.length - byteOffsetFromEnd] ^= xorMask;
  return prefix + b64Encode(raw);
}

// Helper: produce a valid human-like slider report + compactTrail
const humanTrail = [
  [0, 0, 0], [6, 1, 14], [12, 1, 22], [18, 2, 19], [24, 1, 28],
  [26, 0, 21], [24, -1, 25], [22, 1, 31], [19, 1, 29], [16, 0, 24],
  [14, -1, 36], [11, 1, 27], [8, 0, 39], [6, -1, 44], [4, 0, 52],
  [3, 1, 48], [2, 0, 55]
];
const humanSlider = reconstructSliderFromCompactTrail(humanTrail, 215, 8, { approachedBeforeDrag: true });

// Linear robotic slider (uniform dt, zero y jitter)
const botTrail = Array.from({ length: 12 }, (_, i) => (i === 0 ? [0, 0, 0] : [20, 0, 16]));
const botSlider = reconstructSliderFromCompactTrail(botTrail, 220, 8, { approachedBeforeDrag: false });

// 32-point downsampled trail (edge case for dtCv artifact check)
const trail32 = Array.from({ length: 32 }, (_, i) =>
  i === 0 ? [0, 0, 0] : [7, i % 3 === 0 ? 1 : -1, 16 + (i % 2 === 0 ? 0 : 1)]
);
const slider32HumanRaw = reconstructSliderFromCompactTrail(trail32, 217, 8, {
  approachedBeforeDrag: true,
  ignoreUniformDt: true
});
const slider32BotRaw = reconstructSliderFromCompactTrail(trail32, 217, 8, {
  approachedBeforeDrag: true,
  ignoreUniformDt: false
});

const baseBehavior = {
  dwellMs: 4200, pointerMoves: 48, rawPointerMoves: 42, clicks: 3, keyPresses: 12,
  scrolls: 2, visibilityChanges: 0, totalEvents: 65, trustedRatio: 1,
  pointerEntropy: 0.72, keyIntervalStdMs: 45.2, teleportCount: 0,
  clickWithoutApproachCount: 0, centerClickCount: 0, centerClickRatio: 0,
  zeroMovementRatio: 0.05, avgClickHoldMs: 92, shortHoldClickCount: 0,
  avgHoverDwellMs: 185, hoverDwellSamples: 3, wheelEvents: 2,
  programmaticScrollCount: 0, coalescedMoveCount: 6, keyHoldAvgMs: 78,
  keyHoldSamples: 8, keyIntervalSamples: 10, keyIntervalCv: 0.34,
  pasteOrAutofillCount: 0, syntheticInputCount: 0, ringStuffingCount: 0
};

const baseFp = {
  navigator: 'a1b2c3d4e5f60001',
  screen: 'a1b2c3d4e5f60002',
  canvas: 'a1b2c3d4e5f60003',
  webgl: 'a1b2c3d4e5f60004',
  fonts: 'a1b2c3d4e5f60005',
  plugins: 'a1b2c3d4e5f60006',
  mediaCodecs: 'a1b2c3d4e5f60007',
  webrtc: 'a1b2c3d4e5f60008',
  mediaDevices: 'a1b2c3d4e5f60009',
  automation: 'a1b2c3d4e5f60010',
  audio: 'a1b2c3d4e5f60011'
};

const baseSt = Object.fromEntries(Object.keys(baseFp).map((k) => [k, 'ok']));

const baseEnv = { br: 'chrome', os: 'macos', mob: false, lang: 'en-US' };
const chromeMacUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const stripSl = (rep, extra = {}) => ({
  durationMs: rep.durationMs,
  distanceX: rep.distanceX,
  targetDistance: rep.targetDistance,
  completed: rep.completed,
  avgSpeedPxPerMs: rep.avgSpeedPxPerMs,
  maxSpeedPxPerMs: rep.maxSpeedPxPerMs,
  accelerationJitter: rep.accelerationJitter,
  yDeviationStd: rep.yDeviationStd,
  linearity: rep.linearity,
  overshootPx: rep.overshootPx,
  dtCv: rep.dtCv,
  zeroMovementRatio: rep.zeroMovementRatio,
  xSpeedCv: rep.xSpeedCv,
  ySignFlipRatio: rep.ySignFlipRatio,
  approachedBeforeDrag: rep.approachedBeforeDrag,
  anomalies: rep.anomalies,
  humanScore: rep.humanScore,
  compactTrail: rep.compactTrail,
  ...extra
});

// --- Session Keys ---
const sessionIssueCases = [
  { name: 'basic_ascii', serverSecret: SERVER_SECRET, appKey: 'shop-web', nc: '0123456789abcdef', windowMs: 1_800_000, now: NOW + 45_000 },
  { name: 'unicode_and_dots', serverSecret: SERVER_SECRET, appKey: 'app.中文', nc: 'nonce-值-1234', windowMs: 60_000, now: NOW + 12_345 },
  { name: 'empty_app_and_nc', serverSecret: SERVER_SECRET, appKey: '', nc: '', windowMs: 1_800_000, now: NOW }
].map((input) => ({
  ...input,
  expected: issueSessionKey(input)
}));

const malformedKids = [
  'not-a-kid',
  'a.1',
  'a.1.b.c',
  'a.xx.b',
  'a.-1.b',
  'AA..AA',
  'AA.+123.AA',
  'AA.².AA',
  'AA.9007199254740992.AA',
  '@##.1.b',
  'AB.1.AA' // non-canonical base64url padding ('B' low 4 bits = 1 != 0)
];

// --- Tokens ---
const uaPayloadBase = {
  v: 1,
  app: 'shop-web',
  sc: 'checkout',
  ts: NOW,
  nc: 'nonce-ua-00001',
  uid: 'uid-device-alpha',
  au: 'auto-hash-0001',
  am: 0,
  bs: 0,
  vl: 'HUMAN',
  br: [],
  bc: [],
  kid: 'k2026',
  ch: 'srv-challenge-1',
  bd: 'POST:/api/checkout',
  env: baseEnv,
  fp: baseFp,
  st: baseSt,
  bh: { tp: 0 },
  sl: null
};

const uidPayloadBase = {
  v: 1,
  uid: 'uid-device-alpha',
  fpCount: 11,
  persistedUid: 'uid-device-alpha',
  kid: 'k2026'
};

const uidPayloadDrifted = {
  v: 1,
  uid: 'uid-device-alpha',
  fpCount: 11,
  persistedUid: 'uid-device-old-99',
  kid: 'k2026'
};

const bhPayloadHuman = {
  v: 1,
  ts: NOW + 500,
  nc: 'nonce-bh-00001',
  sc: 'checkout',
  kid: 'k2026',
  ch: 'srv-challenge-1',
  bd: 'POST:/api/checkout',
  vd: { label: 'HUMAN', botScore: 0, codes: [], reasons: [] },
  bh: baseBehavior,
  sl: stripSl(humanSlider, { approachRing: [[5, 5, 120], [1, 1, 20]] })
};

const tokUaNew = encodeToken('XXF', uaPayloadBase, KEY_NEW);
const tokUaOld = encodeToken('XXF', { ...uaPayloadBase, kid: 'k2025', nc: 'nonce-ua-old01' }, KEY_OLD);
const tokUaKidMismatch = encodeToken('XXF', { ...uaPayloadBase, kid: 'k9999', nc: 'nonce-ua-km001' }, KEY_NEW);
const tokUidOk = encodeToken('UID', uidPayloadBase, KEY_NEW);
const tokUidDrifted = encodeToken('UID', uidPayloadDrifted, KEY_NEW);
const tokUidMismatch = encodeToken('UID', { ...uidPayloadBase, uid: 'uid-other-device' }, KEY_NEW);
const tokBhHuman = encodeToken('BH', bhPayloadHuman, KEY_NEW);
const tokBhDriftTs = encodeToken('BH', { ...bhPayloadHuman, ts: NOW + 9_000, nc: 'nonce-bh-drift' }, KEY_NEW);
const tokBhWrongScene = encodeToken('BH', { ...bhPayloadHuman, sc: 'login', nc: 'nonce-bh-scene' }, KEY_NEW);
const tokBhTamperedDist = encodeToken('BH', {
  ...bhPayloadHuman,
  nc: 'nonce-bh-dist1',
  sl: stripSl(humanSlider, { distanceX: humanSlider.distanceX + 20 })
}, KEY_NEW);
const tokBhInflatedScore = encodeToken('BH', {
  ...bhPayloadHuman,
  nc: 'nonce-bh-infl1',
  sl: stripSl(botSlider, { humanScore: 85 })
}, KEY_NEW);
const tokBhTouchUniform = encodeToken('BH', {
  ...bhPayloadHuman,
  nc: 'nonce-bh-touch',
  sl: stripSl(slider32HumanRaw, { dtCv: 0.02, isTouch: true })
}, KEY_NEW);
const tokBh32HumanRaw = encodeToken('BH', {
  ...bhPayloadHuman,
  nc: 'nonce-bh-32hum',
  sl: stripSl(slider32HumanRaw, { dtCv: 0.25, isTouch: false })
}, KEY_NEW);
const tokBh32BotRaw = encodeToken('BH', {
  ...bhPayloadHuman,
  nc: 'nonce-bh-32bot',
  sl: stripSl(slider32BotRaw, { dtCv: 0.02, isTouch: false })
}, KEY_NEW);
const tokBhShortNoTrail = encodeToken('BH', {
  ...bhPayloadHuman,
  nc: 'nonce-bh-notrl',
  sl: { ...stripSl(humanSlider), compactTrail: [[0, 0, 0]], completed: true, humanScore: 70 }
}, KEY_NEW);
const tokUaAutoMask = encodeToken('XXF', {
  ...uaPayloadBase,
  nc: 'nonce-ua-mask1',
  am: (1 << 0) | (1 << 7), // auto.webdriver + auto.webdriver_own_prop
  bc: [],
  br: [],
  bs: 0,
  vl: 'HUMAN',
  bh: { tp: 2 }
}, KEY_NEW);
const tokUaMissingCol = encodeToken('XXF', {
  ...uaPayloadBase,
  nc: 'nonce-ua-miss1',
  st: { ...baseSt, webgl: 'timeout' }
}, KEY_NEW);
const tokUaWithUnicode = encodeToken('XXF', {
  ...uaPayloadBase,
  nc: 'nonce-ua-uni01',
  app: '中文应用',
  sc: '支付'
}, KEY_NEW);

// Bad tokens
const tokBadCrc = mutatePacketByte(tokUaNew, 'XXF1!', 1, 0x01);
const tokBadMac = (() => {
  const raw = b64Decode(tokUaNew.slice(5));
  raw[raw.length - 5] ^= 0x01; // flip MAC byte
  // Recompute CRC32 so MAC check (not CRC) rejects it
  let c = 0xffffffff;
  for (let i = 0; i < raw.length - 4; i++) {
    c ^= raw[i];
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  const crc = (c ^ 0xffffffff) >>> 0;
  raw.writeUInt32BE(crc, raw.length - 4);
  return 'XXF1!' + b64Encode(raw);
})();
// Non-canonical base64url padding: length % 4 == 2 with low 4 bits non-zero
const tokNonCanonicalB64 = 'XXF1!AAAA' + 'AB';

const tokenCases = [
  { name: 'valid_xxf', token: tokUaNew, keys: KEY_NEW, options: { expectedKind: 'XXF', expectedAppKey: 'shop-web', expectedScene: 'checkout', expectedChallenge: 'srv-challenge-1', expectedBind: 'POST:/api/checkout', maxAgeMs: 60_000, nowMs: NOW + 1_000 } },
  { name: 'valid_xxf_unicode', token: tokUaWithUnicode, keys: KEY_NEW, options: { expectedKind: 'XXF', expectedAppKey: '中文应用', expectedScene: '支付' } },
  { name: 'valid_uid', token: tokUidOk, keys: KEY_NEW, options: { expectedKind: 'UID' } },
  { name: 'valid_bh', token: tokBhHuman, keys: KEY_NEW, options: { expectedKind: 'BH', maxAgeMs: 60_000, nowMs: NOW + 1_000 } },
  { name: 'valid_key_rotation_old', token: tokUaOld, keys: { k2026: KEY_NEW, k2025: KEY_OLD }, options: { expectedKind: 'XXF' } },
  { name: 'valid_key_array', token: tokUaOld, keys: [KEY_NEW, KEY_OLD], options: { expectedKind: 'XXF' } },
  { name: 'fail_kid_mismatch', token: tokUaKidMismatch, keys: { k2026: KEY_NEW }, options: {} },
  { name: 'fail_wrong_key', token: tokUaNew, keys: 'wrong-key-123456', options: {} },
  { name: 'fail_bad_crc', token: tokBadCrc, keys: KEY_NEW, options: {} },
  { name: 'fail_bad_mac', token: tokBadMac, keys: KEY_NEW, options: {} },
  { name: 'fail_non_canonical_b64', token: tokNonCanonicalB64, keys: KEY_NEW, options: {} },
  { name: 'fail_bad_prefix', token: 'BAD1!AAAA', keys: KEY_NEW, options: {} },
  { name: 'fail_too_large', token: tokUaNew, keys: KEY_NEW, options: { maxTokenBytes: 20 } },
  { name: 'fail_wrong_kind', token: tokUidOk, keys: KEY_NEW, options: { expectedKind: 'XXF' } },
  { name: 'fail_wrong_app', token: tokUaNew, keys: KEY_NEW, options: { expectedAppKey: 'other-app' } },
  { name: 'fail_wrong_scene', token: tokUaNew, keys: KEY_NEW, options: { expectedScene: 'login' } },
  { name: 'fail_wrong_challenge', token: tokUaNew, keys: KEY_NEW, options: { expectedChallenge: 'other-ch' } },
  { name: 'fail_wrong_bind', token: tokUaNew, keys: KEY_NEW, options: { expectedBind: 'GET:/api/other' } },
  { name: 'fail_expired', token: tokUaNew, keys: KEY_NEW, options: { maxAgeMs: 60_000, nowMs: NOW + 61_000 } },
  { name: 'fail_future_skew', token: tokUaNew, keys: KEY_NEW, options: { maxAgeMs: 60_000, nowMs: NOW - 6_000, clockSkewMs: 5_000 } },
  { name: 'fail_short_nonce_for_replay', token: encodeToken('XXF', { ...uaPayloadBase, nc: 'short' }, KEY_NEW), keys: KEY_NEW, options: { replayCheck: true } },
  { name: 'fail_replayed_nonce', token: tokUaNew, keys: KEY_NEW, options: { replaySeen: ['nonce-ua-00001'] } }
].map((tc) => {
  const opts = { ...tc.options };
  if (opts.replayCheck) {
    delete opts.replayCheck;
    opts.consumeNonce = () => true;
  } else if (opts.replaySeen) {
    const set = new Set(opts.replaySeen);
    delete opts.replaySeen;
    opts.consumeNonce = (nc) => {
      if (set.has(nc)) return false;
      set.add(nc);
      return true;
    };
  }
  const res = decodeToken(tc.token, tc.keys, opts);
  return {
    name: tc.name,
    token: tc.token,
    keys: tc.keys,
    options: tc.options,
    expected: {
      valid: res.valid,
      ...(res.kind !== undefined ? { kind: res.kind } : {}),
      ...(res.keyId !== undefined ? { keyId: res.keyId } : {}),
      ...(res.saltHex !== undefined ? { saltHex: res.saltHex } : {}),
      ...(res.macHex !== undefined ? { macHex: res.macHex } : {}),
      ...(res.crc32Hex !== undefined ? { crc32Hex: res.crc32Hex } : {}),
      ...(res.error !== undefined ? { errorContains: res.error.split('(')[0].trim() } : {})
    }
  };
});

// --- Session-derived header case ---
const issuedSess = issueSessionKey({ serverSecret: SERVER_SECRET, appKey: 'shop-web', nc: 'sess-nc-12345678', windowMs: 1_800_000, now: NOW });
const sessUa = encodeToken('XXF', { ...uaPayloadBase, kid: issuedSess.kid, nc: 'nonce-sess-ua1' }, issuedSess.sessionKey);
const sessUid = encodeToken('UID', { ...uidPayloadBase, kid: issuedSess.kid }, issuedSess.sessionKey);
const sessBh = encodeToken('BH', { ...bhPayloadHuman, kid: issuedSess.kid, nc: 'nonce-sess-bh1' }, issuedSess.sessionKey);

// --- Header Verification Cases ---
const baseHeaders = {
  'xxf-ua': tokUaNew,
  'xxf-uid': tokUidOk,
  'xxf-bh': tokBhHuman,
  'user-agent': chromeMacUa,
  'sec-ch-ua-platform': '"macOS"',
  'sec-ch-ua-mobile': '?0'
};

const headerCases = [
  {
    name: 'valid_full_bundle',
    headers: baseHeaders,
    keys: { k2026: KEY_NEW, k2025: KEY_OLD },
    options: {
      expectedAppKey: 'shop-web',
      expectedScene: 'checkout',
      expectedChallenge: 'srv-challenge-1',
      expectedBind: 'POST:/api/checkout',
      requireUid: true,
      requireBehavior: true,
      maxAgeMs: 60_000,
      nowMs: NOW + 1_000,
      requiredCollectors: ['automation', 'webgl']
    }
  },
  {
    name: 'valid_alias_xxf_token',
    headers: { 'xxf-token': tokUaNew, 'user-agent': chromeMacUa },
    keys: { k2026: KEY_NEW },
    options: { nowMs: NOW + 1_000 }
  },
  {
    name: 'valid_derive_session',
    headers: { 'xxf-ua': sessUa, 'xxf-uid': sessUid, 'xxf-bh': sessBh, 'xxf-kid': issuedSess.kid, 'user-agent': chromeMacUa },
    keys: {},
    options: {
      deriveSession: { serverSecret: SERVER_SECRET },
      expectedAppKey: 'shop-web',
      nowMs: NOW + 10_000,
      maxAgeMs: 60_000
    }
  },
  {
    name: 'fail_derive_session_missing_kid',
    headers: { 'xxf-ua': sessUa },
    keys: {},
    options: { deriveSession: { serverSecret: SERVER_SECRET }, nowMs: NOW + 10_000 }
  },
  {
    name: 'fail_derive_session_expired_window',
    headers: { 'xxf-ua': sessUa, 'xxf-kid': issuedSess.kid },
    keys: {},
    options: { deriveSession: { serverSecret: SERVER_SECRET, windowMs: 1_800_000, skewMs: 300_000 }, nowMs: NOW + 2_200_000 }
  },
  {
    name: 'fail_missing_xxf_ua',
    headers: { 'xxf-uid': tokUidOk },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'fail_duplicate_conflicting_header',
    headers: { 'xxf-ua': [tokUaNew, tokUaOld] },
    keys: { k2026: KEY_NEW, k2025: KEY_OLD },
    options: {}
  },
  {
    name: 'fail_smuggling_alias_mismatch',
    headers: { 'xxf-ua': tokUaNew, 'xxf-token': tokUaOld },
    keys: { k2026: KEY_NEW, k2025: KEY_OLD },
    options: {}
  },
  {
    name: 'fail_duplicate_kid_unconditional',
    headers: { 'xxf-ua': tokUaNew, 'xxf-kid': ['a.1.b', 'c.2.d'] },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'fail_require_uid_missing',
    headers: { 'xxf-ua': tokUaNew },
    keys: { k2026: KEY_NEW },
    options: { requireUid: true }
  },
  {
    name: 'fail_require_behavior_missing',
    headers: { 'xxf-ua': tokUaNew },
    keys: { k2026: KEY_NEW },
    options: { requireBehavior: true }
  },
  {
    name: 'fail_cross_header_uid_mismatch',
    headers: { 'xxf-ua': tokUaNew, 'xxf-uid': tokUidMismatch },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'fail_cross_header_ts_drift',
    headers: { 'xxf-ua': tokUaNew, 'xxf-bh': tokBhDriftTs },
    keys: { k2026: KEY_NEW },
    options: { maxHeaderDriftMs: 5_000 }
  },
  {
    name: 'fail_cross_header_scene_mismatch',
    headers: { 'xxf-ua': tokUaNew, 'xxf-bh': tokBhWrongScene },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'fail_slider_distance_tampered',
    headers: { 'xxf-ua': tokUaNew, 'xxf-bh': tokBhTamperedDist },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'fail_slider_score_inflated',
    headers: { 'xxf-ua': tokUaNew, 'xxf-bh': tokBhInflatedScore },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'fail_slider_missing_trail',
    headers: { 'xxf-ua': tokUaNew, 'xxf-bh': tokBhShortNoTrail },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'valid_slider_touch_exempts_uniform_dt',
    headers: { 'xxf-ua': tokUaNew, 'xxf-bh': tokBhTouchUniform },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'valid_slider_32pt_human_raw_dtcv',
    headers: { 'xxf-ua': tokUaNew, 'xxf-bh': tokBh32HumanRaw },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'valid_slider_32pt_bot_raw_dtcv_penalized',
    headers: { 'xxf-ua': tokUaNew, 'xxf-bh': tokBh32BotRaw },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'valid_uid_drifted_flagged',
    headers: { 'xxf-ua': tokUaNew, 'xxf-uid': tokUidDrifted },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'valid_http_ua_mismatch_flagged',
    headers: {
      'xxf-ua': tokUaNew,
      'user-agent': 'python-requests/2.32.0',
      'sec-ch-ua-platform': '"Windows"',
      'sec-ch-ua-mobile': '?1'
    },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'valid_automation_bitmask_reconciled',
    headers: { 'xxf-ua': tokUaAutoMask },
    keys: { k2026: KEY_NEW },
    options: {}
  },
  {
    name: 'valid_required_collector_missing_flagged',
    headers: { 'xxf-ua': tokUaMissingCol },
    keys: { k2026: KEY_NEW },
    options: { requiredCollectors: ['automation', 'webgl'] }
  }
];

const resolvedHeaderCases = [];
for (const hc of headerCases) {
  const res = await verifyRiskHeaders(hc.headers, hc.keys, hc.options);
  resolvedHeaderCases.push({
    ...hc,
    expected: {
      valid: res.valid,
      ...(res.uid !== undefined ? { uid: res.uid } : {}),
      ...(res.persistedUid !== undefined ? { persistedUid: res.persistedUid } : {}),
      ...(res.uidDrifted !== undefined ? { uidDrifted: res.uidDrifted } : {}),
      ...(res.scene !== undefined ? { scene: res.scene } : {}),
      ...(res.appKey !== undefined ? { appKey: res.appKey } : {}),
      ...(res.keyId !== undefined ? { keyId: res.keyId } : {}),
      ...(res.httpConsistency ? { httpConsistency: res.httpConsistency } : {}),
      ...(res.verdict ? { verdict: { label: res.verdict.label, botScore: res.verdict.botScore, codes: res.verdict.codes } } : {}),
      ...(res.serverSliderReport
        ? {
            serverSliderReport: {
              distanceX: res.serverSliderReport.distanceX,
              completed: res.serverSliderReport.completed,
              humanScore: res.serverSliderReport.humanScore,
              anomalies: res.serverSliderReport.anomalies
            }
          }
        : {}),
      ...(res.error !== undefined ? { errorContains: res.error.split('(')[0].trim() } : {})
    }
  });
}

// --- Fingerprint Comparison ---
const fingerprintCases = [
  {
    name: 'exact_match',
    fpA: baseFp,
    fpB: baseFp
  },
  {
    name: 'single_screen_drift',
    fpA: baseFp,
    fpB: { ...baseFp, screen: 'different-screen-hash' }
  },
  {
    name: 'missing_and_changed',
    fpA: { navigator: 'a', screen: 'b', webgl: 'c', audio: 'd' },
    fpB: { navigator: 'a', screen: 'x', webgl: 'c', audio: '  ' }
  },
  {
    name: 'mostly_changed',
    fpA: { webgl: 'a', audio: 'b', canvas: 'c', fonts: 'd' },
    fpB: { webgl: 'x', audio: 'y', canvas: 'z', fonts: 'd' }
  }
].map((fc) => ({
  ...fc,
  expected: compareFingerprints(fc.fpA, fc.fpB)
}));

// --- Risk Policy ---
const riskCases = [
  { name: 'empty', mask: 0, codes: [], teleportCount: 0 },
  { name: 'single_webdriver', mask: 1, codes: [], teleportCount: 0 },
  { name: 'multi_mask_and_teleport', mask: (1 << 0) | (1 << 6), codes: ['bh.cursor_teleport'], teleportCount: 3 },
  { name: 'slider_anomaly_dedup', mask: 0, codes: ['sl.uniform_dt', 'sl.synthetic_trail'], teleportCount: 0 },
  { name: 'all_bits', mask: (1 << 13) - 1, codes: ['xcol.http_ua_mismatch'], teleportCount: 1 }
].map((rc) => {
  const maskCodes = automationMaskToCodes(rc.mask);
  const merged = Array.from(new Set([...maskCodes, ...rc.codes]));
  const verdict = evaluateRiskFromCodes(merged, {}, null, { teleportCount: rc.teleportCount });
  return {
    ...rc,
    expectedMaskCodes: maskCodes,
    expectedVerdict: { label: verdict.label, botScore: verdict.botScore, codes: verdict.codes }
  };
});

// Sanity check deriveSessionKey against issueSessionKey
for (const sc of sessionIssueCases) {
  if (deriveSessionKey(sc.serverSecret, sc.expected.kid) !== sc.expected.sessionKey) {
    throw new Error(`deriveSessionKey mismatch on ${sc.name}`);
  }
  const parsed = parseSessionKid(sc.expected.kid);
  if (!parsed || parsed.appKey !== sc.appKey || parsed.nc !== sc.nc) {
    throw new Error(`parseSessionKid mismatch on ${sc.name}`);
  }
}

const bundle = {
  protocolVersion: 1,
  sdkVersion: '1.11.0',
  referenceNowMs: NOW,
  policy: {
    suspiciousThreshold: DEFAULT_RISK_POLICY.suspiciousThreshold,
    botThreshold: DEFAULT_RISK_POLICY.botThreshold,
    weights: DEFAULT_RISK_WEIGHTS,
    labels: REASON_CODE_LABELS
  },
  sessionKeys: {
    issueCases: sessionIssueCases,
    malformedKids
  },
  tokens: tokenCases,
  headers: resolvedHeaderCases,
  fingerprints: fingerprintCases,
  risk: riskCases
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(bundle, null, 2) + '\n', 'utf8');
console.log(`Generated ${OUT}`);
console.log(`  sessionKeys: ${sessionIssueCases.length} valid, ${malformedKids.length} malformed`);
console.log(`  tokens: ${tokenCases.length}`);
console.log(`  headers: ${resolvedHeaderCases.length}`);
console.log(`  fingerprints: ${fingerprintCases.length}`);
console.log(`  risk: ${riskCases.length}`);
