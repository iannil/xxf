# XXF 威胁模型(Threat Model)

> 定位:零依赖浏览器指纹 SDK,专抓隐形 AI Agent,服务端无状态验证。本文如实说明每层防什么、不防什么;所有「生效」结论均有红队场景实证(`npm run redteam:browsers`,14 场景 = 11 攻击(含 3 灌料/熵稀释场景:三洞全部闭合,v1.7.0 闭合 ring-stuffing-dom / entropy-dilution、v1.8.0 闭合 ring-stuffing-cdp)+ 2 人类化对照(鼠标 + 触屏)+ 1 洪泛对照(FPR 哨兵),活体门禁)。

## 1. 定位与前提

- **客户端签名,服务端无状态验证**:`secretKey` 在页面 bundle 内(client 端签 token),服务端用同一密钥(或 keyring)离线验证。这是无状态验证的前提,不是缺陷——它定义了 T3 对手的天花板。
- 所有 token 带 HMAC、nonce、scene/challenge/bind 绑定、时间窗(`maxAgeMs`)。

## 2. 对手分级

### T0 — 非篡改自动化(真实 SDK + 脚本输入)
红队矩阵逐层覆盖(env `auto.*` / 行为 `bh.*` / 轨迹 `sl.*` + 服务端重导):Playwright 高层 API、stealth 补丁、raw CDP、computer-use、表单填充、滑块规避(鼠标 `sl.no_approach`;touch `sl.synthetic_trail`(几何层),客户端与服务端 slCodes 一致)、DOM 级合成瞬移点击(`bh.cursor_teleport`)、人类化对照。灌料类攻击(approach-ring 填充 / pointer-ring 熵稀释)由 `ring-stuffing-cdp`、`ring-stuffing-dom`、`entropy-dilution` 场景实测钉住——`ring-stuffing-dom` / `entropy-dilution` 已于本 arc 闭合,`ring-stuffing-cdp` 已于本 arc 以按压形状检测闭合——灌料类三场景全部闭合(结局见 T2 矩阵与 §4)。`npm run redteam:browsers` 为活体门禁(14/14)。

### T1 — stealth 补丁
环境伪装(webdriver/plugins/UA/WebGL)→ `auto.proto_hook` 抓补丁自身原型钩子、`auto.headless_ua` 等;行为层独立于环境层成立(stealth 场景证明:环境洗白后 `bh.*` 仍命中)。

### T2 — 篡改客户端(主动伪造声明)
逐字段洗白矩阵(签名 payload 内伪造;判定语义见信任边界审计 spec 与 tests/laundering-matrix.test.ts):

| 判定 | 字段 |
|---|---|
| CAUGHT | `sl.distanceX`、`sl.completed`、`sl.humanScore`(大幅)、`sl.uniform_dt`(dtCv 门控)、`sl.no_approach`(环证据重导)、`sl.zero_movement`(mv 旗标)、跨 header(ts/scene/nonce/uid) |
| BOUNDED | `sl.humanScore` 小幅(±28 带宽)、`sl.dtCv` 伪造 ≥0.08、`approachRing` 伪造 |
| BOUNDED | `sl.isTouch` 伪报(true 使服务端 uniform-dt 复算跳过;但伪报 false 则照跑触发=CAUGHT,几何层恒不受影响——即 §4 touch 自适应残余) |
| 已修(本 arc) | trusted 通道灌料(ring-stuffing-cdp):按压形状检测 bh.ring_stuffing(15)——400ms 窗内 ≥3 项 + 无 ≥100ms settle + 项间距 dtCv < 0.35 三条件与,灌料节奏直通按下;洞轴归零(v1.6.0 洗掉的 no_approach −15 由灌料码 +15 对答)。豁免面:touch/pen、settle ≥100ms、密度 <3、非 trusted 按下 |
| 已修(本 arc) | pointerEntropy 尾窗(ENTROPY_WINDOW=16)——一次性灌料被截尾,扫尾复燃 bh.low_pointer_entropy;仪器修订:尾段换 computer-use 式扫尾(旧机械拖动尾双 bin 熵 ≈1.0 不携带该码),−15 归因口径修正:v1.6.0 的 −15 为相对 computer-use 基线归因(v1.6.0 尾段自身不携带熵码) |
| 已修(本 arc) | 同灌料走非 trusted DOM 合成 PointerEvent(`ring-stuffing-dom`):approachRing/lastRaw 喂入加 ev.isTrusted 门(tracker.ts:59)——合成灌料不再入环,sl.no_approach 复燃(传感器按预测翻红),DOM 通道 no_approach 轴洗不动;证据交换如实记账:行为级 bh.zero_movement(30,可伪造——攻击者自填 movementX/Y)在该纯 DOM 通道确定性消失(trusted-only lastRaw → rawPointerMoves=0),换得不可洗的 sl.no_approach(15)+ sl.zero_movement(20)+ 不可伪造的 bh.untrusted_events(35),该通道检测 85→70 仍 BOT_OR_AI(v1.6.0 洞账:洞轴净 −15、全加权账净 +70——就此闭合) |
| ACCEPTED | `bh.bh` 行为摘要、`ua.am` 环境掩码、`ua.st` 采集器状态(纯环境事实,token 预算内不可验证) |
| ACCEPTED | 熵尾窗内持续灌料(恒定高频注入)仍可稀释——需与机械拖动并存,自身可检出;暂不追 |

