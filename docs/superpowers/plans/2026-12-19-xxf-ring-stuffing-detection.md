# 灌料按压检测(ring_stuffing)实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 `bh.ring_stuffing` 按压形状检测,闭合最后一个 PINNED HOLE(ring-stuffing-cdp,trusted 通道灌料洗 `sl.no_approach`),门禁 14/14 翻码重锁,版本 1.8.0。

**Architecture:** tracker 在 pointerdown(mouse-like + trusted)做三条件与谓词(400ms 密度 ≥3 / 无 ≥100ms 停顿 / 项间距 dtCv < 0.35)→ 计数 → risk 15 分;client-only 语义(trusted 攻击不可逃,伪造报告走既有 ACCEPTED),decoder/采集器零改动。ring-stuffing-cdp 的 `forbiddenCodePrefixes` 传感器翻红 → 翻闭合态。

**Tech Stack:** 既有 vitest(jsdom + listener 捕获 trusted 注入先例 tracker.test.ts:241-278)、`redteam:browsers` 活体门禁(--calibrate 双轮)、bench FPR/TPR。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-ring-stuffing-detection-design.md`

## Global Constraints

- src 改动仅:tracker.ts(计数器 + onPointerDown 谓词 + reset + getSummary)、types.ts(BehaviorSummary 加一字段)、risk.ts(权重 + add 一行);**decoder / 采集器 / token 结构零改动**。
- 版本 `1.7.0 → 1.8.0`;零运行时依赖。
- 预注册 STOP(任一触发即上报):ring-stuffing-cdp 双轮**未**命中 `bh.ring_stuffing`(机制分析有误,不得就地调阈值);computer-use 或任何既有场景码漂移;bench 任一 human FP;双轮码不一致(`auto.coarse_clock` 环境翻转不阻塞)。
- 校准两轮输出码完全一致才可锁码。
- 本 arc 无红队 run 函数改动(仅 ring-stuffing-cdp 一处 spec 注释与锁码翻替)。

---

### Task 1: tracker 谓词 + risk 接线 + 单测(TDD)

**Files:**
- Modify: `src/sdk/types.ts:82-92`(BehaviorSummary 加 `ringStuffingCount: number`)
- Modify: `src/sdk/behavior/tracker.ts`(计数器声明 ~:17 区、onPointerDown :71-82、reset :233、getSummary :255)
- Modify: `src/sdk/core/risk.ts`(权重表 ~:42-46 + add 区 ~:244)
- Test: `tests/tracker.test.ts`(新 describe,6 个 it)

**Interfaces:**
- Consumes: `approachRing`(trusted-only 喂入,v1.7.0 门)、listener 捕获 trusted 注入模式(tracker.test.ts:241-278)、`stddev`/`round` 已在 tracker 作用域
- Produces: `BehaviorSummary.ringStuffingCount`;`bh.ring_stuffing`(15)进 verdict codes。decoder 零改动。

- [ ] **Step 1: 写失败测试(插在 tracker.test.ts 文件尾、最后一个 `});` 之前作为独立 describe)**

```ts
describe('behavior/tracker — ring-stuffing press-shape detection', () => {
  interface Ctx { listeners: Map<string, (ev: Event) => void>; addSpy: ReturnType<typeof vi.spyOn>; rmSpy: ReturnType<typeof vi.spyOn>; }
  const setup = (): Ctx => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});
    return { listeners, addSpy, rmSpy };
  };
  const move = (ctx: Ctx, trusted: boolean, dt: number, x: number, y: number) => {
    vi.advanceTimersByTime(dt);
    ctx.listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: trusted, pointerType: 'mouse', clientX: x, clientY: y } as unknown as Event);
  };
  const down = (ctx: Ctx, trusted = true, pointerType = 'mouse') => {
    ctx.listeners.get('pointerdown')?.({ type: 'pointerdown', isTrusted: trusted, pointerType, clientX: 100, clientY: 100 } as unknown as Event);
  };

  afterEach(() => { vi.useRealTimers(); });

  it('counts a stuffing-shaped press: 3 uniform moves straight into the press, no settle (TDD red→green)', () => {
    const ctx = setup();
    try {
      const tracker = createBehaviorTracker();
      tracker.start();
      move(ctx, true, 100, 90, 90);
      move(ctx, true, 40, 95, 95);
      move(ctx, true, 40, 105, 105);
      down(ctx, true); // 40ms after the last entry — no settle, uniform cadence
      expect(tracker.getSummary().ringStuffingCount).toBe(1);
      tracker.stop();
    } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
  });

  it('exempts a settled press: same density but >=100ms gap before the press', () => {
    const ctx = setup();
    try {
      const tracker = createBehaviorTracker();
      tracker.start();
      move(ctx, true, 100, 90, 90);
      move(ctx, true, 40, 95, 95);
      move(ctx, true, 40, 105, 105);
      vi.advanceTimersByTime(120); // settle gap
      down(ctx, true);
      expect(tracker.getSummary().ringStuffingCount).toBe(0);
      tracker.stop();
    } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
  });

  it('exempts irregular cadence: no settle, human-like jittered intervals (dtCv >= 0.35)', () => {
    const ctx = setup();
    try {
      const tracker = createBehaviorTracker();
      tracker.start();
      move(ctx, true, 100, 90, 90);
      move(ctx, true, 15, 95, 95);  // 15ms
      move(ctx, true, 90, 105, 105); // 90ms — dtCv over threshold
      down(ctx, true); // 25ms after last
      expect(tracker.getSummary().ringStuffingCount).toBe(0);
      tracker.stop();
    } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
  });

  it('exempts low density (2 entries, even uniform and settle-free)', () => {
    const ctx = setup();
    try {
      const tracker = createBehaviorTracker();
      tracker.start();
      move(ctx, true, 100, 90, 90);
      move(ctx, true, 40, 95, 95);
      down(ctx, true);
      expect(tracker.getSummary().ringStuffingCount).toBe(0);
      tracker.stop();
    } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
  });

  it('exempts touch presses and untrusted presses even with stuffing-shaped trusted ring entries', () => {
    const ctx = setup();
    try {
      const tracker = createBehaviorTracker();
      tracker.start();
      move(ctx, true, 100, 90, 90);
      move(ctx, true, 40, 95, 95);
      move(ctx, true, 40, 105, 105);
      down(ctx, true, 'touch');
      expect(tracker.getSummary().ringStuffingCount).toBe(0);
      down(ctx, false); // untrusted mouse press over a stuffing-shaped ring
      expect(tracker.getSummary().ringStuffingCount).toBe(0);
      tracker.stop();
    } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
  });

  it('resets with the tracker (reset() zeroes the count)', () => {
    const ctx = setup();
    try {
      const tracker = createBehaviorTracker();
      tracker.start();
      move(ctx, true, 100, 90, 90);
      move(ctx, true, 40, 95, 95);
      move(ctx, true, 40, 105, 105);
      down(ctx, true);
      expect(tracker.getSummary().ringStuffingCount).toBe(1);
      tracker.reset();
      expect(tracker.getSummary().ringStuffingCount).toBe(0);
      tracker.stop();
    } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
  });
});
```

注意:本 describe 用独立 `setup()`,与文件内既有测试的 `afterEach(vi.useRealTimers)` 兼容(describe 级 afterEach 已含)。若文件顶层已有 `afterEach`,勿重复添加。

- [ ] **Step 2: 跑新测试验证失败**

Run: `npx vitest run tests/tracker.test.ts 2>&1 | tail -15`
Expected: 6 个新 it 中 5 个 FAIL(`ringStuffingCount` undefined → getSummary 缺字段报 undefined)/类型错,既有全 PASS。第一个 it 是 TDD 红灯主证。

- [ ] **Step 3: 实现types/tracker/risk(按此全文)**

1. `src/sdk/types.ts:91`:`pasteOrAutofillCount: number; syntheticInputCount: number;` 行后加:
```ts
  ringStuffingCount: number;
