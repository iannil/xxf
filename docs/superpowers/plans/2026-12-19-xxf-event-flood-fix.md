# 事件洪泛洞修复(isTrusted 证据门 + 熵尾窗)实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 v1.6.0 钉住的事件洪泛洞修复:approachRing/lastRaw 信任门 + pointerEntropy 尾窗,两个 PINNED HOLE 场景翻红后翻闭合态,ring-stuffing-cdp 作为负控保持洞态,版本 1.7.0。

**Architecture:** tracker.ts 仅两处改动(信任门 + 尾窗常量);快照/decoder 重导自动继承,下游零改动。四个既有测试依赖 untrusted move 填环,统一转为 listener 捕获 + `isTrusted: true` 注入(既有先例 tracker.test.ts:241-278)。entropy-dilution 场景尾段做仪器修订(旧尾段双 bin 熵 ≈ 1.0 不携带熵码,传感器无法在其上复燃——spec §3 修订)。校准两轮一致才锁码。

**Tech Stack:** 既有 vitest 单测(jsdom)、`scripts/redteam-browser.mjs` 活体门禁(--calibrate 双轮)、bench FPR/TPR 套件、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-event-flood-fix-design.md`(含 §3 仪器修订)

## Global Constraints

- **src 仅 tracker.ts 两处**(信任门 + 熵尾窗);decoder / risk / 采集器 / token 结构零改动。
- **版本 `1.6.0 → 1.7.0`**;零运行时依赖。
- 预注册 STOP(任一触发即上报,不得就地造机制):`ring-stuffing-cdp` 出任何新 bh.*/sl.* 码;`flood-control` 出任何行为码;bench 任一 human FP;熵 N 降档至 10 仍不翻红;任一翻码场景双轮码不一致。
- 校准两轮输出码完全一致才可锁码;`auto.coarse_clock` 环境翻转不阻塞(已知非确定项)。
- 既有场景 run 函数零改动,**唯一例外** `runEntropyDilution` 尾段仪器修订(Task 2,spec §3 修订授权)。
- 熵尾窗常量 `ENTROPY_WINDOW = 16`;降档阶梯 16 → 12 → 10。

---

### Task 1: tracker 信任门 + 熵尾窗 + 单测(TDD)

**Files:**
- Modify: `src/sdk/behavior/tracker.ts:52`(信任门)、`src/sdk/behavior/tracker.ts:177-189`(熵尾窗)
- Modify: `tests/tracker.test.ts`(2 个新测试 + 3 处既有测试转 trusted)
- Modify: `tests/laundering-matrix.test.ts:46-62`(e2e 行转 trusted)

**Interfaces:**
- Consumes: `pushCap`(tracker.ts:10)、`pointerRing`/`approachRing`/`lastRaw`(tracker.ts:22-24)、既有 listener 捕获模式(tracker.test.ts:244-255)
- Produces: `hasRecentApproach` 对合成灌料返回 false;`getSummary().pointerEntropy` 只反映尾窗;`ENTROPY_WINDOW` 常量。decoder/risk 零改动,无新接口。

- [ ] **Step 1: 写失败测试(TDD,两个新 `it`,插在 tracker.test.ts 的 WebKit touch 测试之后)**

```ts
  it('excludes untrusted synthetic pointermove from approachRing/lastRaw; trusted moves still count (event-flood fix spec §2.1)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});
    try {
      const tracker = createBehaviorTracker();
      tracker.start();
      // Pre-fix pin (v1.6.0 audit ring-stuffing-dom): this exact stuffing returned true —
      // synthetic moves laundered approach evidence. Post-fix it must stay false.
      for (const [dx, dy] of [[14, -8], [-10, 12], [8, 6]]) {
        vi.advanceTimersByTime(60);
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: 100 + dx, clientY: 100 + dy, pointerType: 'mouse' }));
      }
      expect(tracker.hasRecentApproach(100, 100)).toBe(false); // RED pre-fix, GREEN post-fix
      expect(tracker.snapshotApproachRing(0, 0, Date.now()).length).toBe(0); // ring untouched
      // lastRaw must not be set by untrusted moves: a click at the stuffed location
      // still counts as without-approach (pre-fix the fresh synthetic lastRaw exempted it)
      window.dispatchEvent(new MouseEvent('click', { clientX: 100, clientY: 100, detail: 1 }));
      expect(tracker.getSummary().clickWithoutApproachCount).toBe(1); // RED pre-fix, GREEN post-fix
      // Negative control: identical trusted geometry must still satisfy the predicate
      vi.advanceTimersByTime(700); // leave the 600ms window behind
      const emit = (extra: Record<string, unknown>) => {
        vi.advanceTimersByTime(60);
        listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', ...extra } as unknown as Event);
      };
      emit({ clientX: 114, clientY: 92 });
      emit({ clientX: 90, clientY: 112 });
      emit({ clientX: 108, clientY: 106 });
      expect(tracker.hasRecentApproach(100, 100)).toBe(true);
      expect(tracker.snapshotApproachRing(0, 0, Date.now()).length).toBe(3);
      tracker.stop();
    } finally {
      addSpy.mockRestore();
      rmSpy.mockRestore();
    }
  });

  it('scores entropy over the trailing window so a one-shot flood ahead of a robotic tail can no longer dilute it (event-flood fix spec §2.2)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const tracker = createBehaviorTracker();
    tracker.start();
    // 24 high-entropy moves (8 directions rotating) + 20 single-direction robotic tail:
    // pre-fix the 44-entry full ring dilutes H above 0.35; post-fix the trailing
    // ENTROPY_WINDOW=16 entries are all tail -> H = 0 -> bh.low_pointer_entropy zone.
    const dirs: Array<[number, number]> = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    for (let i = 0; i < 24; i++) {
      vi.advanceTimersByTime(60);
      const [ux, uy] = dirs[i % 8];
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 200 + i * 2 * ux, clientY: 200 + i * 2 * uy }));
    }
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(60);
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 300 + i * 10, clientY: 300 }));
    }
    expect(tracker.getSummary().pointerEntropy).toBeLessThan(0.35); // RED pre-fix, GREEN post-fix
    tracker.reset();
    // Degenerate: short ring (<= ENTROPY_WINDOW) keeps today's full-ring semantics
    for (const [clientX, clientY] of [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0], [15, -15]]) {
      vi.advanceTimersByTime(60);
      window.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }));
    }
    expect(tracker.getSummary().pointerEntropy).toBeGreaterThan(1);
    tracker.stop();
  });