### T3 — 密钥提取者
可伪造一切签名内容。剩余约束全部是运营面:nonce 重放一次性、scene/challenge/bind 绑定、`maxAgeMs` 时间窗、部署方边缘限流、`enableCdpConsoleProbe: true` 高安全场景 opt-in。结构性改进(会话派生密钥,主密钥离开 bundle)已于 v1.9.0 落地:issueSessionKey + verifyRiskHeaders deriveSession(xxf-kid 明文头与密文 kid 由既有 keyId 交叉校验绑定);诚实边界不变——发 key 端点公开,客户端铸造能力不消灭,收益在运营面(轮换 / 按 kid 限流 / 观测 / 按窗失效)。

## 3. mouse/touch 语义表

| 信号 | mouse | touch/pen | 原因与实证 |
|---|---|---|---|
| `sl.*` 轨迹运动学(synthetic trail / robotic-linear / instant-teleport) | ✅ | ✅ 同样生效 | 纯轨迹计算。`touch-drag-slider` 场景实证(v1.5.0 重锁):`sl.synthetic_trail` 客户端与服务端一致,服务端复算 anomalies `[synthetic-y-noise]`;`sl.uniform_dt` 已 mouse-only(见下行) |
| `sl.uniform_dt`(dt 均匀性) | ✅ mouse-only 信号 | ❌ v1.5.0 起门控 | 原理:mouse dt 手驱动(不规则)vs 脚本均匀 dt 可区分;touch dt 由合成器节拍驱动(~16.7ms 近均匀),真人与机器人在 dt 维度不可区分——真机形态 trail 实测触发(FP 修复);真机手指实测见文末真机触控 FPR 实证节(2026-12-19)。touch 逃逸由几何层判决(synthetic trail / robotic-linear / instant-teleport) |
| `bh.cursor_teleport` / 零位移系(依赖 movementX) | ✅ | ❌ `!isTouchLike` 守卫跳过 | touch 无 movementX。非 trusted 合成指针(pointerType=mouse)瞬移(≤30ms 内 >320px)仍计入——`synthetic-tap` 场景实证 |
| `approachedBeforeDrag` | 环证据重导(`tracker.hasRecentApproach`) | claim=true(UX 语义) | 触屏无悬停相位:手指落屏即按下,按下前环为空;证据化会 FP 全部移动端真人 |
| `approachRing` 字段 | 快照(相对按下点,≤16 项) | `null`(声明回退) | 有意设计:写空数组会被服务端谓词判 false → 全量移动端真人误罚(见 spec `docs/superpowers/specs/2026-12-19-xxf-touch-audit-threat-model-design.md` §2.3) |
| 会话完成前提 | pointerup 常规到达 | 页面不得让浏览器抢走手势 | 拖动目标无 `touch-action: none` 时浏览器以滚动接管 → `pointercancel` 替代 `pointerup` → 会话永不结束、无 bh.sl。真实滑块必然设置该属性(否则移动端不可用);redteam touch 场景在场景内注入 |

