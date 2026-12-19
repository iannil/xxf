# 信任边界审计与洗白矩阵 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `sl.no_approach` 与 `sl.zero_movement` 从客户端盲信任声明变成服务端可重导的证据(approach 环快照 + mv 旗标),并用洗白矩阵测试套件把全部信任边界(CAUGHT/BOUNDED/ACCEPTED)钉进测试。

**Architecture:** 证据已在客户端存在——tracker 的 24 容量 `approachRing` 与 `move()` 已接收的 `mx/my`。引擎在 `end()` 后组合环快照(相对按下点编码)进 report,session 记录 mv 旗标;新字段全为 `SliderReport` 可选字段,经 `Omit<SliderReport,...>` payload 自动随 BH token 走,零编码格式变更。服务端:approach 用与 `tracker.hasRecentApproach` 完全相同的谓词(600ms 窗、90px 半径)重导,mv 旗标经重建上下文喂入现有 `zero-movement-delta` 判定(零改动)。字段缺省/null 一律回退声明语义——老 token、touch、未升级集成方零回归。

**Tech Stack:** TypeScript / Vitest(jsdom)/ 零运行时依赖。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-trust-boundary-audit-design.md`

## Global Constraints

- 零运行时依赖:不新增任何 npm 依赖。
- 服务端 approach 谓词逐字镜像 tracker:`recent >= 2 && near`,窗口 `adt <= 600`,半径 `hypot <= 90`。
- 字段缺省 / `approachRing: null` → 回退客户端声明(不罚);这是零回归的生命线,任何任务不得破坏。
- 不改 compactTrail 三元组编码、不改 token 编码格式、不动 v1.2.1 dtCv 门控语义。
- `zeroMvFlags` 行对齐 compactTrail(经共享 `pickIndices`),值域 `{1, 0, -1}`(1=已知零 movement,0=已知非零,-1=未知不计数)。
- 红队 harness 与 7 个已校准场景零改动。
- 版本 `1.2.1 → 1.3.0`;README 计数以 `npm test` 实际输出为准。
- TDD:先写测试确认 RED/GREEN 分布,再实现;与预期分布不符时停下来报告。

---

### Task 1: approach 环证据(全链路 + 矩阵前 4 行)

**Files:**
- Create: `tests/forge.ts`(共享伪造助手)、`tests/laundering-matrix.test.ts`
- Modify: `tests/verify-headers.test.ts`(本地助手换成共享导入)
- Modify: `src/sdk/types.ts`(SliderReport 增字段)、`src/sdk/behavior/tracker.ts`(snapshotApproachRing)、`src/sdk/core/engine.ts`(end 后组合)、`src/sdk/crypto/decoder.ts`(谓词重导)

**Interfaces:**
- Consumes: `createBehaviorTracker` 返回对象(engine.ts:101);`buildSliderSession(target, onComplete, checkApproached)`(engine.ts:235)
- Produces: `tracker.snapshotApproachRing(downX: number, downY: number, downTWall: number): Array<[number, number, number]>`;`SliderReport.approachRing?: Array<[number, number, number]> | null`;`tests/forge.ts` 导出 `FORGE_KEY: string` 与 `makeForgedHeaders(slOverrides: Record<string, unknown>, nc: string, payloadOverrides?: Record<string, unknown>): Promise<Record<string, string>>`(Task 2/3 复用)

- [ ] **Step 1: 抽取共享伪造助手 `tests/forge.ts`**

```ts
import { createRiskSDK, decodeToken, encodeToken } from '../src/sdk';

export const FORGE_KEY = 'launder-matrix-secret';
export type RiskHeadersLike = Record<string, string>;

