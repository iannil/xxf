# XXF v1 Wire Protocol & Verification Specification

Language-neutral specification for verifying `xxf-risk-sdk` v1 tokens and HTTP risk headers in any backend runtime (Node.js, Go, Python, PHP, Rust, Java, etc.).

Machine-readable golden test vectors generated directly from `xxf-risk-sdk/server` live at [`tests/conformance/vectors.json`](../tests/conformance/vectors.json). Every verifier implementation MUST pass all conformance vectors.

---

## 1. Token Format

XXF defines three token kinds distinguished by a fixed ASCII prefix and kind byte:

| Kind | Prefix | Kind Byte | Typical Header | Purpose |
|---|---|---|---|---|
| `XXF` | `XXF1!` | `0x01` | `xxf-ua` (alias: `xxf-token`) | Device environment, collector hashes, automation bitmask, initial risk verdict |
| `UID` | `UID1.` | `0x02` | `xxf-uid` | Stable hardware UID and optional `persistedUid` for drift detection |
| `BH` | `BH1!` | `0x03` | `xxf-bh` | Behavior summary and slider trajectory evidence |

### 1.1 Packet Layout

Strip the 5-byte prefix (`XXF1!`, `UID1.`, or `BH1!`), then decode unpadded Base64URL (RFC 4648 §5, alphabet `A-Za-z0-9-_`).

**Strict Base64URL rules (REQUIRED):**
- Reject any character outside `A-Za-z0-9-_` (including `=`, `+`, `/`, whitespace).
- Reject length `len % 4 == 1`.
- Enforce canonical zero padding bits:
  - When `len % 4 == 2`, the low 4 bits of the last character MUST be `0`.
  - When `len % 4 == 3`, the low 2 bits of the last character MUST be `0`.

Decoded binary packet (minimum length: `6 + 1 + 16 + 4 = 27` bytes):

```
+----------+----------+----------+-----------------+------------------+----------+
| version  | kindByte |   salt   |   ciphertext    |     mac_tag      |  crc32   |
|  1 byte  |  1 byte  | 4 bytes  |    N bytes      |    16 bytes      | 4 bytes  |
+----------+----------+----------+-----------------+------------------+----------+
| offset 0 | offset 1 | off 2..5 | off 6..(len-21) | off (len-20)..-5 | off -4.. |
```

- `version`: MUST be `1` (`0x01`).
- `kindByte`: MUST match prefix (`XXF` → `1`, `UID` → `2`, `BH` → `3`).
- `salt`: 4 opaque bytes used for SHA-256-CTR key derivation.
- `crc32`: Unsigned 32-bit big-endian IEEE CRC32 computed over `packet[0 .. len-4)` (header + ciphertext + MAC).
- `mac_tag`: First 16 bytes of `HMAC-SHA256(key_utf8, packet[0 .. len-20))` (header + ciphertext). Compare in constant time.

### 1.2 DoS Bounds

- Before Base64URL decoding, reject tokens whose string length exceeds `maxTokenBytes` (default `16384`).
- Reject empty or whitespace-only tokens.

### 1.3 Stream Cipher (SHA-256-CTR)

Decryption is symmetric XOR with a SHA-256 counter keystream:

```
key_bytes = utf8(secretKey)
base_key  = SHA256(key_bytes || 0x00 || salt)        // 32 bytes

for ctr = 0, 1, 2, ...:
    keystream_block = SHA256(base_key || be32(ctr))  // 32 bytes
    plaintext[ctr*32 + i] = ciphertext[ctr*32 + i] ^ keystream_block[i]
```

Decode `plaintext` as UTF-8 and parse as JSON. The parsed value MUST be a JSON object (not null, array, string, number, or boolean).

### 1.4 Verification Order (Fail-Closed)

