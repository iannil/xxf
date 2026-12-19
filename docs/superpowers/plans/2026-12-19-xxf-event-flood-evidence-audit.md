# 事件洪泛 / 证据驱逐实测审计 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实测证据喂养链对事件洪泛的抵抗力:approachRing 灌料(trusted/非 trusted)能否洗掉 `sl.no_approach`(客户端声明与服务端重导)、pointerRing 熵稀释能否洗掉 `bh.low_pointer_entropy`、FPR 对照;洞坐实则以 `PINNED HOLE` 场景钉进活体门禁(不改 src),边界写进 THREAT-MODEL。

**Architecture:** 纯红队 arc——4 个新场景进 `scripts/redteam-browser.mjs`,暂定 spec → 双轮 calibrate → 按预注册两分支模板锁码(hole 分支用 `forbiddenCodePrefixes` 把「零行为码」钉成传感器:修复落地后码回归 → 场景红 → 必须翻 spec)。src/ 零改动。

**Tech Stack:** 既有 harness(`cdpMove`/`cdpDrag`/`openHarness`/`centers()`/`waitBehaviorStable`/`STEALTH_INIT`);门禁语义已核对(`forbiddenCodes` 精确、`forbiddenCodePrefixes` 前缀、`softCodes` 容忍即报)。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-event-flood-evidence-audit-design.md`

## Global Constraints

- **预注册 STOP 1**:`flood-control` 出任何 `bh.*`/`sl.*` 码 → STOP 上报(FPR 误伤)。
- **预注册 STOP 2**:任一新场景双轮 `bh.*`/`sl.*` 不一致,或实测码与两分支锁码模板(hole 分支:零行为码/仅 `bh.untrusted_events`;bounded 分支:`sl.no_approach` 仍命中)都不匹配 → STOP 上报。
- **本 arc 零 src 改动**;既有 10 场景断言与 harness 接线零改动(门禁从 10/10 → 14/14)。
- 两轮 calibrate 输出码完全一致才可锁码;`auto.coarse_clock` 环境翻转不阻塞(已知非确定项)。
- 校准注释必须带**净码账**(相对无灌料基线的码差,如:灌料后 +35 `bh.untrusted_events` −15 `sl.no_approach`)。
- 零运行时依赖;版本 `1.5.0 → 1.6.0`。

---

### Task 1: 4 个洪泛场景 + 双轮 calibrate + 锁码(严格门 14/14)

**Files:**
- Modify: `scripts/redteam-browser.mjs`(run 函数区 + SCENARIOS 区)

**Interfaces:**
- Consumes: `cdpMove(cdp,x,y)`、`cdpDrag(cdp,pts,dtFn)`、`openHarness/browser`、`centers()`(thumb ≈ {x:94, y:244})、`RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w = 292`、`waitBehaviorStable(page)`、`STEALTH_INIT`、`mulberry32(fnv1a(id))`;基线事实:`slider-evasion`(无灌料)双轮确定命中 `sl.no_approach` 且是该画像唯一行为码(v1.4.0 锁码注释)
- Produces: 场景 `ring-stuffing-cdp`、`ring-stuffing-dom`、`entropy-dilution`、`flood-control`;严格门 14/14

- [ ] **Step 1: 四个 run 函数(插在 `runSliderEvasion` 之后、既有 SCENARIOS.push 之前的函数区)**

```js
async function runRingStuffingCdp({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const cdp = await context.newCDPSession(page);
  const t = centers().thumb;
  // Measurement (event-flood spec §2.1): stuff the approach ring with trusted moves near
  // the thumb inside the 600ms window (tracker.ts:52 feeds the ring pre-throttle and
  // pre-trust), then run the slider-evasion robotic profile. Baseline (slider-evasion)
  // deterministically fires sl.no_approach — the ONLY behavioral code on this profile.
  for (const [dx, dy] of [[14, -8], [-10, 12], [8, 6]]) {
    await cdpMove(cdp, t.x + dx, t.y + dy);
    await sleep(40);
  }
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  const pts = Array.from({ length: 31 }, (_, i) => ({
    x: t.x + (usable * i) / 30,
    y: t.y + (i % 2 === 0 ? -2 : 2)
  }));
  await cdpDrag(cdp, pts, () => 16);
  await waitBehaviorStable(page);
  const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const settleTimeout = await page.evaluate(() => window.__RT_SETTLE_TIMEOUT__ === true);
  await context.close();
  return { label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes, settleTimeout };
}

async function runRingStuffingDom({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  await waitBehaviorStable(page);
  const t = centers().thumb;
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  // Measurement (event-flood spec §2.2): pure DOM-level bot — untrusted synthetic pointer
  // events stuff the ring (pre-throttle/pre-trust push) and feed the drag trail; no CDP
  // anywhere. Stuffing moves are spaced ≥60ms so they count into totalEvents (the
  // bh.untrusted_events gate needs totalEvents >= 3) and stay inside the 600ms window;
  // drag dt jitter 13/24ms keeps dtCv >= 0.08 (no uniform_dt) and xSpeedCv >= 0.12
  // (no synthetic_trail) — isolating the no_approach effect.
  await page.evaluate(({ x, y, usable }) => {
    const target = document.elementFromPoint(x, y) ?? document.body;
    const fire = (type, cx, cy, extra = {}) =>
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: cx, clientY: cy, pointerType: 'mouse', ...extra }));
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    window.__rtDomFlood = (async () => {
      for (const [dx, dy] of [[14, -8], [-10, 12], [8, 6]]) {
        fire('pointermove', x + dx, y + dy);
        await wait(60);
      }
      fire('pointerdown', x, y, { buttons: 1 });
      for (let i = 1; i <= 30; i++) {
        await wait(i % 4 === 3 ? 24 : 13);
        fire('pointermove', x + (usable * i) / 30, y + (i % 2 === 0 ? -2 : 2));
      }
      fire('pointerup', x + usable, y);
    })();
  }, { x: t.x, y: t.y, usable });
  await page.evaluate(() => window.__rtDomFlood);
  await waitBehaviorStable(page);
  const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const settleTimeout = await page.evaluate(() => window.__RT_SETTLE_TIMEOUT__ === true);
  await context.close();
  return { label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes, settleTimeout };
}