```

- [ ] **Step 2: 跑新测试验证失败**

Run: `npx vitest run tests/tracker.test.ts 2>&1 | tail -15`
Expected: 2 个新 it FAIL(第一个 `hasRecentApproach` 收到 true / `clickWithoutApproachCount` 0;第二个 `pointerEntropy ≥ 0.35`),既有测试全 PASS。

- [ ] **Step 3: 三处既有 tracker 测试 + laundering e2e 行转 trusted(断言语义零变化,仅事件来源)**

统一模式(先例 tracker.test.ts:241-278):每处在 fake-timer 设置后、`createBehaviorTracker()` 之前插入 spy,pointermove 循环改经捕获 listener 派发 trusted 普通对象,click 派发保持不变,`tracker.stop()` 后 `finally` 里 `mockRestore`。三处 tracker 测试的替换要点:

1. **:107-147(zero-mv teleport 套件)**:spy 插入到 `tracker.start()` 前;循环 :113-119 改为:
```ts
    for (let i = 0; i < 8; i++) {
      vi.advanceTimersByTime(20);
      listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: 10 + i * 12, clientY: 10 + i * 5, movementX: 0, movementY: 0 } as unknown as Event);
    }
```
(原 `Object.defineProperty(movementX/Y, 0)` 的语义由普通对象字段携带——tracker.ts:47 读 `pe.movementX === 0` 同样命中。)
2. **:149-197(natural approach 套件)**:同上插入 spy;循环 :173-183 改为:
```ts
    let prevX = 110;
    let prevY = 105;
    for (let i = 1; i <= 8; i++) {
      vi.advanceTimersByTime(16 + (i % 3) * 4);
      const nextX = prevX + 4;
      const nextY = prevY + 2;
      listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: nextX, clientY: nextY, movementX: nextX - prevX, movementY: nextY - prevY } as unknown as Event);
      prevX = nextX;
      prevY = nextY;
    }