export async function makeForgedHeaders(
  slOverrides: Record<string, unknown>,
  nc: string,
  payloadOverrides: Record<string, unknown> = {}
): Promise<RiskHeadersLike> {
  const sdk = createRiskSDK({
    appKey: 'gate-app', profile: 'production', secretKey: FORGE_KEY,
    autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50
  }).init();
  const headers = sdk.getRiskHeaders('checkout');
  const decBh = decodeToken<Record<string, unknown>>(headers['xxf-bh'], FORGE_KEY);
  const forgedBh = encodeToken('BH', {
    ...decBh.payload!, nc, ...payloadOverrides,
    sl: { anomalies: [], approachedBeforeDrag: true, ...((decBh.payload!.sl as Record<string, unknown>) ?? {}), ...slOverrides }
  }, FORGE_KEY);
  await sdk.destroy();
  return { 'xxf-ua': headers['xxf-ua'], 'xxf-bh': forgedBh };
}
```

- [ ] **Step 2: `tests/verify-headers.test.ts` 换用共享助手**

删除 `describe('dtCv-gated uniform-dt suppression on downsampled trails (>=32pt evasion fix)', ...)` 内局部的 `const GATE_KEY = 'uniform-dt-gate-secret';` 与整个 `const makeForgedHeaders = async (...) => {...};` 定义,顶部 import 区加:

```ts
import { FORGE_KEY as GATE_KEY, makeForgedHeaders } from './forge';
```

(其余该 describe 的测试体一字不动——`GATE_KEY` 名字经别名保持。)

- [ ] **Step 3: 写矩阵文件与 approach 4 行(RED 预期:伪证行 + e2e 行 FAIL;过证/touch 行 PASS)**

```ts
import { afterEach, describe, expect, it } from 'vitest';
import { createRiskSDK, verifyRiskHeaders } from '../src/sdk';
import { FORGE_KEY, makeForgedHeaders } from './forge';

afterEach(() => { localStorage.clear(); });

// ---- 共享轨迹(与 verify-headers 的 dtCv 套件同形状)----
// 32 点(降采样形态):均匀 10ms 节奏,31 步 × 6px = 186px,平 y
const uniformTrail = Array.from({ length: 32 }, (_, i) => (i === 0 ? [0, 0, 0] : [6, 0, 10]) as [number, number, number]);
// 同几何,dt 10/11ms 微抖 → 重建 dtCv ≈ 0.043 < 0.08
const jitteryTrail = Array.from({ length: 32 }, (_, i) => (i === 0 ? [0, 0, 0] : [6, 0, i % 4 === 3 ? 11 : 10]) as [number, number, number]);

describe('laundering matrix — approach evidence (sl.no_approach)', () => {
  it('CAUGHT: ring present but failing the predicate overrides a true claim', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 45, dtCv: 0.25, approachedBeforeDrag: true, approachRing: []
    }, '1'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).toContain('no-approach-before-drag');
    expect(res.verdict?.codes).toContain('sl.no_approach');
  });

  it('CAUGHT (pin): ring passing the predicate keeps the true claim penalty-free', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 55, dtCv: 0.25, approachedBeforeDrag: true, approachRing: [[15, 8, 300], [40, 20, 80]]
    }, '2'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).not.toContain('no-approach-before-drag');
    expect(res.verdict?.codes).not.toContain('sl.no_approach');
  });

  it('CAUGHT (pin): approachRing null falls back to the client claim (touch/legacy semantics)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: uniformTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 35, dtCv: 0.25, approachedBeforeDrag: true, approachRing: null
    }, '3'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.verdict?.codes).not.toContain('sl.no_approach');
  });

  it('CAUGHT (e2e): a real jsdom approach fills the ring and the report carries evidence', async () => {
    const sdk = createRiskSDK({
      appKey: 'ring-e2e', profile: 'production', secretKey: FORGE_KEY,
      autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50
    }).init();
    sdk.start(); // tracker 上环,接收 window pointermove
    for (const [x, y] of [[180, 290], [195, 298], [205, 302]]) {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y }));
    }
    const s = sdk.createSliderSession(200);
    s.start(205, 302, 1000, 'mouse');
    s.move(210, 303, 1020, 5, 1);
    s.move(230, 305, 1044, 20, 2);
    const report = s.end(230, 305, 1100);
    sdk.stop();
    await sdk.destroy();
    expect(Array.isArray(report.approachRing)).toBe(true);
    expect(report.approachRing!.length).toBeGreaterThanOrEqual(2);
  });
});
```

- [ ] **Step 4: 跑测试确认 RED/GREEN 分布**

Run: `npx vitest run tests/laundering-matrix.test.ts 2>&1 | tail -12`
Expected:**行 1(伪证)FAIL**(服务端忽略 approachRing,无罚分)、**行 4(e2e)FAIL**(`report.approachRing` 为 undefined);行 2、3 PASS(不变量钉住)。verify-headers 全部保持 PASS(助手抽取无行为变化)。

- [ ] **Step 5: 实现**

5a. `src/sdk/types.ts` — `SliderReport` 接口在 `approachedBeforeDrag: boolean; anomalies: string[]; humanScore: number;` 行后、`compactTrail` 行前插入:

```ts
  /** Evidence for approachedBeforeDrag: [dx, dy, dtBeforeDown] relative to the pointerdown point; null/absent = touch or legacy (claim fallback). */
  approachRing?: Array<[number, number, number]> | null;
  /** Per-point hardware-movement flags, row-aligned with compactTrail via pickIndices: 1 = movementX/Y known zero, 0 = known non-zero, -1 = unknown. */
  zeroMvFlags?: number[];