## 4. 残余与路线

- BOUNDED 残余:伪造 dtCv ≥ 0.08 / 伪造过谓词环(需主动合成自洽数据,成本高于翻转布尔)。
- 灌料修复落地(v1.7.0 收口):两候选修复均已实现——approachRing / lastRaw 喂入加 `ev.isTrusted` 门(tracker.ts:59;tracker 自身 `isRecentTouch` / `lastTouchTs` 信任门同款先例)+ pointerEntropy 尾窗截尾(`ENTROPY_WINDOW=16`);`ring-stuffing-dom` / `entropy-dilution` 两洞按预测复燃传感器并翻红闭合(结局见 T2 矩阵:dom 通道证据交换 85→70 如实记账,entropy −15 归因修正为相对 computer-use 基线)。同轮仪器重剖面一次(家规先例:`v1.4.0` touch-drag-slider dtFn):computer-use 拖段 dt 16→60ms,使尾窗熵由 5 发/2 失的边际 flake 变为确定性命中,并确定性连带命中 `sl.uniform_dt` + `sl.synthetic_trail`(未钉 extras,分数饱和 100)。`ring-stuffing-cdp`(trusted 通道)仍不在两修复覆盖内:trusted move 可穿过 isTrusted 门、该画像亦无熵码可复燃——该方向已于本 arc 落地为按压形状检测 bh.ring_stuffing,场景翻红闭合,灌料类 PINNED HOLE 清零(两处 bh.ring_stuffing extras——computer-use 确定性、raw-playwright 时序竞态——保持未钉,门禁不受影响)。
- 按压形状检测(bh.ring_stuffing)豁免面:touch/pen、settle ≥100ms、密度 <3、非 trusted 按下。FP 残余(如实记账):dtCv 基于事件时间间隔,浏览器按 rAF 节拍合并 pointermove——匀速扫动 + 立即按压(flick-then-click)可产生规则间隔并满足三条件;爆炸半径有界——孤立码 15 < suspiciousThreshold 25(risk.ts)→ ALLOWED,不触发升级;实证面 bench 0/11 与跨浏览器 e2e 全绿。高轮询真鼠标(1000Hz)不构成额外 FP 面(速率不参与谓词)。
- touch 自适应合成残余:平滑曲率 y + 抖动 x + 均匀 dt 的 touch 机器人可逃脱 dt 系(已 mouse-only)与几何系检测——ACCEPTED-bounded,与 mouse 上伪造 dtCv ≥ 0.08 同级(需主动合成自洽数据)。
- ACCEPTED 残余:`bh.bh` 盲信任(原始事件流超 token 预算;客户端 tracker + 服务端 slider 重导分层覆盖主要画像)。
- 已落地(v1.9.0):会话派生密钥——sessionKey = HMAC(serverSecret, 'xxf-session-v1:' ‖ appKey ‖ windowStart ‖ nc),bundle 不含主密钥,服务端零密钥存储;发 key 端点天然公开 → 客户端铸造能力不消灭(边界保留),收益在运营面:轮换/按 kid 限流/观测/按窗失效。

## 混淆档位决策 ADR(2026-12-19)

**决策:维持快档,`--profile=hardened` 为可选高摩擦档**(判据 C1-C5 真值表,预定规则「全真才转正」:C1 红队零锁码漂移 = 满足 / C2 e2e 全绿 = 满足 / C3 verify:obfuscated 双档通过 = 满足 / C4 hardened gzip ≤ 2× 快档 = 不满足(实测 4.80×)/ C5 hardened RE 暴露严格低于快档 = 不满足(三档均 FULL HIT)→ 5 项未全真,不转正)

实测数据(Task 1/2):