```
3. **:280-319(hover-pause 套件)**:同上插入 spy;循环 :293-299 改为:
```ts
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(20);
      listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: 118 + i * 6, clientY: 118, movementX: 6, movementY: 0 } as unknown as Event);
    }
```
4. **laundering-matrix.test.ts:46-62(e2e 行)**:在 `createRiskSDK(...)` 之前插入同样的 spy 两行(spy 必须先于 `init()` 挂 listener);三次 `window.dispatchEvent(new MouseEvent('pointermove', ...))` 改为:
```ts
    for (const [x, y] of [[180, 290], [195, 298], [205, 302]]) {
      listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: x, clientY: y } as unknown as Event);
    }
```
`afterEach` 无需动(spy 在各自 it 内 restore;该文件 describe 无 fake timers,可省 advanceTimers)。

- [ ] **Step 4: 实现信任门(tracker.ts:52)**

```ts
    // Trust-gate the evidence ring + lastRaw (event-flood fix spec §2.1): untrusted
    // synthetic pointermove must not fabricate approach evidence or rewrite the
    // teleport/click baselines. Kinematic trail, pointerRing (entropy source) and
    // trust(ev) counters deliberately stay untrusted-inclusive — they ARE the evidence
    // chain for untrusted drags (zero-movement + untrusted_events must keep firing).
    if (ev.isTrusted) pushCap(approachRing, 24, (lastRaw = { x, y, t: now }));
```

- [ ] **Step 5: 实现熵尾窗(tracker.ts:177-189,常量放文件顶部常量区 pushCap 附近)**

```ts
// Trailing-window entropy (event-flood fix spec §2.2): a one-shot high-entropy flood
// ahead of a robotic tail used to dilute the 120-cap ring below the 0.35 code threshold
// (risk.ts). Scoring only the last ENTROPY_WINDOW entries makes the most recent segment
// dominate; shorter rings degrade to the full-ring computation. Residual: continuous
// in-window stuffing still dilutes (ACCEPTED — THREAT-MODEL).
const ENTROPY_WINDOW = 16;
```

```ts
  const pointerEntropy = (): number => {
    const ring = pointerRing.length > ENTROPY_WINDOW ? pointerRing.slice(-ENTROPY_WINDOW) : pointerRing;
    if (ring.length < 3) return 0;
    const bins = new Uint16Array(8);
    let count = 0;
    for (let i = 1; i < ring.length; i++) {
      const dx = ring[i].x - ring[i - 1].x, dy = ring[i].y - ring[i - 1].y;
      if (dx || dy) { bins[Math.min(7, Math.floor(((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2)) * 8))] += 1; count += 1; }
    }
    if (!count) return 0;
    let h = 0;
    for (const b of bins) if (b > 0) h -= (b / count) * Math.log2(b / count);
    return round(h, 3);
  };
```

- [ ] **Step 6: 全量单测**

Run: `npm test 2>&1 | tail -6`
Expected: **16 files / 156 tests 全 PASS**(154 + 2 新)。若三处转 trusted 的既有测试仍红,先查 spy 是否先于 `tracker.start()` 安装——不得改断言数值。

- [ ] **Step 7: Commit**

```bash
git add src/sdk/behavior/tracker.ts tests/tracker.test.ts tests/laundering-matrix.test.ts
git commit -m "feat(tracker): isTrusted evidence-ring gate + trailing-window entropy (event-flood fix §2)

