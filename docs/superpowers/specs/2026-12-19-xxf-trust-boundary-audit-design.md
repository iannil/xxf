# XXF 风控 SDK — 信任边界审计与洗白矩阵设计

- 日期:2026-12-19
- 状态:已批准(对话内设计确认,用户选定方案 A「信任边界审计 + 洗白矩阵」,候选 B「cdp 探针决策」折入)
- 影响面:`src/sdk/behavior/slider.ts`、`src/sdk/behavior/tracker.ts`、`src/sdk/core/engine.ts`、`src/sdk/crypto/decoder.ts`、`src/sdk/types.ts`、新增测试套件、README、版本号
- 前置:红队 CI(`2026-12-19-xxf-redteam-ci-design.md`)与 uniform-dt 修复(`2026-12-19-xxf-uniform-dt-evasion-fix-design.md`)建立的伪造测试基建

## 1. 问题陈述

服务端无状态验证是 SDK 核心卖点,但 v1.2.1 修复(≥32 点逃逸窗口)暴露出系统性模式:**大量客户端声明没有服务端证据可查**。已核实三个具体洞:

1. **`sl.no_approach` 一个布尔位即可洗白** — decoder 把 `bh.sl.approachedBeforeDrag` 原样传进重建(decoder.ts),伪造 `true` → -15 分蒸发。
2. **`sl.zero_movement` 服务端结构性死亡** — 检查要求 `p.mx/p.my`(slider.ts:66),而 compactTrail 重建的点永远没有 mx/my → `mvChecked=0` → 服务端永远不可能产生 `zero-movement-delta`。-24 分纯靠客户端自觉。该检查恰恰对准 DOM 级合成事件(`element.dispatchEvent(new MouseEvent(...))` 的 `movementX===0`)。
3. **`bh.bh` 行为摘要全盲信任** — decoder 直接拿客户端自报的 BehaviorSummary 重打分,篡改客户端清零 `tp`/dwell 即可。

## 2. 关键洞察(设计修正记录)

**approach 证据在客户端已经存在。** 引擎级 `createSliderSession`(engine.ts)自动绑定 `checkApproached = tracker.isRecentTouch() || tracker.hasRecentApproach(x,y)`;tracker 维护 24 容量的 `approachRing`(全局 pointermove 喂入,`{x,y,t}` Date.now 基)。布尔声明就是从这个环算出来的——证据只差跨过 token 边界。因此本设计**不需要新 session API、不需要任何集成方接线**:引擎在 `end()` 后把环快照(相对按下点编码)组合进 report 即可。

(初始演示稿曾提出 `approachPoint()` 新 API + demo 接线,经事实核查作废;另证伪了「CDP 派发事件 movementX 默认 0」的担心——红队校准注释实测 CDP movement 非零。)

## 3. 审计方法:洗白矩阵

新建 `tests/laundering-matrix.test.ts`,复用 v1.2.1 建立的签名伪造模式(`decodeToken` → 改字段 → `encodeToken` 重签 → `verifyRiskHeaders`)。每个客户端声明字段一行,三分类:

| 判定 | 含义 | 本设计动作 |
|---|---|---|
| **CAUGHT** | 服务端结构性抓到或重导出 | 测试钉住,防回归 |
| **BOUNDED** | 抓不到但损失有界 | 测试钉住边界 |
| **ACCEPTED** | 盲信任,纯环境事实 | 测试钉住 + 注释写明接受理由 |

矩阵初始地图(修复后状态):

