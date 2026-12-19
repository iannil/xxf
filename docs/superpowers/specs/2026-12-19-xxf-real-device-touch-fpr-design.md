# XXF 风控 SDK — 真机触控 FPR 实证设计(物理设备人类手指测量)

- 日期:2026-12-19
- 状态:已批准(对话内设计确认;第九轮③,用户全选推荐项:A+B+C+D 全检测面 / 结构化小样本 / 测量+三角化修复另立 / 指引卡片页+采集服务 harness)。①②已落 v1.9.0,④已落 v1.10.0(维持快档)
- 影响面:**新增** `scripts/real-device-fpr.mjs`(dev-only,不进 CI)、THREAT-MODEL.md(新 ADR 式证据节 + v1.5.0 harness 局限行闭环)、README ×2(changelog + 版本徽章)、package.json(`1.10.0 → 1.11.0`);**`src/` 零改动**;红队/e2e/bench 场景定义与锁码零改动
- 前置:生产就绪审计硬清单③。设备:Redmi K60 Pro(mondrian,23013RK75C),Android 15(SDK 35)/ HyperOS 3.0.8.0 / user build,USB 已授权(adb 37.0.1);浏览器 = **Mi Browser**(`com.android.browser`,Chromium 内核;国行无 GMS Chrome——真实暴露面即 Mi Browser,结论对 Chrome 大体可迁移,如实记边界)

## 1. 问题陈述

触控检测的 **TPR 已有完整证据**:v1.4.0 touch 审计钉住机器人触屏逃逸被几何层抓住,红队 `touch-drag-slider` / `synthetic-tap` 场景是活体门禁。**FPR 侧只有合成证据**:v1.5.0 用「真机形态」构造轨迹(unit 层喂 `analyzeSliderTrail`)+ CDP humanized-touch 对照(e2e 层),并因该轮发现 uniform-dt 在 touch 上原理性 FP 而 mouse-only 门控——风险类真实存在的实锤。当时 harness 局限如实记录在案:CDP 往返抖动无法复现真机 16.7ms 派发节奏。**真手指从未在真硬件上被测过**。本 arc 用物理设备实测补上这个缺口:真人手指的四类触控行为,是否触发任何 `bh.*`/`sl.*` 行为码或抬升 verdict。

## 2. Harness 架构

**新脚本 `scripts/real-device-fpr.mjs`**(零新依赖,node http + child_process 调 adb;dev-only,设备依赖,不进 CI):

- **HTTP 服务**(端口 4190,`adb reverse tcp:4190 tcp:4190` 后手机经 `http://127.0.0.1:4190` 访问):
  - `GET /` — 指引卡片页(HTML 内联,沿用 `e2e-browser.mjs` 模式;**模板字面量陷阱照旧规避:谓词用 startsWith,不用正则**)
  - `GET /obfuscated/xxf.min.js` + `GET /sdk/xxf.es.js` — 生产快档混淆产物 + plain sdk 模块(dist 现态,不特判档位)
  - `POST /api/rep` — 逐次采集(JSON body),服务端逐条落 SDD workspace
- **页面行为**:
  - 加载混淆 bundle,`createRiskSDK` lab 档 init + `exposeSnapshotOnFacade: true`(镜像 e2e init 形态)
  - **每次 rep 全新 SDK 实例**:init → 手势 → 取 `getSnapshot()`(verdict/reasons/behavior)→ destroy——rep 间零交叉污染
  - capture 相位被动监听(**独立于 SDK 的原始证据层**):`pointerdown/pointermove/pointerup/pointercancel` + `touchstart/touchend`,记录时间戳、pointerType、坐标;真机上 SDK 收到 pointercancel 如何处理(原生滚动接管)本身就是测量目标之一
  - 指引卡片:族 → 次 → 动作说明 → 用户做完点「完成」→ 页面 POST → 下一张;支持暂停(会话可分多次跑)
  - 会话头一次采集:UA、屏幕尺寸、dpr、浏览器识别、时间
- `am start` 拉起 Mi Browser 到目标 URL(activity 名实施时用 `cmd package resolve-activity` 解析,不硬编码;浏览器首启弹窗由用户现场处理)
- **数据文件写 SDD workspace**(本 arc 自己的 `.superpowers/sdd/2026-12-19-xxf-real-device-touch-fpr/`):`session-header.json`、`reps.jsonl`(逐 rep 全量 payload)、`fp-cases/`(FP 命中的原始事件流单独留档);最终证据由文档任务固化进 THREAT-MODEL

