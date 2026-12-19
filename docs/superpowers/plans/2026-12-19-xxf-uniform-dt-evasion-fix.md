# Uniform-Dt 抑制逃逸窗口修复 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 decoder.ts 的服务端 uniform-dt 抑制条件从"trail ≥32 点就一刀切跳过检查"收紧为"降采样且 payload 声明的原始 dtCv 属于人样(≥ 0.08)才抑制",闭合 ≥32 点逃逸窗口且不回归真人误报。

**Architecture:** 客户端在降采样前算的原始 `dtCv` 本来就嵌在签名 BH token 里(engine.ts:131),服务端 decoder 只需用它门控 `ignoreUniformDt`。数学保证:分桶均值的 CV ≤ 原始 CV,故"原始 < 0.08 ⇒ 重建 < 0.08"恒成立,严格路径不漏检。阈值提为单一导出常量,两侧同源。

**Tech Stack:** TypeScript / Vitest(jsdom 环境)/ 零运行时依赖。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-uniform-dt-evasion-fix-design.md`

## Global Constraints

- 零运行时依赖:不新增任何 npm 依赖。
- 阈值 `0.08` 逐字保留,单一出处 `UNIFORM_DT_CV_THRESHOLD`(slider.ts 导出),decoder.ts 引用同一常量,不得出现第二个内联 `0.08`。
- dtCv 缺失/非数值 ⇒ 抑制(旧 token 兼容,fail-open)。
- 不改 payload 编码格式、不改 compactTrail 结构、不改客户端触发逻辑。
- trail < 32 点的行为与现状完全一致(严格,与 dtCv 无关)。
- 版本 `1.2.0 → 1.2.1`(package.json)。
- README 计数以 `npm test` 实际输出为准,不硬编码猜测值。
- TDD:先写测试并确认 RED,再实现。

---

### Task 1: dtCv 门控抑制(TDD 核心)

**Files:**
- Modify: `src/sdk/behavior/slider.ts`(新增导出常量;`:94` 引用)
- Modify: `src/sdk/crypto/decoder.ts:1`(import)、`:309-325`(抑制判据与注释)
- Test: `tests/verify-headers.test.ts`(文件末尾追加新 describe)

**Interfaces:**
- Consumes: `encodeToken` / `decodeToken` / `createRiskSDK` / `verifyRiskHeaders`(tests/verify-headers.test.ts 已有 import);`reconstructSliderFromCompactTrail`(decoder.ts:1 已 import)
- Produces: `UNIFORM_DT_CV_THRESHOLD = 0.08`(从 `src/sdk/behavior/slider.ts` 导出的 number 常量;后续任何 dtCv 阈值引用必须用它)

**当前行为模型(实现者必读):** 现状 decoder.ts:319 `const isDownsampled = trail.length >= 32` → 一律 `ignoreUniformDt: true`。因此下述测试中 **#1 在修复前必须 RED**(现状把它吞掉),**#2/#3/#4/#5 在修复前后都必须 GREEN**(它们钉住的是不变量:人样 FP 不回归、旧 token 兼容、短轨迹严格路径不变、边界对齐)。如果动手前 #2–#5 有任何一个意外 RED,**停下来报告**,说明对现状的理解有误,不要继续。

- [ ] **Step 1: 写失败测试(#1 RED)与不变量测试(#2–#5)**

在 `tests/verify-headers.test.ts` 文件末尾(最后一个 `});` 之后)追加:

```ts
describe('dtCv-gated uniform-dt suppression on downsampled trails (>=32pt evasion fix)', () => {
  const GATE_KEY = 'uniform-dt-gate-secret';

  // 32 点(降采样形态):均匀 10ms 节奏,31 步 × 6px = 186px,平 y
  const uniformTrail = Array.from({ length: 32 }, (_, i) => (i === 0 ? [0, 0, 0] : [6, 0, 10]) as [number, number, number]);
  // 同几何,dt 10/11ms 微抖 → 重建 dtCv ≈ 0.043 < 0.08(未抑制时会触发)
  const jitteryTrail = Array.from({ length: 32 }, (_, i) => (i === 0 ? [0, 0, 0] : [6, 0, i % 4 === 3 ? 11 : 10]) as [number, number, number]);
  // 10 点(未降采样):严格路径与 dtCv 无关
  const shortUniformTrail = Array.from({ length: 10 }, (_, i) => (i === 0 ? [0, 0, 0] : [6, 0, 10]) as [number, number, number]);

  const makeForgedHeaders = async (slOverrides: Record<string, unknown>, nc: string): Promise<Record<string, string>> => {
    const sdk = createRiskSDK({
      appKey: 'gate-app', profile: 'production', secretKey: GATE_KEY,
      autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50
    }).init();
    const headers = sdk.getRiskHeaders('checkout');
    const decBh = decodeToken<Record<string, unknown>>(headers['xxf-bh'], GATE_KEY);
    const forgedBh = encodeToken('BH', {
      ...decBh.payload!, nc,
      sl: { anomalies: [], approachedBeforeDrag: true, ...((decBh.payload!.sl as Record<string, unknown>) ?? {}), ...slOverrides }
    }, GATE_KEY);
    await sdk.destroy();
    return { 'xxf-ua': headers['xxf-ua'], 'xxf-bh': forgedBh };
  };

  it('#1 fires uniform-dt when raw dtCv < 0.08 even on a 32-point downsampled trail (evasion closed)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: uniformTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 35, dtCv: 0.02
    }, '1'.repeat(32));
    const res = await verifyRiskHeaders(headers, GATE_KEY);
    expect(res.valid).toBe(true); // 结构检查全过:均匀性是分数级信号,不是结构性矛盾
    expect(res.serverSliderReport?.anomalies).toContain('uniform-dt-cadence');
    expect(res.verdict?.codes).toContain('sl.uniform_dt');
  });

  it('#2 does NOT fire when raw dtCv >= 0.08 on a downsampled-looking trail (human FP guard, regression)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 55, dtCv: 0.25
    }, '2'.repeat(32));
    const res = await verifyRiskHeaders(headers, GATE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).not.toContain('uniform-dt-cadence');
    expect(res.verdict?.codes).not.toContain('sl.uniform_dt');
  });

  it('#3 keeps legacy fail-open suppression when payload predates dtCv (missing field)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: uniformTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 35, dtCv: undefined
    }, '3'.repeat(32));
    const res = await verifyRiskHeaders(headers, GATE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).not.toContain('uniform-dt-cadence');
  });

  it('#4 keeps the strict path for short (<32) trails regardless of dtCv', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: shortUniformTrail, distanceX: 54, targetDistance: 54, completed: false,
      humanScore: 20, dtCv: 0.25
    }, '4'.repeat(32));
    const res = await verifyRiskHeaders(headers, GATE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).toContain('uniform-dt-cadence');
    expect(res.verdict?.codes).toContain('sl.uniform_dt');
  });

  it('#5 aligns the boundary: raw dtCv exactly 0.08 suppresses (client fires strictly below 0.08)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: uniformTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 35, dtCv: 0.08
    }, '5'.repeat(32));
    const res = await verifyRiskHeaders(headers, GATE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).not.toContain('uniform-dt-cadence');
    expect(res.verdict?.codes).not.toContain('sl.uniform_dt');
  });
});
```

设计说明(实现者不需要重推,但改断言前必读):
- forged `sl` 里显式给 `anomalies: []`:decoder.ts:373 会展开 `bh.sl.anomalies`,undefined 会抛 TypeError。
- `completed: false` 刻意避开 decoder.ts:329 的 completion 矛盾检查;`distanceX` 与 trail 严格一致避开 `:326` 距离对账失败;`humanScore` 数值(35/55/20)避开 `:332-337` 的分数膨胀硬失败(服务端重建分 ≈26/60/0,差值与绝对值都在界内)。
- `#3` 的 `dtCv: undefined` 经 JSON.stringify 序列化后字段消失,正是"旧 payload 无此字段"的形态。
- `#1` 断言 `valid === true`:本修复闭合的是分数级逃逸,不是让 token 变非法——均匀性流入 `sl.uniform_dt`(20 分,decoder.ts:377 `evaluateRisk` ← 合并 anomalies ← risk.ts:262),由策略层决定后果。