| 声明字段 | 判定 | 依据 |
|---|---|---|
| `sl.distanceX` | CAUGHT | 距离对账 ±4px |
| `sl.completed` | CAUGHT | completion 矛盾检查 |
| `sl.humanScore`(大幅) | CAUGHT | 膨胀检查(≥50→须≥45;差≤28) |
| `sl.dtCv`(< 0.08 且 32 点) | CAUGHT | v1.2.1 dtCv 门控 → `sl.uniform_dt` |
| 跨 header(ts/sc/scene/nonce/uid) | CAUGHT | 既有结构检查 |
| `sl.approachedBeforeDrag` | CAUGHT(本设计 Fix 1) | 环快照重导 |
| `sl.zero_movement` 证据 | CAUGHT(本设计 Fix 2) | mv 旗标重建 |
| `sl.humanScore`(小幅 ≤28) | BOUNDED | 膨胀带宽故意留白 |
| `sl.dtCv` 伪造 ≥ 0.08 | BOUNDED | v1.2.1 接受残余 |
| `bh.bh` 行为摘要 | ACCEPTED | 原始事件不进 token 预算;分层(客户端 tracker + 服务端 slider 重导)已覆盖主要画像 |
| `ua.am` 环境掩码 | ACCEPTED | 环境事实;HTTP 一致性 + bitmask 对账(Attack 12)已部分绑定 |
| `ua.st` 采集器状态 | ACCEPTED | 诚实性信号即设计(requiredCollectors 面向真实企业环境限制) |

## 4. Fix 1:approach 环证据(`sl.no_approach` 去盲)

**客户端(engine.ts 组合,slider.ts 不动)**:

- tracker 新增 `snapshotApproachRing(): Array<[number, number, number]>` — 返回环内条目编码为 `[dx, dy, dtBeforeDown]`(相对按下点坐标;`dtBeforeDown = 按下墙钟 - 条目墙钟`,避免 Date.now 与 performance.timeStamp 基混用),条目按环序、上限 16(24 容量环降采样)。
- 引擎 `createSliderSession` 包装器:其 `checkApproached` 闭包在按下时捕获 `(x, y)`(按下页坐标)与 `Date.now()`;`session.end()` 返回 report 后追加 `report.approachRing = isTouch ? null : snapshot(相对按下点)`。
- `types.ts`:`SliderReport` 增加可选字段 `approachRing?: Array<[number, number, number]> | null`。payload 类型是 `Omit<SliderReport, 'pointCount' | 'points'>`,新字段自动随 BH token 走,零编码格式变更。

**服务端(decoder.ts)**:

- `bh.sl.approachRing` 为数组时,用与 tracker **完全相同的谓词**重导:`≥2 条目且 dtBeforeDown ≤ 600` 且 `≥1 条目 hypot(dx,dy) ≤ 90` → `approachedBeforeDrag = true`,否则 `false`(推翻声明,`no_approach` 照罚)。
- 字段缺省 / `null`(touch、老 token)→ 回退声明语义,**零回归**:老 token、未升级集成方、红队 harness 行为全部不变。
- 一致性构造保证:服务端谓词与客户端 `hasRecentApproach` 数学相同,因此**不产生新 FP**——真实用户 600ms 静止后抓取,客户端声明本来就 false,服务端重导结果一致。
- 残余(接受):伪造一条过谓词的环(2 个近点)即可洗白——但与 dtCv 同类,伪造者从"翻转布尔"升级为"合成自洽数据",且环与 trail 起点/时窗的隐式一致性约束抬高成本。

## 5. Fix 2:mv 旗标(`sl.zero_movement` 复活)

**客户端(slider.ts `createSliderSession`)**:

- `move()` 已接收 `mx/my`;session 内部按点记录旗标(1 = `mx===0 && my===0` 已知为零,0 = 已知非零),仅 mouse 会话(touch 时 `move` 不带 mx)在 `end()` 返回的 report 上追加 `report.zeroMvFlags: number[]`。
- `types.ts`:`SliderReport` 增加可选 `zeroMvFlags?: number[]`。

**服务端(slider.ts `reconstructSliderFromCompactTrail` + decoder)**:

- `SliderAnalysisContext` 增加 `zeroMvFlags?: ReadonlyArray<number>`;重建点按旗标赋 `mx/my`(1 → `0,0`;0 → `1,1`),**现有 `mvChecked ≥ 6 && ratio ≥ 0.8` 判定零改动即复活**。
- decoder:`bh.sl.zeroMvFlags` 为数组时传入重建上下文;缺省 → 今日行为(服务端无此码,但不回归)。
- 残余(接受):伪造全 1 旗标可洗白——但客户端 tracker 层的合成事件画像(bh.*)不受影响,且洗白需主动伪造而非被动缺省。

