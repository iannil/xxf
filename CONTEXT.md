# XXF (小旋风) — Project Blueprint（逆向基线）

> **证据等级**: 本蓝图由现有代码与仓库文档逆向生成，未执行构建/测试。
> `[observed]` = 可从源码/配置/测试直接确认；`[inferred]` = 从结构、注释或文档推断；`[gap]` = 缺口或待确认。
>
> **基线**: 当前分支 `master`，HEAD `abb6da8`，工作树干净（生成本蓝图前）。已有仓内产物见 `README.md`、`THREAT-MODEL.md`、`docs/formal-invariants.md`、`docs/superpowers/**`、`scripts/**`。

## 系统全景 / System Overview

- **项目类型**: 浏览器端 TypeScript SDK + 服务端验证库 + 交互式 Lab + 研发/红队脚本（npm 包 `xxf-risk-sdk`）。
- **一句话描述**: 零运行时依赖的浏览器指纹、跨采集器一致性、行为/滑块运动学与反 AI Agent 风控 SDK；客户端签发 `XXF1!` / `BH1!` / `UID1.` 令牌，服务端/边缘无状态验签并复算风险结论。
- **技术栈** `[observed]`:
  - 语言: TypeScript 5.7（`strict` 配置见 `tsconfig.json`），Node.js `>=20`。
  - 运行时依赖: **0**（`package.json` 无 `dependencies`）。
  - 客户端: 纯浏览器 API（DOM/Canvas/WebGL/Audio/WebRTC），无框架运行时；Lab 为原生 TS + DOM + Canvas。
  - 服务端/边缘: 纯 TS，无 DOM 依赖；兼容 Node 20+、Cloudflare Workers、Vercel Edge、Bun、Deno。
  - 构建: 自定义 `scripts/build.mjs`（esbuild）+ `javascript-obfuscator`（仅开发依赖）；输出 ESM/CJS/IIFE/混淆单文件/声明文件。
  - 测试: Vitest（jsdom 环境）+ 属性测试（PBT）；Playwright 用于按需 benchmark/E2E/红队（不写入 `package.json` 依赖，CI 临时安装）。
  - CI: GitHub Actions，`ubuntu-latest`，Node 20/22/24 矩阵。
  - 存储: SDK 运行时仅使用浏览器 `localStorage`（`__xxf_uid_v1`，UID 持久化）；服务端 nonce 存储由接入方提供 `[observed: decoder 接口]` / 具体 Redis/DB 方案 `[gap]`。

### 架构红线 / Architectural Rules `[observed]`

1. **零运行时依赖** — `package.json` 的 `dependencies` 必须保持为空；密码学、哈希、Base64URL、采集器、构建逻辑均自行实现。
2. **Collector 故障隔离** — `runCollector` 永不 reject；单个采集器异常/超时只影响自身 `CollectorResult.status`，不得阻断 `ready()`。
3. **令牌验证 fail-closed** — 超长、格式错、未知前缀/版本、CRC/HMAC 失败、缺字段、重复冲突头、keyId 不匹配、缺 nonce、非法 nonce 存储返回值一律 `valid:false`。
4. **客户端/服务端边界分离** — `./client` 不得包含 decoder；`./server` 不得依赖 DOM；`dist-entry` 的 IIFE 跳过自动初始化可由 `window.__XXF_NO_AUTO_INIT__` 控制。
5. **生产 profile 不默认密钥** — `profile:'production'` 在未显式 `allowDefaultSecret` 时拒绝默认 `DEFAULT_SECRET_KEY`；生产默认隐藏 snapshot、关闭 CDP 探针、压缩 reasons、不保留 debug artifacts。
6. **风险策略单调** — 禁用任一原因码不得提高 `botScore`；`botScore ∈ [0,100]`，阈值判定 `HUMAN < suspiciousThreshold(25) <= SUSPICIOUS < botThreshold(50) <= BOT_OR_AI`。
7. **触摸/鼠标语义分离** — touch/pen 不套用鼠标悬停/运动学语义：`sl.uniform_dt` 与依赖 `movementX/Y` 的零位移信号为 mouse-only；touch 的 `approachRing` 为 `null` 并回退为声明值。
8. **证据优先于声明** — 服务端须用 `compactTrail` 重建滑块报告并校验 `distanceX`、`completed`、`humanScore`；`approachRing` 存在时重导 `approachedBeforeDrag`；`ua.am` 独立对账 `auto.*`。
9. **隐私默认同意** — `consent` 默认 true；consent=false 时所有采集与行为追踪跳过；可配置 `disabledCollectors`、`nonBlockingCollectors`、`releaseAudio()`/`destroy()`。
10. **构建产物可复现** — `verify:obfuscated` 与 `build-equivalence` 测试守卫构建等价性；`prepublishOnly` 是发布前总门禁。