```

5b. `src/sdk/behavior/tracker.ts` — 接口(文件顶部 `BehaviorTracker`)在 `isRecentTouch` 后加:

```ts
  snapshotApproachRing(downX: number, downY: number, downTWall: number): Array<[number, number, number]>;
```

返回对象里 `isRecentTouch: (now = Date.now()) => ...` 行后加:

```ts
    snapshotApproachRing: (downX, downY, downTWall) => approachRing.slice(-16).map(
      (r) => [Math.round(r.x - downX), Math.round(r.y - downY), Math.max(0, Math.round(downTWall - r.t))] as [number, number, number]
    ),
```

5c. `src/sdk/core/engine.ts` — `createSliderSession` 包装器(现 :235-240)整块替换:

```ts
    createSliderSession: (target) => {
      const sessionEpoch = epoch;
      let down: { x: number; y: number; tWall: number } | null = null, downTouch = false;
      return buildSliderSession(target, (r) => {
        r.approachRing = !down || downTouch ? null : tracker.snapshotApproachRing(down.x, down.y, down.tWall);
        if (initialized && sessionEpoch === epoch) { lastSlider = r; lastSliderAt = Date.now(); notify(); }
      }, (x, y) => {
        down = { x, y, tWall: Date.now() };
        downTouch = tracker.isRecentTouch();
        return downTouch || tracker.hasRecentApproach(x, y);
      });
    },