- [ ] **Step 2: 跑测试确认 RED/GREEN 分布符合预期**

Run: `npx vitest run tests/verify-headers.test.ts 2>&1 | tail -30`
Expected: **#1 FAIL**(断言 `uniform-dt-cadence` 未出现;现状 ≥32 点一刀切抑制);#2–#5 全 PASS;原有测试不受影响。

- [ ] **Step 3: 实现最小修复**

3a. `src/sdk/behavior/slider.ts` — 在 import 行之后、`SliderAnalysisContext` 接口之前加:

```ts
/** Raw-trail dt coefficient-of-variation threshold below which slider cadence counts as uniform. */
export const UNIFORM_DT_CV_THRESHOLD = 0.08;
```

并把 `:94` 改为:

```ts
  if (!context.ignoreUniformDt && dts.length >= 8 && dtCv < UNIFORM_DT_CV_THRESHOLD) { score -= 26; anomalies.push('uniform-dt-cadence'); }
```

3b. `src/sdk/crypto/decoder.ts:1` 的 import 改为:

```ts
import { reconstructSliderFromCompactTrail, UNIFORM_DT_CV_THRESHOLD } from '../behavior/slider';
```

3c. `src/sdk/crypto/decoder.ts:309-325` — 替换整个 trail 验证分支为:

```ts
    // Independent server-side slider trail verification
    if (bh.sl && options.verifySliderTrail !== false) {
      const trail = Array.isArray(bh.sl.compactTrail) ? bh.sl.compactTrail : [];
      if (trail.length < 2) {
        if (bh.sl.completed || bh.sl.humanScore > 0) {
          return fail('Slider claims score or completion without compactTrail points');
        }
      } else {
        // Trails capped at 32 points were downsampled, and bucket-mean CV never exceeds raw CV,
        // so a human 60-240Hz drag (raw dtCv >= UNIFORM_DT_CV_THRESHOLD) can dip below the
        // threshold purely from averaging: suppress uniform-dt-cadence only in that case.
        // A raw cadence already uniform (payload dtCv < threshold) is real uniformity — keep the
        // check strict, closing the >=32-point evasion window where any long trail silenced the
        // server check outright. Payloads predating dtCv keep the legacy fail-open suppression.
        const isDownsampled = trail.length >= 32;
        const rawDtCv = bh.sl.dtCv;
        const dtCadenceArtifact =
          isDownsampled && (typeof rawDtCv !== 'number' || rawDtCv >= UNIFORM_DT_CV_THRESHOLD);
        serverSliderReport = reconstructSliderFromCompactTrail(
          trail,
          bh.sl.targetDistance,
          8,
          { approachedBeforeDrag: bh.sl.approachedBeforeDrag, ignoreUniformDt: dtCadenceArtifact }
        );
        if (Math.abs(serverSliderReport.distanceX - bh.sl.distanceX) > 4) {
          return fail('Slider compactTrail distance mismatch (possible client tampering)');
        }
        if (bh.sl.completed && Math.abs(serverSliderReport.distanceX - bh.sl.targetDistance) > 12) {
          return fail('Slider completion claim contradicts compactTrail endpoint');
        }
        if (
          (bh.sl.humanScore >= 50 && serverSliderReport.humanScore < 45) ||
          bh.sl.humanScore - serverSliderReport.humanScore > 28
        ) {
          return fail('Slider humanScore inflated beyond compactTrail evidence');
        }
      }
    }
```

(`isDownsampled` 之后的结构检查与原文件 `:326-337` 逐字一致——只动抑制判据与注释,不碰一致性检查。)

- [ ] **Step 4: 跑测试确认全 GREEN**

