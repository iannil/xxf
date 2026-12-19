# 密钥管理加固(默认密钥 P0 门槛 + 会话派生密钥)实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地审计硬清单①②——默认密钥显式警告 + 文档 P0 化、会话派生密钥(issueSessionKey + xxf-kid 明文头 + verifyRiskHeaders deriveSession,服务端零密钥存储),版本 1.9.0。

**Architecture:** 纯增量密码面改动:engine 组头在设 keyId 时附带 `xxf-kid` 头;decoder 新增三个纯函数(issueSessionKey / parseSessionKid / deriveSessionKey)与 verifyRiskHeaders 的 `deriveSession` 选项(从 xxf-kid 头重导,既有 rec.kid↔keyId 交叉校验自动闭合绑定);包线格式与行为检测面零改动。

**Tech Stack:** 既有 vitest(jsdom 全局环境,vite.config.ts test.environment)、零依赖自研 crypto(codec/hash 既有原语)、SDK 双 barrel(src/sdk/index.ts + src/sdk/server.ts)。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-key-management-hardening-design.md`(含规划期修正 3686071:xxf-kid 明文头,用户裁定修法 1)

## Global Constraints

- **codec.ts / tracker / risk / 红队场景 / token 包线格式零改动**;行为检测面零改动(红队 14 场景锁码一字不动)。
- **deriveSession 纯增量**:不传 `deriveSession` 时 verifyRiskHeaders 既有路径行为逐字节不变;既有 verify-headers(20.8K)/ invariants / engine-facade 测试零破坏。
- `package.json` 版本 `1.8.0 → 1.9.0`;零运行时依赖。
- 测试计数以 `npm test` 实计为准(当前 162;新增后回填 README)。
- 预注册 STOP(任一触发即上报,不得就地解锁):①既有 verify-headers / invariants / engine-facade 测试任何破坏;②`deriveSession` 传入时既有路径行为可观测变化;③红队 14 场景任何码漂移;④bench 任一 human FP;⑤派生 key 与 SecretKeyInput / MAC 校验约束冲突。
- **已知噪音(非失败)**:Task 1 落地后,既有 engine-facade 测试中每处默认密钥 `createRiskSDK` 会打一条 console.warn——测试输出变吵是预期行为,断言不受影响。
- 签名惯例:engine warn/decoder warn 消息为英文(与 engine.ts:40 既有 throw 风格一致),消息体含 `default secretKey` 字样供断言匹配。

---

### Task 1: ① 默认密钥警告(engine lab warn + decoder once warn)

**Files:**
- Modify: `src/sdk/core/engine.ts`(警告,:41-45 区)
- Modify: `src/sdk/crypto/decoder.ts`(once-flag 警告,:15 区声明 + verifyBase :49 区调用)
- Test: `tests/engine-facade.test.ts`(新 describe,1 it)
- Test: `tests/verify-headers.test.ts`(新 it,vi.resetModules 动态导入)

**Interfaces:**
- Consumes: `DEFAULT_SECRET_KEY`(两文件已导入)、`console.warn`
- Produces: engine 构造时(lab 档 + 默认/缺省密钥)warn 一次;decoder 模块级 once-flag warn。Task 2-4 无依赖,但 decoder 的 once-flag 写法是模块级模式先例。

- [ ] **Step 1: 写失败测试(engine-facade.test.ts 文件尾、最后一个 `});` 之前)**

文件已导入 `vi`(首行确认)。追加(注意:不要构造 `profile: 'production'` 且无 secretKey 的形态——它在构造时 throw,由既有测试覆盖):

```ts
describe('default-secretKey P0 warnings', () => {
  it('warns on lab profile with absent or built-in default secretKey; stays silent for custom key and prod profile', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sdks: Array<{ destroy(): Promise<void> }> = [];
    try {
      const s1 = createRiskSDK({ appKey: 'warn-absent', asyncTimeoutMs: 50, autoMountFacade: false, persistUid: false }).init();
      sdks.push(s1);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0][0])).toMatch(/default secretKey/i);
      warnSpy.mockClear();

      const s2 = createRiskSDK({ appKey: 'warn-explicit-default', secretKey: 'xxf::xiaoxuanfeng-risk-sdk::v1::k9x3', asyncTimeoutMs: 50, autoMountFacade: false, persistUid: false }).init();
      sdks.push(s2);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      warnSpy.mockClear();

      const s3 = createRiskSDK({ appKey: 'warn-custom', secretKey: 'truly-custom-key', asyncTimeoutMs: 50, autoMountFacade: false, persistUid: false }).init();
      sdks.push(s3);
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockClear();

      const s4 = createRiskSDK({ appKey: 'warn-prod-custom', profile: 'production', secretKey: 'prod-custom-key', asyncTimeoutMs: 50, autoMountFacade: false, persistUid: false }).init();
      sdks.push(s4);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      for (const s of sdks.reverse()) await s.destroy().catch(() => {});
    }
  });
});
```

- [ ] **Step 2: 写失败测试(verify-headers.test.ts,加进文件顶层的既有 describe 内或文件尾新 describe)**

首行 vitest 导入加 `vi`:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
```

