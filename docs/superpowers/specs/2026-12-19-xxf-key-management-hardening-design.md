# XXF 风控 SDK — 密钥管理加固（默认密钥 P0 门槛 + 会话派生密钥）设计

- 日期:2026-12-19
- 状态:已批准(对话内设计确认;第九轮,用户选定方案 A「确定性派生 + 应用侧发 key」;③真机 touch FPR 与④混淆档位另立小 arc,不在本 spec)。**规划期修正(用户裁定修法 1)**:kid 仅存于加密 payload 而 MAC 校验先于解密,「从 token kid 重导」不可达——改走 xxf-kid 明文头(§4),「client 零改动」收窄为「用 engine helper 的应用零改动」
- 影响面:`src/sdk/core/engine.ts`(警告 + 组头附带 xxf-kid)、`src/sdk/crypto/decoder.ts`(once 警告 + parseSessionKid + deriveSessionKey + issueSessionKey 实现 + verifyRiskHeaders deriveSession 选项;decoder 仅进 server bundle,不膨胀 client 体积)、`src/sdk/types.ts`(SessionKey 类型 + CompactRiskHeaders 可选 xxf-kid + VerifyRiskHeadersOptions.deriveSession)、`src/sdk/server.ts`(转导出)、README ×2、THREAT-MODEL.md、package.json;**codec.ts / tracker / risk / 红队场景 / token 包线格式零改动**(header 信封 +1 可选头为传输层增量,包结构不动)
- 前置:v1.8.0,PINNED HOLE 清零;生产就绪审计硬清单四项中①②落本 arc。审计结论:token MAC = HMAC(secretKey, …) 而 encodeToken 在客户端执行、DEFAULT_SECRET_KEY 公开导出 → token 是**防篡改**不是**防伪造**;prod 档已有硬闸(engine.ts:39-41)但 lab 档静默落回默认密钥(:45),服务端 decoder 默认参数同为 DEFAULT。

## 1. 问题陈述

静态密钥架构的两个台阶:

1. **可见性**:非 prod 集成(默认 lab 档)无警告地用公开默认密钥签发,服务端同样以默认密钥校验——集成方没有任何信号知道自己在裸奔。
2. **运营面**:静态 secretKey 轮换即炸存量页面;服务端无法按会话限流/观测/失效。挂起路线(THREAT-MODEL:53)会话派生密钥解决运营面——**诚实边界:发 key 端点天然公开,客户端铸造能力不消灭**;本 arc 的目标是运营面(轮换/限流/观测/按窗失效),检测面提升有限。

## 2. ① 默认密钥 P0 门槛(engine + decoder + 文档)

- `engine.ts`:lab 档(非 production)且 `secretKey` 缺省或 `=== DEFAULT_SECRET_KEY` → `console.warn` 一次(init 时天然一次):明说 token 可被任何持有 bundle 的人伪造,指向 README P0 段。prod 档既有 throw(:39-41)不动。
- `decoder.ts`:以 `DEFAULT_SECRET_KEY` 解析成功 → 模块级 once-flag `console.warn`(服务端裸奔提醒;全测试套只刷一次)。
- README ×2:快速开始把 `profile: 'production'` + 自定义 `secretKey` 提为 **P0 必选路径**,加显式警示段(现 :44-45 示例保留);THREAT-MODEL 信任边界句同步收紧。
- 单测:engine lab 档 warn 断言(spy `console.warn`)、prod 档 throw 断言保持、decoder once 语义断言(两次解析仅一次警告)。

## 3. ② issueSessionKey(server.ts,确定性派生,零密钥存储)

```ts
issueSessionKey({ serverSecret, appKey, nc, windowMs = 1_800_000, now = Date.now() })
  → { sessionKey: string, kid: string, expiresAt: number }
```

- `windowStart = Math.floor(now / windowMs) * windowMs`;`expiresAt = windowStart + windowMs`。
- `sessionKey = hex(hmacSha256(utf8Encode(serverSecret), utf8Encode('xxf-session-v1:' + appKey + ':' + windowStart + ':' + nc)))`——hmacSha256 为全长 HMAC-SHA256(32 字节,hash.ts:45;截断只发生在 computeTokenMac 调用点),hex 后 64 字符,满足 SecretKeyInput string 分支。
- `kid = base64UrlEncode(utf8Encode(appKey)) + '.' + windowStart + '.' + base64UrlEncode(utf8Encode(nc))`——三段各自编码,appKey 含 `.`、unicode、空串均不破解析(base64UrlEncode 为 codec.ts 既有导出;utf8Encode 如未导出则同文件补导出,零新逻辑)。自描述:服务端凭 kid 即可重导,**零密钥存储**。
- `nc` 由应用侧生成(README 给 `crypto.getRandomValues` 16 字节 hex 示例);同窗不同 nc → 不同 key → 按 kid 限流粒度。
- 同时导出纯函数 `parseSessionKid(kid)` 与 `deriveSessionKey(serverSecret, kid)`(重导;供不走 header 信封的独立 decodeToken 调用方组合使用,窗活动性由调用方按 parseSessionKid 结果自行比较,文档给一行示例)。
- 只导出纯函数,不发 HTTP 服务器;发 key 端点契约(请求/响应/验签失败重发时机)写进 README「生产部署」段。