## 3. 手势协议(预注册)

| 族 | 次数 | 动作 | 检测面 |
| --- | --- | --- | --- |
| A 点按 | 10 | 大按钮自然节奏点按,含 2-3 次快速连点 | approach ring / cursor_teleport(触屏无 movementX,已守卫)/ click-without-approach(`approachedBeforeDrag` 触屏豁免实证) |
| B 滑块拖动 | 12 | thumb 左↔右拖回,慢/中/快自然混排(卡面提示节奏) | `sl.*` 几何系全开(synthetic_trail / no_approach / robotic-linear)——**风险最高** |
| C 快速滑动 | 10 | 滚动区自然 flick + 快速直线滑动混排 | 速度/熵面(low_pointer_entropy)+ pointercancel 形态 |
| D 软键盘输入 | 10 | 固定句子自然输入(句子实施时定死一句,如「今天下午三点在老地方见面讨论」),输入法联想/纠错照常,完成后收起键盘 | `bh.uniform_key_cadence` |

- **FP 判定规则(预注册,机械执行,无判断空间)**:任何 rep 出现 `bh.*`/`sl.*` 行为码,或 verdict > HUMAN,即记 FP 命中——与动作难度、用户自评无关,照判
- 真机无自动化,`auto.*` 预期为零;若 Mi Browser 环境(UA 形态/引擎串)误触 automation 类 flag(engineUaMismatch 等),**如实记录并分析**——这本身是真机暴露面发现,不算 FP(非行为码)但进证据
- 会话顺序 A→B→C→D;手势做错/页面问题照实记录,补跑标明(测量诚实:失败/异常步骤照记不美化)

## 4. 证据三角化

1. **层1 SDK 判定**:每 rep 的 verdict / reasons(行为码)/ behavior & slider 读数;
2. **层2 原始事件流**:独立监听的完整 pointer/touch 序列(每 rep 全存,无论有无 FP);
3. **层3 本地回放**:FP 命中的原始轨迹直接喂 `analyzeSliderTrail` / tracker 判定路径,钉住确切触发条件(unit 层精读,复用 v1.5.0 方法论);FP=0 时**抽 2-3 个 rep 做 sanity 回放**,证明证据链本身可用(空转的证据链等于没测)。

## 5. 数据落地与文档

- **THREAT-MODEL.md** 新节「真机触控 FPR 实证(2026-12-19)」:协议表、设备/浏览器、四族实跑次数、FP 命中数(预期 0,如实)、三角化结论、诚实边界——单设备单浏览器、10-12 次/族是**找雷任务不是置信区间**、Mi Browser ≠ Chrome 全集(Chromium 输入管线共享,边界如此);同时闭环 v1.5.0 留下的 harness 局限表述(touch 相关行补真机实测引用)
- **README ×2**:changelog 上方插入 v1.11.0 行(真机 FPR 实证 + 新 dev 脚本);测试计数不变(零 src 改动)
- **package.json** `1.10.0 → 1.11.0`(新 dev 脚本 + 证据文档,minor)
- **FP 命中的分派(预注册)**:逐个三角化定性——可容忍/有界 → THREAT-MODEL bounded 残余记录;系统性检测缺陷 → **独立修复 arc 提案**(问题陈述 + 数据 + 修复形状候选),不在本 arc 动 `src/`

## 6. 门禁与 STOP

`npm test`(178 不变)、`typecheck`、`build:all --clean`、`redteam:browsers`(14/14 不变)、`bench:detection`(FPR 0/11、TPR 15/15 不变)——全零变更预期;push 盯 CI(verify ×3 + bench + e2e + redteam;新脚本不进 CI)。真机会话在本机执行,设备依赖不进 CI。

**FP 发现不是 STOP**——走 §5 分派。STOP 仅限:harness 页面自身无法采集(浏览器加载失败/POST 不通)且现场无法修复、设备中途失联且不可恢复——改期重测,不带病出数据。

## 7. 非目标(Non-goals)

- 不动 `src/`(检测器、阈值、tracker、engine 全零改动);不修任何 FP(修复另立)
- 不装 Chrome / 不测 iOS / 不跑模拟器(物理设备 + 真手指是本 arc 的存在意义)
- 不做 FPR 置信区间估计(10-12 次/族找雷,不是参数估计)
- 不做阈值调优的「顺手」改动;不把 Mi Browser 专有行为泛化成 Chromium 结论(如实记边界)
- 新脚本不进 CI、不做跨设备矩阵(单设备证据,设备矩阵是将来事)