**红队 harness 不接线**(刻意):两个证据路径由单元测试 + demo-lab 测试覆盖;已校准的 7 场景一概不碰,避免无谓的再校准。

## 6. cdp 探针决策(候选 B 折入,不改默认)

探针已存在且廉价(automation.ts:`console.debug` 喂带 getter 的 Error,DevTools/CDP attach 即触发),映射 `auto.cdp_runtime`(45 分,最重信号)。engine.ts 现状 `enableCdpConsoleProbe ?? !isProd` 生产默认关。

**决策:维持默认关闭。** 理由:真人开发者开 DevTools 调试页面时 Runtime.enable 自动 attach → 探针必中 → 45 分直接 BOT_OR_AI,生产 FP 面不可接受且无线上数据佐证。落地动作:README 生产加固特性清单补一条文档——高安全场景(支付确认页等无调试预期的页面)可 `enableCdpConsoleProbe: true` 显式开启。spec 仅记录决策,不改代码。

## 7. 测试计划

### 7.1 洗白矩阵套件(`tests/laundering-matrix.test.ts`)

按 §3 地图逐行落地。关键行:

- **CAUGHT · approach 伪证**:环存在但过不了谓词(空环,或 2 条目距按下点 > 90px)→ 重导 false → `sl.no_approach` 罚分,valid 保持 true(注意:字段**缺失**走声明回退、不罚,回退行为单列一行断言)
- **CAUGHT · approach 过证**:环快照 ≥2 条目 ≤600ms 且 1 个 ≤90px → 重导 true → 无 `sl.no_approach`(真人 FP 回归守卫)
- **CAUGHT · touch 回退**:`approachRing: null` → 声明回退(不罚)
- **CAUGHT · mv 旗标**:32 点 trail 正常位移(dx>0)但旗标全 1(位置动了、hardware movement 为零)→ 服务端 `zero-movement-delta` → `sl.zero_movement`
- **CAUGHT · mv 旗标(真人)**:旗标与位移一致(动了且 movement 非零)→ 无 `sl.zero_movement`
- **ACCEPTED · bh.bh 清零**:清空 BehaviorSummary → valid true、分数随声明(注释写明接受理由)
- **BOUNDED · humanScore +25**:差 ≤28 → valid true(钉住带宽)
- **CAUGHT · 既有行**:distanceX/completed/drift/replay 等快速断言(防未来重构悄然放水;部分与 verify-headers 重复,矩阵内以最小断言为准)

### 7.2 单元回归

- tracker `snapshotApproachRing`:环形缓冲编码正确性(相对坐标、dtBeforeDown 单调、≤16 条)
- 500 组滑块 fuzz(verify-headers 既有用例)必须继续全过——真人 FP 的第一道守卫
- demo-lab 既有测试不受影响(engine 组合改动向后兼容)

## 8. 文档与版本

- README(EN/zh):生产加固特性清单补 `enableCdpConsoleProbe` 文档行(高安全场景 opt-in + DevTools FP 警示);测试计数与 badge 以 `npm test` 实际输出更新。
- 版本 `1.2.1 → 1.3.0`(新增可选 payload 字段,向后兼容 → minor)。

## 9. 验证门禁(完成后全跑)

1. `npm test` — 全过,计数与 README 一致
2. `npm run typecheck` — 干净
3. `npm run build:all -- --clean` — 成功
4. `npm run redteam:browsers` — 7/7(harness 与场景零改动,校准预期不动)
5. `npm run bench:detection` — FPR 0% / TPR 14/14

## 10. 非目标(Non-goals)

- 不为 `bh.bh` 找证据:原始事件流远超 token 预算;客户端 tracker + 服务端 slider 重导的分层已覆盖主要画像,如实标注 ACCEPTED。
- 不翻 `enableCdpConsoleProbe` 生产默认(§6)。
- 不改 compactTrail 三元组编码与 token 编码格式(新证据全为附加可选字段)。
- 不动 v1.2.1 dtCv 门控语义(矩阵钉住现状)。
- 不给红队 harness 接线新证据路径(§5,校准稳定优先)。