Run: `npx vitest run tests/verify-headers.test.ts 2>&1 | tail -8`
Expected: 全部 PASS(含原有用例;#1 由 RED 转 GREEN)。

- [ ] **Step 5: 全量单测**

Run: `npm test 2>&1 | tail -4`
Expected: 全过,`Test Files 15 passed (15)`、`Tests 137 passed (137)`(132 + 新增 5;**以实际输出为准**——若不是 137,记下实际数,Task 2 的 README 计数用它)。

- [ ] **Step 6: Commit**

```bash
git add src/sdk/behavior/slider.ts src/sdk/crypto/decoder.ts tests/verify-headers.test.ts
git commit -m "fix(security): gate server uniform-dt suppression on raw dtCv, closing >=32pt trail evasion

The server suppressed uniform-dt-cadence on any compactTrail of >=32
points (i.e. every downsampled trail — compactTrail is capped at 32),
so a uniformly-scheduled drag silenced the server check entirely. Gate
the suppression on the raw-truth dtCv the client already embeds in the
signed BH payload: suppress only when the trail was downsampled AND the
raw cadence was humanlike (dtCv >= UNIFORM_DT_CV_THRESHOLD) or the
payload predates dtCv (legacy fail-open). Bucket-mean CV never exceeds
raw CV, so a raw-uniform claim always stays detectable after
reconstruction. Missing-field tolerance and the <32-point strict path
are unchanged; the human false-positive the suppression originally
fixed is pinned by regression test #2."
```

---

### Task 2: 版本号与 README 计数

**Files:**
- Modify: `package.json`(`"version": "1.2.0"` → `"1.2.1"`)
- Modify: `README.md`(badge ×1、基准表行 ×1)
- Modify: `README.zh-CN.md`(badge ×1、基准表行 ×1)

**Interfaces:**
- Consumes: Task 1 Step 5 的实际测试计数(下文以 137 为占位目标,**实际输出 wins**)
- Produces: 无代码接口;文档与版本一致性

- [ ] **Step 1: 确认实际计数**

Run: `npm test 2>&1 | grep -E "Test Files|Tests "`
记下两个数(文件数、用例数)。下文用 `137` / `15 files` 示例,**替换为实际值**。

- [ ] **Step 2: bump 版本**

`package.json`: `"version": "1.2.0"` → `"version": "1.2.1"`。

- [ ] **Step 3: 更新 README.md(EN)**

先 Read 定位,再 Edit。三处:
1. badge 行:`[![Tests: 132 Passing](...)` → `[![Tests: 137 Passing](...)`,其中 URL 里的 `tests-132%20passing` → `tests-137%20passing`(同一行内的两处 132)。
2. 基准表测试行:`` `15` files / `132` passing `` → `` `15` files / `137` passing ``(文件数同样以实际为准)。
3. 通读改动行,确认没有第三处遗留的 `132`(badge 上下文行可能带日期等,不动其他内容)。

- [ ] **Step 4: 更新 README.zh-CN.md**

1. badge 行 `[![Tests: 132 Passing]` → `[![Tests: 137 Passing]`(含 URL 内 `tests-132%20passing` → `tests-137%20passing`)。
2. `` `15` 文件 / `132` 用例全通过 `` → `` `15` 文件 / `137` 用例全通过 ``。

- [ ] **Step 5: 验证无遗留旧计数**

Run: `grep -n "132" README.md README.zh-CN.md`
Expected: 无输出(badge、URL、表格行全部更新)。若有输出,逐处更新。

- [ ] **Step 6: Commit**

```bash
git add package.json README.md README.zh-CN.md
git commit -m "chore(release): v1.2.1 — uniform-dt suppression fix; refresh README test counts"
```

---

### Task 3: 全量验证门禁

**Files:** 无新改动(纯验证;若门禁失败,修复后在本 task 内重跑)

**Interfaces:**
- Consumes: Task 1、2 的全部产出
- Produces: 门禁通过的证据(输出摘要写进实现报告)

- [ ] **Step 1: `npm run typecheck`**
Expected: 无输出,exit 0。

- [ ] **Step 2: `npm run build:all -- --clean`**
Expected: `[xxf] Built [sdk, demo, obfuscated] in <ms>`。

- [ ] **Step 3: `npm run redteam:browsers`**
Expected: **7/7 scenarios passed**。slider-evasion(31 点,<32 严格路径)行为不变;humanized-bezier 对照组校准不受本修复影响(它不产生滑块 trail)。

- [ ] **Step 4: `npm run bench:detection`**
Expected: `Summary: FPR = 0.0% (0/10) | TPR = 100.0% (14/14)`。Attack 6/7 依赖 `sl.uniform_dt`,必须仍然 PASS。

- [ ] **Step 5: `npm test` 终检**
Expected: 与 Task 2 计数一致,全过。

- [ ] **Step 6: 汇报**
门禁结果(五条命令各自的关键输出行)写进实现报告。无文件变更,无需 commit;若任一门禁失败:修复 → 在本 task 对应步骤重跑 → 如改动涉及测试计数,回到 Task 2 Step 1-5 重走。

---

## Self-Review 记录

- **Spec 覆盖**:§3.1 核心变更 → Task 1 Step 3c;§3.3 常量 → Task 1 Step 3a;§5 测试矩阵 5 条 → Task 1 Step 1 一一对应;§6 版本/README → Task 2;§7 门禁 → Task 3。§4 残余攻击面 → Task 1 注释逐字包含("closing the >=32-point evasion window…legacy fail-open")。§8 非目标:计划未引入 pointCount、未改客户端逻辑、未改 payload 格式 ✓
- **占位符**:测试代码、实现代码、提交信息全部落地;137 标注为"以实际输出为准"的占位目标,属允许的动态值。
- **类型一致性**:`UNIFORM_DT_CV_THRESHOLD` 在 Task 1 Interfaces 声明、Step 3a 导出、Step 3b 导入,名称一致;测试里 `sl` 覆盖字段与 decoder 读取字段(compactTrail/distanceX/targetDistance/completed/humanScore/dtCv/anomalies/approachedBeforeDrag)一一核对过。
