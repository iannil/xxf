# 小旋风 XXF

[English](./README.md) | 简体中文

**零依赖的浏览器指纹与反 AI Agent 风控 SDK。**

[![CI](https://github.com/iannil/xxf/actions/workflows/ci.yml/badge.svg)](https://github.com/iannil/xxf/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/iannil/xxf?style=flat-square)](https://github.com/iannil/xxf/stargazers)
[![Version: v1.11.0](https://img.shields.io/badge/version-v1.11.0-3178c6?style=flat-square)](./package.json)
[![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)](./package.json)
[![Client Gzip: 21.7 KiB](https://img.shields.io/badge/client%20gzip-21.7%20KiB-0284c7?style=flat-square)](#实测基准与验证门禁)
[![Server Gzip: 13.2 KiB](https://img.shields.io/badge/server%20gzip-13.2%20KiB-0284c7?style=flat-square)](#实测基准与验证门禁)
[![Tests: 183 Passing](https://img.shields.io/badge/tests-183%20passing-22c55e?style=flat-square)](#实测基准与验证门禁)

![小旋风 XXF v1.1 风控实验室识别加噪滑块脚本并完成联合验签](./assets/demo-preview-zh.png)

传统反爬脚本只查 `navigator.webdriver`，面对跑在真实 Chromium WebView 中的隐身 AI 浏览器代理几乎失效。**小旋风（XXF）** 将 11 项故障隔离的设备探针、跨探针一致性校验与键鼠/滑块运动学融合为带认证签名的 `XXF1!` / `BH1!` / `UID1.` 请求头，并配套同构服务端联合验签——**全链路零第三方运行时依赖**，适合希望自主掌控登录、下单与接口风控的研发团队。检测引擎在 CI 中持续接受真实 Playwright/CDP 自动化的红队验证——覆盖裸自动化、stealth 补丁与人类化贝塞尔轨迹 agent——让 `100% TPR` 对真实攻击工具成立，而不仅对合成重放。

---

## 快速开始

**环境要求：** Node.js `>= 20` 与 `npm`。

### 1. 30 秒跑起交互式风控实验室

```bash
git clone https://github.com/iannil/xxf.git
cd xxf
npm install
npm run dev
# → 打开 http://localhost:5173（实时查看 11 项探针、加噪滑块对抗与联合验签）
```

### 2. 在浏览器与 Node.js / Edge 中集成（独立 `./client` 与 `./server` 子路径）

```ts
// 浏览器端（零解码器物理隔离，21.7 KiB gzip）
import { createRiskSDK } from 'xxf-risk-sdk/client';

const sdk = createRiskSDK({
  appKey: 'my-web-app',
  profile: 'production',          // 自动启用 OfflineAudioContext、生产大对象瘦身、隐藏全局评分预言机
  secretKey: import.meta.env.VITE_XXF_TOKEN_KEY,
  keyId: 'k2026',
  nonBlockingCollectors: ['webrtc'], // 慢探针不阻塞 ready()
  consent: true
}).init();

// 一键注入精简风控头（xxf-ua / xxf-bh / xxf-uid），可选绑定服务端 Challenge 与接口路径
await fetch('/api/checkout', sdk.attachHeaders(
  { method: 'POST', body: JSON.stringify(order) },
  'checkout',
  { challenge: serverNonce, bind: 'POST:/api/checkout' }
));

// 服务端 / Edge（Node >= 20 / Cloudflare Workers / Vercel Edge / Bun / Deno，13.2 KiB gzip）
import { verifyRiskHeaders, compareFingerprints } from 'xxf-risk-sdk/server';

const res = await verifyRiskHeaders(
  req.headers, // 自动做 HTTP User-Agent / Sec-CH-UA-* 与 JS 环境跨层一致性校验
  { k2026: process.env.XXF_KEY_CURRENT!, k2025: process.env.XXF_KEY_PREVIOUS! },
  {
    expectedAppKey: 'my-web-app', expectedScene: 'checkout', expectedChallenge: serverNonce,
    expectedBind: 'POST:/api/checkout', requireUid: true, requireBehavior: true, maxAgeMs: 60_000,
    requiredCollectors: ['automation', 'webgl'],
    consumeNonce: async (nc, ttlMs) => Boolean(await redis.set(`xxf:nc:${nc}`, '1', 'PX', ttlMs ?? 60_000, 'NX'))
  }
);
// → { valid: true, uid, persistedUid, uidDrifted, keyId: 'k2026', httpConsistency, verdict, serverSliderReport }

// 无状态设备指纹相似度比对（抗外接屏/缩放单探针漂移）
const drift = compareFingerprints(prevFp, res.tokens.ua!.payload!.fp);
// → { similarity: 0.92, matched: [...], changed: ['screen'], sameDeviceLikelihood: 'high' }
```

> **P0 必选(生产):** 集成必须 `profile: 'production'` + 自定义 `secretKey` + 服务端 `verifyRiskHeaders` 校验。默认密钥是公开导出的——不配置时 token 可被任何持有页面 bundle 的人伪造(lab 档会打 console.warn,prod 档直接拒绝初始化)。更高阶:会话派生密钥,主密钥离开 bundle,见[会话派生密钥(生产部署)](#会话派生密钥生产部署)。

### 3. 单文件 `<script>` 直出（支持构建期密钥注入与严格 CSP）

```bash
# 构建期注入 secretKey / appKey / keyId 进入 RC4 字符串表（追加 --profile=hardened 开启控制流平坦化）
node scripts/build-obfuscated.mjs --clean --secret-key="$XXF_KEY" --app-key="my-web-app" --key-id="k2026"
npm run verify:obfuscated
```

```html
<script src="./dist/obfuscated/xxf.min.js"></script>
<script>
  const headers = window.__xxfModule.getCompactHeaders('checkout', { challenge: 'srv-nonce' });
</script>
```

跑通后觉得有帮助？⭐ [点亮 `iannil/xxf` Star](https://github.com/iannil/xxf) —— 2 秒钟就能帮更多工程师发现这个项目。

---

## 核心特性

- **不仅抓 Selenium，更抓隐身 AI 与 OS 级代理** — 检出 `webdriver` 自有属性与原型链 getter/API Hook、V8/Gecko 引擎与 UA 矛盾、CDP `Runtime.enable`、GPU↔OS / UA↔Client-Hints / 双向 OS↔字体 / 无外设组合矛盾、OS 级单跳瞬移、`<=5ms` 机械短按、零悬停瞬点、无滚轮程序化滚动、CDP `insertText` / 非受信任 `Event('input')` 填表，以及匀速 X + 高频反转 Y 白噪声滑块。
- **不误杀移动端、Safari 与桌面阅读停顿真人** — 豁免触控/手写笔、软键盘（IME）按键保持、桌面端「悬停按钮阅读停顿后点击」、MacBook Safari 触控板轻点、Safari/Firefox 1ms 粗时钟、密码管理器自动填充以及多屏窗口失焦。
- **设备 UID 抗漂移 + 无状态指纹相似度比对** — `screen` / `navigator` / `canvas` / `webgl` / `audio` 稳定硬件核与深色模式、横竖屏、浏览器 DPR 缩放、Dock 调整、浏览器小版本升级及随机噪点（Farbling）解耦，并提供无状态 `compareFingerprints` 识别外接屏等局部变动。
- **生产零音频占流、大对象瘦身与评分预言机隐藏** — 生产模式采用 `OfflineAudioContext` + `DynamicsCompressorNode`、零 DOM 侵入 Canvas 字体测宽、省略大体积 `dataUrl`/`waveformPreview`、支持 `nonBlockingCollectors` 加速 `ready()`，并默认隐藏 `window.__xxfModule.getSnapshot` 防止代理读取实时评分调参。另支持 `enableCdpConsoleProbe: true` 在高安全场景（支付确认页等无调试预期的页面）显式开启 CDP Runtime.enable 侧信道探针（45 分 `auto.cdp_runtime`）；默认生产关闭——开 DevTools 的真人开发者会误中该信号。
- **服务端 Fail-Closed 联合验签与 HTTP↔JS 跨层校验** — 纯 TS SHA-256-CTR + 128-bit HMAC-SHA256 + CRC32，内置 16 KB `maxTokenBytes` 防 CPU DoS、`{ k2, k1 }` 密钥轮换、HTTP 头与 JS 环境跨层比对、`ua.am` 独立还原、`persistedUid` 漂移检测、Redis 防重放与滑块轨迹复算。
- **零运行时依赖，支持 `./client` 与 `./server` 边缘部署** — `package.json` 零 runtime `dependencies`，`xxf-risk-sdk/client`（`21.7 KiB` gzip）物理隔离解码器，`xxf-risk-sdk/server`（`13.2 KiB` gzip）零 DOM 依赖原生运行于 Node 20+、Cloudflare Workers、Vercel Edge、Bun 与 Deno。

---

## 架构概览

```mermaid
flowchart LR
    P["11 项故障隔离探针<br/>(稳定 UID 核 + 噪点自检)"] --> R["同构 RiskPolicy 引擎<br/>(跨探针一致性 + 运动学)"]
    B["行为与滑块采集<br/>(触控与自动填充豁免)"] --> R
    R --> E["RiskEngine<br/>(attachHeaders / SPA API)"]
    E --> K["SHA-256-CTR + HMAC-SHA256<br/>(XXF1! / BH1! / UID1.)"]
    K --> F["浏览器请求头与<br/>window.__xxfModule"]
    K --> S["服务端 verifyRiskHeaders<br/>(密钥轮换 + 轨迹复算)"]
```

- 协议与采集器规范：[docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md](./docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md)
- 形式化不变量证明矩阵（41 项不变量）：[docs/formal-invariants.md](./docs/formal-invariants.md)

---

## 集成方式

| 方式 | 入口 / 产物 | 适用场景 |
|---|---|---|
| **交互式实验室** | `npm run dev`（`http://localhost:5173`） | 实时调试波形、加噪滑块对抗、原因码与在线 `verifyRiskHeaders` |
| **浏览器独立包** | `import { createRiskSDK } from 'xxf-risk-sdk/client'`（`21.7 KiB` gzip） | 现代前端工程（物理剥离解码器，零验证逻辑泄漏） |
| **服务端 / Edge 独立包** | `import { verifyRiskHeaders, compareFingerprints } from 'xxf-risk-sdk/server'`（`13.2 KiB` gzip） | Node 20+、Cloudflare Workers、Vercel Edge、Bun、Deno（零 DOM 依赖） |
| **多语言后端 SDK / Sidecar** | [`sdks/go`](./sdks/go) · [`sdks/python`](./sdks/python) · [`sdks/php`](./sdks/php) · [`sidecar/`](./sidecar/) | Go / Python / PHP 原生零依赖验签，或任意语言通过零依赖 HTTP Sidecar 接入（共享 [`vectors.json`](./tests/conformance/vectors.json) 一致性向量，见 [`sdks/README.md`](./sdks/README.md) 与 [`docs/protocol.md`](./docs/protocol.md)） |
| **单文件 `<script>`** | `dist/obfuscated/xxf.min.js`（`~26.9 KiB` gzip） | 免构建 CDN 直插（构建期密钥注入、解码器剥离、隐藏评分预言机、严格 CSP） |

> **混淆档位：** 单文件产物默认为 RC4 快档（~2ms 构建）；高摩擦部署可在构建期追加 `--profile=hardened` 开启控制流平坦化（实测代价见 [THREAT-MODEL ADR](./THREAT-MODEL.md)）。

---

## 实测基准与验证门禁

以下数据自测于 **2026-12-20**（Node 24 / Apple Silicon 及 GitHub Actions `ubuntu-latest` CI）：

| 指标 | 实测结果 | 复现命令 |
|---|---|---|
| **全量冷构建耗时**（`sdk` + `client/server` + `demo` + `obfuscated`） | `~38 ms` | `npm run build:all -- --clean` |
| **产物体积（gzip）** | `./client` `21.7 KiB` · `./server` `13.2 KiB` · 全量 IIFE `~26.7 KiB` · 混淆包 `~26.9 KiB` | `npm run build:all` |
| **单测 / PBT / 500 组滑块 Fuzz / 不变量** | `17` 文件 / `183` 用例全通过（Node 20 / 22 / 24） | `npm test` |
| **红蓝对抗 TPR / FPR 矩阵（含真实 DOM 事件流回放）** | `0.0% FPR`（`0/11` 真人）· `100.0% TPR`（`15/15` 攻击） | `npm run bench:detection` |
| **真实红队矩阵（实时 Playwright/CDP）** | `14/14` 门禁 — 11 个攻击场景全部实时闭合 · v1.7.0 闭合 ring-stuffing-dom / entropy-dilution，v1.8.0 以按压形状检测闭合 ring-stuffing-cdp，见 [THREAT-MODEL.md](THREAT-MODEL.md) · 2 个人类化对照组（鼠标 + 触屏）`0` 行为码 · 1 个洪泛对照（FPR 哨兵）`0` 行为码 | `npm run redteam:browsers` |
| **跨内核真机 E2E**（CI 桌面 + 移动端触控） | Chromium / Firefox / WebKit 均 `24` 项校验（触控误罚 `0`） | `npm run e2e:browsers` |

详见 [THREAT-MODEL.md](THREAT-MODEL.md):对手分级(T0-T3)、证据/声明矩阵、mouse/touch 语义表与 2026-12-20 生产就绪审计。

---

## Claude Code / AI Agent 集成

在 `CLAUDE.md` 或代理指令中直接引用本 README：

```markdown
@README.md
```

一键运行全量本地验证门禁：

```bash
npm run prepublishOnly
```

用浏览器代理做实时人机攻防实测：

1. 启动本地实验室：`npm run dev -- --port 5179`。
2. 让浏览器代理访问 `http://127.0.0.1:5179/`，执行点击与 `#slider-thumb` 滑块拖动。
3. 读取 `#verdict-bar-slot` 的 `verdict.label`、`botScore`、`codes`，并点击 `#btn-verify-bundle` 核验 `serverSliderReport`。

---

## 安全边界与上线指南

### 会话派生密钥(生产部署)

主密钥 `serverSecret` 只留在服务端;客户端持有按时间窗派生的会话密钥,轮换主密钥不影响存量页面,服务端零密钥存储:

1. 应用后端提供发 key 端点:请求 `{ appKey, nc }` → 服务端调 `issueSessionKey({ serverSecret, appKey, nc })` → 返回 `{ sessionKey, kid, expiresAt }`;
2. 客户端 `createRiskSDK({ secretKey: sessionKey, keyId: kid, profile: 'production' })` —— engine 组头自动附带 `xxf-kid` 头(**手拼头的应用需自行附带该头**);
3. 服务端 `verifyRiskHeaders(headers, {}, { deriveSession: { serverSecret } })` —— 从 kid 重导并校验三 token,窗过期(`windowMs` 缺省 30 分钟,容差 `skewMs` 缺省 5 分钟)整体拒收; 多应用共享同一 serverSecret 时,务必同时传 expectedAppKey,防止跨应用 token 在窗内重放。
4. `nc` 用 `crypto.getRandomValues(new Uint8Array(16))` 转 hex 生成;同一窗口不同 `nc` 得到不同密钥(按 kid 限流/观测的粒度);
5. 收到「Session key window out of range」→ 应用重新请求发 key 换新会话密钥。
6. 不走 header 信封的独立 decodeToken 调用方:用 parseSessionKid(kid) 取出窗起点自行比较活动性(窗界 [windowStart − skewMs, windowStart + windowMs + skewMs]),再用 deriveSessionKey(serverSecret, kid) 重导后作为 secretKey 传入。

诚实边界:发 key 端点公开,攻击者同样能取 key 铸 token——客户端铸造能力不被本机制消灭;收益在运营面(轮换 / 按 kid 限流 / 观测 / 按窗失效)。

另注:请求携带两个互相冲突的 `xxf-kid` 头值时,即使未配置 `deriveSession` 也会以重复头错误拒收(重复检查是无条件的)。

- **浏览器侧信任边界：** 任何进入前端 JS 的静态 `secretKey`（即使经构建期注入和 RC4 混淆）均可被逆向提取。客户端签名 + 服务端 `verifyRiskHeaders` 提供传输完整性、密钥轮换、Challenge/场景绑定与防重放能力，但无法替代业务侧风控联防。
- **npm 发布面：** `files` 排除 `dist/sdk/**/*.map` —— 发布 tarball 不携带 sourcemap（本地构建仍生成用于调试）；plain JS 本体仍可读。
- **必须使用带 TTL 的防重放存储：** 长驻服务端切勿使用无界内存 `seenNonces: new Set()`，请接入 Redis `SET NX PX` 等带过期的外部存储。
- **灰度观察先行：** 上线初期建议先以 shadow mode 记录 `verdict.codes` 与 `botScore`，结合 IP / 会话 / 频控通过 `RiskPolicy` 校准权重，通过 `{ k2, k1 }` 平滑轮换密钥，并在 SPA 切路由/切账号时调用 `sdk.resetBehavior()`。
- **隐私与资源回收：** 按隐私政策披露采集行为，合理使用 `consent: false` 与 `disabledCollectors`，不再需要音频采集时调用 `sdk.releaseAudio()` 或 `sdk.destroy()`。

---

## 参与贡献

欢迎提交 PR。请保持 `package.json` 零第三方运行时依赖，并在提交前跑通 `npm run prepublishOnly` —— 本地配置与规范详见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 社区与支持

- **GitHub Issues** — Bug 反馈与可复现边缘场景：[iannil/xxf/issues](https://github.com/iannil/xxf/issues)
- **GitHub Discussions** — 接入咨询、`RiskPolicy` 调优与需求建议：[iannil/xxf/discussions](https://github.com/iannil/xxf/discussions)

## 开源协议

基于 [MIT License](./LICENSE) 开源。

## 版本记录

- **v1.11.0** — 真机触控 FPR 实证 + 软键盘误报修复:真人手指 × 物理设备（Redmi K60 Pro / Android 15 / Mi Browser）四类手势 42 次实测,预注册 FP 规则下 A/B/C 32/32 零行为码、D 族 10/10 命中 `bh.zero_key_hold`（软键盘系统性检测缺陷,10 项命中已三角化）。修复:`BehaviorTracker` 在受信任触控/手写笔指针模态或 coarse-primary 触屏设备上跳过 key-hold 采样（`keyHoldSamples=0`,谓词与权重不变;4 项回归测试）;真机 D 族复测待执行。另:`SDK_VERSION` 与 `package.json` 版本统一（+ 同步守护测试）、发布 tarball 排除 sourcemap,生产就绪审计记录于 [THREAT-MODEL.md](./THREAT-MODEL.md);v1.5.0 的 harness 局限闭环,新增 dev-only 真机测量 harness（不进 CI）。
- **v1.10.0** — 混淆档位决策：全量实测（门禁矩阵 + RE 探针）后维持 RC4 快档，数据见 THREAT-MODEL ADR；体积徽章重测回填。
- **v1.9.0** — 密钥管理加固:默认密钥显式警告(P0)+ 会话派生密钥(issueSessionKey + deriveSession,主密钥离开 bundle,服务端零密钥存储,按 kid 限流/观测/轮换)。
- **v1.8.0** — 灌料按压形状检测（bh.ring_stuffing）：最后一个钉住洞（ring-stuffing-cdp，trusted 通道灌料）闭合；灌料节奏本身成为检测信号。
- **v1.7.0** — tracker 信任门 + 熵尾窗：事件洪灌洗码两洞闭合（`ring-stuffing-dom` / `entropy-dilution`），`ring-stuffing-cdp` 保持钉住（详见 [THREAT-MODEL.md](./THREAT-MODEL.md)）。

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=iannil/xxf&type=Date)](https://star-history.com/#iannil/xxf&Date)
