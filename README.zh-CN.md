# 小旋风 XXF

[English](./README.md) | 简体中文

**零运行时依赖的浏览器指纹与反 AI Agent 风控 SDK。**

[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/iannil/xxf?style=flat-square)](https://github.com/iannil/xxf/stargazers)
[![TypeScript 5](https://img.shields.io/badge/TypeScript-5.x%20ESM%2FCJS%2FIIFE-3178c6?style=flat-square)](#集成方式)
[![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)](./package.json)
[![Browser Gzip: 18.8 kB](https://img.shields.io/badge/browser%20gzip-18.8%20kB-0284c7?style=flat-square)](#构建产物与常用命令)
[![Tests: 108 Passing](https://img.shields.io/badge/tests-108%20passing-22c55e?style=flat-square)](#构建产物与常用命令)

![小旋风 XXF 交互式风控实验室](./assets/demo-preview-zh.png)

传统反爬脚本只检查 `navigator.webdriver`，面对跑在真实 Chromium WebView 中的隐身 AI 浏览器代理或 OS 级视觉操作代理几乎失效。**小旋风（XXF）** 融合 11 项故障隔离的硬件与浏览器指纹探针（含硬件核抗漂移 UID、Canvas/Audio 噪声注入检测、生产态 `OfflineAudioContext` + `DynamicsCompressorNode` 离线音频）、跨探针一致性校验与多层 CDP / 键鼠 / 滑块运动学检测，并将结果封包为带 SHA-256-CTR + 128-bit HMAC-SHA256 认证的 `XXF1!` / `BH1!` / `UID1.` 请求头，配套同构服务端联合验签（`verifyRiskHeaders`）与可调风控策略——**全链路零第三方运行时依赖**。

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
import { createRiskSDK, verifyRiskHeaders } from 'xxf-risk-sdk'; // 或 require('xxf-risk-sdk')

// 浏览器端：production 模式启用 OfflineAudioContext + DynamicsCompressorNode、紧凑原因码与显式 secretKey
const sdk = createRiskSDK({
  appKey: 'my-web-app',
  profile: 'production',
  secretKey: import.meta.env.VITE_XXF_TOKEN_KEY,
  keyId: 'k2026',
  sliderFreshnessMs: 120_000,
  consent: true
}).init();

// 直接注入精简请求头（xxf-ua / xxf-bh / xxf-uid）到 fetch()，可选绑定服务端 Challenge 与接口路径
await fetch('/api/checkout', sdk.attachHeaders(
  { method: 'POST', body: JSON.stringify(order) },
  'checkout',
  { challenge: serverNonce, bind: 'POST:/api/checkout' }
));

// 服务端（Node.js）：零停机多密钥轮换 + 跨场景/Challenge 绑定 + 防重放 + 滑块轨迹复算 + 策略调权
const result = await verifyRiskHeaders(
  req.headers,
  { k2026: process.env.XXF_KEY_CURRENT!, k2025: process.env.XXF_KEY_PREVIOUS! },
  {
    expectedAppKey: 'my-web-app',
    expectedScene: 'checkout',
    expectedChallenge: serverNonce,
    expectedBind: 'POST:/api/checkout',
    requireUid: true,
    requireBehavior: true,
    maxAgeMs: 60_000,
    consumeNonce: async (nonce, ttlMs) => Boolean(await redis.set(`xxf:nc:${nonce}`, '1', 'PX', ttlMs ?? 60_000, 'NX')),
    policy: { botThreshold: 45, weights: { 'xcol.software_webgl': 25 } }
  }
);
// → { valid: true, uid, keyId: 'k2026', verdict: { label, botScore, codes, reasons }, serverSliderReport, tokens }

await sdk.destroy();
```

### 3. 单文件混淆脚本直出（支持构建期密钥注入与 `<head>` 直插）

```bash
# 构建期注入 secretKey / appKey / keyId（自动进入 RC4 加密字符串表，不在 HTML 明文暴露）
node scripts/build-obfuscated.mjs --clean --secret-key="$XXF_KEY" --app-key="my-web-app" --key-id="k2026"
# 如需控制流平坦化加固档位，追加 --profile=hardened
npm run verify:obfuscated
```

```html
<script src="./dist/obfuscated/xxf.min.js"></script>
<script>
  const headers = window.__xxfModule.getCompactHeaders('checkout', { challenge: 'srv-nonce' });
  const uid = window.getUidToken();
</script>
```

如果跑通后觉得有帮助，欢迎 ⭐ [点亮 `iannil/xxf` Star](https://github.com/iannil/xxf) —— 2 秒钟就能帮助更多风控与前端工程师发现这个项目。

---

## 核心特性

- **不仅抓传统脚本，更抓隐身 AI 与 OS 级操作代理** — 整合 11 项自动化/Stealth 探测（`webdriver` 自有属性覆盖、缺失 `window.chrome`、空 `languages`、可选 iframe 核验、CDP `Runtime.enable`）、跨探针一致性校验（`SwiftShader/llvmpipe` 软件 WebGL、OS 与字体矛盾、移动 UA 配桌面指针、越界屏幕可用区、Canvas/Audio 噪声注入）、键鼠运动学（按钮正中心点击、光标瞬移、零 `movementX/Y`、低方向熵、`<=5ms` 机械点击按住、等间隔打字、零按键按住、无键入 `insertText`）与滑块反拟人检测（首尾静止裁剪 + 匀速线性 X 叠加高频正负反转 Y 白噪声）。
- **零第三方依赖，ESM / CJS / IIFE 开箱即用** — 纯 TypeScript 编写，浏览器端按需引入 tree-shaking 后仅 `18.8 kB`（gzip，含服务端验签与策略引擎的全量 IIFE 为 `22.6 kB`），附带 source map 与严格 `NodeNext` `.d.ts` / `.d.cts` 类型声明。
- **抗漂移 UID 硬件核 + 量化低误杀** — `screen` / `navigator` / `canvas` / `audio` 哈希与易变环境态解耦（切换深色模式、横竖屏旋转、Dock 缩放、浏览器小版本升级与随机噪点均不漂移 UID）；豁免触控/手写笔、Safari/Firefox 1ms 粗时钟、MacBook Safari 触控板轻点、密码管理器粘贴/自动填充及多屏失焦；内置 `npm run bench:detection` 量化基准（7 类真人场景 `0.0% FPR`，8 类对抗攻击 `100.0% TPR`）。
- **生产高熵零占流音频 + 零重排字体探测** — `profile: 'production'` 采用 `OfflineAudioContext` + `DynamicsCompressorNode`（无硬件音频占流、无自动播放拦截、无 `ScriptProcessorNode` 警告，内置二次渲染噪点自检）与零 DOM 重排 Canvas `measureText` 字体测宽（`<head>` 同步完成，自动回退 DOM）；实验室模式（`keepStreamAlive: true`）保留实时 `AudioContext` 占流链路并支持 `releaseAudio()` / `destroy()`。
- **Fail-Closed 认证协议与服务端联合验签** — 纯 TS SHA-256-CTR + 128-bit 常量时间 HMAC-SHA256 + 规范 Base64URL + CRC32；支持无停机密钥轮换（数组或 `{ kid: key }` 映射）、上下文防跨场景绑定（`expectedKind`/`expectedScene`/`expectedAppKey`/`expectedChallenge`/`expectedBind`）、`verifyRiskHeaders()` 防 Header 走私/时间戳漂移/UID 错配、服务端 `compactTrail` 滑块独立复算（经 500 组 30–240Hz 真人拖动 Fuzz 零误拒验证）及 `RiskPolicy` 动态调权。
- **形式化不变量审计与毫秒级构建** — 108 项 Vitest 验证（19 项历史 Bug 属性测试 + [38 项形式化不变量证明](./docs/formal-invariants.md)），配套 `esbuild` 流水线 ~25–35 ms 冷构建并支持敏感 API 属性方括号混淆。

---

## 集成方式

| 方式 | 入口 / 产物 | 适用场景 |
|---|---|---|
| **交互式实验室** | `npm run dev`（`http://localhost:5173`） | 实时调试波形、滑块运动学、风控判定与明文反解 |
| **ESM + TypeScript** | `import { createRiskSDK, verifyRiskHeaders } from 'xxf-risk-sdk'`（`dist/sdk/xxf.es.js`, `.d.ts`） | 现代前端工程与 ESM Node 服务端（浏览器侧 tree-shaking 后 `18.8 kB` gzip） |
| **CommonJS / Node 后端** | `const { verifyRiskHeaders } = require('xxf-risk-sdk')`（`dist/sdk/xxf.cjs`, `.d.cts`） | 服务端多密钥轮换、上下文校验、策略复算与 Redis 防重放（`Node >= 20`） |
| **单文件 `<script>`** | `dist/obfuscated/xxf.min.js`（`23.7 kB` gzip） | 免构建 CDN 直插（支持构建期密钥注入、解码器剥离、兼容严格 CSP） |

---

## 架构概览

```mermaid
flowchart LR
    C["11 项故障隔离探针<br/>(稳定 UID 核 / 噪点自检 / 离线压缩音频)"] --> R["同构 RiskPolicy 判定引擎<br/>(跨探针一致性 + 行为 + 滑块)"]
    B["行为与滑块运动学采集<br/>(CDP / OS 代理 / 触控与自动填充豁免)"] --> R
    R --> E["RiskEngine 与 SPA 辅助<br/>(attachHeaders / resetBehavior)"]
    E --> K["SHA-256-CTR + HMAC-SHA256<br/>(XXF1! / BH1! / UID1. + kid/ch/bd)"]
    K --> F["window.__xxfModule<br/>与精简 xxf-* 请求头"]
    K --> S["服务端 verifyRiskHeaders<br/>(密钥轮换 + 轨迹复算 + 策略覆盖)"]
```

- 协议与采集器契约详见：[docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md](./docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md)
- 形式化不变量证明矩阵详见：[docs/formal-invariants.md](./docs/formal-invariants.md)

---

## 构建产物与常用命令

| 命令 | 产物 / 效果 | 适用场景 |
|---|---|---|
| `npm run dev` | 启动本地实验室（`http://localhost:5173`） | 实时调试指纹、音频占流、滑块轨迹与 Token 反解 |
| `npm run prepublishOnly` | `typecheck` + 冷构建 `build:all` + `verify:obfuscated` + `test` + `bench:detection` | 发布前一键全量验证门禁 |
| `npm test` | Vitest 测试套件（14 文件 / 108 用例，含 PBT、500 组滑块 Fuzz、不变量与 NodeNext 类型） | 校验加密、探针、策略引擎、联合验签与构建等价性 |
| `npm run bench:detection` | 红蓝对抗 TPR / FPR 量化基准 | 回归验证真人误杀率与隐身代理/重放检出率 |
| `npm run typecheck` | `tsc --noEmit` 严格检查 | 校验 TypeScript 类型完整性 |
| `npm run build` | `dist/sdk/*`（ESM/CJS/IIFE/`.map`/`.d.ts`/`.d.cts`）与 `dist/demo/*` | 构建标准 SDK 与静态演示页 |
| `npm run build:obfuscated` | `dist/obfuscated/xxf.min.js` | 生成剥离解码器的混淆生产单文件（支持 `--secret-key`/`--app-key`/`--key-id`/`--profile=hardened`） |
| `npm run verify:obfuscated` | JSDOM 运行时、HMAC-SHA256 与敏感符号防泄漏校验 | 验证混淆产物挂载 `__xxfModule`、剥离解码器且隐藏探针属性 |
| `npm run e2e:browsers` | Playwright 跨内核 E2E（Chromium / Firefox / WebKit） | 验证 `<head>` 字体、`OfflineAudioContext`、`verifyRiskHeaders`、防重放与移动端触控 |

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

- **浏览器侧信任边界：** 任何打入前端 JS 的静态 `secretKey`（即使经构建期注入和 RC4 混淆）均可被深度逆向分析者通过 DevTools 或动态插桩提取。客户端 SHA-256-CTR + HMAC-SHA256 与服务端 `verifyRiskHeaders` 提供传输防篡改、跨场景/Challenge 绑定、多密钥轮换与防重放能力，但无法阻止提取前端密钥后的定向伪造。
- **必须使用带 TTL 的防重放存储：** 长驻服务端**切勿**使用无界内存 `seenNonces: new Set()`，请使用 `decodeTokenAsync` / `verifyRiskHeaders` 对接带 TTL 的 Redis `SET NX PX` 等外部存储。
- **灰度观察先行：** 上线初期建议先以 **shadow mode（只记录 `verdict.codes` 与 `botScore` 不拦截）** 采集真实流量，结合服务端 IP / 会话 / 频控策略通过 `RiskPolicy` 联合校准阈值，利用 `{ k2, k1 }` 密钥环平滑轮换密钥，并在 SPA 切路由/切账号时调用 `sdk.resetBehavior()`。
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
