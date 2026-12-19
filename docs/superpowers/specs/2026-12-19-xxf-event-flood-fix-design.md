# XXF 风控 SDK — 事件洪泛洞修复(isTrusted 证据门 + 熵尾窗)设计

- 日期:2026-12-19
- 状态:已批准(对话内设计确认;第七轮,用户选定「1 + 2 一起做」)
- 影响面:`src/sdk/behavior/tracker.ts`(两处)、单测、`scripts/redteam-browser.mjs`(两个 PINNED HOLE spec 翻闭合态)、`THREAT-MODEL.md`、两份 README、`package.json`;**decoder / risk / 采集器零改动**
- 前置:v1.6.0 事件洪泛审计(a3863c8/6249b37/0a7653d)钉住三个洞并预注册修复方向;本 arc 落地其中两个(候选 1 + 2),候选 3(trusted 通道独立检测)另开决策 arc

## 1. 问题陈述(v1.6.0 实测洞,锚点已核)

1. **approachRing / lastRaw 无信任门**(tracker.ts:52):`pushCap(approachRing, 24, (lastRaw = {...}))` 在 50ms 节流(:53)与 `trust(ev)`(:54)之前无条件执行——非 trusted 的 DOM 合成 `pointermove` 同样入环并改写 `lastRaw` 基准。下游全链被同一招洗掉:客户端 `hasRecentApproach`(:191-198)→ slider 谓词 `approachedBeforeDrag`(slider.ts:108,`sl.no_approach` 15);快照 `snapshotApproachRing`(:237-239)→ `bh.sl.approachRing` → decoder 独立重导(decoder.ts:331-346)→ 服务端同判;`lastRaw` 消费面(teleport 基准 :43-49、clickWithoutApproach :93-96)同被喂假。
2. **pointerEntropy 全环直方图可稀释**(tracker.ts:177-189,120-cap):先灌 96 高熵角度 move 再机械拖动 → 8-bin 直方图被灌料主导 → `pointerEntropy ≥ 0.35` → `bh.low_pointer_entropy`(risk.ts:249,15)洗掉(net −15)。
3. **不受本 arc 影响**:trusted CDP 灌料(ring-stuffing-cdp,`isTrusted` 门放行 trusted move 且该画像无熵码)——保持 PINNED HOLE,harness 注释 caveat 已在 v1.6.0(0a7653d)写明。

## 2. 变更面(src 仅 tracker.ts 两处)

### 2.1 信任门(tracker.ts:52)

```ts
if (ev.isTrusted) pushCap(approachRing, 24, (lastRaw = { x, y, t: now }));
```

- 传播面(全部自动闭合,零下游改动):`hasRecentApproach` → slider `approachedBeforeDrag`;`snapshotApproachRing` → decoder 重导;hover dwell(:99-103);lastRaw → teleport/clickWithoutApproach 基准。
- **刻意不门**(我们的证据链,不能自断):拖迹运动学采集与 `zeroMv`/teleport 计数、`pointerRing` 喂入(:54)、`trust(ev)` 计数(`bh.untrusted_events`)、`pendingMouseDown`/`clickHolds`。非 trusted 拖动的零移动残余码(30+20)与 untrusted_events(35)保持原样。
- FP 面:真人输入恒 trusted;合法页面脚本合成 move 不再能洗掉接近证据(罕见且可自证,v1.6.0 spec §3 已批注)。

### 2.2 熵尾窗(tracker.ts:177-189)

`pointerEntropy` 从全环改为尾窗 `pointerRing.slice(-N)`(常量 `ENTROPY_WINDOW = 16`)内相邻对直方图;`pointerRing.length < 3` 守卫与 `length ≤ N` 退化(等价现状)保留。语义:机械拖动(throttle 后 ~15 项)主导窗口,一次性灌料被截尾;攻击成本从「拖前一次性灌 96 发」升至「持续灌尾窗」。
- **已知残留(写入 THREAT-MODEL,ACCEPTED 级)**:尾窗内持续灌料仍可稀释(需恒定高频注入,与机械拖动并存时自身可检出);本 arc 不追。
- 参数校准:初始 N=16;预注册调整规则见 §3。

## 3. 校准与翻红程序(预注册)

两轮 calibrate,输出码须两轮一致;与 v1.6.0 锁码逐场景对比:

