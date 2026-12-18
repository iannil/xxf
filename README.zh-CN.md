# 小旋风 XXF

[English](./README.md) | 简体中文

**零运行时依赖的浏览器指纹与 AI Agent 人机风控 SDK。**

![TypeScript 5](https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square)
![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0-22c55e?style=flat-square)
![IIFE Gzip: 14.5 kB](https://img.shields.io/badge/IIFE%20gzip-14.5%20kB-0284c7?style=flat-square)
![Tests: 47 Passing](https://img.shields.io/badge/tests-47%20passing-22c55e?style=flat-square)

![小旋风 XXF 交互式风控实验室](./assets/demo-preview.png)

传统反爬脚本只检测 `navigator.webdriver`，面对跑在真实 Chromium WebView 里的 AI 浏览器代理几乎失效。**小旋风（XXF）** 独立采集 11 项浏览器与硬件指纹（含实时 `AudioContext` 波形指纹），叠加四层 CDP 侧信道与光标运动学检测，并将结果封包为带 CRC32 校验的 `XXF1!` / `BH1!` / `UID1.` 风控令牌——全链路零第三方运行时依赖。

---

## 快速开始

**环境要求：** Node.js `>= 20` 与 `npm`。

### 1. 启动交互式风控实验室

```bash
npm install
npm run dev
# → 打开 http://localhost:5173
```

### 2. 在业务中集成 SDK（ESM / TypeScript）

```ts
import { createRiskSDK } from './src/sdk';

const sdk = createRiskSDK({ appKey: 'my-web-app' }).init();

// 同步即可出码，异步探针完成后自动刷新快照
const headers = sdk.getRiskHeaders('login');
// { 'xxf-ua': 'XXF1!...', 'xxf-bh': 'BH1!...', 'xxf-uid': 'UID1....', 'xxf-token': 'XXF1!...' }

// 获取实时人机风控判定结果
const { verdict, uid } = await sdk.ready();
console.log(verdict.label, verdict.botScore, verdict.reasons, uid);

// 显式关闭实时 AudioContext 音频流并清理监听
await sdk.destroy();
```

### 3. 构建并引入混淆单文件版

```bash
npm run build && npm run build:obfuscated && npm run verify:obfuscated
```

```html
<script src="./dist/obfuscated/xxf.min.js"></script>
<script>
  const token = window.__xxfModule.getXxfToken('checkout');
  const uid = window.getUidToken();
</script>
```

---

## 核心特性

- **不仅抓传统脚本，更抓隐身 AI 浏览器代理** — 除 `webdriver` / 无头特征外，同步检测按钮几何正中心点击率（`≤ 1.5px`）、光标瞬移、无趋近点击、`movementX/Y === 0` 硬件增量缺失、滑块等间隔采样（`dtCv`）及 CDP `Runtime.enable` 侧信道。
- **零第三方运行时依赖** — 纯 TypeScript 编写，`package.json` 无任何 runtime `dependencies`，`dist/sdk/xxf.iife.js` 压缩后仅 `14.5 kB`（gzip）并附带完整 `.d.ts` 类型声明。
- **11 项故障隔离的设备与浏览器探针** — 涵盖 Navigator/UA-CH、Screen、Canvas 2D、WebGL（自动通过 `WEBGL_lose_context` 回收上下文）、Fonts、Plugins、Media Codecs、WebRTC SDP/ICE、免权限 MediaDevices、Automation 与实时 Web Audio，单个 API 被隐私插件拦截不影响整体出码。
- **可控的实时 Web Audio 指纹与占流复现** — 构建真实 `OscillatorNode(sawtooth) -> AnalyserNode -> ScriptProcessorNode -> GainNode(0) -> destination` 音频图（默认 `keepStreamAlive: true` 保持静音输出流以复现 CoreAudio/蓝牙多点占流现象），内置自动播放策略手势唤醒及显式 `releaseAudio()` / `destroy()` 释放接口。
- **同步签发防篡改风控请求头** — 基于加盐流加密与 IEEE 802.3 CRC32 校验，生成 `xxf-ua` / `xxf-token`（`XXF1!`）、`xxf-bh`（`BH1!`）和确定性设备标识 `xxf-uid`（`UID1.`）。
- **开发期可视化反解，生产混淆包自动剥离解码器** — 无框架演示页可实时观察波形、滑块曲线与 Token 明文；运行 `npm run build:obfuscated` 前自动校验 `decoder.ts` 未被打入 `dist/obfuscated/xxf.min.js`。

---

## 架构概览

```mermaid
flowchart LR
    C["11 项设备指纹采集器<br/>(Canvas, WebGL, Live Audio...)"] --> E["RiskEngine 核心引擎"]
    B["全局行为与滑块轨迹采集<br/>(CDP / 运动学特征)"] --> E
    E --> V["实时人机判定引擎<br/>(HUMAN / SUSPICIOUS / BOT_OR_AI)"]
    E --> K["加盐流加密 + CRC32 封包<br/>(XXF1! / BH1! / UID1.)"]
    V --> K
    K --> F["window.__xxfModule<br/>与 xxf-* 风控请求头"]
    K --> L["交互式演示实验室<br/>与调试反解器"]
```

完整协议细节（二进制包格式、采集器契约与音频流生命周期）详见 [docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md](./docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md)。

---

## 构建产物与常用命令

| 命令 | 产物 / 效果 | 适用场景 |
|---|---|---|
| `npm run dev` | 启动本地实验室（`http://localhost:5173`） | 实时调试指纹、音频占流、滑块轨迹与 Token 反解 |
| `npm test` | 运行 Vitest 测试套件（8 文件 / 47 用例） | 校验加解密、采集器、音频链路与判定逻辑 |
| `npm run typecheck` | 执行 `tsc --noEmit` 严格检查 | 校验 TypeScript 类型完整性 |
| `npm run build` | 输出 `dist/sdk/*`（ESM/IIFE/d.ts）与 `dist/demo/*` | 构建标准 SDK 与静态演示页 |
| `npm run build:obfuscated` | 输出 `dist/obfuscated/xxf.min.js` | 生成剥离解码器的重度混淆单文件 |
| `npm run verify:obfuscated` | JSDOM 运行时与 CRC32 校验 | 验证混淆产物正常挂载 `__xxfModule` 且不含解码逻辑 |

---

## Claude Code / AI Agent 集成

小旋风（XXF）对 AI 编程与浏览器自动化代理提供即用型验证路径：

在 `CLAUDE.md` 或代理指令中直接引用：

```markdown
@README.md
```

一键全量自检命令：

```bash
npm run typecheck && npm test && npm run build && npm run build:obfuscated && npm run verify:obfuscated
```

用浏览器代理做人机攻防实测：

1. 启动本地服务：`npm run dev -- --port 5179`。
2. 让浏览器代理访问 `http://127.0.0.1:5179/`，执行正常按钮点击与 `#slider-thumb` 滑块拖动。
3. 读取 `#verdict-bar-slot` 的 `verdict.label`、`botScore`、`reasons`，并在反解后的 `XXF1!` 载荷中查看 `bs` / `vl` / `br` 字段。

---

## 合规与使用说明

小旋风（XXF）用于防御性风控原型验证、反自动化研究及浏览器指纹行为（含实时静音 `AudioContext` 占流）分析。业务集成时请在不再需要音频采集后显式调用 `sdk.releaseAudio()` 或 `sdk.destroy()`，并遵循所在产品隐私合规要求披露采集行为。

## 参与贡献

欢迎提交 Issue 与 PR。请保持 `package.json` 零第三方运行时依赖，为行为变更补充 Vitest 单元测试，并确保 `npm run typecheck`、`npm test` 与 `npm run verify:obfuscated` 全部通过。