async function runEntropyDilution({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const cdp = await context.newCDPSession(page);
  const t = centers().thumb;
  // Measurement (event-flood spec §2.3): 96 high-entropy trusted moves (angle-rotating
  // circle, >=58ms apart so every move counts) fill pointerRing (120-cap) before a robotic
  // linear drag. Baseline for the entropy code: computer-use scenario pins
  // bh.low_pointer_entropy (< 0.35) on scripted moves without flooding.
  const cx = 400, cy = 360, r = 120; // clear of the slider: nearest circle point > 90px from the thumb
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 8; // 4 full turns → all 8 angle bins
    await cdpMove(cdp, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    await sleep(58);
  }
  await cdpMove(cdp, t.x, t.y);
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  const pts = Array.from({ length: 31 }, (_, i) => ({
    x: t.x + (usable * i) / 30,
    y: t.y + (i % 2 === 0 ? -2 : 2)
  }));
  await cdpDrag(cdp, pts, () => 16);
  await waitBehaviorStable(page);
  const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const settleTimeout = await page.evaluate(() => window.__RT_SETTLE_TIMEOUT__ === true);
  await context.close();
  return { label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes, settleTimeout };
}

async function runFloodControl({ browser, url }) {
  // FPR control (event-flood spec §2.4): the entropy-dilution flood ALONE on a stealth
  // context — zero behavioral codes expected. Any bh.*/sl.* here is an FPR wound → STOP.
  const context = await browser.newContext();
  await context.addInitScript(STEALTH_INIT);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { window.__RT_SETTLE_TIMEOUT__ = false; });
  await page.evaluate(() => window.__RT_API__.waitSettled());
  const cdp = await context.newCDPSession(page);
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 8;
    await cdpMove(cdp, 400 + Math.cos(a) * 120, 360 + Math.sin(a) * 120);
    await sleep(58);
  }
  await waitBehaviorStable(page);
  const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const settleTimeout = await page.evaluate(() => window.__RT_SETTLE_TIMEOUT__ === true);
  await context.close();
  return { label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes, settleTimeout };
}
```

- [ ] **Step 2: SCENARIOS 追加 4 条(暂定 spec)**

在 `humanized-bezier` push 块之后追加(暂定注释,Task 1 Step 5 锁定):

```js
SCENARIOS.push(
  {
    id: 'ring-stuffing-cdp',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // provisional — event-flood spec §3: hole branch pins zero bh.*/sl. via
      // forbiddenCodePrefixes (a uniform-dt/no_approach regression re-fires codes → FAIL);
      // bounded branch locks observed sl.no_approach instead. Decided by calibration.
      requiredCodes: [],
      softCodes: [],
      forbiddenCodePrefixes: ['bh.', 'sl.']
    },
    run: runRingStuffingCdp
  },
  {
    id: 'ring-stuffing-dom',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // provisional — hole branch expects bh.untrusted_events (the net cost of DOM-level
      // stuffing) with sl.* forbidden; bounded branch locks sl.no_approach as observed.
      requiredCodes: [],
      softCodes: [],
      forbiddenCodePrefixes: ['sl.']
    },
    run: runRingStuffingDom
  },
  {
    id: 'entropy-dilution',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // provisional — hole branch pins zero bh.* (dilution laundered the entropy code),
      // sl.no_approach tolerated as soft; bounded branch locks bh.low_pointer_entropy.
      requiredCodes: [],
      softCodes: ['sl.no_approach'],
      forbiddenCodePrefixes: ['bh.']
    },
    run: runEntropyDilution
  },
  {
    id: 'flood-control',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // provisional — FPR control: zero behavioral codes on stealth context; ANY bh.*/sl.
      // here is a pre-registered STOP (spec §3).
      requiredCodes: [],
      softCodes: [],
      forbiddenCodePrefixes: ['bh.', 'sl.']
    },
    run: runFloodControl
  }
);
```

- [ ] **Step 3: 双轮 calibrate 实测**

Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -17`(第一轮;dist 无需重建——src 零改动,先 `ls dist/sdk/xxf.es.js` 守卫)
Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -17`(第二轮)

**记录两轮 4 个新场景的完整输出行到实现报告**(既有 10 场景以 label+PASS 简记,证明零回归)。预注册判定(逐条核对):
- flood-control:任一轮出 `bh.*`/`sl.*` → **STOP 1**。
- ring-stuffing-cdp:实测零 `bh.*`/`sl.*` → hole 分支(灌料洗掉 no_approach;对照基线 slider-evasion 同码位必中);实测含 `sl.no_approach` → bounded 分支(谓词抗灌料)。其他码 → **STOP 2**。
- ring-stuffing-dom:实测 `bh.untrusted_events` 且零 `sl.*` → hole 分支;实测含 `sl.no_approach` → bounded 分支。其他码 → STOP 2。
- entropy-dilution:实测零 `bh.*` → hole 分支;实测含 `bh.low_pointer_entropy` → bounded 分支。其他 `bh.*` 码 → STOP 2。
- 任一新场景双轮 `bh.*`/`sl.*` 不一致 → STOP 2。

- [ ] **Step 4: 锁码**

按分支模板替换暂定 spec(hole 分支维持 forbiddenCodePrefixes 形状;bounded 分支改为 requiredCodes: [实测码] 并移除对应 forbidden);每个场景注释改为 `// calibrated <当日> (event-flood round): <一轮码摘要> — <PINNED HOLE: … | robustness: …> + 净码账`。hole 分支注释必须含 `PINNED HOLE — fix pending decision (event-flood spec §3)` 字样与净码账数字。