1. Check non-empty string and `len(token) <= maxTokenBytes`.
2. Match prefix (`XXF1!`, `UID1.`, `BH1!`) and trim surrounding whitespace.
3. Strict Base64URL decode.
4. Check `len(packet) >= 27`, `version == 1`, `kindByte` matches prefix, and optional `expectedKind`.
5. Verify IEEE CRC32 over `packet[0 .. len-4)`.
6. Try each configured candidate key in order using constant-time MAC comparison. Stop at the first matching key.
   - If key candidates come from a `{ keyId: secret }` map, and the decoded payload has string field `kid` that differs from the matched `keyId`, reject.
7. Decrypt and parse JSON object.
8. Enforce claim checks when specified:
   - `expectedScene`: payload `sc` matches string or allow-list.
   - `expectedAppKey`: payload `app` equals string.
   - `expectedChallenge`: payload `ch` equals string.
   - `expectedBind`: payload `bd` equals string.
   - `maxAgeMs`: payload `ts` is a finite number; reject if `nowMs - ts > maxAgeMs` or `ts - nowMs > clockSkewMs` (default `clockSkewMs = 5000`).
9. Enforce replay check when `consumeNonce` / `seenNonces` is configured:
   - Payload `nc` MUST be a string of length `>= 8`.
   - Call `consumeNonce(nc, maxAgeMs)`. If it returns `false` or throws, reject.
   - Production services MUST use a TTL-backed store (e.g. Redis `SET xxf:nc:<nc> 1 PX <ttlMs> NX`).

---

## 2. Session-Derived Keys (`xxf-kid`)

To keep the master `serverSecret` off client bundles, backends issue per-window derived session keys:

- `kid` format: `<b64url(appKey)>.<windowStartMs>.<b64url(nc)>`
  - Exactly 3 dot-separated parts.
  - `windowStartMs` is a non-negative integer string (`Number.isSafeInteger`).
  - `appKey` and `nc` are UTF-8 encoded then unpadded Base64URL encoded (strict rules apply on decode).
- Key derivation:
  ```
  sessionKey = hex_lower(HMAC-SHA256(utf8(serverSecret), utf8("xxf-session-v1:" + appKey + ":" + windowStartMs + ":" + nc)))
  ```
  Result is a 64-character lowercase hex string.
- Window alignment on issue:
  ```
  windowStart = floor(nowMs / windowMs) * windowMs   // default windowMs = 1_800_000 (30 min)
  expiresAt   = windowStart + windowMs
  ```
- Window verification (`deriveSession`):
  - Default `windowMs = 1_800_000`, default `skewMs = 300_000` (5 min).
  - Reject if `nowMs < windowStart - skewMs` or `nowMs > windowStart + windowMs + skewMs`.
  - Use `{ [kid]: deriveSessionKey(serverSecret, kid) }` as the sole key map for verifying `xxf-ua`, `xxf-uid`, and `xxf-bh`.

---

## 3. Header Verification (`verifyRiskHeaders`)

Recognized risk headers (case-insensitive):
- `xxf-ua` (required; falls back to `xxf-token` if absent)
- `xxf-token` (legacy alias)
- `xxf-bh` (optional unless `requireBehavior: true`)
- `xxf-uid` (optional unless `requireUid: true`)
- `xxf-kid` (required when `deriveSession` is configured)

### 3.1 Duplicate & Smuggling Guards (Unconditional)

- For each of `xxf-ua`, `xxf-token`, `xxf-bh`, `xxf-uid`, `xxf-kid`: trim and ignore empty values. If two non-empty values differ, reject immediately (`Duplicate conflicting risk headers detected`).
- If both `xxf-ua` and `xxf-token` are present and differ, reject (`Header smuggling mismatch: xxf-token does not match xxf-ua`).

### 3.2 Per-Token Verification

1. **`xxf-ua`**: Decode with `expectedKind = 'XXF'` and all caller options (`maxAgeMs`, `nowMs`, `clockSkewMs`, `maxTokenBytes`, `expectedAppKey`, `expectedScene`, `expectedChallenge`, `expectedBind`, `consumeNonce`).
2. **`xxf-uid`** (if present): Decode with `expectedKind = 'UID'` and `maxTokenBytes` only (no timestamp/scene/app/challenge/bind/nonce checks). Reject if `uid.uid != ua.uid`.
   - `persistedUid = uid.persistedUid ?? null`
   - `uidDrifted = Boolean(persistedUid && persistedUid !== ua.uid)`