## 领域词汇表 / Domain Glossary

| 术语 | 英文 / 标识符 | 定义 | 边界 / 说明 |
|---|---|---|---|
| 小旋风 | XXF | 本 SDK 的项目名与令牌前缀 | 不是业务应用名 |
| 采集器 | Collector (`CollectorId`) | 11 个独立设备/环境探测模块之一 | 与行为追踪器（`BehaviorTracker`）区分 |
| 采集结果 | `CollectorResult` | 采集器输出 `{id,status,hash,value,durationMs,error?}` | `status != ok` 时 `hash` 为空 |
| 稳定 UID 采集器 | `STABLE_UID_COLLECTORS` | 生成设备 UID 的 7 个硬件/环境稳定采集器 | 不含自动化/媒体设备/插件等易变项 |
| 行为摘要 | `BehaviorSummary` | 页面交互行为统计（指针/点击/键盘/滚动/输入） | 原始事件流不进入令牌；仅摘要与滑块轨迹 |
| 滑块报告 | `SliderReport` | 一次滑块拖动的运动学、得分、异常码与压缩轨迹 | 与 DOM 滑块控件不同，是分析结果对象 |
| 压缩轨迹 | `compactTrail` | 最多 32 个 `[dx,dy,dt]` 差分点的轨迹 | 服务端用于重建和复算 |
| 风险判定 | `RiskVerdict` | `{label, botScore, codes, reasons}` | label 三分类；score 0..100 |
| 原因码 | `RiskReasonCode` | 带权重的风险证据标识（`auto.*`/`xcol.*`/`bh.*`/`sl.*`） | 不是异常堆栈或日志消息 |
| 风险策略 | `RiskPolicy` | 可配置阈值、权重和禁用码 | 不改变采集与令牌格式 |
| UA 令牌 | `XXF1!` (`xxf-ua`) | 主环境/风险/指纹令牌 | 别名 `xxf-token` 仅兼容转发，不能与 `xxf-ua` 冲突 |
| 行为令牌 | `BH1!` (`xxf-bh`) | 行为摘要与滑块报告令牌 | 与 UA 令牌同 scene/challenge/bind 时协同验证 |
| UID 令牌 | `UID1.` (`xxf-uid`) | 设备 UID + 持久化 UID 声明 | 对相同 payload 确定性编码 |
| 请求头包 | `CompactRiskHeaders` / `RiskHeaders` | `xxf-ua`、`xxf-bh`、`xxf-uid`、可选 `xxf-kid`（以及兼容 `xxf-token`） | 不包含业务鉴权头（Authorization/Cookie 等） |
| 场景 | `scene` (`sc`) | 风险令牌使用场景（如 `login`/`register`/`checkout`/`default`） | 由调用方传入，不内置枚举限制（Lab 提供示例） |
| 挑战 | `challenge` (`ch`) | 服务端下发的挑战串，绑定到令牌 | 不是 nonce；nonce 为客户端随机数 |
| 绑定 | `bind` (`bd`) | 请求方法与路径绑定（如 `POST:/api/checkout`） | 与 challenge 可同时使用 |
| nonce | `nc` | 128-bit 随机一次性值，防重放 | 需要服务端存储（`consumeNonce`/`seenNonces`） |
| 密钥 ID | `keyId` / `kid` | 多密钥轮换或会话派生密钥的标识 | 通过 `xxf-kid` 头或 payload `kid` 携带 |
| 会话密钥 | session key | 由 `serverSecret` + `kid` 派生的时间窗密钥 | 主密钥不上页面 bundle；发放端点公开 |
| 指纹比较 | `compareFingerprints` | 按 collector hash 加权比较，产出相似度与同设备置信度 | 不是风险 verdict，可用于漂移分析 |
| 自动化掩码 | `automationMask` (`am`) | 13 位 `auto.*` 布尔位掩码 | 服务端必须与 `auto.*` 码对账 |
| 环境声明 | `ClientEnvClaim` (`env`) | 客户端 JS 侧 `{br,os,mob,lang}` 声明 | 服务端用于与 HTTP UA/Client Hints 对照 |
| 状态 | `CollectorStatus` | `pending/ok/waiting-gesture/unsupported/timeout/error` | 用于诊断采集器可用性 |

### 概念关系

