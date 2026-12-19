# XXF (小旋风) — Reverse-Engineered Requirements

> **来源 / Evidence basis**: 逆向分析现有代码（65 文件 / 约 13.5k LOC，`src/`、`tests/`、`scripts/`、`README.md`、`THREAT-MODEL.md`、`docs/formal-invariants.md`、`docs/superpowers/**`）。本文不是新产品需求，而是对既有实现所满足需求的还原。
>
> **标注约定**: `[observed]` = 可由代码/配置/测试直接确认；`[inferred]` = 从结构或文档推断；`[gap]` = 未确定、互相矛盾或缺失的信息，后续需用户确认。

## 1. 产品定位 [observed]

- **项目类型**: 浏览器端 + 服务端/边缘通用 SDK（TypeScript 库），带独立互动演示实验台（Lab）与研发/红队脚本。
- **核心价值**: 零运行时依赖的浏览器指纹与反 AI Agent 风控 SDK：采集 11 路故障隔离的设备探测结果与鼠标/键盘/滚动/滑块行为信号，产出可被服务端无状态验证的 `XXF1!` / `BH1!` / `UID1.` 签名令牌。
- **目标用户**:
  - 前端集成方：在 Web 应用中以客户端 subpath 或 IIFE 脚本接入，获取可附加到请求的风险头。
  - 服务端/边缘集成方：在 Node 20+ / Cloudflare Workers / Vercel Edge / Bun / Deno 中调用 `verifyRiskHeaders` 验签与复算。
  - 安全/红队/维护者：运行 Lab、基准、跨浏览器 E2E、Playwright/CDP 红队与真机 FPR 采集脚本。

## 2. 系统边界与参与者 [observed]

```mermaid
flowchart LR
    U[终端用户浏览器] -->|DOM 事件 / 设备信号| C[XXF Client SDK]
    C -->|xxf-ua / xxf-bh / xxf-uid / xxf-kid| W[业务 Web 应用]
    W -->|请求头| S[业务服务端 / Edge]
    S -->|verifyRiskHeaders| V[XXF Server]
    V -->|valid + verdict + 证据| S
    D[演示 Lab / 红队脚本 / FPR harness] --> C
    D --> V
```

- **包含**: 浏览器采集、行为追踪、滑块分析、风险评分、令牌编码/解码、服务端验证、全局 facade、Lab 演示、构建产物与验证脚本。
- **不包含** [observed]: 用户账号系统、业务后端 API、数据库、发 key 端点、限流网关、告警/风控运营后台。`issueSessionKey` 只提供可被业务后端调用的函数。
- **信任边界** [observed]: 页面内 `secretKey` 可被提取（T3 对手可伪造签名内容）；无状态验证提供完整性/绑定/防重放/轮换/运营观测，而不是客户端密钥不可提取。

## 3. 功能需求

### FR-1 设备指纹采集（11 路 Collector） [observed]

系统须通过 `ALL_COLLECTOR_IDS` 注册并执行 11 个独立采集器：

| ID | 采集内容 | 失败隔离 |
|---|---|---|
| `navigator` | UA、platform、Client Hints、语言、硬件并发、触摸点等 | `runCollector` 捕获异常/超时，返回 `status` + `error` |
| `screen` | 物理/可用尺寸、DPR、coarse pointer / hover 能力 | 同上 |
| `canvas` | Canvas 绘制指纹（生产可省略 dataUrl） | 同上 |
| `webgl` | WebGL vendor/renderer、软件渲染检测、噪声检测 | 同上 |
| `fonts` | 系统字体探测（零 DOM 探针） | 同上 |
| `plugins` | 插件数量/列表（headless 外周设备信号） | 同上 |
| `mediaCodecs` | 媒体编解码能力 | 同上 |
| `webrtc` | ICE/SDP 或能力信号（可配 `nonBlockingCollectors`） | 同上 |
| `mediaDevices` | 媒体设备枚举（无权限时降级） | 同上 |
| `automation` | webdriver / headless / globals / CDP 探针 / toString 篡改 / 原型钩子 / 引擎-UA 矛盾 / iframe 探针 | 同上 |
| `audio` | AudioContext / OfflineAudioContext 实时采集，支持手势恢复与释放 | 独立 controller，支持 `resumeAudio` / `releaseAudio` |