追加(文件尾新 describe):

```ts
describe('default-secretKey decoder warning', () => {
  it('warns exactly once (module-level once-flag) when verifying with the built-in default secretKey', async () => {
    vi.resetModules();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const dec = await import('../src/sdk/crypto/decoder');
      const cod = await import('../src/sdk/crypto/codec');
      const tok = cod.encodeToken('XXF', { v: 1, ts: Date.now(), nc: 'a'.repeat(32) });
      dec.decodeToken(tok);
      dec.decodeToken(tok, cod.DEFAULT_SECRET_KEY);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0][0])).toMatch(/default secretKey/i);
    } finally {
      warnSpy.mockRestore();
      vi.resetModules();
    }
  });
});
```

(verifyBase 对 payload 不做形状校验,最小 payload 即可通过;`vi.resetModules` 保证模块级 once-flag 从零开始。)

- [ ] **Step 3: 跑新测试验证失败**

Run: `npx vitest run tests/engine-facade.test.ts tests/verify-headers.test.ts 2>&1 | tail -12`
Expected: 两个新 it FAIL(warn 未触发,`toHaveBeenCalledTimes` 得 0),既有全 PASS。

- [ ] **Step 4: 实现**

1. `src/sdk/core/engine.ts` 在 prod throw 块(:39-41)之后、`const consent`(:42)之前插入:

```ts
  if (!isProd && (!options.secretKey || options.secretKey === DEFAULT_SECRET_KEY)) {
    console.warn('[xxf] Using the default secretKey: tokens are forgeable by anyone with the public bundle. Configure a custom secretKey and verify server-side (README production P0 section).');
  }
```

2. `src/sdk/crypto/decoder.ts` 在 `export const DEFAULT_MAX_TOKEN_BYTES`(:15)之后加:

```ts
let defaultKeyWarned = false;
const warnIfDefaultKey = (secretKey: SecretKeyInput): void => {
  if (!defaultKeyWarned && secretKey === DEFAULT_SECRET_KEY) {
    defaultKeyWarned = true;
    console.warn('[xxf] Verifying with the default secretKey: tokens are forgeable by anyone. Configure a custom secretKey (README production P0 section).');
  }
};
```

3. `verifyBase` 内 `const err = ...`(:49)之后、`if (typeof token !== 'string'...)`(:50)之前插入一行:

```ts
  warnIfDefaultKey(secretKey);
```

- [ ] **Step 5: 全量单测**

Run: `npm test 2>&1 | tail -4`
Expected: 全 PASS(163 tests = 162 + 2)。输出里出现多条 `[xxf] Using the default secretKey...` warn——预期噪音,不断言。

- [ ] **Step 6: Commit**

```bash
git add src/sdk/core/engine.ts src/sdk/crypto/decoder.ts tests/engine-facade.test.ts tests/verify-headers.test.ts
git commit -m "feat(key-mgmt): default-secretKey P0 warnings — engine lab warn + decoder once-warn (key-mgmt spec §2)

Lab-profile SDKs silently falling back to the public DEFAULT_SECRET_KEY
now emit an explicit console.warn at init naming the forgeability risk
and pointing at the README P0 section; the server decoder warns once
(module-level flag) when verifying against the built-in default. The
production-profile hard throw (engine.ts:39-41) is unchanged."
```