```mermaid
graph LR
    Browser[终端用户 / Browser] --> Collectors[11 Collectors]
    Browser --> Tracker[BehaviorTracker]
    Browser --> Slider[SliderSession]
    Collectors --> Snapshot[RiskSnapshot]
    Tracker --> Snapshot
    Slider --> Snapshot
    Snapshot --> Verdict[RiskVerdict]
    Snapshot --> Tokens[XXF / BH / UID Tokens]
    Tokens --> Headers[CompactRiskHeaders]
    Headers --> Server[verifyRiskHeaders]
    Server --> VerifyResult[VerifiedRiskHeaders]
    Snapshot --> Fingerprint[compareFingerprints]
```

### 词汇规范 `[observed]`

- 代码类型/函数使用英文标识符（`CollectorResult`、`RiskVerdict`、`SliderReport`）。
- 中文文档使用上述中文术语；`reason code` 统一使用带前缀的英文 code。
- 代码中存在 `xxf-ua` 与旧别名 `xxf-token` 的兼容路径，文档中优先使用 `xxf-ua`。

## 核心数据模型 / Core Data Models

> 本项目无服务端数据库 schema；以下是内存/令牌/请求接口中的核心结构（TypeScript 源定义见 `src/sdk/types.ts`）。`[observed]`

### RiskSnapshot

| 字段 | 类型 | 说明 |
|---|---|---|
| `version` | string | `SDK_VERSION`（= package.json `version`，当前 `1.11.0`；漂移由 `tests/build-equivalence.test.ts` 守护测试钉住） |
| `appKey` | string | 应用标识，默认 `xxf-demo` |
| `initialized` | boolean | SDK 是否初始化 |
| `updatedAt` | number | 快照构建时间戳（ms） |
| `uid` | string | 稳定设备 UID（7 个稳定 collector 的 hash64 拼接后 hash128） |
| `persistedUid` | string \| null | localStorage 持久化 UID |
| `compositeHash` | string | 全部 11 路 collector 种子哈希（hash64） |
| `automationMask` | number | 13 位自动化风险位掩码 |
| `verdict` | RiskVerdict | 当前风险判定 |
| `collectors` | Record<CollectorId, CollectorResult> | 11 路采集结果深拷贝 |
| `behavior` | BehaviorSummary | 当前行为摘要 |
| `lastSlider` | SliderReport \| null | 最近滑块报告（受 freshness 过期与 epoch 守卫） |

### RiskVerdict / RiskReasonCode

- `label`: `HUMAN | SUSPICIOUS | BOT_OR_AI`
- `botScore`: 0..100，取整截断
- `codes`: 去重后的 `RiskReasonCode[]`（45 个默认权重项，见 `src/sdk/core/risk.ts`）
- `reasons`: 与 codes 对齐的人类可读描述
- 默认权重示例：`auto.webdriver` 45、`auto.cdp_runtime` 45、`bh.untrusted_events` 35、`sl.synthetic_trail` 30、`xcol.http_ua_mismatch` 28、`xcol.uid_drifted` 15。

### BehaviorSummary（关键字段）

| 组 | 字段 | 说明 |
|---|---|---|
| 计数 | `dwellMs, pointerMoves, rawPointerMoves, clicks, keyPresses, scrolls, visibilityChanges, totalEvents` | 从 tracker 启动/重置起累计 |
| 可信度 | `trustedRatio` | trusted 事件占比 |
| 指针 | `pointerEntropy, teleportCount, clickWithoutApproachCount, centerClickCount, centerClickRatio, zeroMovementRatio` | 方向熵尾窗 16 项；teleport/approach 计鼠标语义 |
| 点击/键盘 | `avgClickHoldMs, shortHoldClickCount, avgHoverDwellMs, hoverDwellSamples, keyHoldAvgMs, keyHoldSamples, keyIntervalStdMs, keyIntervalCv, keyIntervalSamples` | 短按 ≤5ms；键按住 <8ms 触发 `bh.zero_key_hold` |
| 输入/滚动 | `pasteOrAutofillCount, syntheticInputCount, programmaticScrollCount, wheelEvents, coalescedMoveCount` | 粘贴/自动填充豁免 |
| 灌料 | `ringStuffingCount` | 按压形状检测计数 |

### SliderReport

- `pointCount, durationMs, distanceX, targetDistance, completed`
- `avgSpeedPxPerMs, maxSpeedPxPerMs, accelerationJitter, yDeviationStd, linearity, overshootPx, dtCv, zeroMovementRatio, xSpeedCv, ySignFlipRatio`
- `approachedBeforeDrag, approachRing?, zeroMvFlags?, isTouch?`
- `anomalies[]`（如 `instant-teleport`、`uniform-dt-cadence`、`zero-movement-delta`、`no-approach-before-drag`、`synthetic-y-noise`、`robotic-linear`）
- `humanScore (0..100)`、`compactTrail`、`points`

### 令牌负载