- Collector 结果必须包含 `{ id, status, hash, value, durationMs, error? }`；`status` 为 `pending|ok|waiting-gesture|unsupported|timeout|error`。
- `ok && value !== null` 时生成 16-hex `hash64`；否则 hash 为空。
- `consent: false` 时所有 collector 与行为追踪不得采集，标记为 `unsupported`（`Consent required`）。
- `disabledCollectors` 标为 `unsupported`（`Disabled by configuration`）。
- `nonBlockingCollectors` 不阻塞 `ready()`，但结果仍可异步进入快照。
- `STABLE_UID_COLLECTORS = navigator, screen, canvas, webgl, fonts, mediaCodecs, audio` 用于生成稳定的设备 UID。

### FR-2 行为信号追踪 [observed]

- 监听 DOM 事件并汇总 `BehaviorSummary`：pointer move/down/up、click、keydown/keyup、scroll、input、visibility、touch/pen。
- 必须提供统计：事件总量、trusted ratio、pointer 移动次数、raw pointer move、零位移比例、teleport 次数、click approach 次数、center click 比例、点击按压时长、hover dwell、键盘间隔 CV、键按住时长、合成输入次数、程序化滚动次数、ring stuffing 次数、方向熵等。
- 必须对真实人类交互做豁免：touch/pen 不触发鼠标悬停/运动语义；粘贴/自动填充输入不计合成输入；窗口失焦/touch 不产生伪点击；最近触摸后的鼠标事件不按无 approach 计。
- 必须防御灌料/熵稀释：trusted 门控 approach ring 与 `lastRaw`（`tracker.ts`），方向熵取尾窗（`ENTROPY_WINDOW=16`），`bh.ring_stuffing` 基于 400ms 密度/100ms settle/0.35 dtCv 三条件检测。
- `stop()` 后计数冻结；`reset()` 重置会话；SDK `destroy()` 后旧 slider session 不得继续写入 engine（epoch 守卫）。

### FR-3 滑块轨迹分析 [observed]

- 须提供 `analyzeSliderTrajectory`、`reconstructSliderFromCompactTrail`、`createSliderSession`。
- 输入点列 `{x,y,t,mx?,my?}` 与目标距离；输出 `SliderReport`，包括：
  - 几何/运动学：`distanceX`、`durationMs`、`linearity`、`overshootPx`、`yDeviationStd`、`xSpeedCv`、`ySignFlipRatio`、`accelerationJitter`、`zeroMovementRatio`。
  - 判定：`humanScore (0..100)`、`completed`、`anomalies[]`、`compactTrail`（≤32 点差分）。
  - 环境证据：`approachedBeforeDrag`、`approachRing`（鼠标；touch 为 null）、`zeroMvFlags`、`isTouch`。
- 必须能裁剪连续首尾静止点，防止用静止样本稀释速度/延长时长。
- `sl.uniform_dt` 仅在鼠标轨迹生效；touch 轨迹因合成器节拍可近似均匀，必须门控跳过。
- 服务端必须可从 `compactTrail` 重建并复算，校验 `distanceX`、`completed` 与 `humanScore` 无膨胀。

### FR-4 风险评分与策略 [observed]

- `evaluateRisk` 根据 `automation` / 跨 collector / 行为 / 滑块信号生成 `RiskVerdict`：
  - `label`: `HUMAN | SUSPICIOUS | BOT_OR_AI`
  - `botScore`: 0..100（截断）
  - `codes[]` 与 `reasons[]` 一一对应
  - 默认阈值：`suspiciousThreshold=25`、`botThreshold=50`
- 原因码分组：`auto.*`（环境自动化）、`xcol.*`（跨 collector/HTTP/UID 矛盾）、`bh.*`（行为）、`sl.*`（滑块）。
- `RiskPolicy` 支持自定义权重、禁用原因码、调整阈值；禁用某 code 不得提高分数。
- `automationMask` 13 位 bitmask 到 `auto.*` code 必须一一对应，服务端即使客户端策略省略 `auto.*` 也须用 `ua.am` 对账。
- `evaluateRiskFromCodes` 支持从已解码令牌 code 复算（用于服务端验证）。

