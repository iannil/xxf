# Touch FPR 对称验证 + uniform-dt mouse-only 门控 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 证明并修复 touch 路径上 uniform-dt 检测的真机误报风险(dt 是合成器节拍驱动,均匀性在 touch 上不是人机信号),把它如实降级为 mouse-only,并以 humanized-touch 哨兵场景 + bench touch 痕迹补齐 FPR 对称证据。

**Architecture:** `isTouch` 走 SliderReport → bh.sl 自动流(v1.3.0 证据字段模式);client 在 session 层判断(已知 pointerType),server 在 decoder 门控,字段缺席 = 旧客户端 = 现行为(零回归)。修复用 TDD 嵌入测量:先写真机形态 FP 测试(修复前必须红出 anomaly = FP 坐实),再修复转绿。

**Tech Stack:** 现有 vitest + redteam harness(`cdpTouchDrag`/`STEALTH_INIT` 复用)+ bench-detection 直连分析器;零运行时依赖不变。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-touch-fpr-uniform-dt-design.md`

## Global Constraints

- **预注册 STOP 1**:Task 1 的 FP 测量测试在修复前必须绿(真机形态 trail 触发 `uniform-dt-cadence`);若不触发 → 分析器有未见门控,STOP 上报,不得继续修复。
- **预注册 STOP 2**:humanized-touch 场景双轮 calibrate 出任何 `bh.*`/`sl.*` 码 → STOP 上报(FPR 哨兵失败 = 修复或场景画像有误);新场景跨轮 `bh.*`/`sl.*` 不一致 → STOP。
- **mouse 零行为变更**:既有 `tests/slider.test.ts:83-104`(mouse uniform-dt)、bench 全部 mouse 痕迹、7 个既有 mouse 红队场景断言不得变更且必须原样通过;decoder 门控只认 `isTouch === true`,缺席/false = 现行为。
- 校准规则沿用:两轮 calibrate 输出码完全一致才可锁定;只锁 kinematics-semantic 码;`auto.coarse_clock` 是已知环境码非确定项,不阻塞。
- 已校准场景中只有 `touch-drag-slider` 允许重锁(修复的直接后果);其余 8 个场景 + harness 接线零改动。
- 零运行时依赖;playwright 保持 ad-hoc。
- 版本 `1.4.0 → 1.5.0`;README 计数/徽章以 `npm test` 实际输出为准。

---

### Task 1: isTouch 全链(client + server)+ TDD 测量嵌入

**Files:**
- Modify: `src/sdk/types.ts`(SliderReport 增字段)、`src/sdk/behavior/slider.ts`(:7 接口、:103 门控、:160-164 session)、`src/sdk/crypto/decoder.ts`(:323-326 门控)
- Test: `tests/slider.test.ts`(FP 测量 + 门控)、`tests/laundering-matrix.test.ts`(isTouch 行)

**Interfaces:**
- Consumes: `createSliderSession` 已持有 `isTouch`(slider.ts:146,pointerType='touch'|'pen');decoder 现门控 `dtCadenceArtifact = isDownsampled && (typeof rawDtCv !== 'number' || rawDtCv >= UNIFORM_DT_CV_THRESHOLD)`(decoder.ts:325-326),`ignoreUniformDt: dtCadenceArtifact` 于 :349
- Produces: `SliderAnalysisContext.isTouch?: boolean`;`SliderReport.isTouch?: boolean`(bh.sl 类型为 `Omit<SliderReport,'pointCount'|'points'>`,字段自动入 payload);decoder 在 `bh.sl.isTouch === true` 时跳过 uniform-dt 复算

- [ ] **Step 1: 写测量/门控测试(修复前)**

在 `tests/slider.test.ts` 末尾(现有 5 个测试之后)追加。真机形态 trail 生成器 + 三个测试:

```ts
// Real-device-form touch trail: compositor-cadence dt (16.7ms, integer-rounded),
// eased X over 210px, single-hump bezier Y (±3.5px). No mx/my — touch has no
// hardware movement deltas. This is the FPR measurement shape (touch-FPR spec §2.1).
function realDeviceTouchTrail(): SliderPoint[] {
  const pts: SliderPoint[] = [{ x: 10, y: 40, t: 1000 }];
  const totalSteps = 28;
  for (let i = 1; i <= totalSteps; i++) {
    const p = i / totalSteps;
    const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    pts.push({
      x: 10 + eased * 210,
      y: 40 + Math.sin(p * Math.PI) * 3.5,
      t: 1000 + Math.round(i * 16.7)
    });
  }
  return pts;
}

