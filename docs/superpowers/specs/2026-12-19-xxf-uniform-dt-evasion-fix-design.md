# XXF 风控 SDK — 服务端 uniform-dt 抑制逃逸窗口修复设计

- 日期:2026-12-19
- 状态:已批准(对话内设计确认,用户选定方案 A)
- 影响面:`src/sdk/crypto/decoder.ts`、`src/sdk/behavior/slider.ts`、单元测试、README 计数、版本号
- 关联:红队 CI 设计 `2026-12-19-xxf-redteam-ci-design.md`(其真实发现暴露了本逃逸窗口)

## 1. 问题陈述

真实红队 CI 的 slider-evasion 场景在开发期确认了一个服务端逃逸窗口:

- 客户端 `downsampleTrail`(slider.ts:6)把滑块轨迹压到 **上限 32 点** 才进 BH token,因此服务端收到的 `compactTrail` 永远 ≤32 点;
- decoder.ts:319 用 `trail.length >= 32` 判定"发生过降采样",并**一刀切** `ignoreUniformDt: true`,跳过服务端 `uniform-dt-cadence` 检查 —— 即 `trail.length >= 32` 在实践中恒等于 `=== 32`,攻击者只需让轨迹原始点数 ≥33(任何真实或合成拖动都满足),服务端 uniform-dt 检查即整体失效;
- 该抑制当初是为了修一个真实的误报:等索引降采样会把真人 60-240Hz 拖动的相邻 dt 抖动平均掉,重建 dtCv 假性跌破 0.08 阈值,导致长轨迹真人被误判。**直接删除抑制不是可选项。**

## 2. 关键洞察

判别"真人平均假象"与"真合成均匀"的证据**已经在签名 payload 里**:

- 客户端在降采样**之前**对原始轨迹计算 `dtCv`(slider.ts:75),并随 BH token 发送(engine.ts:131,full 与 compact 两种形态均携带);
- 服务端 decoder 已经在合并双侧 anomalies(decoder.ts:373),重建产生的 `uniform-dt-cadence` 会自然流入 `sl.uniform_dt`(risk.ts:262,20 分)。

因此无需改 payload 格式,只需把抑制的判据从"发生过降采样"收紧为"降采样 **且** 声明的原始节奏属于人样"。

## 3. 方案(选定:A — dtCv 门控抑制)

### 3.1 核心变更(decoder.ts:317-325)

```ts
const isDownsampled = trail.length >= 32;
const rawDtCv = bh.sl.dtCv;
// 降采样把相邻 dt 抖动平均掉,真人 60-240Hz 拖动(原始 dtCv >= 0.08)可能纯因
// 分桶平均跌破阈值 —— 只在这种情形下抑制 uniform-dt 检查;payload 缺 dtCv
// (旧版本 token)时保守放行。原始节奏本身已均匀(dtCv < 0.08)则均匀是真的,
// 不是平均假象,检查照常执行。
const dtCadenceArtifact =
  isDownsampled && (typeof rawDtCv !== 'number' || rawDtCv >= UNIFORM_DT_CV_THRESHOLD);
serverSliderReport = reconstructSliderFromCompactTrail(trail, bh.sl.targetDistance, 8, {
  approachedBeforeDrag: bh.sl.approachedBeforeDrag,
  ignoreUniformDt: dtCadenceArtifact
});
```

语义表:

| isDownsampled | payload `dtCv` | 抑制? | 理由 |
|---|---|---|---|
| false(< 32 点) | 任意 | 否 | 未降采样,重建 dtCv 即原始证据,一律严格 |
| true | `< 0.08` | 否 | 原始节奏已均匀 → 均匀是真的,必须触发 |
| true | `>= 0.08` | 是 | 人样原始节奏 + 平均后跌破 → 平均假象可信 |
| true | 缺失 / 非数值 | 是 | 旧版本 token 兼容,fail-open |

### 3.2 数学可行性

