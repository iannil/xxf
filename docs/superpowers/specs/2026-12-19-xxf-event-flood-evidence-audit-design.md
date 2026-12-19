# XXF 风控 SDK — 事件洪泛与证据驱逐实测审计设计

- 日期:2026-12-19
- 状态:已批准(对话内设计确认,用户选定第六轮候选 C「事件洪泛/证据驱逐实测」)
- 影响面:`scripts/redteam-browser.mjs`(新增 4 场景)、unit probe(必要时)、`THREAT-MODEL.md`、两份 README、版本号;**本 arc 不动 `src/`**
- 前置:信任边界审计(v1.3.0)钉住了环证据重导与 mv 旗标;v1.5.0 门控 uniform-dt 为 mouse-only;本设计探测证据喂养链对事件洪泛的抵抗力

## 1. 问题陈述(代码读数,实测钉死)

`tracker.ts` 的证据喂养链对事件来源与频率的抵抗力不一,三个结构性疑点:

1. **approachRing 无信任门、无限流**(tracker.ts:52):`pushCap(approachRing, 24, (lastRaw = {...}))` 在 50ms 节流(:53)与 `trust(ev)`(:54)**之前**无条件执行——非 trusted 的 DOM 合成 `pointermove` 同样入环,且不受节流。`hasRecentApproach`(:191-198)只看「600ms 内 ≥2 项 + 一项 ≤90px」。推论:纯 DOM 级机器人在滑块旁派发 2-4 个合成 move,即可让随后拖动的 `approachedBeforeDrag` 声明通过客户端谓词;且 `lastRaw` 被合成事件改写 → 点击链 `clickWithoutApproach`/`teleport` 计数的基准同样被喂假。
2. **服务端重导同被灌料**:v1.3.0 的 `sl.no_approach` 重导读取 `bh.sl.approachRing`(按下时刻 tracker 快照)——快照含灌料项 → 谓词通过 → 服务端也确认假声明。即客户端声明与服务端重导被**同一招**同时洗掉。
3. **pointerRing(熵源)可稀释**(tracker.ts:54,120-cap,50ms 节流):先灌 100+ 高熵角度 move 再做机械拖动 → 8-bin 角度直方图被灌料主导 → `pointerEntropy ≥ 0.35` → `bh.low_pointer_entropy`(risk.ts:46,权重 15)被洗掉。

对照面:**bh.bh 是计数器不是事件列表**,token 无逐出机制——洪泛不驱逐 `bh.sl`(会话作用域),预期无洞,实测确认。

## 2. 测量矩阵(红队场景,测量先行)

### 2.1 `ring-stuffing-cdp` — trusted CDP 环灌料

拖动前 <600ms 在滑块旁(≤90px)以 `cdpMove` 派发 2-4 个 trusted move,然后执行与 `slider-evasion` 同款机械画像拖动。测量:`sl.no_approach` 是否消失;服务端重导是否同样放行(`approachRing` 快照含灌料项);运动学层残余码。

### 2.2 `ring-stuffing-dom` — 非 trusted DOM 合成环灌料

同 2.1,但灌料与拖动全部用页面内 `dispatchEvent(new PointerEvent(...))`(isTrusted=false,零 CDP)。测量:非 trusted 是否真入环(:52 无门);`bh.untrusted_events`(35)与被洗掉的码的**净账**(相对无灌料基线的码差);点击链计数(`clickWithoutApproach` 基准被 `lastRaw` 改写)是否同被洗。

### 2.3 `entropy-dilution` — 熵稀释

先以 CDP 派发 100+ 个 ≥50ms 间隔、角度均匀旋转的高熵 move(pointerRing 填满),再执行机械线性拖动(基线单独跑,确认基线 `bh.low_pointer_entropy` 命中)。测量:稀释后 `pointerEntropy` 读数与码;净账。

### 2.4 `flood-control` — FPR 对照

stealth 上下文 + 单独洪泛(高熵 move 流,无拖动无点击):预期零 `bh.*`/`sl.*`(环境码除外)。**预注册 STOP:出任何行为码 → STOP 上报**(FPR 误伤,修复优先于一切)。

## 3. 预注册判定

- 2.1/2.2 任一实测洗掉 `sl.no_approach`(客户端声明与服务端重导任一被洗即算)→ **洞坐实**:场景**仍然入列钉住**(锁定「灌料后无码」的当前行为,注释标注 `PINNED HOLE — fix pending decision`,与 laundering-matrix 钉 ACCEPTED 边界同款先例),门禁计数随之增长;升级报告附:洞形状(入环条件、所需事件数、是否需要 CDP、净码账)、候选修复方向(证据环加 `ev.isTrusted` 门——与 tracker 既有 `isRecentTouch`/`lastTouchTs` 信任门同款原则;`lastRaw` 同门;FP 分析:合法页面脚本派发的合成 move 罕见,真用户事件恒 trusted)。**本 arc 不动 src**;修不修、怎么修由用户基于数据另开决策 arc。
- 2.3 洗掉 `bh.low_pointer_entropy` → 同上(候选修复:熵窗口截尾至末段 N 项)。
- 2.4 出任何行为码 → STOP(FPR 优先)。
- 全部 BOUNDED/无洞 → 场景按实测码锁定,边界写进 THREAT-MODEL。

## 4. 产物

- 4 个红队场景(锁码后门禁 10/10 → 14/14;门禁同时成为钉住的洞清单的活体展示)
- unit probe(如 e2e 观测不足以下结论:tracker 直连,量 `hasRecentApproach`/熵/计数的精确输入输出)
- `THREAT-MODEL.md` 边界表更新(洞/边界逐条,含净码账)
- 两份 README 场景计数;版本 `1.5.0 → 1.6.0`(新增红队场景 = minor)

## 5. 门禁

`npm test`、`typecheck`、`build:all --clean`、`redteam:browsers`(预期 14/14,按预注册规则校准)、`bench:detection`(FPR 0/11 / TPR 15/15 不变),push 盯 CI。

## 6. 非目标(Non-goals)

- 本 arc 不改 `src/`(修复是数据出来后的独立决策 arc;场景钉住现状而非修复)。
- 不动既有 10 场景断言与 harness 接线。
- 不预设校准结论;出 FPR 误伤(STOP)升级而非就地造机制。
- 不实现会话派生密钥(挂起项不变)。
