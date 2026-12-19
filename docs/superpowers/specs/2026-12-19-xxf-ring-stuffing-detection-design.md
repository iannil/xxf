# XXF 风控 SDK — 灌料按压检测(ring_stuffing)设计

- 日期:2026-12-19
- 状态:已批准(对话内设计确认;第八轮,用户选定候选 A「闭合最后一个洞」)
- 影响面:`src/sdk/behavior/tracker.ts`(谓词 + 计数)、`src/sdk/core/risk.ts`(权重接线)、单测、`scripts/redteam-browser.mjs`(ring-stuffing-cdp 翻闭合态)、`THREAT-MODEL.md`、两份 README、`package.json`;**decoder / 采集器 / token 结构零改动**
- 前置:v1.7.0 信任门 + 熵尾窗落地;ring-stuffing-cdp 是唯一 PINNED HOLE(trusted 通道灌料,isTrusted 门无效,净 −15);本 arc 用按压形状检测闭合它

## 1. 问题陈述

ring-stuffing-cdp 攻击:拖动前 <600ms 以 3 个 trusted move(40ms 均匀间距、距目标 ≤90px)灌满 approachRing → `hasRecentApproach` 通过 → 客户端声明与服务端重导同时确认假接近,`sl.no_approach` 洗掉(净 −15)。信任门(v1.7.0)只挡非 trusted 喂入,trusted CDP 事件照常入环——洞在**环内容无法区分真接近与灌料**。

可分形:真实接近 = 减速到达 → 停顿瞄准(按下前 ≥100ms 无移动)→ 间距不规则;灌料 = 均匀节奏连续 move → 立即按下。

## 2. 检测谓词(tracker.ts)

pointerdown 时刻(mouse-like:非 touch/pen;且 `ev.isTrusted`——与环内容语义一致)查 `approachRing`,三条件**全部**满足 → `ringStuffingCount += 1`:

1. **密度**:按下前 400ms 窗内环项 ≥3;
2. **无停顿**:按下时刻与窗内最后一项间隔 < 100ms;
3. **机械节奏**:窗内项(从最后一项倒序到窗界)间距 dtCv < 0.35。

计数 ≥1 → `getSummary().ringStuffingCount`;`risk.ts` 新增 `bh.ring_stuffing: [15, 'Press timed like approach-ring stuffing']`,`add(summary.ringStuffingCount >= 1, ...)`。

三条件与 = FP 防线:trackpad 边移边点节奏不规则(条件 3 豁免);hover 即点但节奏不规则(豁免);touch/pen 全豁免(既有 downTouch 语义不变);settle 用户(条件 2 豁免)。

## 3. 验收与传播

- **ring-stuffing-cdp 翻红 → 翻闭合态**:灌料(40ms 均匀、按下紧随)三条件全中 → `bh.ring_stuffing` 15 → 既有 `forbiddenCodePrefixes ['bh.','sl.']` 传感器触发 → spec 翻 `requiredCodes: ['bh.ring_stuffing']` + 注释更新(净账:洗掉的 no_approach −15 换回灌料码 +15,洞轴归零;负控语义完成历史使命,注释改为已修记录)。
- **服务端**:client-only 代码——trusted CDP 攻击者事件走真 tracker,码不可逃;伪造报告路径由既有 bh.bh 盲信 ACCEPTED 边界覆盖。decoder 零改动、零 schema 变化。
- **既有场景零漂移(预注册 STOP)**:ring-stuffing-dom(灌料不入环,谓词无输入)、flood-control / entropy-dilution(无按下)天然免疫;computer-use 若触发灌料码或任何既有场景码漂移 → **STOP 上报,逐场景归因,不得就地锁入**。
- **bench 哨兵(预注册 STOP)**:11 human 全过;Human 8(CDP trusted 回放)700ms/850ms settle 在 400ms 窗外天然干净;任一 human FP → STOP,优先于一切。

## 4. 单测(tracker 直连,TDD)

- 灌料形状(3×40ms 均匀近目标 trusted move + 立即按下)→ `ringStuffingCount ≥ 1`(先红后绿)。
- settle 豁免:同密度、末项后 ≥100ms 按下 → 0。
- 不规则节奏豁免:同密度、无停顿、间距 dtCv ≥ 0.35 → 0。
- touch 按下 / untrusted 按下(trusted move 填环)→ 0。
- 阈值边界:密度 2 项(即使均匀无停顿)→ 0。
- `npm test` 全绿(156 → 新增后实计),既有场景断言零改动。

## 5. 文档与版本

- `THREAT-MODEL.md`:ring-stuffing-cdp 洞行翻「已修(本 arc,场景转闭合态)」;§4 灌料修复方向收口(信任门/尾窗/按压形状三候选全落地,PINNED HOLE 清零);新增一行记录谓词形状与豁免条件(边界表)。
- 两份 README:版本徽章/变更行 `1.8.0`(新增 `bh.ring_stuffing` 检测行),红队构成不变(14/14,ring-stuffing-cdp 转闭合态);测试计数以 `npm test` 实计为准;`package.json` `1.7.0 → 1.8.0`。

## 6. 门禁

`npm test`、`typecheck`、`build:all --clean`、`redteam:browsers`(14/14,翻码后重锁)、`bench:detection`(FPR 0/11 / TPR 15/15 不变),push 盯 CI(含新 bench job)。

## 7. 非目标(Non-goals)

- 不做服务端快照重导灌料谓词(伪造报告路径是既有 ACCEPTED 边界;快照 ages 跨层重导留待真实需求)。
- 不做熵尾窗持续灌料速率检测(1000Hz 真鼠标 FP 脆弱,维持 ACCEPTED)。
- 不做会话派生密钥 / 部署 cookbook(挂起不变)。
- 不动 ring-stuffing-dom / flood-control / entropy-dilution 场景定义。