describe('touch FPR — uniform-dt is a mouse-only signal (v1.5.0)', () => {
  const trail = realDeviceTouchTrail();

  it('MEASUREMENT (pre-fix pin): a real-device-form touch trail trips uniform-dt-cadence under the legacy context', () => {
    // dtCv from integer-rounded 16.7ms cadence ≈ 0.03 < 0.08 → the dtCv-only check
    // (slider.ts:103) fires on what a real phone produces. If this EVER fails,
    // the analyzer has unseen gating and the fix premise is wrong — STOP per spec §2.1.
    const r = analyzeSliderTrajectory(trail, 210, 8, { approachedBeforeDrag: true });
    expect(r.dtCv).toBeLessThan(0.08);
    expect(r.anomalies).toContain('uniform-dt-cadence');
    expect(r.humanScore).toBeGreaterThanOrEqual(60); // geometry is human-form; only the dt check fires
  });

  it('isTouch context gates the uniform-dt check; geometry checks stay armed', () => {
    const r = analyzeSliderTrajectory(trail, 210, 8, { approachedBeforeDrag: true, isTouch: true });
    expect(r.anomalies).not.toContain('uniform-dt-cadence');
    expect(r.anomalies).toEqual([]);
    expect(r.humanScore).toBeGreaterThanOrEqual(80);
  });

  it('mouse signal semantics preserved: jittered-dt touch stays clean, uniform-dt mouse still fires', () => {
    // hand-jittered dt (10/11ms alternating) touch trail → dtCv >= 0.08 → nothing to gate, still clean
    const jitterPts: SliderPoint[] = trail.map((p, i) => ({ ...p, t: 1000 + i * 10 + (i % 4 === 3 ? 1 : 0) }));
    const rj = analyzeSliderTrajectory(jitterPts, 210, 8, { approachedBeforeDrag: true, isTouch: true });
    expect(rj.anomalies).toEqual([]);
    // mouse-form uniform-dt trail with isTouch false → check still runs (signal kept)
    const rm = analyzeSliderTrajectory(trail, 210, 8, { approachedBeforeDrag: true, isTouch: false });
    expect(rm.anomalies).toContain('uniform-dt-cadence');
  });
});
```

- [ ] **Step 2: 跑测试记录测量结果(RED 状态)**

Run: `npx vitest run tests/slider.test.ts 2>&1 | tail -20`
Expected: FP 测量测试(第一个)GREEN(FP 坐实:真机形态触发 anomaly);`isTouch` 门控测试 RED(修复未做);mouse 保持测试 GREEN(`isTouch: false` 路径未变)。
**判定:第一个测试若 RED(anomaly 未触发)→ 预注册 STOP 1,上报,撤销本任务。**

- [ ] **Step 3: 实现 client 侧**

`src/sdk/types.ts` — SliderReport 中 `zeroMvFlags?: number[];` 行之后插入:

```ts
  /** True when the trail was captured from a touch/pen pointer. Uniform-dt is mouse-only: touch dt is compositor-cadence-driven. */
  isTouch?: boolean;