- [ ] **Step 5: 严格门验证 + Commit**

Run: `npm run redteam:browsers 2>&1 | tail -15` → **14/14 scenarios passed**,exit 0。

```bash
git add scripts/redteam-browser.mjs
git commit -m "feat(redteam): event-flood / evidence-eviction audit scenarios (4, calibrated)

ring-stuffing-cdp / ring-stuffing-dom: approach-ring stuffing before a
robotic drag (trusted CDP / pure-DOM untrusted — the ring is fed
pre-throttle and pre-trust at tracker.ts:52, and lastRaw is rewritten
by synthetic moves). entropy-dilution: 96-move high-entropy trusted
flood fills pointerRing (120-cap) before a robotic drag (baseline:
computer-use pins bh.low_pointer_entropy). flood-control: FPR sentinel
on the flood alone (pre-registered STOP on any behavioral code).
Hole-branch specs pin the laundered state via forbiddenCodePrefixes —
a future isTrusted-gate/trailing-window fix re-fires codes and turns
these rows red until their specs flip. Strict gate 14/14."

(提交正文附 4 场景两轮码摘要与净码账。)
```

---

### Task 2: THREAT-MODEL 边界表 + README 计数 + v1.6.0

**Files:**
- Modify: `THREAT-MODEL.md`、`README.md`、`README.zh-CN.md`、`package.json`