| 令牌 | 字段 |
|---|---|
| `XxfTokenPayload` | `v, app, sc, ts, nc, uid, au, am, bs, vl, br, bc?, kid?, ch?, bd?, env?, fp, st, bh, sl` |
| `BhTokenPayload` | `v, ts, nc, sc, kid?, ch?, bd?, vd, bh, sl`（`sl` 去掉 `pointCount/points`） |
| `UidTokenPayload` | `v, uid, fpCount, persistedUid?, kid?` |

### 传输编码 `[observed]`

`packet = version(1) || kind(1) || salt(4) || streamCipher(utf8(JSON payload), key, salt) || MAC(16) || CRC32(4)`

- 前缀与 kind 字节：`XXF1!`↔1、`UID1.`↔2、`BH1!`↔3。
- 密钥派生: `baseKey = SHA-256(key || 0x00 || salt)`; keystream block `SHA-256(baseKey || counter_u32be)`。
- MAC: `HMAC-SHA256(key, packet[0..cipherEnd])` 截断 16 字节。
- UID 令牌使用 `stableStringify`，其 salt 由 `fnv1a32(jsonText, 0x517cc1b7)` 生成，保证同内容同编码。

## 架构模式 / Architecture Patterns

| 模式 | 状态 | 说明 |
|---|---|:---:|
| 分层 SDK 单体（库） | ✅ | `collectors/` → `core/collector` → `core/engine` → `core/risk` / `crypto`；无服务端进程 |
| 端口/入口分离 | ✅ | `index`（全量）、`client`（无 decoder）、`server`（无 DOM）、`dist-entry`（IIFE 自动初始化） |
| 策略模式 | ✅ | `RiskPolicy` 注入权重/禁用码/阈值；`evaluateRisk` 与 `evaluateRiskFromCodes` 共享规则表 |
| 管道与过滤器 | ✅ | 采集 → 摘要 → 评分 → 令牌 → 验证 → 复算；各阶段可单独调用 |
| 适配器/兼容层 | ✅ | `xxf-token` 别名、`approachRing` 缺失时回退声明、旧 payload fail-open 兼容 |
| 无状态验证 | ✅ | 服务端只需 keyring/派生密钥 + 可选 nonce TTL 存储，无会话状态 |
| 事件/回调订阅 | ✅ | `subscribe(listener)` 推送新快照；tracker `onSignalChange` 节流 250ms |
| MVC/微服务/数据库 | ❌ | 非 Web 应用/非多服务系统；无服务端 DB schema |

## 部署架构 / Deployment Architecture

```mermaid
graph TD
    subgraph "浏览器端"
        APP[业务 Web App]
        SDK["XXF Client (21.7 KiB gzip)"]
        IIFE["Drop-in IIFE / obfuscated (build-time secret)"]
        LAB["Demo Lab (npm run dev)"]
    end
    subgraph "业务服务端 / Edge"
        API[业务 API / 页面服务]
        KEY[可选: Session Key 发放端点]
        NONCE[可选: Nonce TTL 存储 Redis/DB]
        VERIFY["XXF Server (13.2 KiB gzip)"]
    end
    CDN[静态 CDN / npm 包]
    CI[GitHub Actions: verify / bench / e2e / redteam]

    APP --> SDK
    APP --> IIFE
    LAB --> SDK
    SDK -->|xxf-ua / xxf-bh / xxf-uid / xxf-kid| API
    IIFE -->|同请求头| API
    API -->|verifyRiskHeaders| VERIFY
    VERIFY --> KEY
    VERIFY --> NONCE
    KEY -->|sessionKey + kid| SDK
    CDN --> SDK
    CDN --> IIFE
    CI -->|构建 / 测试 / 红队 / 包验证| CDN
```

- **运行方式** `[observed]`: 库/产物分发（npm + 静态文件）；Lab 为 Vite 本地开发服务器；无服务端应用进程。
- **CI/CD** `[observed]`: `.github/workflows/ci.yml` 定义 `verify`、`bench`、`browser-e2e`、`redteam` 四个 job；`prepublishOnly` 为本地发布门禁。
- **环境变量** `[inferred]` (来自 `scripts/build-obfuscated.mjs` / README): `XXF_SECRET_KEY`、`XXF_APP_KEY`、`XXF_KEY_ID`（构建期注入），或 CLI `--secret-key` / `--app-key` / `--key-id`。
- **未配置项** `[gap]`: 实际线上域名/CDN/边缘路由、密钥管理平台、监控告警、容量规划。

## API 契约 / API Contracts

### 1. 包入口与导出 `[observed]`