## 4. ② 派生校验(xxf-kid 明文头,规划期修正)

**鸡生蛋问题**(规划期核实):kid 仅存于加密 payload(engine.ts:114/:141/:153 写入),而 MAC 校验先于解密(decoder.ts:75-83),包明文区只有 version/kindByte/salt(codec.ts:104)——服务端不先拿到 kid 无法重导密钥。修法(用户裁定):kid 走传输层明文头,**包线格式零改动**。

- engine 组头:`getCompactHeaders` / `attachHeaders`(engine.ts:160-182)在 keyId 已设时附带 `'xxf-kid': keyId`——用 helper 的应用零改动,手拼头的应用按文档加一行;`CompactRiskHeaders` 类型加可选 `xxf-kid`。
- decoder 新增 `parseSessionKid(kid): { appKey, windowStart, nc } | null`(三段 b64url 解码,段数/字符/数字格式不符返回 null)与 `deriveSessionKey(serverSecret, kid): string`(重导,格式不符 throw)。
- `verifyRiskHeaders` options 新增可选 `deriveSession?: { serverSecret: string; windowMs?: number; skewMs?: number }`(缺省 windowMs 1_800_000 / skewMs 300_000):读 `xxf-kid` 头(并入既有重复头检查)→ `deriveSessionKey` 重导 → 以 `{ [kid]: sessionKey }` 形态作内部 secretKey 传入三个 token 校验——**decoder.ts:92-94 既有 rec.kid ↔ keyId 交叉校验自动闭合明文头↔密文 kid 绑定**(明文头指向他人 kid → keyId mismatch 拒收);窗口出界(`now ∉ [windowStart − skewMs, windowStart + windowMs + skewMs]`,`now = options.nowMs ?? Date.now()`)→ 整体 invalid + 明确失败原因;头缺失/格式不符同理。uid/bh 与 ua 同钥同 kid,派生结果一并传入。
- **纯增量约束**:不传 `deriveSession` 时既有路径行为逐字节不变;既有 verify-headers 测试(20.8K)为回归网。
- round-trip 单测:issue → `createRiskSDK({ secretKey: sessionKey, keyId: kid, profile: 'production' })` → `getRiskHeaders()` → `verifyRiskHeaders(headers, { deriveSession })` 全通且 keyId 匹配;过期窗拒收、kid 头指向他人 session(keyId mismatch)拒收、缺 xxf-kid 头拒收、kid 头与密文不符拒收、skew 边界两侧、恶意 appKey 字符集(`.`/unicode/空串/超长)、同窗异 nc 异 key。

## 5. 诚实边界(THREAT-MODEL 落地措辞)

发 key 端点公开 → 攻击者同样可取 key 铸 token,**客户端铸造能力不消灭**;收益全部在运营面:serverSecret 轮换不炸存量页面(换主密钥后新窗自然用新派生)、按 kid 限流与观测(每个 token 可归因到一次发 key)、窗口过期 + nc 提供天然失效粒度。THREAT-MODEL :33「结构性改进…为挂起路线」与 :53「挂起路线」→ 已落地措辞,边界句保留。

## 6. 文档与版本

- THREAT-MODEL:§5 边界句保留,挂起路线行翻「已落地(v1.9.0,issueSessionKey + deriveSession)」。
- README ×2:P0 警示段(§2)+「生产部署」会话密钥契约段(§3,含 xxf-kid 头契约:engine helper 自动附带,手拼头应用需自行加 `xxf-kid` 头)+ changelog v1.9.0 + 版本徽章。
- `package.json` 1.8.0 → 1.9.0;测试计数以 `npm test` 实计为准。

## 7. 门禁与预注册 STOP

`npm test`(新增实计)、`npm run typecheck`、`npm run build:all -- --clean`、`npm run redteam:browsers`(**14/14,锁码零漂移**——行为面零改动,任何码漂移即 STOP)、`npm run bench:detection`(FPR 0/11、TPR 15/15 不变),push 盯 CI(verify ×3 + bench + e2e + redteam)。

STOP 条件:①既有 verify-headers / invariants 测试任何破坏(deriveSession 必须纯增量);②deriveSession 传入时既有路径行为可观测变化;③派生 key 与 SecretKeyInput / MAC 校验约束冲突;④红队或 bench 任何码漂移。

## 8. 非目标(Non-goals)

- 不做 SDK 内 keyProvider / 自动 fetch(方案 B,YAGNI)。
- 不做有状态随机 sessionKey 存储(方案 C,无额外收益)。
- 不做 SDK 内自动轮换;长命 tab 过窗后由应用按验签失败契约重发(README 文档化)。
- 不动行为检测面:tracker / risk / 红队场景定义 / 锁码 / bench 全部零改动。
- 部署 cookbook 仍挂起;③真机 touch FPR、④混淆档位另立。