### FR-5 令牌签发 [observed]

SDK 客户端须产出三类令牌与请求头：

| 令牌 | 前缀 | 用途 | 关键载荷 |
|---|---|---|---|
| XXF（UA） | `XXF1!` | 环境/风险/指纹主令牌 | `v, app, sc, ts, nc, kid?, ch?, bd?, env?, uid, au, am, bs, vl, br, bc?, fp, st, bh, sl` |
| BH | `BH1!` | 行为/滑块摘要令牌 | `v, ts, nc, sc, kid?, ch?, bd?, vd, bh, sl` |
| UID | `UID1.` | 稳定设备 UID | `v, uid, fpCount, persistedUid?, kid?` |

- 编码格式：`[前缀] + base64url(packet)`；packet = `version(1) + kind(1) + salt(4) + ciphertext + HMAC-SHA256(16) + CRC32(4)`。
- 加密：纯 TS SHA-256-CTR 流密码（key + `0x00` + salt 进入 key derivation）；认证：128-bit 截断 HMAC-SHA256（Encrypt-then-MAC）；完整性：CRC32。
- UID 令牌必须确定性（`stableStringify` + 基于 payload 的 FNV-1a salt），同 UID 记录产出相同令牌；XXF/BH 使用随机 4B salt 与 128-bit CSPRNG nonce。
- 令牌长度受 `maxTokenBytes` 限制（默认 16,384 B）；超限须在解码前 fail-closed。
- 支持 `compactTokenReasons`：生产模式默认压缩 `codes` 而非长 `reasons`。
- `context` 支持 `challenge` (`ch`) 与 `bind` (`bd`) 绑定。

### FR-6 服务端验证 [observed]

`verifyRiskHeaders(headers, secretKey, options)` 必须：

1. 读取 `xxf-ua`（或兼容别名 `xxf-token`）、`xxf-bh`、`xxf-uid`、`xxf-kid`；重复且冲突的头必须拒绝。
2. 若有 `xxf-ua` 与 `xxf-token` 同时存在，值必须一致（防 header smuggling）。
3. 支持 `string | string[] | Record<kid, key>` 多密钥轮换，keyId 必须与 payload `kid` 一致。
4. 支持 `deriveSession`：从 `xxf-kid` 解析 `appKey.windowStart.nc`，校验窗口 + 偏差，重派生 session key。
5. 校验令牌类型、scene、appKey、challenge、bind、`maxAgeMs` 时间窗（默认 skew 5s）。
6. 校验 nonce 重放（`seenNonces` 或 sync `consumeNonce`；异步用 `decodeTokenAsync`），缺失或非布尔返回 fail-closed。
7. 校验 UID 头与 UA 头 UID 一致、`persistedUid` 漂移并产生 `xcol.uid_drifted`。
8. 校验 BH 与 UA 的 timestamp drift、scene 一致；按需重算 slider trail；校验跨头 UID/scene/ts。
9. 校验 HTTP User-Agent / `Sec-CH-UA-Platform` / `Sec-CH-UA-Mobile` 与 JS `env` 声明一致性；不一致产生 `xcol.http_ua_mismatch`。
10. `requiredCollectors` 缺失/非 `ok` 产生 `xcol.core_collector_missing`。
11. 重新评估最终 verdict，合并 `ua.am` 自动化位、服务端附加码、BH 行为摘要与取 min 的 slider 分数。
12. 返回 `{ valid, error?, uid, persistedUid, uidDrifted, scene, appKey, keyId, verdict, httpConsistency, serverSliderReport, tokens }`。

### FR-7 SDK 生命周期与集成 API [observed]