| 入口 | 主要导出 |
|---|---|
| `xxf-risk-sdk` (`src/sdk/index.ts`) | `createRiskSDK`, `installGlobalFacade`, `uninstallGlobalFacade`, `compareFingerprints`, `DEFAULT_FINGERPRINT_WEIGHTS`, `evaluateRisk`, `evaluateRiskFromCodes`, `automationMaskToCodes`, `DEFAULT_RISK_POLICY`, `DEFAULT_RISK_WEIGHTS`, `REASON_CODE_LABELS`, `formatRiskReason`, `isRiskReasonCode`, `decodeToken`, `decodeTokenAsync`, `verifyRiskHeaders`, `DEFAULT_MAX_TOKEN_BYTES`, `issueSessionKey`, `parseSessionKid`, `deriveSessionKey`, `DEFAULT_SESSION_WINDOW_MS`, `DEFAULT_SESSION_SKEW_MS`, `encodeToken`, `DEFAULT_SECRET_KEY`, hash 函数, `analyzeSliderTrajectory`, `reconstructSliderFromCompactTrail`, `ALL_COLLECTOR_IDS`, `SDK_VERSION`, 所有类型 |
| `xxf-risk-sdk/client` | `createRiskSDK`, facade, risk evaluate, encode/hash, `analyzeSliderTrajectory`, 类型；**无 decoder** |
| `xxf-risk-sdk/server` | `decodeToken`, `decodeTokenAsync`, `verifyRiskHeaders`, session key 工具, codec/hash, `compareFingerprints`, `evaluateRisk*`, slider 复算, 类型；**无 DOM 依赖** |
| `xxf-risk-sdk/iife` | `dist/sdk/xxf.iife.js`，全局 `XXF` |
| `xxf-risk-sdk/obfuscated` | `dist/obfuscated/xxf.min.js`，IIFE，自动初始化并挂 `window.__xxfModule`（可 `__XXF_NO_AUTO_INIT__`） |

### 2. Client JS API `[observed]`

```ts
const sdk = createRiskSDK({
  appKey: 'my-web-app',
  profile: 'production',           // 'lab' | 'production'
  secretKey, keyId,
  consent: true,
  nonBlockingCollectors: ['webrtc'],
  policy: { suspiciousThreshold: 25, botThreshold: 50, weights: {}, disabledCodes: [] }
}).init();

const snap = await sdk.ready();     // RiskSnapshot
const headers = sdk.getCompactHeaders(scene, { challenge, bind });
const init = sdk.attachHeaders(requestInit, scene, { challenge, bind });
const session = sdk.createSliderSession(targetDistance);
session.start(x, y, t, pointerType); session.move(x, y, t, mx, my); session.end(x, y, t);
await sdk.destroy();
```

### 3. 请求头契约 `[observed]`

| Header | 必需 | 说明 |
|---|:---:|---|
| `xxf-ua` | ✅（或 `xxf-token` 兼容） | `XXF1!` 令牌，主验证入口 |
| `xxf-bh` | 取决于 `requireBehavior` | `BH1!` 令牌；若缺省且非必需则跳过行为/滑块验证 |
| `xxf-uid` | 取决于 `requireUid` | `UID1.` 令牌；必须与 UA payload `uid` 一致 |
| `xxf-kid` | `deriveSession` 时必需 | 会话密钥 `kid`；与密文 `kid` 由 keyId 交叉校验 |
| `xxf-token` | 否 | 兼容别名；仅允许在缺 `xxf-ua` 时使用，若两者同时出现必须值相等 |

附加 HTTP 验证读取：`user-agent`、`sec-ch-ua-platform`、`sec-ch-ua-mobile`（由 `verifyHttpHeaders` 控制，默认开启）。

### 4. 服务端验证契约 `[observed]`

```ts
const res = await verifyRiskHeaders(headers, { k2026: process.env.XXF_KEY_CURRENT!, k2025: process.env.XXF_KEY_PREVIOUS! }, {
  expectedAppKey: 'my-web-app',
  expectedScene: 'checkout',
  expectedChallenge: serverNonce,
  expectedBind: 'POST:/api/checkout',
  requireUid: true,
  requireBehavior: true,
  maxAgeMs: 60_000,
  requiredCollectors: ['automation', 'webgl'],
  consumeNonce: async (nc, ttlMs) => Boolean(await redis.set(`xxf:nc:${nc}`, '1', 'PX', ttlMs ?? 60_000, 'NX')),
  policy: {},
  verifyHttpHeaders: true,
  verifySliderTrail: true,
  deriveSession: { serverSecret: process.env.SERVER_SECRET, windowMs: 1_800_000, skewMs: 300_000 }
});
// ResolvedRiskHeaders: { valid, error?, uid, persistedUid, uidDrifted, scene, appKey, keyId?, verdict, httpConsistency, serverSliderReport, tokens }
```