```

5d. `src/sdk/crypto/decoder.ts` — trail 验证分支里,`serverSliderReport = reconstructSliderFromCompactTrail(` 之前插入重导逻辑,并把上下文替换为两字段:

```ts
        // Re-derive approachedBeforeDrag from the serialized approach ring when present —
        // the exact tracker.hasRecentApproach predicate (>=2 entries within 600ms of the
        // pointerdown, one within 90px). Absent/null (touch, legacy payloads) falls back
        // to the client claim, preserving behavior for every existing integrator.
        let approachedBeforeDrag = bh.sl.approachedBeforeDrag;
        if (Array.isArray(bh.sl.approachRing)) {
          let recent = 0, near = false;
          for (const step of bh.sl.approachRing) {
            if (!Array.isArray(step) || step.length < 3) continue;
            const adx = Number(step[0]), ady = Number(step[1]), adt = Number(step[2]);
            if (!Number.isFinite(adx) || !Number.isFinite(ady) || !Number.isFinite(adt) || adt < 0 || adt > 600) continue;
            recent += 1;
            if (Math.hypot(adx, ady) <= 90) near = true;
          }
          approachedBeforeDrag = recent >= 2 && near;
        }
```

上下文对象 `{ approachedBeforeDrag: bh.sl.approachedBeforeDrag, ignoreUniformDt: dtCadenceArtifact }` 替换为:

```ts
          { approachedBeforeDrag, ignoreUniformDt: dtCadenceArtifact }
```

- [ ] **Step 6: 跑测试确认全 GREEN**

Run: `npx vitest run tests/laundering-matrix.test.ts tests/verify-headers.test.ts tests/tracker.test.ts tests/engine-facade.test.ts 2>&1 | tail -6`
Expected: 全 PASS(行 1、4 由 RED 转 GREEN;既有套件无回归)。

- [ ] **Step 7: 全量单测 + Commit**

Run: `npm test 2>&1 | grep -E "Test Files|Tests "` → 全过,记下计数。

```bash
git add src/sdk/types.ts src/sdk/behavior/tracker.ts src/sdk/core/engine.ts src/sdk/crypto/decoder.ts tests/forge.ts tests/laundering-matrix.test.ts tests/verify-headers.test.ts
git commit -m "feat(security): serialize approach-ring evidence, re-derive sl.no_approach server-side

The approachedBeforeDrag claim was launderable with a single boolean
flip (sl.no_approach, -15). The evidence already exists client-side —
the tracker's approachRing feeds the engine-bound checkApproached — so
the engine now snapshots the ring relative to the pointerdown point
([dx, dy, dtBeforeDown], <=16 rows) into the report, and verifyRiskHeaders
re-derives the claim with the exact tracker.hasRecentApproach predicate
(>=2 entries within 600ms, one within 90px). Absent/null fields (touch
sessions, legacy payloads) fall back to the claim: zero regression for
existing integrators, and the server predicate mirrors the client one
so no new false positives are constructible."
```

---

### Task 2: mv 旗标证据(全链路 + 矩阵 2 行)

**Files:**
- Modify: `src/sdk/behavior/slider.ts`(pickIndices 抽取、session 记录旗标、reconstruct 消费)
- Modify: `src/sdk/crypto/decoder.ts`(传入 zeroMvFlags)
- Test: `tests/laundering-matrix.test.ts`(追加 describe)

**Interfaces:**
- Consumes: Task 1 的 `makeForgedHeaders`、`FORGE_KEY`;`reconstructSliderFromCompactTrail(trail, targetDistance, tolerance, context)`
- Produces: `pickIndices(n: number, max: number): number[]`(slider.ts 导出;行对齐契约:第 i 行 compactTrail ↔ pickIndices(pts.length, 32)[i] ↔ zeroMvFlags[i]);`SliderReport.zeroMvFlags?: number[]`;`SliderAnalysisContext.zeroMvFlags?: ReadonlyArray<number>`

- [ ] **Step 1: 追加矩阵 2 行(RED 预期:mvCaught FAIL;mvHuman PASS)**

在文件末尾追加:

```ts
describe('laundering matrix — zero-movement evidence (sl.zero_movement)', () => {
  it('CAUGHT: position moved but all hardware-movement flags zero fires zero-movement-delta', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: uniformTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 20, dtCv: 0.02, zeroMvFlags: Array.from({ length: 32 }, () => 1)
    }, '5'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).toContain('zero-movement-delta');
    expect(res.verdict?.codes).toContain('sl.zero_movement');
  });

  it('CAUGHT (pin): consistent non-zero movement flags stay penalty-free', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 55, dtCv: 0.25, zeroMvFlags: Array.from({ length: 32 }, (_, i) => (i % 2))
    }, '6'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.verdict?.codes).not.toContain('sl.zero_movement');
  });
});
```

- [ ] **Step 2: 跑测试确认分布**

Run: `npx vitest run tests/laundering-matrix.test.ts 2>&1 | tail -6`
Expected:行 1 FAIL(服务端忽略 zeroMvFlags,`mvChecked=0` 结构性死码)、行 2 PASS。

- [ ] **Step 3: 实现**

3a. `src/sdk/behavior/slider.ts` — `downsampleTrail` 上方插入共享索引器,函数体改用它(行为逐字节不变):

```ts
/** Shared index picker so per-point side channels (e.g. zeroMvFlags) stay row-aligned with compactTrail. */
export function pickIndices(n: number, max: number): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  return Array.from({ length: max }, (_, i) => Math.round((i * (n - 1)) / (max - 1)));
}
```

`downsampleTrail` 内 `const picked = pts.length <= max ? pts : Array.from({ length: max }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (max - 1))]);` 替换为:

```ts
  const picked = pickIndices(pts.length, max).map((i) => pts[i]);