---

### Task 2: 会话派生密钥原语(types + decoder 实现 + 双 barrel 导出)+ 纯函数单测

**Files:**
- Modify: `src/sdk/types.ts`(`DecodedToken` 接口后加两个接口)
- Modify: `src/sdk/crypto/decoder.ts`(三个纯函数 + 常量,放在 `resolveKeyCandidates` 与 `verifyBase` 之间;扩展 import)
- Modify: `src/sdk/server.ts:1`(导出行追加)
- Modify: `src/sdk/index.ts:5`(导出行追加)
- Test: Create `tests/session-keys.test.ts`

**Interfaces:**
- Consumes: `hmacSha256`(hash.ts:45,全长 HMAC-SHA256 32 字节)、`base64UrlEncode/base64UrlDecode/utf8Encode/utf8Decode`(codec.ts 既有导出)、`bytesToHex`(core/utils)
- Produces(后续任务按此消费):
  - `parseSessionKid(kid: string): SessionKeyParts | null`——`SessionKeyParts = { appKey: string; windowStart: number; nc: string }`
  - `deriveSessionKey(serverSecret: string, kid: string): string`(64 位小写 hex;格式不符 throw `Malformed session kid`)
  - `issueSessionKey(options: { serverSecret: string; appKey: string; nc: string; windowMs?: number; now?: number }): IssuedSessionKey`——`IssuedSessionKey = { sessionKey: string; kid: string; windowStart: number; expiresAt: number }`
  - `DEFAULT_SESSION_WINDOW_MS = 1_800_000`、`DEFAULT_SESSION_SKEW_MS = 300_000`
  - kid 格式:`base64UrlEncode(utf8Encode(appKey)) + '.' + windowStart(十进制) + '.' + base64UrlEncode(utf8Encode(nc))`

- [ ] **Step 1: 写失败测试(Create `tests/session-keys.test.ts` 全文)**

```ts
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
  const T0 = 1_766_000_000_000; // fixed epoch for determinism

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
```

- [ ] **Step 2: 跑新测试验证失败**

Run: `npx vitest run tests/session-keys.test.ts 2>&1 | tail -8`
Expected: 导入报错(`DEFAULT_SESSION_SKEW_MS` 等不存在),全 FAIL。

- [ ] **Step 3: 实现**

1. `src/sdk/types.ts` 在 `DecodedToken` 接口块(:182-187)之后插入:

```ts
export interface SessionKeyParts { appKey: string; windowStart: number; nc: string; }
export interface IssuedSessionKey { sessionKey: string; kid: string; windowStart: number; expiresAt: number; }
```

2. `src/sdk/crypto/decoder.ts` import 区扩展(:9-13):

```ts
import {
  DEFAULT_SECRET_KEY, KIND_TO_BYTE, KIND_TO_PREFIX, MAC_BYTES, TOKEN_VERSION,
  base64UrlDecode, base64UrlEncode, computeTokenMac, streamCipher, utf8Decode, utf8Encode
} from './codec';
import { crc32, hmacSha256 } from './hash';
```

types import(:4-8)补 `IssuedSessionKey, SessionKeyParts`(按既有字母序插入)。

3. 在 `resolveKeyCandidates` 结束(:34)与 `matchesExpected`(:36)之间插入:

```ts
const SESSION_KEY_DOMAIN = 'xxf-session-v1';
export const DEFAULT_SESSION_WINDOW_MS = 1_800_000;
export const DEFAULT_SESSION_SKEW_MS = 300_000;

const b64urlUtf8 = (text: string): string => base64UrlEncode(utf8Encode(text));

export function parseSessionKid(kid: string): SessionKeyParts | null {
  if (typeof kid !== 'string') return null;
  const parts = kid.split('.');
  if (parts.length !== 3) return null;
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
```

4. `src/sdk/server.ts:1` 改为:

```ts
export { decodeToken, decodeTokenAsync, verifyRiskHeaders, DEFAULT_MAX_TOKEN_BYTES, issueSessionKey, parseSessionKid, deriveSessionKey, DEFAULT_SESSION_WINDOW_MS, DEFAULT_SESSION_SKEW_MS } from './crypto/decoder';
```

5. `src/sdk/index.ts:5` 同样改为上述完整导出行。

- [ ] **Step 4: 跑新测试 + typecheck + 全量**

Run: `npx vitest run tests/session-keys.test.ts 2>&1 | tail -4` → 6 it 全 PASS
Run: `npm run typecheck 2>&1 | tail -2` → 干净
Run: `npm test 2>&1 | tail -3` → 全 PASS(169 = 163 + 6)

- [ ] **Step 5: Commit**

```bash
git add src/sdk/types.ts src/sdk/crypto/decoder.ts src/sdk/server.ts src/sdk/index.ts tests/session-keys.test.ts
git commit -m "feat(key-mgmt): session-key primitives — issueSessionKey / parseSessionKid / deriveSessionKey (key-mgmt spec §3)

Deterministic session keys: sessionKey = HMAC-SHA256(serverSecret,
'xxf-session-v1:' || appKey || ':' || windowStart || ':' || nc) — the
server re-derives from the self-describing kid, zero key storage.
kid = b64url(appKey) + '.' + windowStart + '.' + b64url(nc); hostile
appKey/nc characters (dots, unicode, empty) survive the round-trip.
Pure additive: decoder exports only, client bundle untouched."
```

---

### Task 3: deriveSession 校验 + engine xxf-kid 头 + round-trip 测试套

**Files:**
- Modify: `src/sdk/types.ts:123`(CompactRiskHeaders 加可选 xxf-kid)、`VerifyRiskHeadersOptions`(:203-211 加 deriveSession)
- Modify: `src/sdk/core/engine.ts`(:160-182 组头两处)
- Modify: `src/sdk/crypto/decoder.ts`(verifyRiskHeaders :251-269 区)
- Test: `tests/session-keys.test.ts`(追加第二个 describe)

**Interfaces:**
- Consumes: Task 2 全部导出;`readHeader`(decoder 内部)、engine 闭包 `keyId`(engine.ts:46)
- Produces: `verifyRiskHeaders(headers, {}, { deriveSession: { serverSecret, windowMs?, skewMs? } })` 完整链路;`CompactRiskHeaders['xxf-kid']?: string`。Task 4 文档按此写契约。

- [ ] **Step 1: 写失败测试(追加到 tests/session-keys.test.ts 文件尾)**

```ts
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
      const dup: Record<string, string | readonly string[]> = { ...headers, 'xxf-kid': [headers['xxf-kid'], headers['xxf-kid']] };
      expect((await verifyRiskHeaders(dup, {}, { deriveSession: { serverSecret: SECRET } })).error).toMatch(/Duplicate/);
    } finally { await sdk.destroy().catch(() => {}); }
  });
});
```

- [ ] **Step 2: 跑新测试验证失败**

Run: `npx vitest run tests/session-keys.test.ts 2>&1 | tail -8`
Expected: 新 describe 的 it 大多 FAIL(headers 无 xxf-kid 字段 → round-trip 断言 undefined;deriveSession 选项不生效 → 过期窗不拒),Task 2 的 6 it 仍 PASS。

- [ ] **Step 3: 实现**

1. `src/sdk/types.ts:123`:

```ts
export interface CompactRiskHeaders { 'xxf-ua': string; 'xxf-bh': string; 'xxf-uid': string; 'xxf-kid'?: string; }
```

2. `src/sdk/types.ts` `VerifyRiskHeadersOptions`(:203-211)加一字段:

```ts
  deriveSession?: { serverSecret: string; windowMs?: number; skewMs?: number };
```

3. `src/sdk/core/engine.ts:160-164`(getCompactHeaders):

```ts
  const getCompactHeaders = (scene = 'default', context?: TokenContext): CompactRiskHeaders => ({
    'xxf-ua': getXxfToken(scene, context),
    'xxf-bh': getBhToken(scene, context),
    'xxf-uid': getUidToken(),
    ...(keyId ? { 'xxf-kid': keyId } : {})
  });
```