- `decodeToken(token, key, options)`（同步）与 `decodeTokenAsync`（异步 nonce 存储）均返回 `DecodedToken`，`valid:false` 时带 `error`。
- `issueSessionKey({ serverSecret, appKey, nc, windowMs?, now? })` → `{ sessionKey, kid, windowStart, expiresAt }`；`parseSessionKid` / `deriveSessionKey` 可用于手工派生。
- `compareFingerprints(fpA, fpB, weights?)` → `{ similarity, comparableCount, matched, changed, missing, sameDeviceLikelihood }`。

### 5. 错误语义 `[observed]`

- 服务端验证对外只返回 `valid: boolean` 与 `error?: string`；典型错误包括：缺少 `xxf-ua`、重复冲突头、header smuggling mismatch、token 超长、前缀/版本/kind 不匹配、CRC32 mismatch、HMAC 认证失败、JSON 解析失败、nonce 重放/缺失、场景/应用/挑战/绑定不匹配、时间窗超限、UID 跨头不一致、BH 与 UA scene/ts 漂移、滑块轨迹不一致/分数膨胀、session kid 非法或窗口越界。
- 客户端生产初始化缺少非默认密钥时抛出 `Error`（`production profile requires an explicit non-default secretKey...`）；Lab profile 仅打印警告。

### 6. 构建 / 脚本契约 `[observed]`