- `createRiskSDK(options)` → `RiskSDK`：
  - `init()` 幂等；启动 collector、behavior tracker、global facade（可配置）。
  - `ready(timeoutMs?)` 等待阻塞 collector（默认异步超时 1500ms + 500ms 缓冲），超时也返回当前快照。
  - `getSnapshot()`、`subscribe(fn)` 返回取消订阅函数。
  - 令牌/请求头：`getXxfToken`、`getUidToken`、`getRiskHeaders`、`getCompactHeaders`、`attachHeaders`。
  - 行为/滑块：`createSliderSession`、`getLastSliderReport`、`resetBehavior`、`clearSliderReport`。
  - 音频：`resumeAudio`、`releaseAudio`。
  - 生命周期：`destroy()` 停止 tracker、卸载 facade、释放音频、清空监听器并递增 epoch。
- 选项：`appKey`、`secretKey`、`keyId`、`profile`、`allowDefaultSecret`、`consent`、`disabledCollectors`、`nonBlockingCollectors`、`enableCdpConsoleProbe`、`enableIframeProbe`、`retainDebugArtifacts`、`exposeSnapshotOnFacade`、`policy`、`compactTokenReasons`、`sliderFreshnessMs`、`autoMountFacade`、`mountGlobalShortcuts`、`persistUid`、`asyncTimeoutMs`、`audio`、`webrtc`。
- `profile: 'production'` 必须拒绝默认密钥，除非显式 `allowDefaultSecret: true`；生产默认：不暴露 facade snapshot、不保留 debug artifacts、关闭 CDP probe、关闭 audio keepStreamAlive、压缩 reasons、不持久化 UID 除非 consent。
- `persistUid` 写入 `localStorage['__xxf_uid_v1']`；必须 consent 且稳定 collector 状态齐全后才写入。
- 全局 facade 暴露 `window.__xxfModule`（版本、令牌、headers、行为/音频/生命周期）与可选 `getXxfToken` / `getUidToken`；卸载时只删除自己拥有的引用。

### FR-8 指纹相似度 [observed]

- `compareFingerprints(fpA, fpB, weights?)` 按 collector hash 比较：
  - 默认权重：webgl/audio 2.0、canvas 1.8、fonts 1.5、navigator 1.2、其余 0.4–1.0。
  - 返回 `similarity (0..1)`、`comparableCount`、`matched/changed/missing`、`sameDeviceLikelihood` (`high|medium|low`)。
  - 空/非字符串 hash 计 missing；相似度对称、自反、有界。

### FR-9 构建与分发产物 [observed]

必须产出并可通过 `package.json` 访问：

| 产物 | 入口 | 说明 |
|---|---|---|
| `dist/sdk/xxf.es.js` / `.cjs` / `.iife.js` + d.ts | `xxf-risk-sdk` | 全量 SDK（index 导出） |
| `dist/sdk/xxf-client.es.js` / `.cjs` + 类型 | `xxf-risk-sdk/client` | 客户端，不包含 decoder |
| `dist/sdk/xxf-server.es.js` / `.cjs` + 类型 | `xxf-risk-sdk/server` | 服务端/边缘，无 DOM 依赖 |
| `dist/obfuscated/xxf.min.js` | `xxf-risk-sdk/obfuscated` | IIFE 单文件，支持构建期注入 secret/appKey/keyId，默认 RC4 快档，`--profile=hardened` |
| `dist/demo` | `npm run dev` / build:demo | 互动 Lab 页面 |
| `dist/redteam-report.json` | `npm run redteam:browsers` | 红队报告 |

- `dependencies` 必须为空（零运行时依赖），`engines.node >= 20`。
- 构建由 `scripts/build.mjs`（esbuild）驱动，默认支持缓存/daemon；`build:all -- --clean` 重建全部。

### FR-10 演示 Lab 与研发工具 [observed]

- Lab 展示：实时 verdict bar、音频采集状态与手势恢复、滑块实验（真人拖拽 + 机器人/噪声模拟 + 轨迹图 + 指标）、令牌面板（生成/解码/服务端验证）、11 路 collector 网格；中英文切换。
- 工具脚本：`bench-detection.mjs`、`bench-build.mjs`、`e2e-browser.mjs`、`redteam-browser.mjs`、`verify-obfuscated.mjs`、`real-device-fpr.mjs`（仅真机手动，不进 CI）。
- CI 须跑：typecheck、build:all、verify:obfuscated、test、pack --dry-run；bench、跨浏览器 E2E、红队为后续 job。