- `ring-stuffing-dom`:预期 `sl.no_approach` 回归 → forbiddenCodes 翻红(传感器生效)→ spec 翻**闭合态**:requiredCodes `['bh.untrusted_events','bh.zero_movement','sl.zero_movement','sl.no_approach']`,删 forbiddenCodes;注释更新净账(洞洗不动,residuals 85 + no_approach 15 全额)。
- `entropy-dilution`(**仪器修订,规划期实测分析发现**):v1.6.0 尾段为机械滑块拖动(±2px 交替 y → 双 bin 角熵 ≈ 1.0),该尾段在任何窗口配置下都不携带 `bh.low_pointer_entropy`(无灌料基线 slider-evasion 亦无熵码)——尾窗传感器无法在其上复燃;v1.6.0 的 −15 洞账是相对 computer-use 基线的归因而非该尾段自身。修订:尾段改为 computer-use 式低熵扫尾(24 move × 60ms 单向 8px),非灌料时携带该码 → 预期 `bh.low_pointer_entropy` 回归 → 翻闭合态(requiredCodes `['bh.low_pointer_entropy']`,实测锁);**若尾窗边界混入灌料对致 H ≥ 0.35 不翻红** → 预注册降档:N 16 → 12 → 10,逐档重校准(两轮一致才可锁);N=10 仍不翻红 → STOP 上报(机制失效,重新设计)。THREAT-MODEL 如实记录 v1.6.0 洞账归因口径。
- `ring-stuffing-cdp`:**必须零变化**(仍零行为码)——同时充当「isTrusted 门不伤 trusted 证据」负控;任何码出现 → STOP。
- `flood-control`:**必须保持清洁**(尾窗全洪泛 = 高熵;FPR 哨兵);出任何行为码 → STOP。
- 既有 10 场景零回归:尤其 computer-use 仍中 `bh.low_pointer_entropy`(尾窗内无灌料,纯机械流)、humanized 两场景 codes 不变、slider-evasion / touch-drag / synthetic-tap 码不变。
- bench:**11 human 全过**(真人恒 trusted + 真人曲线拖动熵远高于 0.35,尾窗缩窄无伤)、15 bot 不降;任一 human FP → STOP,优先于一切。

## 4. 单测(tracker 直连 + decoder)

- untrusted `pointermove` 不入 `approachRing`、不改写 `lastRaw`;trusted 照旧(正反两向)。
- `hasRecentApproach`:合成灌料 + 机械拖动 → false(v1.6.0 前行为为 true 的反向 pin,先红后绿改断言);trusted 接近 + 拖动 → true 不回归。
- 熵尾窗:构造「高熵前史(>N 项) + 低熵尾」断言低熵命中(≤0.35);「环短于 N」退化等价现状。
- decoder 快照重导:既有行已双向钉住(laundering-matrix.test.ts:14-23 失败环覆盖真声明、:25-34 通过环维持免责)——本 arc 零 decoder 改动,跑全量断言即可,不加新行(伪造报告是另一条已接受的边界,与本 arc 源头修复正交)。另有四处既有测试依赖 untrusted 合成 move 填环/设 lastRaw(tracker.test.ts:107-147、:149-197、:280-319;laundering-matrix.test.ts:46-62 e2e 行),信任门落地后改为既有 listener 捕获 + `isTrusted: true` 注入模式(tracker.test.ts:241-278 先例)——断言语义零变化,仅事件来源转 trusted。

## 5. 文档与版本

- `THREAT-MODEL.md`:两条洞行(ring-stuffing-dom / entropy-dilution)翻「已修(本 arc,场景转闭合态)」;§4 新增 ACCEPTED 残余行「熵尾窗持续灌料」;ring-stuffing-cdp 洞行保留(唯一未修通道,caveat 不变);修复方向段收口(候选 1+2 落地,候选 3 挂起)。
- 两份 README:红队构成文字不变(仍 14/14 = 11 攻击 + 2 人类化 + 1 洪泛审计),版本徽章与变更行 `1.7.0`;`package.json` `1.6.0 → 1.7.0`。

## 6. 门禁

`npm test`(新增单测计入)、`typecheck`、`build:all --clean`、`redteam:browsers`(**14/14,翻码后重锁**)、`bench:detection`(FPR 0/11 / TPR 15/15 不变),push 盯 CI。

## 7. 非目标(Non-goals)

- 不做熵窗口 trusted 加权(方案 B,级联重校准 + 服务端盲信 bh.bh 使收益不可达)。
- 不动 decoder / risk / 采集器 / token 结构;不改既有场景 run 函数与 harness 接线(仅两个 spec 翻码 + 注释)。
- 不做 trusted 通道灌料检测(候选 3:环灌料速率/速度分析,独立决策 arc)。
- 不做会话派生密钥等运营面挂起项。