4. `src/sdk/core/engine.ts` attachHeaders 的 Headers 分支(:174-179),在 `merged.set('xxf-uid', ...)` 后加一行:

```ts
      if (keyId) merged.set('xxf-kid', keyId);
```

(plain-object 分支 `...compact` 已自动携带 xxf-kid,无需改动。)

5. `src/sdk/crypto/decoder.ts` verifyRiskHeaders:
   a. :251-254 的四个 readHeader 后加 `const kidHdr = readHeader(headers, 'xxf-kid');`,并把 :255 的重复检查条件扩为 `if (uaHdr.duplicate || aliasHdr.duplicate || bhHdr.duplicate || uidHdr.duplicate || kidHdr.duplicate) {`
   b. 越私走私检查块(:261-263)之后、`const uaDec = await decodeTokenAsync...`(:265)之前插入:

```ts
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
```

   c. 三处 `decodeTokenAsync` 调用的第二实参 `secretKey` → `keyForTokens`(:265 ua、:277 uid、:294 bh)。注意 `{...options}` 继续原样透传:deriveSession 不在 verifyBase 的 Pick 白名单(:44-47)里,下游自然忽略——这是纯增量的机制保证,不要加剥离逻辑。

- [ ] **Step 4: 新测试 + 全量 + typecheck**

Run: `npx vitest run tests/session-keys.test.ts 2>&1 | tail -4` → 全 PASS(6 + 8 = 14 it)
Run: `npm test 2>&1 | tail -3` → 全 PASS(177 = 169 + 8)
Run: `npm run typecheck 2>&1 | tail -2` → 干净

- [ ] **Step 5: Commit**

```bash
git add src/sdk/types.ts src/sdk/core/engine.ts src/sdk/crypto/decoder.ts tests/session-keys.test.ts
git commit -m "feat(key-mgmt): deriveSession in verifyRiskHeaders + engine xxf-kid header (key-mgmt spec §4)

The engine header helpers attach the issuance kid as a clear xxf-kid
header when keyId is set (helpers: zero changes for integrator apps;
hand-rolled header apps add one line). verifyRiskHeaders gains an
opt-in deriveSession option: parse the kid, check the acceptance
window (±skewMs), re-derive the session key and verify all three
tokens under it — the existing rec.kid <-> keyId cross-check closes
the clear-header binding automatically. Wire format untouched; without
deriveSession every path is byte-for-byte identical."
```

---

### Task 4: 文档(README ×2 P0 + 部署契约、THREAT-MODEL)+ v1.9.0

**Files:**
- Modify: `README.zh-CN.md`、`README.md`、`THREAT-MODEL.md`、`package.json`

**Interfaces:**
- Consumes: Task 1-3 实装(警告文案、issueSessionKey 签名、deriveSession 选项、xxf-kid 契约)、`npm test` 实计(Task 3 后 177,以实际输出为准)
- Produces: 无代码接口

- [ ] **Step 1: README.zh-CN.md**

先定位(记下行号):`grep -n "1\.8\.0\|v1\.8\.0\|162\|信任边界\|变更" README.zh-CN.md`

1. **P0 警示段**:找到含 `VITE_XXF_TOKEN_KEY` 的快速开始代码块(:44-45 附近),在其所属代码围栏结束后插入:

```markdown
> **P0 必选(生产):** 集成必须 `profile: 'production'` + 自定义 `secretKey` + 服务端 `verifyRiskHeaders` 校验。默认密钥是公开导出的——不配置时 token 可被任何持有页面 bundle 的人伪造(lab 档会打 console.warn,prod 档直接拒绝初始化)。更高阶:会话派生密钥,主密钥离开 bundle,见[会话派生密钥(生产部署)](#会话派生密钥生产部署)。
```

2. **部署契约段**:在含 `信任边界` 的段落(:177 附近)**之前**插入:

```markdown
### 会话派生密钥(生产部署)

主密钥 `serverSecret` 只留在服务端;客户端持有按时间窗派生的会话密钥,轮换主密钥不影响存量页面,服务端零密钥存储:

1. 应用后端提供发 key 端点:请求 `{ appKey, nc }` → 服务端调 `issueSessionKey({ serverSecret, appKey, nc })` → 返回 `{ sessionKey, kid, expiresAt }`;
2. 客户端 `createRiskSDK({ secretKey: sessionKey, keyId: kid, profile: 'production' })` —— engine 组头自动附带 `xxf-kid` 头(**手拼头的应用需自行附带该头**);
3. 服务端 `verifyRiskHeaders(headers, {}, { deriveSession: { serverSecret } })` —— 从 kid 重导并校验三 token,窗过期(`windowMs` 缺省 30 分钟,容差 `skewMs` 缺省 5 分钟)整体拒收;
4. `nc` 用 `crypto.getRandomValues(new Uint8Array(16))` 转 hex 生成;同一窗口不同 `nc` 得到不同密钥(按 kid 限流/观测的粒度);
5. 收到「Session key window out of range」→ 应用重新请求发 key 换新会话密钥。

诚实边界:发 key 端点公开,攻击者同样能取 key 铸 token——客户端铸造能力不被本机制消灭;收益在运营面(轮换 / 按 kid 限流 / 观测 / 按窗失效)。

```

3. **徽章 + 变更**:`:14` 测试徽章 `162 passing` → 实计(`npm test` tail 输出;预期 177);版本徽章 `1.8.0` → `1.9.0`;变更列表(定位 `v1.8.0` 变更行)上方加:

```markdown
- **v1.9.0** — 密钥管理加固:默认密钥显式警告(P0)+ 会话派生密钥(issueSessionKey + deriveSession,主密钥离开 bundle,服务端零密钥存储,按 kid 限流/观测/轮换)。
```

4. 验证:`grep -n "162\|1\.8\.0" README.zh-CN.md` → 仅历史变更行可留。

- [ ] **Step 2: README.md(英文镜像)**

同构:定位 `grep -n "1\.8\.0\|v1\.8\.0\|162\|[Tt]rust [Bb]oundary\|Changelog" README.md`。
P0 段(英文):

```markdown
> **P0 requirement (production):** integrate with `profile: 'production'` + a custom `secretKey` + server-side `verifyRiskHeaders`. The default key is publicly exported — without configuration, tokens are forgeable by anyone holding the page bundle (lab profile warns; production profile refuses to init). Higher tier: session-derived keys keep the master secret off the bundle — see [Session-derived keys](#session-derived-keys-production-deployment).
```

部署段(插在信任边界段之前,标题 `### Session-derived keys (production deployment)`,内容为中文段第 1-5 步与诚实边界的英文同构,API 名与缺省值逐字一致:`issueSessionKey({ serverSecret, appKey, nc })` → `{ sessionKey, kid, expiresAt }`;`createRiskSDK({ secretKey: sessionKey, keyId: kid, profile: 'production' })`;engine helpers attach `xxf-kid` automatically (**hand-rolled header apps must add the header themselves**);`verifyRiskHeaders(headers, {}, { deriveSession: { serverSecret } })`;`windowMs` default 30 min, `skewMs` default 5 min;`crypto.getRandomValues(new Uint8Array(16))` → hex;"Session key window out of range" → re-issue)。
徽章测试数 → 实计;`1.8.0` → `1.9.0`;changelog 上方加:

```markdown
- **v1.9.0** — key-management hardening: explicit default-secretKey warnings (P0) + session-derived keys (issueSessionKey + deriveSession, master secret off the bundle, zero server-side key storage, per-kid rate-limiting/observability/rotation).
```

- [ ] **Step 3: THREAT-MODEL.md(两处整句替换)**

1. `:33` 句尾 `结构性改进(会话派生密钥,主密钥离开 bundle)为挂起路线。` →
   `结构性改进(会话派生密钥,主密钥离开 bundle)已于 v1.9.0 落地:issueSessionKey + verifyRiskHeaders deriveSession(xxf-kid 明文头与密文 kid 由既有 keyId 交叉校验绑定);诚实边界不变——发 key 端点公开,客户端铸造能力不消灭,收益在运营面(轮换 / 按 kid 限流 / 观测 / 按窗失效)。`