3. **`xxf-bh`** (if present): Decode with `expectedKind = 'BH'`, dropping `expectedAppKey`, and setting `expectedScene = options.expectedScene ?? ua.sc`.
   - Cross-header timestamp drift: reject if both `ua.ts` and `bh.ts` are numbers and `|bh.ts - ua.ts| > maxHeaderDriftMs` (default `5000`).
   - Cross-header scene: reject if `bh.sc !== ua.sc`.
   - Slider trail verification (unless `verifySliderTrail === false`): see §4.

### 3.3 HTTP ↔ JS Cross-Layer Consistency

When `verifyHttpHeaders !== false` and `ua.env` is present, compare `ua.env` (`{ br, os, mob, lang }`) against HTTP request headers `User-Agent`, `Sec-CH-UA-Platform`, and `Sec-CH-UA-Mobile`. If none of those three headers exist, report `{ checked: false, mismatch: false, details: [] }`.

- `parseHttpBrowser(ua)`: ordered regex match (`Edg/` → `edge`, `OPR/|Opera` → `opera`, `Firefox/|FxiOS` → `firefox`, `Chrome/|Chromium/|CriOS` → `chrome`, `Safari/` excluding `jsdom` → `safari`, else `other`).
- `parseHttpOs(text)`: strip surrounding quotes, ordered regex match (`iPhone|iPad|iPod|iOS` → `ios`, `Android` → `android`, `Macintosh|Mac OS X|macOS` → `macos`, `Windows` → `windows`, `Linux|X11|Ubuntu|Chrome\s*OS|CrOS` → `linux`, else `other`).
- Checks:
  1. If `User-Agent` matches `/HeadlessChrome|PhantomJS|Playwright|Puppeteer|curl\/|python-requests|Go-http-client|node-fetch|undici|axios\//i` and `env.br !== 'other'` → add `'http-headless-or-cli-ua'`.
  2. Browser mismatch when both `!== 'other'` → add `http-browser:<hBr>!=<env.br>`.
  3. OS mismatch when both `!== 'other'` and not `(hOs === 'macos' && env.os === 'ios')` → add `http-ua-os:<hOs>!=<env.os>`.
  4. `Sec-CH-UA-Platform` OS mismatch when both `!== 'other'` → add `http-ch-platform:<chOs>!=<env.os>`.
  5. `Sec-CH-UA-Mobile` (`?1` / `?0`) boolean mismatch against `env.mob` → add `http-ch-mobile:<mob>!=<env.mob>`.

If `details.length > 0`, `mismatch = true` and `xcol.http_ua_mismatch` is added.

### 3.4 Verdict & Reason Reconciliation

1. Extract valid reason codes from `ua.bc` (or fallback `ua.br` if `bc` is absent).
2. Expand `ua.am` automation bitmask (bits 0..12):
   - 0: `auto.webdriver`
   - 1: `auto.headless_ua`
   - 2: `auto.zero_outer`
   - 3: `auto.globals`
   - 4: `auto.tostring_tamper`
   - 5: `auto.coarse_clock`
   - 6: `auto.cdp_runtime`
   - 7: `auto.webdriver_own_prop`
   - 8: `auto.chrome_missing`
   - 9: `auto.empty_languages`
   - 10: `auto.iframe_mismatch`
   - 11: `auto.proto_hook`
   - 12: `auto.engine_ua_mismatch`
3. Append server-derived codes:
   - `xcol.http_ua_mismatch` when `httpConsistency.mismatch === true`
   - `xcol.uid_drifted` when `uidDrifted === true`
   - `xcol.core_collector_missing` when any id in `requiredCollectors` has `ua.st[id] !== 'ok'`