## 4. 状态模型

### 4.1 SDK 生命周期 [observed]

```mermaid
stateDiagram-v2
    [*] --> Created: createRiskSDK()
    Created --> Initialized: init()
    Initialized --> Ready: ready() resolves / timeout
    Ready --> Ready: subscribe / tokens / resetBehavior
    Ready --> Destroyed: destroy()
    Initialized --> Destroyed: destroy()
    Destroyed --> [*]
```

- `init()` 重复调用不应重复注册 collector/监听器。
- `destroy()` 后旧异步完成回调必须被 epoch 丢弃；旧 slider session 不可再修改状态。

### 4.2 Collector 状态 [observed]

`pending → ok | unsupported | timeout | error | waiting-gesture`。`ready()` 只等待非 `nonBlockingCollectors` 的 collector；超时统一转 `timeout`。

### 4.3 SliderSession [observed]

`start(x,y,t?,pointerType?) → move(...) → end(x,y,t?)`：结束产出 `SliderReport` 并触发 engine 的 `lastSlider` 更新（受 freshness 与 epoch 守卫）。`approachRing` 与 `isTouch` 由 engine/tracker 注入。

## 5. 非功能与安全需求

- **零运行时依赖** [observed]：`package.json` 的 `dependencies` 为空；crypto/base64/hash/collectors 全部纯 TS/JS。
- **故障隔离** [observed]：任一 collector 抛出、超时或返回不支持，不得拒绝整个 SDK；`runCollector` 永不 reject。
- **fail-closed 验证** [observed]：缺失/非法 token 字段、重复冲突头、错误 keyId、缺失 nonce、异步 nonce 传给同步 API、超长 token 等均 `valid:false`。
- **防重放** [observed]：nonce 校验必须由调用方提供存储；`seenNonces` 仅适合短生命周期，文档要求生产用 TTL 后端（Redis SET NX PX）。
- **隐私** [observed]：默认 `consent=true`；设为 false 时全量 collector/行为采集跳过；支持禁用单个 collector、释放音频与销毁。
- **性能/体积** [observed]：README 记录 `./client` 约 21.7 KiB gzip、`./server` 13.2 KiB、IIFE 约 26.7 KiB、混淆约 26.9 KiB gzip；默认快档。
- **兼容性** [observed]：browser SDK 在 Chromium/Firefox/WebKit 与移动 touch 上做 E2E；server 需 Node 20+、边缘运行时、无 DOM。
- **可观测/可配置** [observed]：所有风险权重/阈值/禁用码可通过 `RiskPolicy` 调整；`sliderFreshnessMs` 控制最后滑块报告过期。
- **正式不变量** [observed]：`docs/formal-invariants.md` 记录 41 条不变量，测试覆盖 `tests/invariants.test.ts`、`risk-policy.test.ts`、`verify-headers.test.ts`。

## 6. 既有验证与验收证据

> 以下为仓库文档/配置声明，本次逆向未执行命令。

- `[observed from README/CI]` `npm test` 声明 17 files / 178 passing；`npm run bench:detection` 声明 0% FPR / 100% TPR 对抗矩阵；`npm run redteam:browsers` 声明 14/14 gate；`npm run e2e:browsers` 声明 24 checks × 3 engines。
- `[observed from THREAT-MODEL]` v1.11.0 真机触控 FPR 实证：42 reps 中 10 FP（D 族 `bh.zero_key_hold` 10/10），已有三角化；修复已落地工作树（touch/IME 模态豁免 key-hold 采样，本地门禁通过），真机 D 族复测待执行。
- `[observed]` `prepublishOnly` 串联 typecheck → build:all --clean → verify:obfuscated → test → bench:detection。
- `[inferred]` 对既有代码的修改需同时跑相关测试与红队/不变量测试；涉及构建/版本/文档的行为变更需同步 `README.md` / `README.zh-CN.md` / `THREAT-MODEL.md` / `package.json`。

