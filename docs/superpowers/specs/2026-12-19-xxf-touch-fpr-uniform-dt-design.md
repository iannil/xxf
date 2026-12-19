# XXF 风控 SDK — Touch FPR 对称验证与 uniform-dt 信号语义修正设计

- 日期:2026-12-19
- 状态:已批准(对话内设计确认,用户选定第五轮候选 A「touch-FPR 对称验证」)
- 影响面:`src/sdk/behavior/slider.ts`、`src/sdk/core/engine.ts`、`src/sdk/crypto/decoder.ts`、`src/sdk/types.ts`、`scripts/redteam-browser.mjs`(+1 场景)、`scripts/bench-detection.mjs`、单测、`THREAT-MODEL.md`、两份 README、版本号
- 前置:v1.4.0 touch 实测审计(`2026-12-19-xxf-touch-audit-threat-model-design.md`)钉住了 touch TPR,本设计补对称的 FPR 证据并修正暴露出的信号语义问题

## 1. 问题陈述

`slider.ts:103` 的 uniform-dt 判定是 dtCv 单条件(`dts.length >= 8 && dtCv < UNIFORM_DT_CV_THRESHOLD`),无几何联合门控。该信号在 mouse 上成立(手驱动 dt 天然不规则 vs 脚本均匀 dt);在 touch 上**原理性失效**:真人 pointermove 由合成器节拍驱动(dt ≈ 16.7ms 近均匀),与机器人合成均匀 dt 在 dt 维度不可区分。推论:每个拖动滑块的真人手机用户都可能吃 `uniform-dt-cadence`(-26 分 + anomaly)。

验证缺口:bench-detection 只有 mouse 痕迹(`humanSlider()`),红队对照 `humanized-bezier` 也是 mouse-only——v1.4.0 的 touch 覆盖只验证了 TPR(机器人被抓住),没有对称的 FPR 证据(真人不被误伤)。与项目「FPR 0%」立身之本冲突。

## 2. 测量先行(两层数据,预注册规则)

### 2.1 Unit 层(精确,补充 harness 不可达的精度)

直接喂 `analyzeSliderTrail` 真机形态 trail:dt 严格 16.7ms 均匀(dtCv ≈ 0)+ 自然曲率 bezier y(非交替白噪声)+ 手驱 x 速度轮廓(ease-in-out)。

**预注册**:若触发 `uniform-dt-cadence`(代码读数预期:会,`slider.ts:103` 单条件)→ FP 坐实,进入修复;若不触发 → **STOP**:分析器存在未见的门控,停下重新评估,不得继续修复路径。

### 2.2 E2E 层(harness 可达的全链证据)

trusted CDP touch 慢拖(自然几何 + 确定性低 dtCv 节奏,复用 v1.4.0 的 `cdpTouchDrag` + 场景内 `touch-action: none` 注入)→ 量 verdict / codes / 服务端复算全链。

**harness 局限(如实记录)**:CDP 往返抖动(~17ms 绝对值)使小 dt 派发的 dtCv 双峰跳动(v1.4.0 round-3 bisect 实测 0.019 ↔ 0.094),无法复现真机 16.7ms 节奏;E2E 用大 dt(≥200ms)拿到确定性低 dtCv,精度由 Unit 层补齐。两层结论合并解读。

### 2.3 对照面(防「修复重开逃逸洞」)

同一测量批内跑既有 touch 逃逸画像(线性 X + 交替 Y),确认几何层检测(`synthetic-y-noise` 等)在 uniform-dt 移除后**独立于 dtCv 仍然触发**(A2 数据预显示成立,以实测为准)。

## 3. 修复形状(按实测选择,规则预注册)

### 3.1 首选:uniform-dt 门控为 mouse-only 信号

- **client**:`SliderAnalysisContext` 增 `isTouch?: boolean`(slider session 已知 pointerType,engine 传入);`slider.ts:103` 门控改为 `!context.ignoreUniformDt && !context.isTouch && ...`。
- **server**:bh.sl 序列化可选字段 `isTouch?: boolean`(v1.3.0 证据字段同款模式);decoder 的 dtCadenceArtifact 门控追加 `bh.sl.isTouch === true` 时跳过 uniform-dt 复算。**字段缺失 = 旧客户端/旧 payload = 现行为**(零回归承诺)。
- **洗白性质**(进洗白矩阵):伪报 `isTouch: false` → 服务端照跑 uniform-dt 检查 → 均匀 dt 触发(CAUGHT);如实报 true → 由几何层判决(几何层不受该字段影响)。