4. Without `xxf-bh`: if any codes exist, evaluate with `evaluateRiskFromCodes(uaCodes, policy, null, { teleportCount: ua.bh?.tp })`; otherwise preserve `{ label: ua.vl, botScore: ua.bs, codes: [], reasons: [...ua.br] }`.
5. With `xxf-bh`: take `collectorCodes = uaCodes` filtered to prefix `auto.` or `xcol.`, merge slider with `humanScore = min(bh.sl.humanScore, serverSliderReport.humanScore)` and deduplicated union of `anomalies`, then run `evaluateRisk({ presetCodes: collectorCodes, behavior: bh.bh, slider: mergedSlider }, policy)`.

---

## 4. Slider Trail Reconstruction (`reconstructSliderFromCompactTrail`)

- `compactTrail` entries are `[dx, dy, dt]` delta tuples relative to the previous point (index `0` starts at `(0, 0, 0)`).
- Reject if `trail.length < 2` and `(bh.sl.completed || bh.sl.humanScore > 0)`.
- Downsampled uniform-dt suppression:
  - `isDownsampled = trail.length >= 32`
  - `dtCadenceArtifact = (bh.sl.isTouch === true) || (isDownsampled && (rawDtCv is missing/non-number || rawDtCv >= 0.08))`
- `approachRing` re-derivation (when array): count entries `[adx, ady, adt]` with finite `0 <= adt <= 600`; `near = true` if any has `hypot(adx, ady) <= 90`; `approachedBeforeDrag = (recent >= 2 && near)`.
- `zeroMvFlags` row-aligned with `compactTrail`: `1` → `(mx=0, my=0)`, `0` → `(mx=1, my=1)`, `-1`/missing → omitted.
- Tampering checks:
  - `|server.distanceX - bh.sl.distanceX| > 4` → reject
  - `bh.sl.completed && |server.distanceX - bh.sl.targetDistance| > 12` → reject
  - `(bh.sl.humanScore >= 50 && server.humanScore < 45) || (bh.sl.humanScore - server.humanScore > 28)` → reject

See `src/sdk/behavior/slider.ts` and `tests/conformance/vectors.json` for exact arithmetic and rounding rules (JS `Math.round(x)` = `floor(x + 0.5)`, `toFixed(digits)` rounding).

---

## 5. Fingerprint Similarity (`compareFingerprints`)

Default weights across the 11 collector IDs (`navigator`, `screen`, `canvas`, `webgl`, `fonts`, `plugins`, `mediaCodecs`, `webrtc`, `mediaDevices`, `automation`, `audio`):

`webgl: 2.0`, `audio: 2.0`, `canvas: 1.8`, `fonts: 1.5`, `navigator: 1.2`, `mediaCodecs: 1.0`, `screen: 0.8`, `plugins: 0.4`, `webrtc: 0.4`, `mediaDevices: 0.4`, `automation: 0.2`.

- Skip collectors missing or blank (after trim) in either map → append to `missing`.
- Sum comparable weights into `totalWeight`; equal values → `matched` (+ `matchedWeight`), differing values → `changed`.
- `similarity = totalWeight > 0 ? round(matchedWeight / totalWeight, 4) : 0`.
- `sameDeviceLikelihood`:
  - `high`: `comparableCount >= 3 && similarity >= 0.8`
  - `medium`: `comparableCount >= 2 && similarity >= 0.55`
  - `low`: otherwise

---

## 6. Reference Implementations

| Runtime | Location | Dependencies |
|---|---|---|
| Node.js 20+ / Edge | `xxf-risk-sdk/server` (`src/sdk/server.ts`) | Zero |
| Any language via HTTP Sidecar | `sidecar/` | Zero (Node 20 `node:http`) |
| Go 1.21+ | `sdks/go/` | Zero (stdlib only) |
| Python 3.9+ | `sdks/python/` | Zero (stdlib only) |
| PHP 8.0+ | `sdks/php/` | Zero (stdlib only) |

See [`sdks/README.md`](../sdks/README.md) for quick-start snippets and deployment guidance.