```

3b. 同文件 `SliderAnalysisContext` 加字段:

```ts
export interface SliderAnalysisContext { approachedBeforeDrag?: boolean; ignoreUniformDt?: boolean; zeroMvFlags?: ReadonlyArray<number>; }
```

3c. 同文件 `reconstructSliderFromCompactTrail` 循环内 `pts.push({ x, y, t });` 替换为:

```ts
    const flag = context.zeroMvFlags?.[i];
    pts.push(Number.isFinite(flag) ? { x, y, t, mx: flag === 1 ? 0 : 1, my: flag === 1 ? 0 : 1 } : { x, y, t });
```

(旗标 1 → `mx=my=0` 计入零位移;0 → 非零值计入 mvChecked 分母;-1/缺省 → 不带 mx,维持现有跳过语义。`zero-movement-delta` 判定 `mvChecked >= 6 && ratio >= 0.8` 一字不改。)

3d. 同文件 `createSliderSession` — `const pts: SliderPoint[] = [];` 行后加 `const mvFlags: number[] = [];`;`start(...) { pts.length = 0; ... }` 内加 `mvFlags.length = 0; mvFlags.push(-1);`;`move(...)` 在 `pts.push(...)` 后加:

```ts
      mvFlags.push(!isTouch && typeof mx === 'number' && typeof my === 'number' ? (mx === 0 && my === 0 ? 1 : 0) : -1);
```

`end(...)` 内 `pts.push(...)` 后、`const r = analyzeSliderTrajectory(...)` 前加 `mvFlags.push(-1);`,并在 `const r = ...` 之后、`onComplete?.(r)` 之前加:

```ts
    if (!isTouch && mvFlags.some((v) => v >= 0)) {
      r.zeroMvFlags = pickIndices(pts.length, 32).map((i) => mvFlags[i] ?? -1);
    }
```

3e. `src/sdk/crypto/decoder.ts` — Task 1 改过的重建上下文对象再替换为:

```ts
          {
            approachedBeforeDrag,
            ignoreUniformDt: dtCadenceArtifact,
            ...(Array.isArray(bh.sl.zeroMvFlags) ? { zeroMvFlags: bh.sl.zeroMvFlags } : {})
          }
```

- [ ] **Step 4: 跑测试确认全 GREEN**

Run: `npx vitest run tests/laundering-matrix.test.ts tests/slider.test.ts 2>&1 | tail -6`
Expected: 全 PASS(行 1 RED→GREEN;slider 既有用例无回归)。

- [ ] **Step 5: 全量单测 + Commit**

Run: `npm test 2>&1 | grep -E "Test Files|Tests "` → 全过(500 组滑块 fuzz 是真人 FP 第一道守卫,必须全过)。

```bash
git add src/sdk/behavior/slider.ts src/sdk/crypto/decoder.ts tests/laundering-matrix.test.ts
git commit -m "feat(security): serialize hardware-movement flags, revive server-side sl.zero_movement