2. `:53` 整行 →
   `- 已落地(v1.9.0):会话派生密钥——sessionKey = HMAC(serverSecret, 'xxf-session-v1:' ‖ appKey ‖ windowStart ‖ nc),bundle 不含主密钥,服务端零密钥存储;发 key 端点天然公开 → 客户端铸造能力不消灭(边界保留),收益在运营面:轮换/按 kid 限流/观测/按窗失效。`

- [ ] **Step 4: package.json + Commit**

`"version": "1.8.0"` → `"1.9.0"`。

```bash
git add README.zh-CN.md README.md THREAT-MODEL.md package.json
git commit -m "docs(security): key-management P0 path + session-key deployment contract + THREAT-MODEL v1.9.0

README P0 section makes profile:'production' + custom secretKey +
server-side verification the mandatory production path; new
session-derived-keys deployment section documents the issuance
endpoint contract, the xxf-kid header rule (automatic via engine
helpers, manual for hand-rolled headers), and the honest boundary
(public issuance endpoint does not eliminate client-side minting).
THREAT-MODEL parked route flipped to shipped (v1.9.0)."
```

---

### Task 5: 全量门禁 + push 盯 CI

**Files:** 无新改动(纯验证)

- [ ] **Step 1: `npm test`** → 全 PASS,记录实计(应与 README 徽章一致)
- [ ] **Step 2: `npm run typecheck`** → 干净
- [ ] **Step 3: `npm run build:all -- --clean`** → 成功
- [ ] **Step 4: `npm run redteam:browsers`** → **14/14,锁码零漂移**(行为面零改动;任何漂移 → STOP)
- [ ] **Step 5: `npm run bench:detection`** → `FPR = 0.0% (0/11) | TPR = 100.0% (15/15)`(任一 human FP → STOP)
- [ ] **Step 6: `git push origin master`,后台 `gh run watch <id> --exit-status`** → 全绿(verify ×3 + bench + e2e + redteam)
- [ ] **Step 7: 汇报**——警告实测、round-trip 实测(含三类攻击测试)、纯增量证据(既有测试零改动零破坏)、漂移零;失败修复重跑,测试计数有变回 Task 4 回填。

---

## Self-Review 记录

- **Spec 覆盖**:§2 警告(engine lab + decoder once + prod throw 不动)→ Task 1;§3 三纯函数 + kid 格式 + nc 契约 → Task 2;§4 xxf-kid 头 + deriveSession + 窗口/绑定闭合 → Task 3;§5 边界措辞 → Task 4 Step 3;§6 文档/版本 → Task 4;§7 门禁与 STOP → Global Constraints + Task 5;§8 非目标(codec/tracker/risk/红队零改动、无 SDK 内 fetch、无自动轮换)→ Global Constraints ✓
- **占位符**:warn 全文、三函数实现全文、kid 格式、deriveSession 插入块全文、9 个 round-trip 测试全文、THREAT-MODEL 两处整句、README 双语段落全文 ✓(测试计数两处以「实计为准」标注,属既定惯例非占位)
- **类型一致性**:`SessionKeyParts`/`IssuedSessionKey` 单一声明点(types.ts)+ decoder 消费;`deriveSession` 仅在 `VerifyRiskHeadersOptions`(decodeToken 本体不加——独立调用方走导出的 deriveSessionKey 组合,与 spec §4 一致);`{ [kid]: sessionKey }` 与既有 keyring Record 形态一致(verify-headers 既有测试 :34 同型);`DEFAULT_SESSION_WINDOW_MS/SKEW_MS` 导出名 Task 2/3/4 三处一致 ✓
- **已知风险预演**:engine warn 测试不构造 prod 缺省形态(会 throw,Step 1 内已修正说明);decoder once-flag 用 `vi.resetModules` 隔离;`{...options}` 透传 deriveSession 为惰性字段(verifyBase Pick 白名单忽略)——计划已注明机制,防审阅误报