### 3.2 形状选择规则(预注册)

- 若 2.3 实测确认几何层单独抓住既有 touch 逃逸画像 → 锁形状 3.1。
- 若几何层单独抓不住(逃逸画像在 uniform-dt 移除后零 `sl.*`)→ 回退**形状二**:`dtCv < threshold && xSpeedCv < 0.12` 联合门控(不区分 pointerType,不序列化新字段)。
- 两形状的共同残余(如实进 THREAT-MODEL):touch 上自适应合成空间噪声(平滑曲率 y + 抖动 x + 均匀 dt)的机器人逃脱 dt 系检测——ACCEPTED-bounded,与 mouse 上「伪造 dtCv ≥ 0.08」同类。

## 4. 场景 / bench / 测试变更

### 4.1 新增 `humanized-touch` 对照场景(FPR 哨兵进活体门禁)

镜像 `humanized-bezier` 结构:stealth 上下文(`STEALTH_INIT` verbatim)+ 自然几何 touch 拖动(bezier y、ease x、确定性低 dtCv 派发)。预期:零 `sl.*`/`bh.*`,verdict ≤ SUSPICIOUS。按两轮 calibrate + observed-both-runs 规则锁定;门禁从 9/9 变 **10/10**(8 攻击 + 2 对照)。

### 4.2 `touch-drag-slider` 重新校准锁码

修复后 uniform_dt 对 touch 不再触发,预期锁 `sl.synthetic_trail` 单码(serverRequired 保持,服务端 `synthetic-y-noise` anomaly 对应);若实测不同,按预注册规则以实测码重锁。`cdpTouchDrag` + `touch-action` 注入 + 200ms 派发保持不变(几何检测与 dt 无关,200ms 的确定性余量继续有效)。

### 4.3 bench-detection 增 touch 痕迹

- 真人形态 touch trace(dt 16.7ms 均匀 + 自然几何):**修复后必须零码**(FPR 侧);
- 机器人形态 touch trace(线性 X + 交替 Y + 均匀 dt):必须仍被抓住(TPR 侧);
- mouse 全部既有痕迹:零变更(字段缺失回退保证)。

### 4.4 单测与洗白矩阵

- analyzer:isTouch 门控(touch + 真人形态 → 无 uniform-dt;mouse 同 trail → 仍触发,证信号语义差异被精确保留);
- decoder:`isTouch: true` 跳过 uniform-dt 复算;字段缺席 → 现行为(pin);
- 洗白矩阵新行:伪报 `isTouch: false` + 均匀 dt touch trail → 服务端 `uniform-dt-cadence` CAUGHT。

### 4.5 文档与版本

- `THREAT-MODEL.md`:mouse/touch 语义表 uniform-dt 行改为 mouse-only(含「touch 上 dt 维度不可区分」的原理句 + harness 双峰数据引用);T0 码表更新;残余补自适应合成 bounded 项;场景计数同步。
- 两份 README:场景数(10 = 8 攻击 + 2 对照)、测试计数按 `npm test` 实际输出、版本徽章。
- 版本 `1.4.0 → 1.5.0`(序列化字段 + 检测语义变更 = minor)。

## 5. 门禁

`npm test`、`typecheck`、`build:all --clean`、`redteam:browsers`(**10/10**,按预注册规则校准)、`bench:detection`(FPR 0% / TPR 14/14 + 新 touch 痕迹全过),push 盯 CI。

## 6. 非目标(Non-goals)

- 不动几何系检测(synthetic-y-noise / robotic-linear / instant-teleport / y-偏差评分)的既有门控与阈值。
- 不给 mouse 路径任何行为变更(`isTouch` 缺席回退保证;mouse 上 uniform-dt 语义原样)。
- 不造更复杂的联合门控作为首选(可被自适应绕过的复杂度不加;形状二仅作几何层不足时的回退)。
- 不实现会话派生密钥(挂起项不变)。
- 不预设校准结论:Unit 层若真人形态不触发 uniform-dt → STOP 重新评估;场景校准按 observed-both-runs,出洞升级而非就地造机制。