```

`src/sdk/behavior/slider.ts`:
1. :7 接口改为:

```ts
export interface SliderAnalysisContext { approachedBeforeDrag?: boolean; ignoreUniformDt?: boolean; isTouch?: boolean; zeroMvFlags?: ReadonlyArray<number>; }
```

2. :103 门控改为(加一行注释):

```ts
  // Uniform dt is a mouse-only signal: hand-driven mouse dt is irregular while scripted dt is
  // uniform. Touch dt is compositor-cadence-driven (~16.7ms near-uniform) for humans and bots
  // alike, so the check is gated off for touch trails (touch-FPR spec §1).
  if (!context.ignoreUniformDt && !context.isTouch && dts.length >= 8 && dtCv < UNIFORM_DT_CV_THRESHOLD) { score -= 26; anomalies.push('uniform-dt-cadence'); }
```

3. `createSliderSession.end()`(:158-165)改为:

```ts
    end(x, y, t) {
      pts.push({ x, y, t: ts(t) }); mvFlags.push(-1); started = false;
      const r = analyzeSliderTrajectory(pts, targetDistance, 8, { approachedBeforeDrag: approached, isTouch });
      r.isTouch = isTouch;
      if (!isTouch && mvFlags.some((v) => v >= 0)) {
        r.zeroMvFlags = pickIndices(pts.length, 32).map((i) => mvFlags[i] ?? -1);
      }
      onComplete?.(r); return r;
    },
```

- [ ] **Step 4: 实现 server 侧**

`src/sdk/crypto/decoder.ts` :323-326 门控改为:

```ts
        const isDownsampled = trail.length >= 32;
        const rawDtCv = bh.sl.dtCv;
        // isTouch === true skips the server-side uniform-dt re-derivation: touch dt is
        // compositor-cadence-driven, uniformity is not discriminative there (mouse-only
        // signal, touch-FPR spec §3.1). Absent/false = legacy client = check as today.
        const dtCadenceArtifact =
          bh.sl.isTouch === true ||
          (isDownsampled && (typeof rawDtCv !== 'number' || rawDtCv >= UNIFORM_DT_CV_THRESHOLD));
```

(:349 `ignoreUniformDt: dtCadenceArtifact` 不变。)

- [ ] **Step 5: 洗白矩阵 isTouch 行**

在 `tests/laundering-matrix.test.ts` 的 zero-movement describe 之后追加:

```ts
describe('laundering matrix — isTouch claim semantics (v1.5.0)', () => {
  // 20-pt (NOT downsampled) uniform-dt touch-form trail, so the server-side uniform-dt
  // check runs whenever it is not gated off.
  const touchFormTrail = Array.from({ length: 20 }, (_, i) =>
    (i === 0 ? [0, 0, 0] : [10, 0, 17]) as [number, number, number]);

  it('CAUGHT: forging isTouch:false on a uniform-dt touch trail keeps the uniform-dt re-check armed', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: touchFormTrail, distanceX: 190, targetDistance: 190, completed: false,
      humanScore: 80, dtCv: 0.02, isTouch: false
    }, 'c'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).toContain('uniform-dt-cadence');
    expect(res.verdict?.codes).toContain('sl.uniform_dt');
  });

  it('CAUGHT (pin): absent isTouch = legacy client = check as today (zero-regression)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: touchFormTrail, distanceX: 190, targetDistance: 190, completed: false,
      humanScore: 80, dtCv: 0.02
    }, 'd'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.verdict?.codes).toContain('sl.uniform_dt');
  });

  it('honest isTouch:true skips the uniform-dt re-derivation; geometry layers unaffected', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: touchFormTrail, distanceX: 190, targetDistance: 190, completed: false,
      humanScore: 80, dtCv: 0.02, isTouch: true
    }, 'e'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).not.toContain('uniform-dt-cadence');
  });
});
```

(注意:`makeForgedHeaders` 的 slOverrides 直接进 bh.sl,`isTouch` 字段随 payload 流动;nonce 用未占用的 `c/d/e` 32hex。)

- [ ] **Step 6: 全量单测 + commit**

Run: `npm test 2>&1 | tail -5` → 全绿(既有 `slider.test.ts:83-104` mouse uniform-dt 测试必须原样通过 = mouse 零变更证明)。
Run: `npm run typecheck` → 干净。

```bash
git add src/sdk/types.ts src/sdk/behavior/slider.ts src/sdk/crypto/decoder.ts tests/slider.test.ts tests/laundering-matrix.test.ts
git commit -m "feat(security): gate uniform-dt as a mouse-only signal (touch compositor-cadence FP fix)

