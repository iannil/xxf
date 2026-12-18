# 小旋风 XXF

[English](./README.md) | 简体中文

**零依赖的浏览器指纹与反 AI Agent 风控 SDK。**

[![CI](https://github.com/iannil/xxf/actions/workflows/ci.yml/badge.svg)](https://github.com/iannil/xxf/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/iannil/xxf?style=flat-square)](https://github.com/iannil/xxf/stargazers)
[![Version: v1.1.0](https://img.shields.io/badge/version-v1.1.0-3178c6?style=flat-square)](./package.json)
[![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)](./package.json)
[![Browser Gzip: 18.8 kB](https://img.shields.io/badge/browser%20gzip-18.8%20kB-0284c7?style=flat-square)](#实测基准与验证门禁)
[![Tests: 120 Passing](https://img.shields.io/badge/tests-120%20passing-22c55e?style=flat-square)](#实测基准与验证门禁)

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

### 2. 在浏览器与 Node.js 中集成（TypeScript / ESM / CJS）

```ts
import { createRiskSDK, verifyRiskHeaders } from 'xxf-risk-sdk'; // 或 require('xxf-risk-sdk')

// 浏览器端：production 模式启用 OfflineAudioContext、紧凑原因码与显式 secretKey
const sdk = createRiskSDK({
  appKey: 'my-web-app',
  profile: 'production',
  secretKey: import.meta.env.VITE_XXF_TOKEN_KEY,
  keyId: 'k2026',
  consent: true
}).init();

// 一键注入精简风控头（xxf-ua / xxf-bh / xxf-uid），可选绑定服务端 Challenge 与接口路径
await fetch('/api/checkout', sdk.attachHeaders(
  { method: 'POST', body: JSON.stringify(order) },
  'checkout',
  { challenge: serverNonce, bind: 'POST:/api/checkout' }
));

// 服务端（Node.js）：零停机多密钥轮换 + 防跨场景重放 + 滑块轨迹独立复算
const res = await verifyRiskHeaders(
  req.headers,
  { k2026: process.env.XXF_KEY_CURRENT!, k2025: process.env.XXF_KEY_PREVIOUS! },
  {
    expectedAppKey: 'my-web-app', expectedScene: 'checkout', expectedChallenge: serverNonce,
    expectedBind: 'POST:/api/checkout', requireUid: true, requireBehavior: true, maxAgeMs: 60_000,
    consumeNonce: async (nc, ttlMs) => Boolean(await redis.set(`xxf:nc:${nc}`, '1', 'PX', ttlMs ?? 60_000, 'NX'))
  }
);
// → { valid: true, uid, keyId: 'k2026', verdict: { label, botScore, codes }, serverSliderReport }
```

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

- **不仅抓 Selenium，更抓隐身 AI 与 OS 级代理** — 检出 `webdriver` 自有属性覆盖、CDP `Runtime.enable`、`SwiftShader`/`llvmpipe` 软件 WebGL、OS 与字体矛盾、`<=5ms` 机械短按、CDP `insertText` 以及匀速 X + 高频反转 Y 白噪声滑块。
- **不误杀移动端、Safari 与隐私浏览器真人** — 豁免触控/手写笔、MacBook Safari 触控板轻点、Safari/Firefox 1ms 粗时钟、密码管理器自动填充以及多屏窗口失焦。
- **设备 UID 跨主题、旋转与升级抗漂移** — `screen` / `navigator` / `canvas` / `audio` 的稳定硬件核与深色模式、横竖屏、Dock 缩放、浏览器小版本升级及随机噪点（Farbling）解耦。
- **生产零音频占流与 `<head>` 零重排字体探测** — 生产模式采用 `OfflineAudioContext` + `DynamicsCompressorNode`（无自动播放拦截、无硬件占流）与 Canvas `measureText` 零 DOM 侵入测宽。
- **服务端 Fail-Closed 联合验签与动态调权** — 纯 TS SHA-256-CTR + 128-bit HMAC-SHA256 + CRC32，支持 `{ k2, k1 }` 密钥轮换、跨场景/Challenge 绑定、Redis 防重放、滑块轨迹复算及可调 `RiskPolicy`。
- **零运行时依赖，ESM / CJS / IIFE 全格式交付** — `package.json` 零 runtime `dependencies`，浏览器侧 tree-shaking 后仅 `18.8 kB`（gzip），附带严格 `NodeNext` `.d.ts`/`.d.cts` 与剥离解码器的混淆单文件。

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
- 形式化不变量证明矩阵（38 项不变量）：[docs/formal-invariants.md](./docs/formal-invariants.md)

---

## 集成方式

| 方式 | 入口 / 产物 | 适用场景 |
|---|---|---|
| **交互式实验室** | `npm run dev`（`http://localhost:5173`） | 实时调试波形、加噪滑块对抗、原因码与在线 `verifyRiskHeaders` |
| **ESM + TypeScript** | `import { createRiskSDK, verifyRiskHeaders } from 'xxf-risk-sdk'`（`dist/sdk/xxf.es.js`） | 现代前端工程与 ESM Node 服务端（浏览器侧 `18.8 kB` gzip） |
| **CommonJS / Node** | `const { verifyRiskHeaders } = require('xxf-risk-sdk')`（`dist/sdk/xxf.cjs`） | 服务端多密钥轮换、上下文绑定与 Redis 防重放（`Node >= 20`） |
| **单文件 `<script>`** | `dist/obfuscated/xxf.min.js`（`23.7 kB` gzip） | 免构建 CDN 直插（支持构建期密钥注入、解码器剥离、兼容严格 CSP） |

---

## 实测基准与验证门禁

以下数据自测于 **2026-12-19**（Node 24 / Apple Silicon 及 GitHub Actions `ubuntu-latest` CI）：

| 指标 | 实测结果 | 复现命令 |
|---|---|---|
| **全量冷构建耗时**（`sdk` + `demo` + `obfuscated`） | `~30 ms` | `npm run build:all -- --clean` |
| **产物体积（gzip）** | 浏览器按需 `18.8 kB` · 全量 IIFE `22.6 kB` · 混淆包 `23.7 kB` | `npm run build:all` |
| **单测 / PBT / 500 组滑块 Fuzz / 不变量** | `15` 文件 / `120` 用例全通过（Node 20 / 22 / 24） | `npm test` |
| **红蓝对抗 TPR / FPR 矩阵** | `0.0% FPR`（`0/7` 真人）· `100.0% TPR`（`8/8` 攻击） | `npm run bench:detection` |
| **真实红队矩阵（实时 Playwright/CDP）** | 6 个攻击场景全部命中 · humanized-bezier 对照组 `0` 行为码 | `npm run redteam:browsers` |
| **跨内核真机 E2E**（桌面 + 移动端触控） | Chromium / Firefox / WebKit 均 `21/21` 通过（触控误罚 `0`） | `npm run e2e:browsers` |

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

- **浏览器侧信任边界：** 任何进入前端 JS 的静态 `secretKey`（即使经构建期注入和 RC4 混淆）均可被逆向提取。客户端签名 + 服务端 `verifyRiskHeaders` 提供传输完整性、密钥轮换、Challenge/场景绑定与防重放能力，但无法替代业务侧风控联防。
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

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=iannil/xxf&type=Date)](https://star-history.com/#iannil/xxf&Date)