zero-movement-delta requires mx/my on analyzed points, but points
reconstructed from compactTrail never carried them — the server-side
check (-24, catches DOM-level synthetic dispatchEvent bots whose
movementX is 0) was structurally dead. Mouse sessions now record a
per-point flag (1 = known zero movement, 0 = known non-zero, -1 =
unknown), row-aligned with compactTrail via the shared pickIndices
helper, and reconstruction maps flags onto mx/my so the existing
mvChecked >= 6 && ratio >= 0.8 rule works unchanged. Absent field =
today's behavior. Touch sessions and legacy payloads are unaffected."
```

---

### Task 3: 矩阵地图补全(ACCEPTED / BOUNDED / 既有 CAUGHT 快行)

**Files:**
- Test: `tests/laundering-matrix.test.ts`(追加 describe)

**Interfaces:**
- Consumes: Task 1 助手;`compareFingerprints`(不需,本任务纯矩阵行)
- Produces: 无代码接口

- [ ] **Step 1: 追加矩阵补全行**

```ts
describe('laundering matrix — bounded & accepted trust boundaries (pinned current behavior)', () => {
  it('BOUNDED: humanScore inflation within the +28 band stays valid', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 85, dtCv: 0.25
    }, '7'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true); // server ~60, diff 25 <= 28: deliberate slack, pinned
  });

  it('CAUGHT: humanScore inflation beyond the band fails structurally', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 89, dtCv: 0.25
    }, '8'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/inflated/i);
  });

  it('ACCEPTED: cleared BehaviorSummary is trusted (raw events exceed the token budget)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 55, dtCv: 0.25
    }, '9'.repeat(32), { bh: {} }); // 篡改客户端清空行为摘要 → 服务端照收
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.verdict?.codes).not.toContain('bh.cursor_teleport');
    // ACCEPTED rationale: 原始事件流远超 token 预算;客户端 tracker + 服务端 slider 重导
    // 的分层已覆盖主要画像。洗白行为摘要需主动篡改客户端,属不可约信任(见 spec §3)。
  });

  it('CAUGHT (existing): distance mismatch still fails', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: uniformTrail, distanceX: 260, targetDistance: 186, completed: false,
      humanScore: 35, dtCv: 0.25
    }, 'a'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/distance mismatch/i);
  });

  it('CAUGHT (existing): nonce replay still fails', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 55, dtCv: 0.25
    }, 'b'.repeat(32));
    const seen = new Set<string>();
    const consume = async (nc: string) => (seen.has(nc) ? false : (seen.add(nc), true));
    const first = await verifyRiskHeaders(headers, FORGE_KEY, { consumeNonce: consume });
    expect(first.valid).toBe(true);
    const replay = await verifyRiskHeaders(headers, FORGE_KEY, { consumeNonce: consume });
    expect(replay.valid).toBe(false);
    expect(replay.error).toMatch(/Replayed/i);
  });
});
```

- [ ] **Step 2: 跑测试——全部必须立即 PASS**

Run: `npx vitest run tests/laundering-matrix.test.ts 2>&1 | tail -6`
Expected: 全 PASS(本任务只钉现状;任何 FAIL 都是发现了未知行为,**停下来报告**,不要改实现)。

- [ ] **Step 3: 全量单测 + Commit**

Run: `npm test 2>&1 | grep -E "Test Files|Tests "` → 全过,记下计数。

```bash
git add tests/laundering-matrix.test.ts
git commit -m "test(security): complete the laundering matrix — bounded/accepted boundaries pinned