Measurement first (TDD): a real-device-form touch trail (16.7ms
compositor cadence, human geometry) trips uniform-dt-cadence under the
legacy context — dt uniformity is not discriminative on touch where dt
is clock-driven for humans and bots alike. Fix: session-known isTouch
flows through SliderReport into bh.sl; client analysis and server
re-derivation both skip the dtCv-only check for touch. Absent/false
field = legacy behavior (zero regression, pinned); forging
isTouch:false keeps the check armed (laundering matrix rows). Mouse
semantics unchanged (slider.test mouse uniform-dt pin untouched)."
```

---

### Task 2: bench touch 痕迹 + humanized-touch 哨兵场景 + touch-drag-slider 重锁

**Files:**
- Modify: `scripts/bench-detection.mjs`、`scripts/redteam-browser.mjs`

**Interfaces:**
- Consumes: Task 1 的 `isTouch`(bench 直连分析器的 context 参数;红队场景经真实 SDK 链);`cdpTouchDrag`、`STEALTH_INIT`、`humanized-bezier` 场景结构(stealth 上下文 + forbiddenCodePrefixes 断言形状)
- Produces: bench 痕迹 `humanTouchSlider()`(11 良民/15 攻击);场景 `humanized-touch`;重锁的 `touch-drag-slider`;严格门 10/10

- [ ] **Step 1: bench 增 touch 痕迹**

在 `scripts/bench-detection.mjs` 的 `humanSlider()` 函数之后加:

```js
function humanTouchSlider() {
  // Real-device touch form: compositor-cadence dt (16.7ms, integer-rounded — dtCv ≈0.03),
  // eased X, single-hump bezier Y, NO movement flags (touch has none). Post-v1.5.0 this must
  // score clean: uniform-dt is mouse-only; the geometry here is human-form.
  const pts = [{ x: 10, y: 40, t: 1000 }];
  for (let i = 1; i <= 28; i++) {
    const p = i / 28;
    const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    pts.push({ x: 10 + eased * 210, y: 40 + Math.sin(p * Math.PI) * 3.5, t: 1000 + Math.round(i * 16.7) });
  }
  pts.push({ x: 220, y: 41, t: 1470 });
  return analyzeSliderTrajectory(pts, 210, 8, { approachedBeforeDrag: true, isTouch: true });
}

function touchBotSlider() {
  // TPR symmetry: compositor-cadence dt + robotic geometry (linear X, alternating ±2px Y).
  // uniform-dt no longer applies on touch — this must still be caught by synthetic-y-noise.
  const pts = [{ x: 0, y: 40, t: 1000 }];
  for (let i = 1; i <= 20; i++) pts.push({ x: i * 10, y: 40 + (i % 2 === 0 ? 2 : -2), t: 1000 + Math.round(i * 16.7) });
  pts.push({ x: 200, y: 40, t: 1335 });
  return analyzeSliderTrajectory(pts, 200, 8, { approachedBeforeDrag: true, isTouch: true });
}
```

benignProfiles 数组末尾(Human 4 之后)追加:

```js
  {
    name: 'Human 5: Mobile Touch Compositor-Cadence Slider',
    run: async () => evaluateRisk({
      collectors: {
        automation: cleanAuto(),
        navigator: ok('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', platform: 'Linux armv8l', uaPlatform: 'Android', uaMobile: true, maxTouchPoints: 5 }),
        screen: ok('screen', { width: 412, height: 915, availWidth: 412, availHeight: 915, pointerCoarse: true, hoverCapable: false }),
        webgl: ok('webgl', { unmaskedRenderer: 'Adreno (TM) 740', isSoftwareRenderer: false, noisePoisoned: false })
      },
      behavior: baseBehavior({ pointerMoves: 0, rawPointerMoves: 0, pointerEntropy: 0, avgClickHoldMs: 0, hoverDwellSamples: 0, avgHoverDwellMs: 0 }),
      slider: humanTouchSlider()
    })
  },