## 7. 缺口与待确认事项

1. **`[gap]` 版本字符串不一致**: `src/sdk/types.ts` 的 `SDK_VERSION = '1.2.0-xxf'`，而 `package.json` 为 `1.11.0`。需确认 `SDK_VERSION` 是遗留常量、独立格式版本，还是应随 package version 更新。
2. **`[gap]` 发 key 端点/服务端集成边界**: 仓库提供 `issueSessionKey` 与 `deriveSession`，但未定义业务后端如何发放/缓存 session key、HTTP 状态码/重试契约、限流策略。需在安装蓝图中作为外部集成约定明确。
3. **`[gap]` 数据库/持久化**: SDK 本身无服务端数据库；消费方需自行提供 nonce TTL 存储（Redis/DB）与 UID/风控事件存储。当前无 schema 或运维 runbook。
4. **`[gap]` 真机 D 族 `bh.zero_key_hold` 修复验证**: touch/IME 模态豁免已实现并提交（`BehaviorTracker.isSoftKeyboardInput`），单元/bench/redteam 门禁通过，但尚未在真机重跑 D 族 10 次；设备证据缺失前不把该修复视为已验收完成。
5. **`[gap]` 业务 SLA/容量/部署拓扑**: 仓库只有 npm 包与静态资源产物，没有实际线上部署清单（域名、CDN、边缘路由、密钥管理平台）。部署架构为推断的接入模式，而非仓库内配置。
6. **`[gap]` 前端设计规范**: Lab 已存在实际界面与样式（`src/demo/style.css`、`i18n.ts`），但没有独立设计文档/品牌规范；当前 CONTEXT 中的前端方向是从既有 Lab 反推。
7. **`[inferred]` `automation` 采集器与 `enableIframeProbe`**: iframe 探针默认关闭，属高安全 opt-in；生产是否应开启、哪些场景适合开启，需要业务决策。
8. **`[inferred]` 隐私合规**: 仓库声明默认 consent、可禁用采集，但未提供各地区合规（GDPR/CCPA/未成年人等）的数据保留/披露模板；使用方需自行补充。
9. **`[gap]` FDE 里程碑断点**: 仓库此前没有 `CONTEXT.md` / `REQUIREMENTS.md` / `.agents/progress.json` / job state；本次逆向生成的蓝图应作为后续 `fde-orchestrator` 的基线，需用户确认后再进入开发编排。

## 8. 需求到实现的追溯（精选）

| 需求 | 主要实现位置 |
|---|---|
| FR-1 设备采集 | `src/sdk/collectors/*.ts`、`src/sdk/core/collector.ts`、`src/sdk/core/engine.ts` |
| FR-2 行为追踪 | `src/sdk/behavior/tracker.ts`、`src/sdk/core/engine.ts` |
| FR-3 滑块 | `src/sdk/behavior/slider.ts`、`src/sdk/crypto/decoder.ts`（服务端复算） |
| FR-4 风险评分 | `src/sdk/core/risk.ts`、`src/sdk/types.ts` |
| FR-5 令牌签发 | `src/sdk/crypto/codec.ts`、`src/sdk/crypto/hash.ts`、`src/sdk/core/engine.ts` |
| FR-6 服务端验证 | `src/sdk/crypto/decoder.ts`、`src/sdk/core/fingerprint.ts` |
| FR-7 SDK 生命周期/API | `src/sdk/core/engine.ts`、`src/sdk/core/facade.ts`、`src/sdk/types.ts` |
| FR-8 指纹相似度 | `src/sdk/core/fingerprint.ts` |
| FR-9 构建/分发 | `package.json`、`scripts/build.mjs`、`scripts/build-obfuscated.mjs`、`vite.*.config.ts`、`.github/workflows/ci.yml` |
| FR-10 Lab/工具 | `src/demo/**`、`scripts/bench-*.mjs`、`scripts/e2e-browser.mjs`、`scripts/redteam-browser.mjs`、`scripts/real-device-fpr.mjs` |