approachRing/lastRaw feed now requires ev.isTrusted — synthetic moves can
no longer fabricate approach evidence or rewrite teleport/click baselines;
snapshot and server re-import inherit the gate at the source. pointerEntropy
scores the trailing ENTROPY_WINDOW=16 entries so a one-shot flood ahead of a
robotic tail no longer dilutes the code below 0.35. Kinematic trail,
pointerRing and trust(ev) counters stay untrusted-inclusive by design.
Four legacy tests converted to trusted-event injection (listener capture);
assertion semantics unchanged."
```

---

### Task 2: 重建 + 双轮校准 + 仪器修订 + 翻码 + 严格门 14/14

**Files:**
- Modify: `scripts/redteam-browser.mjs`(runEntropyDilution 尾段 + ring-stuffing-dom/entropy-dilution/ring-stuffing-cdp 三个 spec 注释与锁码)

**Interfaces:**
- Consumes: Task 1 的 src 改动(**dist 必须重建**——本 arc 动了 src,与 v1.6.0 不同);门禁语义(redteam-browser.mjs:29-43)
- Produces: 翻码后的闭合态 spec(新锁码)、修订后的 `runEntropyDilution`、严格门 14/14

- [ ] **Step 1: 重建 dist + 第一轮 calibrate**

Run: `npm run build:all -- --clean 2>&1 | tail -2`
Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -17`

逐条核对(预注册):
- `ring-stuffing-dom` 必须出现 `sl.no_approach`(传感器复燃)。未出现 → **STOP**(信任门分析有误)。
- `ring-stuffing-cdp` 必须保持零 bh.*/sl.(负控)。出码 → **STOP**。
- `flood-control` 必须零行为码。出码 → **STOP**。
- `entropy-dilution` 按 §3 分析预期**无** `bh.low_pointer_entropy`(旧尾段不携带)——此为预期结果,进入 Step 2 仪器修订;若意外出现 → 照旧翻码,跳过 Step 2。
- 其余 10 场景码与 v1.6.0 锁码逐字一致(computer-use 仍含 `bh.low_pointer_entropy`;humanized 两场景 codes 不变)。**任何漂移 → STOP 上报**(可能是信任门改变了合成路径的证据链,须逐场景归因后由用户裁决,不得就地锁入)。

- [ ] **Step 2: runEntropyDilution 尾段仪器修订(spec §3 修订授权)**

替换函数体中 `const t = centers().thumb;` 起至 `await cdpDrag(cdp, pts, () => 16);` 止的整段为:

```js
  // Measurement (event-flood fix round, instrument amendment — spec §3): 96 high-entropy
  // trusted moves (angle-rotating circle, >=58ms apart so every move counts) fill
  // pointerRing (120-cap), then a LOW-ENTROPY computer-use-style sweep tail (24 moves,
  // 60ms apart, single direction) carries bh.low_pointer_entropy when not diluted. The
  // v1.6.0 tail (robotic slider drag, ±2px alternating y) sits at 2-bin entropy ≈ 1.0 —
  // it never carries the code in any window configuration, so the trailing-window sensor
  // could not fire on it; the v1.6.0 −15 was measured against the computer-use baseline.
  await cdpMove(cdp, 420, 360);
  for (let i = 1; i <= 24; i++) {
    await cdpMove(cdp, 420 + i * 8, 360);
    await sleep(60);
  }
```

(`centers()`/`RT_GEOMETRY` 若因此不再被本函数引用,保留 import 不动——其他场景仍在用。)然后:

Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -17`(修订后第一轮)
Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -17`(修订后第二轮)

判定:两轮 `entropy-dilution` 码一致且含 `bh.low_pointer_entropy` → Step 3;两轮一致但**无**熵码 → 降档 `ENTROPY_WINDOW` 16 → 12 重跑 `npm run build:all -- --clean` + 双轮,仍无 → 10,仍无 → **STOP**;两轮不一致 → **STOP**。
同时记录:`ring-stuffing-dom` 两轮是否稳定含 `sl.no_approach`(不稳定 → STOP)。

- [ ] **Step 3: 翻码(三处 spec)**