```

adversarial 区(TPR 区,既有 touch-bot 形状之后)追加同构条目:

```js
  {
    name: 'Touch Bot: Compositor-Cadence Linear Drag (post-v1.5.0: geometry must catch)',
    // expectMin SUSPICIOUS mirrors Attack 6's grading: synthetic_trail (30) alone clears
    // suspiciousThreshold 25 but not botThreshold 50 on a clean env — BOT_OR_AI there
    // required the uniform_dt co-fire, which is mouse-only post-v1.5.0.
    expectMin: 'SUSPICIOUS',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto() },
      behavior: baseBehavior({ pointerMoves: 0, rawPointerMoves: 0, pointerEntropy: 0 }),
      slider: touchBotSlider()
    })
  },
```

Run: `npm run bench:detection 2>&1 | tail -4`
Expected: `Summary: FPR = 0.0% (0/11) | TPR = 100.0% (15/15)`;Human 5 行 verdict HUMAN、无码;Touch Bot 行 ≥ SUSPICIOUS、`sl.synthetic_trail`。任何一项不符 → 修复前先诊断,不得放行。

- [ ] **Step 2: humanized-touch 场景(暂定 spec)**

在 `runHumanizedBezier` 的 SCENARIOS.push 块之后追加 run 函数与场景:

```js
async function runHumanizedTouch({ browser, url }) {
  // FPR sentinel for the touch side (touch-FPR spec §4.1). Verdict math mirrors humanized-bezier:
  // STEALTH_INIT context leaves auto.headless_ua (40) → SUSPICIOUS ceiling, any behavioral code
  // (lightest 15) lands BOT_OR_AI. Human-form touch drag: single-hump bezier Y (no alternating
  // white noise), ease-in-out X, uniform 200ms dispatch — deterministic dtCv ≈0.03 << 0.08 so the
  // compositor-cadence FP condition is actually exercised (harness cannot reproduce true 16.7ms
  // cadence through CDP RTT jitter — spec §2.2). Post-v1.5.0 zero bh.*/sl.* is the expectation.
  const context = await browser.newContext();
  await context.addInitScript(STEALTH_INIT);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { window.__RT_SETTLE_TIMEOUT__ = false; });
  await page.evaluate(() => window.__RT_API__.waitSettled());
  await page.evaluate(() => {
    for (const id of ['rt-slider-thumb', 'rt-slider-track']) {
      const el = document.getElementById(id);
      if (el) el.style.touchAction = 'none';
    }
  });
  const cdp = await context.newCDPSession(page);
  const rng = mulberry32(fnv1a('humanized-touch'));
  const pick = (a, b) => a + rng() * (b - a);
  const t = centers().thumb;
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  const hump = pick(3, 5);
  const pts = Array.from({ length: 31 }, (_, i) => {
    const p = i / 30;
    const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    return { x: t.x + usable * eased, y: t.y + Math.sin(p * Math.PI) * hump + (rng() - 0.5) * 0.8 };
  });
  await cdpTouchDrag(cdp, pts, () => 200);
  await waitBehaviorStable(page);
  const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const settleTimeout = await page.evaluate(() => window.__RT_SETTLE_TIMEOUT__ === true);
  await context.close();
  return { label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes, settleTimeout };
}