Pins the remaining trust boundaries per the audit spec: humanScore
+25 slack accepted / +29 rejected, cleared BehaviorSummary trusted
(accepted residual — raw events exceed the token budget), distance
mismatch and nonce replay still caught. Any future change that
silently moves one of these boundaries now breaks a named test."
```

---

### Task 4: README(cdp 探针文档 + 计数)与版本 1.3.0

**Files:**
- Modify: `package.json`(1.2.1 → 1.3.0)、`README.md`、`README.zh-CN.md`

**Interfaces:**
- Consumes: Task 1–3 后的实际测试计数
- Produces: 无代码接口

- [ ] **Step 1: 记下实际计数**

Run: `npm test 2>&1 | grep -E "Test Files|Tests "`(下文以 `137 → N` 表示,**以实际输出为准**;README 三处替换同理)。

- [ ] **Step 2: bump 版本**

`package.json`: `"version": "1.2.1"` → `"version": "1.3.0"`。

- [ ] **Step 3: README.zh-CN.md 生产加固 bullet 补 cdp 探针文档**

先 `grep -n "OfflineAudioContext" README.zh-CN.md README.md` 定位两份 README 的生产加固特性 bullet(zh 约在 :102,EN 为对应英文句)。在 zh 该条 bullet 的句末(`...防止代理读取实时评分调参。`)追加:

```markdown
另支持 `enableCdpConsoleProbe: true` 在高安全场景(支付确认页等无调试预期的页面)显式开启 CDP Runtime.enable 侧信道探针(45 分 `auto.cdp_runtime`);默认生产关闭——开 DevTools 的真人开发者会误中该信号。
```

EN 对应 bullet 句末追加同义句:

```markdown
It also supports `enableCdpConsoleProbe: true` for high-security scenes (payment confirmation pages etc.): the CDP Runtime.enable side-channel probe (`auto.cdp_runtime`, 45 pts) stays off in production by default because real developers with DevTools open would trip it.
```

- [ ] **Step 4: 两份 README 测试计数与 badge 更新为实际值**

模式与 v1.2.1 相同:badge 行 `Tests: X Passing` + URL `tests-X%20passing`、测试表行(EN `` `F` files / `N` passing ``、zh `` `F` 文件 / `N` 用例全通过``)三处。用 python3 全量替换旧计数为新计数,再 `grep -c` 验证无旧值残留。

- [ ] **Step 5: Commit**

```bash
git add package.json README.md README.zh-CN.md
git commit -m "chore(release): v1.3.0 — trust-boundary audit evidence fields; document enableCdpConsoleProbe"
```

---

### Task 5: 全量验证门禁

**Files:** 无新改动(纯验证;失败则修复后在本 task 重跑)

- [ ] **Step 1: `npm run typecheck`** → 无输出,exit 0
- [ ] **Step 2: `npm run build:all -- --clean`** → `[xxf] Built [sdk, demo, obfuscated] in <ms>`
- [ ] **Step 3: `npm run redteam:browsers`** → **7/7**(harness 与场景零改动;slider-evasion 走引擎组合路径,`sl.no_approach` 现在由环证据重导,预期同码 PASS;humanized 对照组 approachRing 证据为 true,预期零 `sl.*` 不变)
- [ ] **Step 4: `npm run bench:detection`** → `FPR = 0.0% (0/10) | TPR = 100.0% (14/14)`
- [ ] **Step 5: `npm test` 终检** → 与 Task 4 计数一致
- [ ] **Step 6: push 后盯 CI 全绿**(`git push origin master && gh run watch <id> --exit-status`)

- [ ] **Step 7: 汇报**——五条命令关键输出行写进报告;门禁失败 → 修复 → 对应步骤重跑 → 计数有变则回 Task 4 Step 1-4。

---

## Self-Review 记录

- **Spec 覆盖**:§4 Fix 1 → Task 1(5a types / 5b tracker / 5c engine / 5d decoder + 矩阵 4 行含 e2e);§5 Fix 2 → Task 2(3a-3e + 2 行);§3 矩阵 BOUNDED/ACCEPTED/既有行 → Task 3;§6 cdp 决策文档 → Task 4 Step 3;§8 版本/README → Task 4;§9 门禁 → Task 5。§10 非目标:无 bh.bh 证据、不翻默认、不改编码、不动 dtCv、不碰 harness ✓
- **占位符**:所有代码块落地;计数以实际输出为准属允许动态值。
- **类型一致性**:`snapshotApproachRing(downX, downY, downTWall)` 接口声明(engine 经 tracker 调用)与 tracker 返回对象实现一致;`approachRing`/`zeroMvFlags` 字段名在 types/decoder/测试三处一致;`pickIndices` 在 slider.ts 定义、downsampleTrail 与 createSliderSession 共用,对齐契约写入 Interfaces。
- **分数边界核算**(矩阵行 humanScore 选择依据,实现者复核):jitteryTrail+抑制 服务端 ≈60、uniformTrail+抑制 ≈32(robotic cap);伪证行 45-40=5 ✓;过证行 55 vs 60 ✓;touch 行 35 vs 32 ✓;mvCaught 行 20 vs 2(diff 18≤28)✓;BOUNDED 85-60=25≤28 ✓ / CAUGHT 89-60=29>28 ✓。