1. **ring-stuffing-dom → 闭合态**(替换 requiredCodes 行、删除 `forbiddenCodes` 行、注释整段替换):
```js
      // flipped 2026-12-19 (event-flood fix round): the isTrusted evidence-ring gate
      // (tracker.ts:52) landed — synthetic stuffing no longer enters approachRing/lastRaw,
      // and sl.no_approach re-fired exactly as the pinned sensor predicted (v1.6.0 hole:
      // stuffing laundered it to net −15 on the DOM channel). Closed state: laundering no
      // longer moves the no_approach axis; the untrusted drag still pays its zero-movement
      // evidence (35+30+20) on top of the restored no_approach (15).
      requiredCodes: ['bh.untrusted_events', 'bh.zero_movement', 'sl.zero_movement', 'sl.no_approach'],
      softCodes: []
```
2. **entropy-dilution → 闭合态**(同型替换;若实测多出其他 bh.*/sl.* 码 → **STOP** 上报而非就地锁入):
```js
      // flipped 2026-12-19 (event-flood fix round, amended instrument): trailing-window
      // entropy (ENTROPY_WINDOW=16, tracker.ts) landed — the sweep tail re-fires
      // bh.low_pointer_entropy that the full-ring flood diluted away in v1.6.0 (−15 was
      // measured against the computer-use baseline). Closed state on the diluted axis;
      // continuous in-window stuffing remains ACCEPTED (THREAT-MODEL).
      requiredCodes: ['bh.low_pointer_entropy'],
      softCodes: []
```
3. **ring-stuffing-cdp 注释更新**(锁码不变,注释替换 Sensor caveat 段):
```js
      // tracker.ts:52). Fix-round negative control: the trust gate landed and this row
      // stayed green as predicted — trusted CDP moves pass the gate, so the trusted-channel
      // hole persists, un-sensed by the landed fixes (needs stuffing-rate/velocity
      // direction; spec flip stays manual).
```

- [ ] **Step 4: 严格门 14/14 + Commit**

Run: `npm run redteam:browsers 2>&1 | tail -15` → **14/14 scenarios passed**,exit 0。

```bash
git add scripts/redteam-browser.mjs
git commit -m "test(redteam): flip ring-stuffing-dom / entropy-dilution to closed state; entropy-dilution sweep-tail instrument amendment

The trust gate re-fires sl.no_approach on the DOM channel (pinned sensor
tripped as predicted) and the trailing-window entropy re-fires
bh.low_pointer_entropy on the amended sweep tail. The v1.6.0 robotic-drag
tail never carried the entropy code in any window configuration (2-bin
alternating-y ≈ 1.0), so the scenario tail was replaced with the
computer-use-style profile the v1.6.0 −15 was measured against.
ring-stuffing-cdp stays a PINNED HOLE as negative control: trusted moves
pass the gate, sensing needs a stuffing-rate direction (pending decision).
Strict gate 14/14."
```

---

### Task 3: THREAT-MODEL 闭合 + README + v1.7.0

**Files:**
- Modify: `THREAT-MODEL.md`、`README.md`、`README.zh-CN.md`、`package.json`

**Interfaces:**
- Consumes: Task 2 最终锁码与实测码账;Task 1 的 `npm test` 实际计数(156)
- Produces: 无代码接口

- [ ] **Step 1: THREAT-MODEL.md**

读当前文件定位后按此改(保持表格列形状):
1. 头部横幅场景数不变(仍 14 = 11+2+1);版本口径出现 `1.6.0` 的"当前版本"行 → `1.7.0`(历史锚 `v1.6.0 钉住` 类保留)。
2. §2 矩阵两行翻闭合态(替换行文,保留列形状):
   - ring-stuffing-dom 行 → `| 已修(本 arc) | approachRing/lastRaw 喂入加 ev.isTrusted 门(tracker.ts:52)——合成灌料不再入环,sl.no_approach 复燃(传感器按预测翻红),DOM 通道 no_approach 轴洗不动;零移动证据链(35+30+20)与 untrusted_events(35)保持原样 |`
   - entropy-dilution 行 → `| 已修(本 arc) | pointerEntropy 尾窗(ENTROPY_WINDOW=16)——一次性灌料被截尾,扫尾复燃 bh.low_pointer_entropy;仪器修订:尾段换 computer-use 式扫尾(旧机械拖动尾双 bin 熵 ≈1.0 不携带该码) |`
   - ring-stuffing-cdp 行保留洞态,补一句「信任门落地后按预测仍绿(trusted move 穿过门),唯一未修通道」。