SCENARIOS.push({
  id: 'humanized-touch',
  spec: {
    // provisional — locked after two calibrate runs (touch-FPR spec §4.1)
    forbiddenCodePrefixes: ['bh.', 'sl.'],
    softCodes: []
  },
  run: runHumanizedTouch
});
```

同时把 `touch-drag-slider` 的 spec 改为暂定重锁形态(注释标 provisional):

```js
    requiredCodes: ['sl.synthetic_trail'], // provisional — post-v1.5.0 uniform_dt is mouse-only; locked after two calibrate runs
```

(`softCodes: []`、`serverRequired: true`、`expectedVerdict` 保持;原 `sl.uniform_dt` 从 requiredCodes 移除。)

- [ ] **Step 3: 双轮 calibrate 实测**

Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -13`(第一轮)
Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -13`(第二轮)

**记录两轮 `humanized-touch` 与 `touch-drag-slider` 完整输出行到实现报告。** 预注册判定:
- humanized-touch:任何一轮出现 `bh.*`/`sl.*` 码 → **STOP 2 上报**;两轮码不一致(`bh.*`/`sl.*`)→ STOP。预期:两轮零 `bh.*`/`sl.*`,verdict SUSPICIOUS(stealth 天花板)。
- touch-drag-slider:预期两轮 `sl.synthetic_trail` 命中、`sl.uniform_dt` 消失、server.ok true(synthetic-y-noise anomaly);不一致 → STOP。
- 7 个既有 mouse 场景 + humanized-bezier:原断言必须全 PASS(零回归)。`auto.coarse_clock` 翻转不阻塞。

- [ ] **Step 4: 锁码 + 严格门**

按实测替换两个暂定注释为 `// calibrated <当日> (touch-FPR round): <两轮码摘要>`;humanized-touch 的 forbiddenCodePrefixes 维持(双轮零码);touch-drag-slider 的 requiredCodes 维持 `['sl.synthetic_trail']`(若实测不同,按实测 kinematics-semantic 码重锁,`sl.no_approach` 永不入选)。

Run: `npm run redteam:browsers 2>&1 | tail -12`
Expected: **10/10 scenarios passed**,exit 0。

- [ ] **Step 5: Commit**

```bash
git add scripts/bench-detection.mjs scripts/redteam-browser.mjs
git commit -m "feat(redteam): touch-FPR sentinel + bench touch traces; re-lock touch-drag-slider

bench gains humanTouchSlider (compositor-cadence dt, human geometry —
must score clean post-v1.5.0) and a touch-bot trace (geometry must
catch without uniform-dt) → FPR 0/11, TPR 15/15. New humanized-touch
control scenario (stealth context, human-form touch drag, forbidden
bh.*/sl.*) pins the FPR side in the live gate; touch-drag-slider
re-locks on the observed post-fix codes (uniform_dt is mouse-only).
Strict gate 10/10."
```

(提交正文附两轮校准码摘要。)

---

### Task 3: THREAT-MODEL 更新 + README 计数 + v1.5.0

**Files:**
- Modify: `THREAT-MODEL.md`、`README.md`、`README.zh-CN.md`、`package.json`

**Interfaces:**
- Consumes: Task 1/2 最终形态(isTouch 字段、mouse-only 语义、10 场景、bench 11/15)
- Produces: 无代码接口

- [ ] **Step 1: THREAT-MODEL.md 更新**

1. 头部横幅:`9 场景 = 8 攻击 + 1 人类化对照` → `10 场景 = 8 攻击 + 2 人类化对照(鼠标 + 触屏)`;T0 段的 touch 码 `sl.uniform_dt` + `sl.synthetic_trail` → `sl.synthetic_trail`(几何层),并在 mouse 分支保留 `sl.no_approach`。
2. §3 mouse/touch 语义表:`sl.uniform_dt` 触发条件差异行整行替换为:

```markdown
| `sl.uniform_dt`(dt 均匀性) | ✅ mouse-only 信号 | ❌ v1.5.0 起门控 | 原理:mouse dt 手驱动(不规则)vs 脚本均匀 dt 可区分;touch dt 由合成器节拍驱动(~16.7ms 近均匀),真人与机器人在 dt 维度不可区分——真机形态 trail 实测触发(FP 修复)。touch 逃逸由几何层判决(synthetic trail / robotic-linear / instant-teleport) |
```