| 指标 | 快档 | hardened |
| --- | --- | --- |
| 构建耗时(中位,3 次) | 38.73ms | 735.65ms |
| xxf.min.js raw / gzip | 68,550 B / 27,549 B | 368,632 B / 132,122 B |
| verify:obfuscated | 通过 | 通过 |
| 红队 14/14 | 通过 | 通过(×3,零锁码漂移) |
| e2e | 通过 | 通过(chromium + firefox + webkit 各 24/24;本地 firefox 仅需 `CFFIXED_USER_HOME` 环境变量,系 macOS 27 工具链问题而非产物缺陷) |

- C4 细节:hardened raw 5.38×、gzip 4.80× 快档,远超预定 2× 线;hardened 单次构建 ~0.7–0.8s,远低于预期的 >60s 风险——代价在体积,不在构建时间。
- sdk client/server 产物两档字节一致(55,811 / 32,919 B raw):profile 只影响混淆阶段,子路径产物不受档位选择影响。

RE 探针(固定 ≤15 次 rea 调用/档,目标:ring-stuffing 谓词 + 400ms/100ms/0.35 三阈值):
- plain + shipped map:即时全命中(RE 免费实证——plain 发布面接受事实;rea 1/15)。
- 快档:**FULL HIT**(rea 2/15)——数值谓词(`<=400` / `>=3` / `<100` / `<.35`)明文可 grep、控制流线性可读;守卫字符串需 ~30 行静态 RC4 重实现解出(硬编码 key + 固定旋转 32),解出后 `bh.ring_stuffing` 等自述性信号名直接泄露。
- hardened:**FULL HIT**(rea 2/15)——谓词两个活克隆均纯静态还原,但攻击者成本实质更高:需识别十六进制字面量(`0x190`=400)、暴力破解校验和驱动的 4,174 项字符串表旋转、重实现 per-call-keyed RC4 + 自定义 base64 解码器、解开 2–3 层表达式级算子派发(`a<=b` / `a<b` / `a>=b` 字符串键映射),并剔除死代码注入克隆与 opaque-predicate 诱饵,同样的可读性要在此之后才回归(攻击者草稿码 ~30 行 → ~150 行)。注意:hardened 构建不含 switch 状态机(`switch(` 出现 0 次)——本档「平坦化」为表达式级算子派发 + 死代码克隆注入 + 不透明谓词,非语句级状态机。结论:三档对静态攻击者均 FULL-HIT,混淆改变的是攻击者成本(快档分钟级 → hardened 需先解表再读逻辑),不是秘密性。

诚实边界:混淆是 T3 入门级阻力;平坦化提高的是攻击者定制规避的边际成本,不改变任何信任边界。探针 `recover_javascript_sources`(Wakaru)在三档均记录为 capability_unavailable——系宿主缺其后端二进制的环境限制,非档位性质;Wakaru 对各档的恢复效果未测、未知,不得据此宣称任一档「抗 Wakaru 恢复」。selfDefending/反调试保持关闭(既有取舍)。

## 真机触控 FPR 实证(2026-12-19)

**协议**:四类真人手指手势——点按 ×10(含快速连点)/ 滑块拖动 ×12(慢中快混排)/ 快速滑动 ×10(flick)/ 软键盘输入 ×10;每 rep 全新 SDK 实例(clean-room 页面加载);**预注册 FP 规则** = 任何 rep 出现 bh.*/sl.* 行为码或 verdict > HUMAN。

**设备**:Redmi K60 Pro(mondrian, 23013RK75C),Android 15 / HyperOS 3.0.8(user build),Mi Browser 20.34.1021215(Chromium 135),viewport 412×915 dpr 2.625;生产混淆 bundle(`dist/obfuscated/xxf.min.js`,快档);每族 rep 1 chainOk=true(decodeToken valid)。

**结果**:总 FP **10 / 42**

| 族 | 实跑 | FP | 命中码 |
| --- | --- | --- | --- |
| A 点按 | 10 | 0 | — |
| B 滑块拖动 | 12 | 0 | — |
| C 快速滑动 | 10 | 0 | — |
| D 软键盘输入 | 10 | **10** | `bh.zero_key_hold` ×10(2 条叠加 `auto.coarse_clock` → SUSPICIOUS) |
| **合计** | **42** | **10** | 全在 D 族 |