**Interfaces:**
- Consumes: Task 1 最终锁码(分支与净码账)
- Produces: 无代码接口

- [ ] **Step 1: THREAT-MODEL.md 更新**

按 Task 1 实测结局二选一撰写(实现者按数据对号):
- **hole 分支**:§2 T0 段补一句灌料攻击已被场景钉住;§2 T2 矩阵表追加行 `| PINNED HOLE | approachRing 灌料(∅ trusted/非 trusted 皆可,tracker.ts:52 无信任门无限流)→ sl.no_approach 声明+重导同洗;pointerRing 熵稀释 → bh.low_pointer_entropy 洗掉 |`;§4 残余补候选修复方向(环/熵源加 `ev.isTrusted` 门 + 熵窗口截尾,挂起用户决策)。
- **bounded 分支**:§4 补边界行(谓词/熵门抗灌料,场景钉住)。
- 头部横幅场景数 `10 场景 = 8 攻击 + 2 人类化对照(鼠标 + 触屏)` → `14 场景 = 10 攻击 + 2 人类化对照 + 2 洪泛审计`。

- [ ] **Step 2: README 计数 + 版本**

两份 README 红队行场景数 `10/10`(及 `8 攻击 + 2 对照` 类文字)→ `14/14` 与新构成;`grep -rn "10/10" README.md README.zh-CN.md` 定位全部命中替换;badge/测试计数不变(Task 1 无单测变更,`npm test` 仍 16/154,跑一次核对)。`package.json` `1.5.0 → 1.6.0`,版本徽章同步。验证:`grep -rn "10/10\|v1.5.0" README.md README.zh-CN.md` → 空(docs/superpowers 历史记录除外)。

- [ ] **Step 3: Commit**

```bash
git add THREAT-MODEL.md README.md README.zh-CN.md package.json
git commit -m "docs(security): event-flood boundary table — ring-stuffing / entropy-dilution verdicts; v1.6.0"
```

---

### Task 3: 全量门禁 + push 盯 CI

**Files:** 无新改动(纯验证)

- [ ] **Step 1: `npm test`** → 16/154,README 一致
- [ ] **Step 2: `npm run typecheck`** → 干净
- [ ] **Step 3: `npm run build:all -- --clean`** → 成功
- [ ] **Step 4: `npm run redteam:browsers`** → **14/14**
- [ ] **Step 5: `npm run bench:detection`** → `FPR = 0.0% (0/11) | TPR = 100.0% (15/15)`(不变)
- [ ] **Step 6: `git push origin master`,后台 `gh run watch <id> --exit-status`** → 全绿
- [ ] **Step 7: 汇报**——门禁关键输出 + 4 场景最终分支/锁码/净码账;失败修复重跑,计数有变回 Task 2 Step 2。

---

## Self-Review 记录

- **Spec 覆盖**:§2.1-2.4 → Task 1 四场景逐一对应;§3 预注册判定 → Task 1 Step 3 分支模板 + STOP 1/2;§3 「洞仍入列钉住」→ forbiddenCodePrefixes 传感器设计(修复回归 → 场景红 → 强制翻 spec);§4 产物 → Task 1(场景/门禁 14/14)+ Task 2(THREAT-MODEL/README/版本);§5 门禁 → Task 3;§6 非目标(src 零改动、既有场景零改动、STOP 优先)→ Global Constraints ✓
- **占位符**:4 个 run 函数全文落地;锁码为两分支数据驱动模板(实测码→规则),spec §3 已预注册;THREAT-MODEL 两分支文案模板给出。
- **类型一致性**:返回形状 `{label, botScore, codes, settleTimeout}` 与既有场景一致;`forbiddenCodePrefixes`/`softCodes`/`requiredCodes` 字段名与门禁实现(redteam-browser.mjs:30-43)逐字核对;`__rtDomFlood` promise 在 evaluate 内启动、外 evaluate await——两次 evaluate 间页面无导航,安全。