3. §2 矩阵 ring-stuffing-dom 洞账归因口径修正:−15 洞轴/全账 +70 的表述保留,但补注「entropy-dilution 的 −15 为相对 computer-use 基线归因(v1.6.0 尾段自身不携带熵码)」。
4. §4:灌料 bullet 改为修复落地收口(两候选已实现,ring-stuffing-cdp 方向挂起);新增 ACCEPTED 残余行:`| ACCEPTED | 熵尾窗内持续灌料(恒定高频注入)仍可稀释——需与机械拖动并存,自身可检出;暂不追 |`。

- [ ] **Step 2: README 计数 + 版本**

Run: `grep -n "154\|1\.6\.0\|10/10" README.md README.zh-CN.md` 定位全部命中:
- 测试徽章/计数 `154` → `156`(以 Step 6 `npm test` 实际输出为准,有出入以实测改)。
- 版本徽章/文字 `1.6.0`(当前版本义)→ `1.7.0`;历史记录(变更日志行)保留并**新增一行**:变更行按两份 README 既有格式各加 `1.7.0 tracker 信任门 + 熵尾窗:事件洪灌洗码两洞闭合(ring-stuffing-dom / entropy-dilution),ring-stuffing-cdp 保持钉住` 类条目(中英文各自格式)。
- 红队行 `14/14` 构成不变。
验证:`grep -n "154 passing\|v1\.6\.0" README.md README.zh-CN.md` → 仅历史变更行可留。

- [ ] **Step 3: package.json + Commit**

`package.json` `"version": "1.6.0"` → `"1.7.0"`。

```bash
git add THREAT-MODEL.md README.md README.zh-CN.md package.json
git commit -m "docs(security): THREAT-MODEL hole-closure rows (trust gate + trailing-window entropy) + v1.7.0"
```

---

### Task 4: 全量门禁 + push 盯 CI

**Files:** 无新改动(纯验证)

- [ ] **Step 1: `npm test`** → 16 files / 156 tests,README 计数一致
- [ ] **Step 2: `npm run typecheck`** → 干净
- [ ] **Step 3: `npm run build:all -- --clean`** → 成功
- [ ] **Step 4: `npm run redteam:browsers`** → **14/14**(闭合态锁码)
- [ ] **Step 5: `npm run bench:detection`** → `FPR = 0.0% (0/11) | TPR = 100.0% (15/15)`(不变;任一 human FP → STOP)
- [ ] **Step 6: `git push origin master`,后台 `gh run watch <id> --exit-status`** → 全绿
- [ ] **Step 7: 汇报**——翻红→闭合两场景的实测码账、ring-stuffing-cdp 负控结果、N 是否降档;失败修复重跑,计数有变回 Task 3 Step 2。

---

## Self-Review 记录

- **Spec 覆盖**:§2.1 信任门 → Task 1 Step 4;§2.2 尾窗 → Task 1 Step 5;§3 校准/翻红/STOP/降档 → Task 2 Step 1-2 预注册判定逐条;§3 仪器修订 → Task 2 Step 2;§4 单测双向 pin → Task 1 Step 1(两个新 it)+ Step 3(四处转 trusted);§4 decoder 双向钉住由既有行覆盖(:14-34),Task 1 Step 6 全量断言;§5 文档/版本 → Task 3;§6 门禁 → Task 4;§7 非目标(Global Constraints:src 仅 tracker 两处、唯一 run 函数修订授权)✓
- **占位符**:tracker 两处改动全文;2 个新测试全文;4 处测试转换给出逐行替换体;runEntropyDilution 尾段全文;3 处 spec 翻码注释+锁码全文;THREAT-MODEL/README 给出目标行文与 grep 定位法 ✓
- **类型一致性**:返回形状、`ENTROPY_WINDOW` 单一常量定义点(tracker 顶部)、锁码字段名与门禁实现(:29-43)逐字核对;翻码后 `expectedVerdict: { atLeast: 'SUSPICIOUS' }` 保留(两闭合态场景行为码 ≥15+35 → SUSPICIOUS 起步,实测校准确认)✓