40/42 verdict=HUMAN;2 SUSPICIOUS(D#1、D#6:`bh.zero_key_hold` 20 + `auto.coarse_clock` 5 = 25)。A/B/C 32 条零 bh.*/sl.* 行为码;B 族 12 条均走活体 `sdk.createSliderSession` 实测(`lastSlider` 12/12 非空,`humanScore=100/100`,`anomalies=[]`,`isTouch=true`,`approachedBeforeDrag=true`,`approachRing=null`,慢 2528–2685ms / 中 1662–1825ms / 快 870–893ms 三档 89–279 点、`dtCv=0.7038–1.3225`,零 `pointercancel`):v1.5.0 uniform-dt mouse-only 门控与触控滑块运动学在真机活体会话上成立。

**环境码附录(非 FP)**:`auto.coarse_clock` ×5(A#7、B#10、B#11、D#1、D#6;首轮未接线 B 族含 B#3/B#6/B#10 共 ×6)——真机 Android `performance.now()` 1ms 精度裁剪 → `samples.every(Number.isInteger)` 间歇成立(automation.ts:98-106);按预注册规则不计 FP,但 +5 分与行为码叠加时把 HUMAN 推成 SUSPICIOUS。

**三角化**:层1 SDK 判定(逐 rep verdict/codes + B 族活体 `lastSlider` 12/12 满 100 分零异常)+ 层2 独立原始事件流(capture 相位录 pointer/touch,B 族每条 87–277 次 `pointermove`、零 `pointercancel`;按键事件不在 capture 层,如实记边界;D 族 events 显示输入框 tap + 完成按钮 tap,无异常,inputLen=15,pasteOrAutofillCount=0,syntheticInputCount=0)+ 层3 unit 与服务端复算回放(D 族 `evaluateRisk` 喂每 rep behavior 摘要:10/10 复现同码同 reasons,`replay-d-unit-output.md`;B 族服务端 `reconstructSliderFromCompactTrail` 复算 32 点 `compactTrail` + `evaluateRisk`:12/12 一致返回 `humanScore=100`、`anomalies=[]`、`HUMAN/0`,`replay-b-server-output.md`;B 族 raw-event sanity:`analyzeSliderTrajectory` 对 B#1 277 点 `dtCv=0.5483` / B#4 276 点 `dtCv=0.466` 正常返回,replay 的 no-approach 为 `approachedBeforeDrag: false` 上下文伪影——活体引擎对 touch 传 `approachedBeforeDrag=true`)。D 族 FP 定性:10/10 `bh.zero_key_hold`(reasons「Synthetic near-zero key hold time (Xms)」,keyHoldAvgMs 3.06–5.25ms,keyHoldSamples 7–18);predicate 精确对应 `risk.ts:256` `khs >= 5 && kh >= 0 && kh < 8`(权重 20);根因 `tracker.ts:150-169` 用 `Date.now()`(1ms 粒度)量 key hold,Android 软键盘(IME)对每次点键派发背靠背的 keydown/keyup → 真人软键盘输入 hold 天然 3–5ms 恒 <8ms;「近零 hold = 合成派发」前提只对硬件键盘成立。**分派(预注册)**:系统性检测缺陷 → 独立修复 arc 提案(下节);本 arc 不动 `src/`。

### 修复 arc 提案(本 arc 不改码)

- **问题**:软键盘(IME)keydown/keyup 背靠背 → 真人 hold 3–5ms → `bh.zero_key_hold` 10/10 FP,且计 20 分(叠加任意 5 分环境码即 SUSPICIOUS)。
- **数据**:`fp-analysis.md` + `fp-cases/D#1..D#10.json` + `reps.jsonl` D 族 10 条 + `replay-d-unit-output.md`。
- **候选修复形状**(留修复 arc 预注册裁定,此处只列线索):
  - (a) hold 阈值按输入来源/键盘类型门控(软键盘 isTrusted + IME 场景豁免,类 v1.5.0 uniform_dt mouse-only 模式);
  - (b) predicate 追加 hold 分布/样本条件(如要求 ≥N 样本均值 <2ms 且与 keyIntervalCv 联合——真软键盘 hold 有 3–5ms 分布且间隔不规则);
  - (c) 软键盘 keydown 采样改用 `performance.now()` 之外……(待评估)。

### 修复 arc 落地（2026-12-19；真机 D 族复测待执行）

- **裁定**: 采用候选 (a) 输入来源/键盘模态门控；不采用 (b)/(c)。(b) 的阈值/分布联合对 Android 时钟粒度与设备差异脆弱，且给 3–5ms 合成 hold 留逃逸面；(c) 不改变 IME 原生背靠背 3–5ms 的事实。
- **实现**: `src/sdk/behavior/tracker.ts` — `isSoftKeyboardInput()` 在 trusted touch/pen 指针模态（`lastTrustedPointerWasTouch`）或 coarse-primary 触屏设备（`navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)')`）下跳过 key-hold 采样（不写入 `keyDownAt`，`keyHoldSamples=0`）；`bh.zero_key_hold` 谓词 `khs >= 5 && 0 <= kh < 8` 与权重 20 不变。`keyPresses`、`keyIntervalCv` 与 `trust` 事件守恒仍照常采集；trusted mouse pointer 事件重新武装采样（混合设备），untrusted touch-like pointerdown 不豁免。
- **回归/门禁**: `tests/tracker.test.ts` 新增 4 项（touch 后软键盘跳过、混合设备鼠标重新武装、coarse-primary 无指针初始豁免、untrusted 不豁免）；`npm test` 182/182、`typecheck`、`build:all -- --clean`、`bench:detection` FPR 0/11 · TPR 15/15（Attack 5 仍保留 `bh.zero_key_hold`）、`redteam:browsers` 14/14、`verify:obfuscated` 通过。
- **诚实边界**: 本轮只有单元/复算门禁，尚无真机 D 族复测数据；coarse-primary 触屏设备上的外接硬件键盘 hold 也会被豁免（移动端该通道让位于 FP 修复，其他信号仍在）；未修改 token 字段格式，`keyHoldSamples=0` 同时使客户端与服务端复算不触发该码。

**诚实边界**:单设备单浏览器;每族 10–12 次是找雷任务,不是置信区间;Mi Browser ≠ Chrome 全集(Chromium 输入管线共享,结论迁移以此为界)。测量过程:harness 在真机会话中经 5 轮修复(loopback XHR 被阻 → LAN;XHR POST 被阻 → 原生 form POST + 303;无参根 URL 重定向;D 族 input readonly 导致 10 条 inputLen=0 无效 rep 删除后重跑得 10 条 inputLen=15;首轮 B 族未接线 `sdk.createSliderSession` 导致活体 `lastSlider` 未运行 → 第 5 轮 `abb6da8` 补齐滑块会话接线、listen 前置与会话头 `ua`/`screen`,在同设备同浏览器补测 B 族 12 次替代首轮 B 族,首轮数据保留于 `reps-session1.jsonl`);期间两次修复验证流量污染(污染行与会话头删除,会话重启)。B 族 `completed=false` 系协议「最左→最右→最左」往返动作净位移回零(`distanceX ≈ -11..-37px`)的预期结果,不影响 `evaluateRisk` 轨迹判定(`anomalies` 与 `humanScore < 45`)。FP 分派为有界系统性缺陷,修复见上文修复 arc 提案与落地节。

## 生产就绪审计(2026-12-20,基线 55750cd)

**方法**:不采信声明,逐项本机复跑门禁 + 远端 CI 交叉核对 + 核心源码逐行审 + 混淆产物 RE 探针复核。审计只读,不改 `src/`。

### 实证核查

| 项 | 结果 |
| --- | --- |
| `npm test` | 182/182(本机复跑) |
| `typecheck` + `build:all --clean` + `verify:obfuscated` | 全部通过(构建 42ms) |
| `bench:detection` | FPR 0/11 · TPR 15/15(本机复跑) |
| 远端 CI `50507980478` | headSha=55750cd(= HEAD),6/6 job 绿(verify Node 20/22/24、browser-e2e、redteam、bench) |
| 混淆产物 RE 探针复核 | 数值谓词 `<=400` / `<.35` 明文可 grep(FULL HIT 与 ADR 自述一致);守卫字符串(`ring_stuffing` 等)不可明文 grep;无 `sourceMappingURL`;默认密钥非明文(入 RC4 表);API 属性名(`secretKey` 等)仍明文(对象键,非密钥值) |
| 密码学逐行审(`hash.ts`/`codec.ts`/`decoder.ts`) | HMAC-SHA256 构造标准(>64B 密钥先哈希);先加密后 MAC(ETM)、128-bit 截断标签;密钥环时序安全比较;CRC 前置廉价拒绝;16KB `maxTokenBytes` DoS 上限;服务端全程 fail-closed;滑块重导防膨胀(distance>4 / completion>12 / humanScore delta>28 均拒绝) |
| M6b 落地复核 | `tracker.ts:48-49,169` 模态门控与上文落地节一致 |

### 三维度结论

- **安全性:生产级(在声明威胁模型内)**。T0–T2 有活体红队闭环(14/14,混淆产物上跑)+ 洗钱矩阵逐字段实证;T3 为如实披露的结构性天花板(§2 与 README「Honest boundary」一致),v1.9.0 会话派生密钥把收益正确收敛到运营面。非阻断项:devDependencies 链存在 moderate 漏洞(vitest/minimatch,仅开发/CI 面;零运行时依赖故不进产物)。
- **可靠性:桌面面生产级;移动端差一个真机闭环**。门禁体系(41 不变量、PBT、洗钱矩阵、fuzz、3 引擎 e2e、3 Node 版本)齐备且全绿于 HEAD;但 M6b 软键盘 `bh.zero_key_hold` FP 修复仅单元/合成门禁,真机 D 族复测未执行(REQUIREMENTS gap #4)——修复未验收。真机证据本身单设备单浏览器(迁移边界见上文真机 FPR 节)。次要:`SDK_VERSION` 与 package 版本漂移(gap #1);README tests badge 178 过期(实际 182);npm 尚未发布(registry 404),无实际生产部署面佐证。
- **可逆向性:按「防逆向」标准未达,且为设计接受的结构性现实**。三档(plain/快档/hardened)对静态攻击者全部 FULL HIT(本审计复核属实),混淆只提高成本、不提供秘密性(见上文 ADR);plain npm 发布面随包携带 7 个 sourcemap(`files` 含 `dist/sdk` 整目录含 `.map`)——源码即时还原,与 ADR「plain 发布面接受事实」一致。积极面:混淆产物无 sourcemap 引用、默认密钥与守卫字符串入 RC4 表、密码函数非标准命名(`hmacSha256`)避开 `hmac` 语义 grep、生产 profile 隐藏评分 oracle。正确表述:「抗逆向延迟 + 服务端强验证」组合达到该架构形态的合理上限;不得宣称「攻击者无法还原检测逻辑」。

### 审计登记的上线前最小待办

1. 真机 D 族 10 次复测(gap #4,需设备手势)——移动端生产级的最后一块证据;【未完成,唯一余项】
2. 统一 `SDK_VERSION` 与 package 版本(gap #1);【已完成 2026-12-20:统一为 `1.11.0`,`tests/build-equivalence.test.ts` 新增版本同步守护测试,漂移即红】
3. 刷新 README tests badge(178 → 182);【已完成 2026-12-20:实际更新为 183(含新守护测试),en/zh 双语 badge 与基准表】
4. npm 发布面 `.map` 排除与否属产品决策(改变发布面须另行评估 downstream 影响),发布前需裁定。【已裁定并完成 2026-12-20:package.json `files` 增加 `!dist/sdk/**/*.map`,npm pack 49 → 42 文件、0 个 map;本地 dist 仍产 map 供构建/调试,发布面不再携带 sourcemap——上文「plain 发布面接受事实」的边界就此收窄为「npm tarball 不含 map,plain JS 本体仍可读」】