3. §4 残余补一行:

```markdown
- touch 自适应合成残余:平滑曲率 y + 抖动 x + 均匀 dt 的 touch 机器人可逃脱 dt 系(已 mouse-only)与几何系检测——ACCEPTED-bounded,与 mouse 上伪造 dtCv ≥ 0.08 同级(需主动合成自洽数据)。
```

- [ ] **Step 2: README 计数与徽章**

Run: `npm test 2>&1 | tail -3` 记录实际文件/用例数(新增测试后必变)。
- 两份 README:红队门禁数 `9/9` → `10/10`(grep `9/9` 定位);场景构成若有 `8 攻击 + 1 对照` 类文字 → `8 攻击 + 2 对照`;THREAT-MODEL 链接行后若需可不动。
- badge 测试计数三处(badge 文本 + URL + 表行)按 `npm test` 实际值替换;版本徽章 → v1.5.0。
- `package.json` `1.4.0 → 1.5.0`。
- 验证:`grep -rn "9/9\|v1.4.0" README.md README.zh-CN.md | grep -v superpowers` → 应为空(历史 spec 记录不改)。

- [ ] **Step 3: Commit**

```bash
git add THREAT-MODEL.md README.md README.zh-CN.md package.json
git commit -m "docs(security): uniform-dt is mouse-only — threat-model semantics + touch FPR sentinel; v1.5.0"
```

---

### Task 4: 全量门禁 + push 盯 CI

**Files:** 无新改动(纯验证;push 需用户已确认)

- [ ] **Step 1: `npm test`** → 全绿,计数与 README 一致
- [ ] **Step 2: `npm run typecheck`** → 干净
- [ ] **Step 3: `npm run build:all -- --clean`** → 成功
- [ ] **Step 4: `npm run redteam:browsers`** → **10/10**
- [ ] **Step 5: `npm run bench:detection`** → `FPR = 0.0% (0/11) | TPR = 100.0% (15/15)`
- [ ] **Step 6: `git push origin master`,后台 `gh run watch <id> --exit-status`** → 全绿
- [ ] **Step 7: 汇报**——门禁关键输出 + humanized-touch/touch-drag-slider 最终锁码;失败修复重跑,计数有变回 Task 3 Step 2。

---

## Self-Review 记录

- **Spec 覆盖**:§2.1 测量 → Task 1 Step 1-2(FP 测试预修复红绿判定 = STOP 1);§2.2 e2e → Task 2 Step 2-3(humanized-touch 200ms 确定性 dtCv,harness 局限注释);§2.3 几何独立性 → Task 2 Step 1 touchBotSlider(TPR 对称)+ Task 1 mouse 保持测试;§3.1 修复 → Task 1 Step 3-4;§3.2 选择规则 → Task 2 Step 3 实测(touch-drag 预期 synthetic_trail 单码 = 几何层独立成立的实证;若几何层抓不住 → 回退形状二需升级,STOP 2 涵盖);§4.1-4.4 → Task 1 Step 5 + Task 2 全部;§4.5 文档/版本 → Task 3;§5 门禁 → Task 4。§6 非目标:mouse 既有断言零改动、几何门控不动、字段缺席回退 pin、会话密钥不动 ✓
- **占位符**:所有代码块落地;锁码步骤是数据驱动模板(实测码→规则),校准注释格式给出;grep 定位指令带预期命中。
- **类型一致性**:`isTouch` 在 context 与 report 两处同名;decoder 读 `bh.sl.isTouch === true` 与 payload 流(Omit 类型)一致;bench `analyzeSliderTrajectory(pts, target, 8, {isTouch: true})` 签名与 Task 1 修改后的接口一致;`makeForgedHeaders` 的 nonce c/d/e 未与既有 a/b/1-9 冲突。