| 命令 | 说明 |
|---|---|
| `npm run dev` | Vite Lab（默认 5173） |
| `npm test` | Vitest 单元/属性测试 |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` / `build:sdk` / `build:demo` / `build:all` | `scripts/build.mjs` 构建产物；支持 `--clean` / `--daemon` |
| `npm run build:obfuscated` | 构建混淆 IIFE；支持 `--secret-key` / `--app-key` / `--key-id` / `--profile=hardened` |
| `npm run verify:obfuscated` | 验证混淆产物（含双档/字符串表等） |
| `npm run bench:detection` | Playwright/CDP 对抗基准 |
| `npm run e2e:browsers` | Chromium/Firefox/WebKit 桌面+移动 E2E |
| `npm run redteam:browsers` | 红队场景门禁并产出 `dist/redteam-report.json` |
| `npm run fpr:device` | 真机触控 FPR harness（dev-only，不进 CI） |
| `npm run prepublishOnly` | typecheck → build:all --clean → verify:obfuscated → test → bench:detection |

## 前端设计方向 / Frontend Design Direction

> `[observed]` Lab 已实现于 `src/demo/**`；本方向为从其样式与组件反推，而非新建品牌规范。

- **设计基调**: 深色技术实验台/风控仪表盘，高信息密度、数据优先；状态用绿/黄/红风险色区分，暗底浅字，中英文双语即时切换。
- **排版**: 系统 sans-serif 为主，指标/令牌用等宽字体（`ui-monospace, monospace`）；标题/小标签层级清晰。
- **色彩**: 深色背景（`#0f172a` 风格）、面板底色 `#1e293b`、主操作/高亮蓝 `#38bdf8`、风险色绿/黄/红；轨迹图使用双色叠加（x 速度轨迹与 y 偏移）。
- **布局**: 顶部状态条（verdict bar + audio bar）→ 中部左右分栏（滑块实验 + 令牌面板）→ 底部 collector 网格；移动端自适应堆叠。
- **设计原则**:
  1. 证据可见 — 实时展示 verdict/codes、滑块轨迹、各 collector 状态与 hash。
  2. 操作可解释 — 模拟按钮（机器滑块/噪声滑块）与真实拖拽并列，方便对照结果。
  3. 双语与可访问 — 中英切换、按钮/状态文本明确，不依赖纯颜色传达风险。
- **后续**: 新增可视化或 UI 改造应遵守上述实验台基调；需要完整视觉重设计时再调用 `frontend-design`。

## 已固化的结构里程碑 / Solidified Milestones (Existing Code)

> 以下均已在当前仓库实现，作为后续迭代的既有地基；本次逆向不重写它们。

1. **M0 脚手架与构建** `[observed]`: `package.json` 零依赖结构、`tsconfig`、`scripts/build.mjs`（sdk/demo/obfuscated 目标、缓存/daemon）、`vite.*.config.ts`、d.ts 生成、CI 四 job。
2. **M1 核心采集与行为** `[observed]`: 11 路 collectors、`runCollector` 超时/错误隔离、`BehaviorTracker` 事件统计与 trust 门控、`SliderSession`/轨迹分析、`stableStringify`/hash。
3. **M2 风险策略与指纹相似度** `[observed]`: 45 个 reason code 与默认权重、`evaluateRisk` / `evaluateRiskFromCodes`、`automationMaskToCodes`、`compareFingerprints`、Policy 覆盖与单调性。
4. **M3 令牌与无状态验证** `[observed]`: 纯 TS SHA-256/HMAC/CRC32/Base64URL/SHA-256-CTR、三令牌编码/解码、（async）nonce、keyring 与 session key 派生、`verifyRiskHeaders` 跨头/HTTP/slider/collector 校验、fail-closed。
5. **M4 客户端生命周期与分发** `[observed]`: `createRiskSDK` 生命周期、consent/disabled/nonBlocking、音频控制、全局 facade、`client`/`server` 子路径隔离、IIFE 自动初始化与构建期密钥注入、混淆快档/hardened 档。
6. **M5 演示 Lab 与工程质量** `[observed]`: 互动 Lab（verdict/audio/slider/token/collector/i18n）、Vitest + PBT + 不变量测试、bench/E2E/红队/MCP?（无）脚本、`verify:obfuscated`、正式不变量矩阵、README/Threat Model/设计 spec/实施方案。
7. **M6 真机证据与残余治理（进行中）** `[observed]`: v1.11.0 真机触控 FPR harness 与证据已提交（Antigravity `d6291f4`，CI `50506556477` 绿）；`bh.zero_key_hold` 10/10 系统性误报已修复并随本轮提交：`BehaviorTracker` 在 trusted touch/pen 输入模态或 coarse-primary 触屏设备上跳过 key hold 采样，鼠标/硬件键盘仍采样；4 个回归测试 + 本地门禁通过；真机 D 族复测待执行（需真实设备手势）。

### 当前断点 / Current Progress

- **当前阶段**: development（蓝图已由用户确认；`.agents/` 状态与协调记录已建立）。
- **状态**: Antigravity 的 FPR evidence arc 已提交 `d6291f4` 且 CI 全绿；本会话的 M6b 修复已随本轮提交，本地门禁通过：`npm test` 182/182、`npm run typecheck`、`npm run build:all -- --clean`、`npm run bench:detection`（FPR 0/11、TPR 15/15）、`npm run redteam:browsers` 14/14、`npm run verify:obfuscated`。
- **下一步**:
  1. 在真机 Mi Browser 上按预注册协议重跑 D 族 10 次，验证 `bh.zero_key_hold` 0/10 FP（需用户/设备手势）；
  2. 设备复测通过后，同步剩余 `[gap]`（如 `SDK_VERSION` 策略）并评估版本/发布说明；
  3. 不重跑已完成里程碑 M0–M5；继续由 `fde-orchestrator` 跟踪后续项。

## 架构决策记录 / Architecture Decision Records

> 仓库已有决策记录主要位于 `THREAT-MODEL.md` 与 `docs/formal-invariants.md`。以下为逆向抽取的候选 ADR 摘要；`docs/adr/` 尚未建立 `[gap]`，如需要可在用户确认后固化。

| 决策 | 选择 | 理由 / 证据 |
|---|---|---|
| 运行时依赖 | 0 依赖，纯 TS 重写 crypto/hash/codec | 适配浏览器 + 边缘运行时，避免打包体积与供应链面；`package.json`、`src/sdk/crypto/**` |
| 客户端/服务端拆分 | `./client` 排除 decoder；`./server` 无 DOM | 减小客户端体积、隔离验证能力；`src/sdk/client.ts`/`server.ts`、README |
| 无状态验证模型 | 客户端签名 + 服务端 HMAC/CRC/时间/nonce 校验 | 不要求服务端会话存储；防篡改、绑定与重放；`decoder.ts` |
| 令牌格式 | 自定义二进制 packet + Base64URL + SHA-256-CTR + HMAC-SHA256 + CRC32 | 无外部依赖、跨运行时一致、可做长度上限；`codec.ts` |
| 验证失败语义 | fail-closed | 任何异常都返回 `valid:false`，防旁路；`decoder.ts`、`tests/verify-headers.test.ts` |
| 风险评分 | 证据码 + 可配置权重 + 三阈值分类 | 可调参、单调、可解释；`risk.ts` |
| 鼠标/触控语义分离 | touch 跳过 uniform_dt / movementX 依赖信号，几何层仍生效 | 避免移动端真人 FP；`slider.ts`、`THREAT-MODEL` |
| 生产默认安全 | 生产 profile 禁止默认密钥并隐藏快照/调试细节 | 防公开 bundle 默认密钥伪造与 oracle 泄露；`engine.ts`、README |
| 混淆档位 | 默认 RC4 快档；`--profile=hardened` opt-in | 体积/构建耗时权衡，实测 gate 判定不转正；`THREAT-MODEL` ADR |
| 密钥管理 | 可选 session-derived key (`issueSessionKey` / `deriveSession`) | 主密钥离开 bundle、轮换/限流/观测收益；共识边界仍保留；`decoder.ts`、README v1.9.0 |

## 测试策略 / Testing Strategy

- **测试框架** `[observed]`: Vitest（`vite.config.ts`，`environment: 'jsdom'`），测试包含 `.test.ts` 与 `.test.mjs`。
- **测试类型**:
  - 单元测试：crypto、collectors（sync/async）、slider、tracker、collector runner、demo lab、session keys。
  - 属性测试（PBT）：`tests/pbt.ts`、`tests/invariants.test.ts`、`bugfix-properties.test.ts`、`risk-policy.test.ts`。
  - 等价/构建测试：`build-equivalence.test.ts`、`verify-obfuscated.mjs`。
  - 对抗/洗白矩阵：`tests/laundering-matrix.test.ts`。
  - 集成/端到端：`scripts/e2e-browser.mjs`、`scripts/redteam-browser.mjs`、`scripts/bench-detection.mjs`。
  - 真机手动：`scripts/real-device-fpr.mjs`（不进 CI）。
- **覆盖率目标** `[inferred]`: 仓库未设置显式覆盖率阈值；实际以不变量矩阵、PBT 与对抗门禁为质量证据。
- **测试纪律**:
  1. 每个里程碑改动须有对应测试或证据脚本；
  2. 涉及风险/安全语义的变动需同步不变量/红队/bench 门禁；
  3. 发布前跑 `prepublishOnly`，并保持无运行时依赖。

## 文档规范 / Documentation Conventions

- `README.md` / `README.zh-CN.md`: 中英双版本介绍、集成模式、基准数据、安全边界与版本历史；涉及用户可见行为/版本号需同步。
- `THREAT-MODEL.md`: 对手分级（T0–T3）、证据/声明矩阵、残余、实测证据与 ADR。
- `docs/formal-invariants.md`: 形式化不变量矩阵与证明/修复状态。
- `docs/superpowers/specs/` 与 `docs/superpowers/plans/`: 功能 design spec 与实施计划（现有工作流产物）。
- 文档纪律 `[inferred]`: 变更与文档同提交；不要在 `README`/Threat Model 中把未验证或未落地的能力写成已生效。

## 数据库迁移策略 / Database Migration Strategy

- **不适用（SDK 库无服务端数据库）** `[observed]`。若后续接入业务侧 nonce/风控事件持久化，应由接入方定义 TTL 存储与迁移策略；当前仓库不包含迁移目录/工具 `[gap]`。

## 部署方案 / Deployment Plan

- **运行方式**: 库/产物分发（npm 包 + 静态 CDN 文件）；Lab 本地 Vite；无仓库内服务端部署清单 `[gap]`。
- **容器化**: 不需要 `[inferred]`（库与边缘函数形态）。
- **CI/CD**: GitHub Actions 四 job `[observed]`；发布由 `npm run prepublishOnly` 把关 `[observed]`。
- **环境变量**: 构建期 `XXF_SECRET_KEY` / `XXF_APP_KEY` / `XXF_KEY_ID`（或 CLI flags）；服务端由接入方提供 `secretKey` / `serverSecret` 与 nonce 存储配置 `[observed: code/README]`。
- **待补**: 线上部署拓扑、密钥管理平台、监控/告警与容量预算 `[gap]`。

## 风险与后续提示

1. **`SDK_VERSION` 与 package version 漂移** `[已解决 2026-12-20]` — 已统一为 `1.11.0`，并新增版本同步守护测试（`tests/build-equivalence.test.ts`），漂移即红。
2. **`bh.zero_key_hold` 真机误报** `[observed from THREAT-MODEL]` — D 族 10/10 FP 已修复：soft-keyboard/IME 输入模态豁免 key-hold 采样；本地门禁通过，真机 D 族复测待执行。
3. **残余人机边界** `[observed from THREAT-MODEL]` — T2 的 BOUNDED 残余（伪造 dtCv/approachRing 等）、T3 密钥提取者、touch 自适应合成残余均已记录，勿在蓝图中误记为完全解决。
4. **外部集成缺口** `[gap]` — session key 发放端点与 nonce TTL 存储在仓库外；若后续要新增示例/接入文档，应作为独立里程碑而非改写现有 SDK 边界。
5. **本蓝图为逆向推断** — 任何与用户实际意图不符处，请在审核时指明；术语/边界确认后再交 `fde-orchestrator` 接续。