```
2. `src/sdk/behavior/tracker.ts` 计数器区(:17 附近,`centerClickCount` 声明处)追加 `ringStuffingCount = 0`;`reset()` 的 `teleportCount = clickWithoutApproachCount = centerClickCount = 0;` 行改为 `teleportCount = clickWithoutApproachCount = centerClickCount = ringStuffingCount = 0;`;`getSummary()` 返回对象 `pasteOrAutofillCount, syntheticInputCount` 行改为 `pasteOrAutofillCount, syntheticInputCount, ringStuffingCount`。
3. `onPointerDown`(`:71-82`)在 `lastPointerDownTs = now;` 之后、既有 `if (ev.isTrusted) {` 之前插入:
```ts
    // Ring-stuffing press-shape detection (ring-stuffing spec §2): three ANDed conditions
    // on the trusted approach ring at press time — density (>=3 entries in the last
    // 400ms), no settle gap (<100ms between the last entry and the press), uniform
    // cadence (entry-interval dtCv < 0.35). Real approaches decelerate, settle, and
    // jitter; stuffing drives uniform-speed entries straight into the press.
    if (ev.isTrusted && !isTouchLike) {
      const win: Array<{ x: number; y: number; t: number }> = [];
      for (let i = approachRing.length - 1; i >= 0 && now - approachRing[i].t <= 400; i--) win.unshift(approachRing[i]);
      if (win.length >= 3) {
        const gap = now - win[win.length - 1].t;
        const dts: number[] = [];
        for (let i = 1; i < win.length; i++) dts.push(win[i].t - win[i - 1].t);
        const mean = dts.reduce((a, b) => a + b, 0) / dts.length;
        const dtCv = mean > 0 ? Math.sqrt(dts.reduce((a, b) => a + (b - mean) ** 2, 0) / dts.length) / mean : 0;
        if (gap < 100 && dtCv < 0.35) ringStuffingCount += 1;
      }
    }
```
4. `src/sdk/core/risk.ts` 权重表(:42 附近)加 `'bh.ring_stuffing': [15, 'Press timed like approach-ring stuffing'],`;add 区(:245 `add(noApp === 1, ...)` 之后)加 `add(summary.ringStuffingCount >= 1, 'bh.ring_stuffing', `(${summary.ringStuffingCount})`);`(变量名以该函数实参为准,读上下文对齐)。

- [ ] **Step 4: 全量单测 + typecheck**

Run: `npm test 2>&1 | tail -4` → **16 files / 162 tests 全 PASS**(156 + 6)。
Run: `npm run typecheck 2>&1 | tail -2` → 干净。
若 Step 2 红灯与预期不符(如字段存在性报错形态不同),不得改断言值——以真实输出进报告。

- [ ] **Step 5: Commit**

```bash
git add src/sdk/types.ts src/sdk/behavior/tracker.ts src/sdk/core/risk.ts tests/tracker.test.ts
git commit -m "feat(tracker): ring-stuffing press-shape detection — bh.ring_stuffing (ring-stuffing spec §2)

At pointerdown (mouse-like, trusted) the approach ring is checked with
three ANDed conditions: >=3 entries in the last 400ms, no settle gap
(<100ms to the press), uniform entry cadence (dtCv < 0.35). Real
approaches decelerate, settle, and jitter; trusted stuffing drives
uniform-speed entries straight into the press. Client-only semantics:
trusted CDP attackers feed the real tracker, so the code cannot be
evaded; forged-report laundering stays on the existing ACCEPTED
bh.bh blind-trust boundary. Six TDD unit tests."
```

---

### Task 2: 重建 + 双轮校准 + ring-stuffing-cdp 翻闭合态 + 14/14

**Files:**
- Modify: `scripts/redteam-browser.mjs`(ring-stuffing-cdp spec 注释与锁码翻替,~:935-950)

**Interfaces:**
- Consumes: Task 1 的 src 改动(dist 必须重建);门禁语义(redteam-browser.mjs ~:18-44)
- Produces: 闭合态 spec(新锁码)、严格门 14/14

- [ ] **Step 1: 重建 + 双轮 calibrate**

Run: `npm run build:all -- --clean 2>&1 | tail -2`
Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -17`(第一轮)
Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -17`(第二轮)

逐条核对(预注册):
- `ring-stuffing-cdp` 两轮**必须**含 `bh.ring_stuffing` → 传感器翻红,进 Step 2;未命中 → **STOP**(谓词机制有误,不得就地调阈值)。
- `ring-stuffing-dom` / `flood-control` / `entropy-dilution` 码与 v1.7.0 锁码一致(dom 的按下为 untrusted,谓词跳过;后两者无 mouse 按下)。漂移 → **STOP**。
- 其余 10 场景码零漂移——**特别盯 computer-use**(拖段均匀 60ms + 若有紧随按下则可能命中谓词)与 `slider-evasion` / `synthetic-tap`。任何漂移 → **STOP 上报**(不得就地锁入)。
- 两轮码不一致 → **STOP**(`auto.coarse_clock` 翻转不阻塞)。

- [ ] **Step 2: 翻替 ring-stuffing-cdp spec(注释整段 + 锁码)**

替换为:
```js
      // flipped 2026-12-19 (ring-stuffing round): bh.ring_stuffing (press-shape detection,
      // spec §2) re-fires on the trusted channel — three uniform-cadence moves driven
      // straight into the press with no settle gap. Closed state: the v1.6.0 −15 wash is
      // answered by the +15 stuffing code (hole axis net zero); the fabricated approach
      // evidence is now itself the detection signal. v1.6.0 pin history: this row held
      // zero behavioral codes through the trust gate (negative control) until this
      // detector landed.
      requiredCodes: ['bh.ring_stuffing'],
      softCodes: []
```
(`forbiddenCodePrefixes` 行删除;`expectedVerdict` 保持 `{ atLeast: 'SUSPICIOUS' }`。)

- [ ] **Step 3: 严格门 + Commit**

Run: `npm run redteam:browsers 2>&1 | tail -15` → **14/14 scenarios passed**,exit 0。

```bash
git add scripts/redteam-browser.mjs
git commit -m "test(redteam): flip ring-stuffing-cdp to closed state — bh.ring_stuffing re-fires (ring-stuffing spec §3)

The press-shape detector answers the trusted-channel wash: the stuffing
cadence that fabricated approach evidence now fires its own code, so the
last PINNED HOLE closes with a net-zero hole axis (−15 wash answered by
+15 stuffing). Two identical calibrate rounds; all other scenarios at
v1.7.0 locks. Strict gate 14/14."
```

---

### Task 3: THREAT-MODEL 闭合 + README + v1.8.0

**Files:**
- Modify: `THREAT-MODEL.md`、`README.md`、`README.zh-CN.md`、`package.json`

**Interfaces:**
- Consumes: Task 2 闭合态锁码;Task 1 的 `npm test` 实计(162)
- Produces: 无代码接口

- [ ] **Step 1: THREAT-MODEL.md(读当前文件后按此改,保持表格列形状)**

1. `:13` 横幅句:`ring-stuffing-cdp 保持 PINNED HOLE(...)` → `ring-stuffing-cdp 已于本 arc 以按压形状检测闭合——灌料类三场景全部闭合(结局见 T2 矩阵与 §4)`。
2. `:26` PINNED HOLE 行 → 翻闭合态(整行替换):
   `| 已修(本 arc) | trusted 通道灌料(ring-stuffing-cdp):按压形状检测 bh.ring_stuffing(15)——400ms 窗内 ≥3 项 + 无 ≥100ms settle + 项间距 dtCv < 0.35 三条件与,灌料节奏直通按下;洞轴归零(v1.6.0 洗掉的 no_approach −15 由灌料码 +15 对答)。豁免面:touch/pen、settle ≥100ms、节奏不规则(真人快点)、密度 <3 |`
3. `:49` §4 bullet 尾段:`需独立检测方向(如灌料速率/速度分析)方能翻红——该方向挂起。` → `——该方向已于本 arc 落地为按压形状检测 bh.ring_stuffing,场景翻红闭合,灌料类 PINNED HOLE 清零。`
4. §4 边界/豁免处(读文件定位)加一行:按压形状检测的豁免条件(touch、settle、不规则节奏、低密度)与 FP 面说明(真鼠标高频由 coalesced 吸收,不涉速率)。

- [ ] **Step 2: README 计数 + 版本**

Run: `grep -n "156\|1\.7\.0\|pinned\|钉住" README.md README.zh-CN.md` 定位:
- 徽章 v1.7.0 → v1.8.0;测试徽章 156 → 实计(以 `npm test` 输出为准,预期 162);:144 表行 156 → 实计。
- :146 红队行:`10 flagged live · v1.7.0 closed ...; ring-stuffing-cdp stays pinned` → `11 attack scenarios all closed live · v1.7.0 closed ring-stuffing-dom / entropy-dilution, v1.8.0 closed ring-stuffing-cdp (press-shape detection)`(中文行同构)。
- :199 变更行后加一行(两语言同构):`- **v1.8.0** — ring-stuffing press-shape detection (bh.ring_stuffing): the last pinned hole (ring-stuffing-cdp, trusted-channel stuffing) closed; stuffing cadence is now itself the signal.` / 中文 `- **v1.8.0** — 灌料按压形状检测(bh.ring_stuffing):最后一个钉住洞(ring-stuffing-cdp,trusted 通道灌料)闭合;灌料节奏本身成为检测信号。`
- 验证:`grep -n "156 passing\|v1\.7\.0" README.md README.zh-CN.md` → 仅历史变更行可留。

- [ ] **Step 3: package.json + Commit**

`package.json` `"version": "1.7.0"` → `"1.8.0"`。

```bash
git add THREAT-MODEL.md README.md README.zh-CN.md package.json
git commit -m "docs(security): THREAT-MODEL ring-stuffing-cdp closure row + README v1.8.0 — pinned holes at zero"
```

---

### Task 4: 全量门禁 + push 盯 CI

**Files:** 无新改动(纯验证)

- [ ] **Step 1: `npm test`** → 实计全 PASS(README 计数一致)
- [ ] **Step 2: `npm run typecheck`** → 干净
- [ ] **Step 3: `npm run build:all -- --clean`** → 成功
- [ ] **Step 4: `npm run redteam:browsers`** → **14/14**(ring-stuffing-cdp 闭合态)
- [ ] **Step 5: `npm run bench:detection`** → `FPR = 0.0% (0/11) | TPR = 100.0% (15/15)`(不变;任一 human FP → STOP)
- [ ] **Step 6: `git push origin master`,后台 `gh run watch <id> --exit-status`** → 全绿(verify ×3 + bench + e2e + redteam)
- [ ] **Step 7: 汇报**——谓词实测命中/豁免面、净账归零、漂移零;失败修复重跑,计数有变回 Task 3 Step 2。

---

## Self-Review 记录

- **Spec 覆盖**:§2 谓词(三条件与、trusted-only、touch 豁免)→ Task 1 Step 3 逐字;§3 ring-stuffing-cdp 翻红/闭合 → Task 2;§3 STOP(未命中/漂移/bench/双轮)→ Task 2 Step 1 + Task 4 Step 5 预注册;§4 六个单测形状 → Task 1 Step 1 六个 it 一一对应;§5 文档/版本 → Task 3;§6 门禁 → Task 4;§7 非目标(无 decoder 改动、无 run 函数改动、无速率检测)→ Global Constraints ✓
- **占位符**:谓词全文、6 测试全文、翻替 spec 全文、THREAT-MODEL 三处目标行文、README grep 定位法 ✓
- **类型一致性**:`ringStuffingCount` 单一声明点(tracker)+ types.ts 字段 + getSummary 输出;`bh.ring_stuffing` 权重 15 与 add 调用一致;测试 `setup()` 的 Ctx 类型自洽;`expectedVerdict` 保留(灌料码 15 + env 65+ → SUSPICIOUS ✓)✓