分桶均值的方差 `σ²(1+(k-1)ρ)/k ≤ σ²`(ρ ≤ 1),故**降采样后 CV ≤ 原始 CV**。于是"声明原始 dtCv < 0.08 ⇒ 重建 dtCv < 0.08"恒成立,严格路径不会漏检。边界情形(CV 相等)出现在桶内完全正相关(相位内 dt 恒定),此时桶 CV = 原始 CV,仍 < 0.08,照常触发。

### 3.3 阈值单一出处(slider.ts)

客户端触发线 slider.ts:94 的内联 `0.08` 提为导出常量:

```ts
export const UNIFORM_DT_CV_THRESHOLD = 0.08;
```

slider.ts:94 与 decoder.ts 新判据共同引用。两侧精确对齐:`dtCv === 0.08` 时客户端不触发(`< 0.08` 才触发)、服务端抑制,无矛盾带。

## 4. 残余攻击面(接受并标注)

完全被篡改的客户端可以伪造 `dtCv >= 0.08` 继续享受抑制。**接受**:该类对手持有签名密钥、可伪造整个 token,现有结构性一致性检查(compactTrail 距离对账、humanScore 膨胀上限、跨 header 校验)本来就是纵深防御的一层。本修复闭合的是**未篡改自动化**(真实 SDK + 均匀节奏调度)的服务端逃逸 —— 这是现实中的绝大多数攻击。decoder.ts 旧注释(317-318)重写时如实标注此残余。

## 5. 测试矩阵(decoder 层单元测试)

复用现有 decoder/server 测试的 token 编码助手,直接签真 token 走 `verifyRiskHeaders`,断言合并后 anomalies 含/不含 `uniform-dt-cadence`:

| # | 场景 | 期望 |
|---|---|---|
| 1 | 32 点均匀 dt trail + 真实 `dtCv: 0.02` | **触发** `uniform-dt-cadence`(逃逸闭合) |
| 2 | 32 点近均匀 trail + 人样 `dtCv: 0.25` | **不触发**(守住真人 FP 回归) |
| 3 | 32 点均匀 trail + payload 删除 dtCv 字段 | 不触发(旧 token fail-open) |
| 4 | 10 点均匀 trail(< 32,未降采样) | 触发(严格路径与 dtCv 无关,行为不变) |
| 5 | `dtCv: 0.08` 边界 | 不触发(与客户端触发线对齐) |

用例 4 若现有测试已覆盖严格路径,可并入/引用,不重复造。

## 6. 文档与版本

- 新增本 spec 文档(即本文件)。
- 单测新增 → 两份 README(EN/zh-CN)的测试 badge 与计数(当前 132)同步更新为实际新值。
- `package.json` 版本 `1.2.0 → 1.2.1`(patch:检测逻辑变更,无 API 变更)。

## 7. 验证门禁(完成后全跑)

1. `npm test` — 全过,计数与 README 一致
2. `npm run typecheck` — 干净
3. `npm run build:all -- --clean` — 成功
4. `npm run redteam:browsers` — 7/7(slider-evasion 31 点 < 32,严格路径行为不变,校准不受影响)
5. `npm run bench:detection` — FPR 0% / TPR 14/14(Attack 6/7 依赖 `sl.uniform_dt`,必须仍全过)

## 8. 非目标(Non-goals)

- 不做 pointCount 回填与 `trailCv ≈ rawCv/√k` 收缩跨检(方案 B)——对完全控制 token 的对手无效,统计裕度在 CDP 抖动下难调,复杂度收益比差。
- 不改客户端 `uniform-dt-cadence` 触发逻辑(原始轨迹分析无抑制,本来正确)。
- 不改 compactTrail 编码格式 / payload 结构。
- 不新增红队实时场景:单元测试是本修复的正确验证层级(确定性、双向覆盖);现有 slider-evasion 场景(刻意 31 点)继续覆盖严格路径的端到端行为。
