# 小旋风 XXF

[English](./README.md) | 简体中文

**零运行时依赖的浏览器指纹与反 AI Agent 风控 SDK。**

[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/iannil/xxf?style=flat-square)](https://github.com/iannil/xxf/stargazers)
[![TypeScript 5](https://img.shields.io/badge/TypeScript-5.x%20ESM%2FCJS%2FIIFE-3178c6?style=flat-square)](#集成方式)
[![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)](./package.json)
[![IIFE Gzip: 16.7 kB](https://img.shields.io/badge/IIFE%20gzip-16.7%20kB-0284c7?style=flat-square)](#构建产物与常用命令)
[![Tests: 89 Passing](https://img.shields.io/badge/tests-89%20passing-22c55e?style=flat-square)](#构建产物与常用命令)

![小旋风 XXF 交互式风控实验室](./assets/demo-preview-zh.png)

传统反爬脚本只检查 `navigator.webdriver`，面对跑在真实 Chromium WebView 中的隐身 AI 浏览器代理几乎失效。**小旋风（XXF）** 融合 11 项故障隔离的硬件与浏览器指纹探针（生产环境走无占流 `OfflineAudioContext`，实验室模式支持实时 `AudioContext` 占流复现）和 4 层 CDP / 光标运动学检测，并将结果封包为带 SHA-256-CTR + 128-bit HMAC-SHA256 认证的 `XXF1!` / `BH1!` / `UID1.` 风控请求头——**全链路零第三方运行时依赖**。

---

## 快速开始

**环境要求：** Node.js `>= 20` 与 `npm`。

### 1. 启动交互式实验室（1 分钟内跑起）

```bash
git clone https://github.com/iannil/xxf.git
cd xxf
npm install
npm run dev
# → 打开 http://localhost:5173（实时查看 11 项探针、滑块轨迹实验与 Token 反解器）
```

### 2. 在业务中集成（TypeScript / ESM / CommonJS）

```ts
import { createRiskSDK, decodeTokenAsync } from 'xxf-risk-sdk'; // 或 require('xxf-risk-sdk')

// 浏览器端：production 模式默认启用 OfflineAudioContext（零硬件占流），并强制显式 secretKey
const sdk = createRiskSDK({
  appKey: 'my-web-app',
  profile: 'production',
  secretKey: import.meta.env.VITE_XXF_TOKEN_KEY,
  consent: true
}).init();

// 同步立即可出码，异步探针完成后自动刷新快照
const headers = sdk.getRiskHeaders('login');
// → { 'xxf-ua': 'XXF1!...', 'xxf-bh': 'BH1!...', 'xxf-uid': 'UID1....', 'xxf-token': 'XXF1!...' }

// 服务端（Node.js）：使用 decodeTokenAsync 校验 HMAC-SHA256 + TTL + 128-bit Nonce 防重放
const verified = await decodeTokenAsync(headers['xxf-ua'], process.env.XXF_TOKEN_KEY!, {
  maxAgeMs: 60_000,
  consumeNonce: async (nonce, ttlMs) => Boolean(await redis.set(`xxf:nc:${nonce}`, '1', 'PX', ttlMs ?? 60_000, 'NX'))
});
// → { valid: true, kind: 'XXF', payload: { bs, vl, br, fp, bh, sl, ... } }

await sdk.destroy();
```

### 3. 单文件混淆脚本直出（支持直接放在 `<head>` 中）

```bash
npm run build:all && npm run verify:obfuscated
# → dist/obfuscated/xxf.min.js（自动剥离解码器，兼容严格 CSP，无 eval/escape）
```

```html
<script src="./dist/obfuscated/xxf.min.js"></script>
<script>
  const token = window.__xxfModule.getXxfToken('checkout');
  const uid = window.getUidToken();
</script>
```

如果跑通后觉得有帮助，欢迎 ⭐ [点亮 `iannil/xxf` Star](https://github.com/iannil/xxf) —— 2 秒钟就能帮助更多风控与前端工程师发现这个项目。

---

## 核心特性

- **不仅抓传统脚本，更抓隐身 AI 浏览器代理** — 同步检测按钮正中心点击率（`≤ 1.5px`）、光标瞬移、无硬件 `movementX/Y` 增量、滑块等间隔采样（`dtCv`）、首尾静止停顿绕过以及 CDP `Runtime.enable` 侧信道，叠加 `webdriver` 与无头检测。
- **零第三方依赖，ESM / CJS / IIFE 开箱即用** — 纯 TypeScript 编写，`package.json` 无任何 runtime `dependencies`，`dist/sdk/xxf.iife.js` 仅 `16.7 kB`（gzip），附带 source map 与严格 `NodeNext` 双格式 `.d.ts` / `.d.cts` 类型声明。
- **不误杀移动端与 Safari / Firefox 真人** — 自动豁免 `touch`/`pen` 触控点击与滑块拖动的桌面悬停及 `movementX/Y === 0` 惩罚；针对 Safari/Firefox 1ms 粗时钟做低权重校准（`+5`）；放在 `<head>` 时自动等待 `DOMContentLoaded` 再测字体，不丢失字体熵。
- **生产零占流离线音频，实验室可复现占流** — `profile: 'production'` 与单文件混淆包默认使用现代 `OfflineAudioContext`（含 1200ms 超时与即时中止，零硬件音频占流、零自动播放拦截、零 `ScriptProcessorNode` 弃用警告）；实验室模式（`keepStreamAlive: true`）保留实时 `Oscillator -> Analyser -> ScriptProcessor -> Gain(0)` 链路并支持 `releaseAudio()` / `destroy()`。
- **Fail-Closed 认证风控请求头（`XXF1!` / `BH1!` / `UID1.`）** — 纯 TS SHA-256-CTR 流加密、128-bit 常量时间 HMAC-SHA256、规范 Base64URL、外层 IEEE 802.3 CRC32，且 `XXF` 与 `BH` 均携带 128-bit CSPRNG Nonce；同步 `decodeToken` 误传异步回调自动 fail-closed 拒绝，`decodeTokenAsync` 原生对接异步 Redis/DB。
- **形式化不变量审计与毫秒级构建** — 89 项 Vitest 验证（含 19 项历史 Bug 属性测试与 [36 项形式化不变量证明](./docs/formal-invariants.md)），配套 `esbuild` 流水线实测全量冷构建 `10.6 ms`（较 Vite 基线提速 `134.5×`，自测于 2026-12-18 / Node 24 / Apple Silicon）。

---

## 集成方式

| 方式 | 入口 / 产物 | 适用场景 |
|---|---|---|
| **交互式实验室** | `npm run dev`（`http://localhost:5173`） | 实时调试波形、滑块运动学、风控判定与明文反解 |
| **ESM + TypeScript** | `import { createRiskSDK } from 'xxf-risk-sdk'`（`dist/sdk/xxf.es.js`, `.d.ts`） | 现代前端工程（Vite / Next.js / Webpack / Rollup） |
| **CommonJS / Node 后端** | `const { decodeTokenAsync } = require('xxf-risk-sdk')`（`dist/sdk/xxf.cjs`, `.d.cts`） | 服务端 HMAC + TTL + Redis 防重放验签（`Node >= 20`） |
| **单文件 `<script>`** | `dist/obfuscated/xxf.min.js`（`18.0 kB` gzip） | 免构建 CDN 直插（解码器已剥离，兼容严格 CSP） |

---

## 架构概览

```mermaid
flowchart LR
    C["11 项故障隔离指纹探针<br/>(Canvas, WebGL, 离线/实时 Audio...)"] --> E["RiskEngine 核心引擎"]
    B["行为与滑块运动学采集<br/>(CDP / 触控感知)"] --> E
    E --> V["实时人机判定引擎<br/>(HUMAN / SUSPICIOUS / BOT_OR_AI)"]
    E --> K["SHA-256-CTR + HMAC-SHA256 封包<br/>(XXF1! / BH1! / UID1.)"]
    V --> K
    K --> F["window.__xxfModule<br/>与 xxf-* 请求头"]
    K --> L["服务端 decodeTokenAsync<br/>与交互式实验室"]
```

- 协议与采集器契约详见：[docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md](./docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md)
- 形式化不变量证明矩阵详见：[docs/formal-invariants.md](./docs/formal-invariants.md)

---

## 构建产物与常用命令

| 命令 | 产物 / 效果 | 适用场景 |
|---|---|---|
| `npm run dev` | 启动本地实验室（`http://localhost:5173`） | 实时调试指纹、音频占流、滑块轨迹与 Token 反解 |
| `npm run prepublishOnly` | `typecheck` + 冷构建 `build:all` + `verify:obfuscated` + `test` | 发布前一键全量验证门禁 |
| `npm test` | Vitest 测试套件（11 文件 / 89 用例，含 PBT、不变量与 NodeNext 类型） | 校验加密、探针、音频生命周期、构建等价性与判定逻辑 |
| `npm run typecheck` | `tsc --noEmit` 严格检查 | 校验 TypeScript 类型完整性 |
| `npm run build` | `dist/sdk/*`（ESM/CJS/IIFE/`.map`/`.d.ts`/`.d.cts`）与 `dist/demo/*` | 构建标准 SDK 与静态演示页 |
| `npm run build:obfuscated` | `dist/obfuscated/xxf.min.js` | 生成剥离解码器的 RC4 混淆生产单文件 |
| `npm run verify:obfuscated` | JSDOM 运行时、HMAC-SHA256 与 CRC32 校验 | 验证混淆产物挂载 `__xxfModule` 且不含解码逻辑 |
| `npm run e2e:browsers` | Playwright 跨内核 E2E（Chromium / Firefox / WebKit） | 验证 `<head>` 字体、`OfflineAudioContext`、防重放与移动端触控（`--serve-only` 本地预览） |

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

用浏览器代理做人机攻防实测：

1. 启动本地服务：`npm run dev -- --port 5179`。
2. 让浏览器代理访问 `http://127.0.0.1:5179/`，执行按钮点击与 `#slider-thumb` 滑块拖动。
3. 读取 `#verdict-bar-slot` 的 `verdict.label`、`botScore`、`reasons`，并在反解后的 `XXF1!` 载荷中查看 `bs` / `vl` / `br`。

---

## 安全边界与上线指南

- **浏览器侧信任边界：** 任何打入前端 JS 的静态 `secretKey` 均可被逆向分析者通过 DevTools 提取。客户端 SHA-256-CTR + HMAC-SHA256 与服务端 `decodeTokenAsync` 提供传输防篡改、跨部署隔离与防重放能力，但无法阻止提取前端密钥后的定向伪造。
- **必须使用带 TTL 的防重放存储：** 长驻服务端**切勿**使用无界内存 `seenNonces: new Set()`，请使用 `decodeTokenAsync` 对接带 TTL 的 Redis `SET NX PX` 等外部存储。
- **灰度观察先行：** 上线初期建议先以 **shadow mode（只打标不拦截）** 采集真实流量，结合服务端 IP / 会话 / 频控策略联合校准阈值，并定期轮换密钥。
- **隐私与资源回收：** 请按业务隐私政策披露采集行为，合理使用 `consent: false` 与 `disabledCollectors`，并在不再需要音频采集时调用 `sdk.releaseAudio()` 或 `sdk.destroy()`。

---

## 社区与支持

- **GitHub Issues** — Bug 反馈与可复现边缘场景：[iannil/xxf/issues](https://github.com/iannil/xxf/issues)
- **GitHub Discussions** — 接入咨询、阈值调优与需求建议：[iannil/xxf/discussions](https://github.com/iannil/xxf/discussions)

## 参与贡献

欢迎提交 PR。请保持 `package.json` 零第三方运行时依赖，为行为变更补充 Vitest 覆盖，并在提交前确保 `npm run prepublishOnly` 全部通过。

## 开源协议

基于 [MIT License](./LICENSE) 开源。

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=iannil/xxf&type=Date)](https://star-history.com/#iannil/xxf&Date)
