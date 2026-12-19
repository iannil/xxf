# Touch 路径实测审计 + 威胁模型文档 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用 2 个预注册红队场景实测 touch 面的真实覆盖(touch-drag 证明运动学层对 touch 生效、synthetic-tap 钉 DOM 级合成事件防御链),并把信任边界审计产品化为 `THREAT-MODEL.md`。

**Architecture:** 场景代码全部落进 `scripts/redteam-browser.mjs`(新 CDP 原语 `cdpTouchDrag` + 2 个 run 函数 + SCENARIOS 条目);spec 按预注册规则在两轮 calibrate 实测后锁定——**不预设校准结论**。THREAT-MODEL.md 为纯文档,T0-T3 对手分级 + 证据矩阵 + touch 语义表。

**Tech Stack:** Node ESM 脚本 + Playwright/CDP(trusted 管道)+ 页面内 PointerEvent 派发(untrusted);零运行时依赖不变。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-touch-audit-threat-model-design.md`

## Global Constraints

- 已校准 7 场景与 harness 既有接线零改动;新场景独立添加。
- 校准按既有规则:两轮 calibrate 输出码完全一致才可锁定;只锁 kinematics-semantic 码(uniform-dt / synthetic-y-noise / robotic-linear / instant-teleport / no_approach_once / cursor_teleport 级),永不锁 exact counts。
- **STOP-and-escalate 预注册**:touch-drag 实测 `HUMAN` 或零 `sl.*` → 停下升级(spec §2.1 出洞路径),不得就地造机制;synthetic-tap 实测 `HUMAN` → 同样升级。
- `approachRing` 对 touch 维持 `null`(spec §2.3 决策记录,不因实测结果翻转)。
- 零运行时依赖;playwright 保持 ad-hoc。
- 版本 `1.3.0 → 1.4.0`;README 计数以 `npm test` 实际输出为准。

---

### Task 1: 红队脚本扩展 + 双轮 calibrate 实测

**Files:**
- Modify: `scripts/redteam-browser.mjs`(CDP 原语区、run 函数区、SCENARIOS 区)

**Interfaces:**
- Consumes: `cdpDrag/cdpMove`(现有原语模式)、`openHarness/browser`、`centers()`(thumb ≈ {x:94, y:244},btn ≈ {x:160, y:144})、`waitBehaviorStable(page)`、`runSliderEvasion` 的服务端复算模式(pathToFileURL 导入 dist 的 `verifyRiskHeaders`;`__RT_SETTLE_TIMEOUT__` 由 openHarness 复位,场景尾部读回)
- Produces: `cdpTouchDrag(cdp, pts, dtFn)`(导出原语);场景 id `touch-drag-slider`、`synthetic-tap`(Task 2 锁 spec)

- [ ] **Step 1: 新增 `cdpTouchDrag` 原语**

在 `cdpDrag` 函数之后插入:

```js
export async function cdpTouchDrag(cdp, pts, dtFn) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts[0].x, y: pts[0].y }] });
  for (let i = 1; i < pts.length; i++) {
    await sleep(dtFn(i - 1));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pts[i].x, y: pts[i].y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
```

- [ ] **Step 2: 新增两个 run 函数**

在 `runSliderEvasion` 函数之后插入:

```js
async function runTouchDragSlider({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const cdp = await context.newCDPSession(page);
  const t = centers().thumb;
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  // Evasion profile identical to slider-evasion (linear X + alternating Y, uniform dt),
  // dispatched through the trusted touch pipeline (pointerType='touch' page events).
  const pts = Array.from({ length: 31 }, (_, i) => ({
    x: t.x + (usable * i) / 30,
    y: t.y + (i % 2 === 0 ? -2 : 2)
  }));
  await cdpTouchDrag(cdp, pts, () => 16);
  await waitBehaviorStable(page);
  const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const challenge = 'rt-ch-touch-drag';
  const headers = await page.evaluate(
    ([scene, ctx]) => window.__RT_API__.headers(scene, ctx),
    ['checkout', { challenge, bind: 'POST:/api/checkout' }]
  );
  const { verifyRiskHeaders, DEFAULT_SECRET_KEY } =
    await import(pathToFileURL(path.join(DIST, 'sdk', 'xxf.es.js')).href);
  const seen = new Set();
  const consumeNonce = async (nc) => (seen.has(nc) ? false : (seen.add(nc), true));
  const res = await verifyRiskHeaders(headers, [DEFAULT_SECRET_KEY], {
    expectedScene: 'checkout', expectedChallenge: challenge, expectedBind: 'POST:/api/checkout',
    requireBehavior: true, maxAgeMs: 60000, consumeNonce
  });
  const slCodes = ((res.verdict?.codes ?? [])).map(String).filter((c) => c.startsWith('sl.'));
  const anomalies = res.serverSliderReport?.anomalies ?? [];
  const settleTimeout = await page.evaluate(() => window.__RT_SETTLE_TIMEOUT__ === true);
  await context.close();
  return {
    label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes,
    settleTimeout,
    server: {
      ok: slCodes.length >= 1 || anomalies.length >= 1,
      slCodes, anomalies, valid: res.valid, error: res.error ?? null,
      humanScore: res.serverSliderReport?.humanScore ?? null, label: res.verdict?.label ?? null
    }
  };
}

async function runSyntheticTap({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  await waitBehaviorStable(page);
  const t = centers().btn;
  // DOM-level synthetic bot: untrusted pointer events (isTrusted=false), instant, no approach.
  await page.evaluate(({ x, y }) => {
    const target = document.elementFromPoint(x, y) ?? document.body;
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, pointerType: 'mouse', buttons: 1 }));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, pointerType: 'mouse' }));
  }, { x: t.x, y: t.y });
  await waitBehaviorStable(page);
  const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const settleTimeout = await page.evaluate(() => window.__RT_SETTLE_TIMEOUT__ === true);
  await context.close();
  return { label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes, settleTimeout };
}
```

- [ ] **Step 3: SCENARIOS 追加两个条目(暂定 spec,Task 2 锁定)**

在现有 `SCENARIOS.push({ id: 'slider-evasion', ... })` 块之后追加:

```js
SCENARIOS.push(
  {
    id: 'touch-drag-slider',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // provisional — locked after two calibrate runs per the pre-registered rules (spec §2.1)
      requiredCodes: [],
      softCodes: [],
      serverRequired: true
    },
    run: runTouchDragSlider
  },
  {
    id: 'synthetic-tap',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // provisional — locked after two calibrate runs per the pre-registered rules (spec §2.2)
      requiredCodes: [],
      softCodes: []
    },
    run: runSyntheticTap
  }
);
```

- [ ] **Step 4: 双轮 calibrate 实测**

Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -12`(第一轮)
Run: `npm run redteam:browsers -- --calibrate 2>&1 | tail -12`(第二轮)

**记录两轮 `touch-drag-slider` 与 `synthetic-tap` 的完整输出行(label/score/codes/server 字段)到实现报告。** 两轮码必须完全一致;不一致 → STOP 报告(不确定性,不得锁码)。

**预注册判定(照 spec 执行,逐条核对):**
- touch-drag:`HUMAN` 或 `server.ok=false 且 slCodes 空` → **STOP 升级**(spec §2.1 出洞路径)。
- synthetic-tap:`HUMAN` → **STOP 升级**(spec §2.2)。
- 其余 → 进入 Task 2 按实测锁码。

- [ ] **Step 5: Commit(场景骨架 + 暂定 spec)**

```bash
git add scripts/redteam-browser.mjs
git commit -m "feat(redteam): add touch-drag-slider & synthetic-tap scenarios (provisional specs)

Two pre-registered measurement scenarios: CDP trusted touch drag with
the slider-evasion evasion profile (does the trail-kinematics layer
cover touch?), and a DOM-level untrusted PointerEvent tap (is the
isTrusted-gated isRecentTouch/hasRecentApproach chain live?). Specs
are locked from two calibrate runs per spec §2.1-2.2 in the next task;
touch-drag HUMAN or zero sl.* triggers the STOP-and-escalate path."
```

---

### Task 2: 按实测锁定 spec + 严格门 9/9

**Files:**
- Modify: `scripts/redteam-browser.mjs`(两个暂定 spec 锁定)

**Interfaces:**
- Consumes: Task 1 两轮 calibrate 的实测码(实现报告里有)
- Produces: 最终校准的 `touch-drag-slider`、`synthetic-tap` spec

- [ ] **Step 1: 锁定 `touch-drag-slider` spec**

按实测码替换暂定 spec。锁定规则(实现者按报告对号入座):

- `requiredCodes` = 实测 `sl.*` 码中 kinematics-semantic 者(候选:`sl.uniform_dt`、`sl.synthetic_trail`、`sl.robotic-linear` 对应的 `sl.synthetic_trail` 同名 anomaly→码映射见 risk.ts:262-264;`sl.no_approach` **永不入选**——touch 声明 true 是 UX 语义)
- 其余实测 `sl.*`/`bh.*` 码 → `softCodes`
- `expectedVerdict.atLeast` = 实测 label(实测 BOT_OR_AI → `BOT_OR_AI`;SUSPICIOUS → `SUSPICIOUS`)
- `serverRequired: true` 保留;若 `server.ok` 为 true 因 slCodes/anomalies,保持原样
- 带注释 `// calibrated 2026-12-19 (touch audit): <一轮码摘要>`

- [ ] **Step 2: 锁定 `synthetic-tap` spec**

同规则;`requiredCodes` 从实测 `bh.*` 中选 kinematics-semantic(预期 `bh.no_approach_once` 或 `bh.cursor_teleport` 命中,以实测为准);无 serverRequired(纯客户端层)。

- [ ] **Step 3: 严格门验证**

Run: `npm run redteam:browsers 2>&1 | tail -11`
Expected: **9/9 scenarios passed**,每个场景行带 codes。任何 FAIL → 按预注册 STOP 路径升级,不得放宽断言。

- [ ] **Step 4: Commit**

```bash
git add scripts/redteam-browser.mjs
git commit -m "feat(redteam): lock touch-drag-slider & synthetic-tap calibration (strict gate 9/9)"
```

(提交信息正文补充实测码摘要两行。)

---

### Task 3: THREAT-MODEL.md + README 链接 + 版本 1.4.0

**Files:**
- Create: `THREAT-MODEL.md`
- Modify: `README.md`、`README.zh-CN.md`、`package.json`、`docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md`(gate 7 场景数)

**Interfaces:**
- Consumes: Task 2 最终校准;`docs/superpowers/specs/2026-12-19-xxf-trust-boundary-audit-design.md` §3 矩阵
- Produces: 无代码接口

- [ ] **Step 1: 写 `THREAT-MODEL.md`**

````markdown
# XXF 威胁模型(Threat Model)

> 定位:零依赖浏览器指纹 SDK,专抓隐形 AI Agent,服务端无状态验证。本文如实说明每层防什么、不防什么。

## 1. 定位与前提

- **客户端签名,服务端无状态验证**:`secretKey` 在页面 bundle 内(client 端签 token),服务端用同一密钥(或 keyring)离线验证。这是无状态验证的前提,不是缺陷——它定义了 T3 对手的天花板。
- 所有 token 带 HMAC、nonce、scene/challenge/bind 绑定、时间窗(`maxAgeMs`)。

## 2. 对手分级

### T0 — 非篡改自动化(真实 SDK + 脚本输入)
红队矩阵逐层覆盖(env `auto.*` / 行为 `bh.*` / 轨迹 `sl.*` + 服务端重导):
Playwright 高层 API、stealth 补丁、raw CDP、computer-use、表单填充、滑块规避(鼠标与 touch)、DOM 级合成事件、人类化对照。`npm run redteam:browsers` 为活体门禁。

### T1 — stealth 补丁
环境伪装(webdriver/plugins/UA/WebGL)→ `auto.proto_hook` 抓补丁自身原型钩子、`auto.headless_ua` 等;行为层独立于环境层成立(stealth 场景证明:环境洗白后 `bh.*` 仍命中)。

### T2 — 篡改客户端(主动伪造声明)
逐字段洗白矩阵(签名 payload 内伪造):

| 判定 | 字段 |
|---|---|
| CAUGHT | `sl.distanceX`、`sl.completed`、`sl.humanScore`(大幅)、`sl.uniform_dt`(dtCv 门控)、`sl.no_approach`(环证据重导)、`sl.zero_movement`(mv 旗标)、跨 header(ts/scene/nonce/uid) |
| BOUNDED | `sl.humanScore` 小幅(±28 带宽)、`sl.dtCv` 伪造 ≥0.08、`approachRing` 伪造 |
| ACCEPTED | `bh.bh` 行为摘要、`ua.am` 环境掩码、`ua.st` 采集器状态(纯环境事实,token 预算内不可验证) |

### T3 — 密钥提取者
可伪造一切签名内容。剩余约束全部是运营面:nonce 重放一次性、scene/challenge/bind 绑定、`maxAgeMs` 时间窗、部署方边缘限流、`enableCdpConsoleProbe: true` 高安全场景 opt-in。结构性改进(会话派生密钥,主密钥离开 bundle)为挂起路线。

## 3. mouse/touch 语义表

| 信号 | mouse | touch/pen | 原因 |
|---|---|---|---|
| `bh.cursor_teleport` / 零位移系 | ✅(movementX/Y) | ❌ 守卫跳过 | touch 无 movementX |
| `sl.*` 轨迹运动学(uniform-dt / synthetic trail / robotic-linear / instant-teleport) | ✅ | ✅ 同样生效 | 纯轨迹计算,redteam touch-drag 场景实证 |
| `approachedBeforeDrag` | 环证据重导 | claim=true(UX 语义) | 触屏无悬停相位:手指落屏即按下,按下前环为空,证据化会 FP 全部移动端真人 |
| `approachRing` 字段 | 快照(相对按下点) | `null`(声明回退) | 有意设计,见 spec 2026-12-19-touch-audit §2.3 |

## 4. 残余与路线

- BOUNDED 残余:伪造 dtCv ≥ 0.08 / 伪造过谓词环(需主动合成自洽数据,成本高于翻转布尔)。
- ACCEPTED 残余:`bh.bh` 盲信任(原始事件流超 token 预算;客户端 tracker + 服务端 slider 重导分层覆盖主要画像)。
- 挂起路线:会话派生密钥(`sessionKey = HMAC(serverSecret, appKey ‖ 时间窗 ‖ nc)`,bundle 不含主密钥;收益在运营面——轮换/限流/观测——检测面提升有限,发 key 端点天然公开)。
````

- [ ] **Step 2: 两份 README 加链接行**

在两份 README 的红队/门禁小节(`grep -n "redteam:browsers" README.md README.zh-CN.md` 定位)各加一行:

```markdown
详见 [THREAT-MODEL.md](THREAT-MODEL.md):对手分级(T0-T3)、证据/声明矩阵与 mouse/touch 语义表。
```

(EN 段落用 `See [THREAT-MODEL.md](THREAT-MODEL.md) for adversary tiers (T0-T3), the evidence/claim matrix, and mouse/touch semantics.`)

- [ ] **Step 3: 更新过期的 gate 7 描述与红队场景数**

- `docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md` 的 gate 7 行:`6 adversarial scenarios (raw, stealth-patched, CDP agent, computer-use, form-filler, slider-evasion ...)` → `8 adversarial scenarios (raw, stealth-patched, CDP agent, computer-use, form-filler, slider-evasion, touch-drag-slider, synthetic-tap ...)`(保持行内其余文字不动)。
- 两份 README 红队基准行的场景计数:zh `6 个攻击场景全部命中` → `8 个攻击场景全部命中`;EN 对应 `6 attack scenarios` → `8 attack scenarios`(python3 全量替换后 `grep` 验证无 `6 个攻击场景`/`6 attack scenarios` 残留)。

- [ ] **Step 4: 版本与计数**

`package.json` `1.3.0 → 1.4.0`;README badge/计数三处替换为 `npm test` 实际值(模式同 v1.3.0:badge 文本 + URL + 表行,文件数与用例数都以实际输出为准)。

- [ ] **Step 5: Commit**

```bash
git add THREAT-MODEL.md README.md README.zh-CN.md package.json docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md
git commit -m "docs(security): THREAT-MODEL.md — adversary tiers, evidence matrix, touch semantics; v1.4.0"
```

---

### Task 4: 全量门禁 + push 盯 CI

**Files:** 无新改动(纯验证)

- [ ] **Step 1: `npm test`** → 全过,计数与 README 一致
- [ ] **Step 2: `npm run typecheck`** → 干净
- [ ] **Step 3: `npm run build:all -- --clean`** → 成功
- [ ] **Step 4: `npm run redteam:browsers`** → **9/9**(严格)
- [ ] **Step 5: `npm run bench:detection`** → `FPR = 0.0% (0/10) | TPR = 100.0% (14/14)`
- [ ] **Step 6: `git push origin master`,后台 `gh run watch <id> --exit-status`** → 全绿
- [ ] **Step 7: 汇报**——各门禁关键输出 + 两个新场景的最终校准码;失败则修复重跑,计数有变回 Task 3 Step 4。

---

## 执行修正记录(2026-12-19,校准实测后)

首轮 calibrate 触发预注册 STOP(touch-drag 零 `sl.*`,server 无会话)。诊断(task-1-report §8)判定为**场景伪影**而非 SDK 洞:harness thumb 未设 `touch-action: none` → 浏览器把拖动抢成滚动 → `pointercancel` 饿死 `pointerup` → 会话永不结束。对照臂(页面侧注入 `touch-action: none`)实测整链对 trusted touch 生效:客户端+服务端一致报 `sl.uniform_dt` + `sl.synthetic_trail`(humanScore 38;CDP touch 派发 dt 抖动远小于鼠标,uniform-dt 在 touch 上触发、鼠标上不触发)。按 spec §2.1 分支一与 §5(新场景最小接线)修正:

- `runTouchDragSlider`:场景内注入 `touch-action: none`(模拟真实滑块,零共享页面改动);
- `runSyntheticTap`:合成 tap 前先建立 trusted 参考位置并派发合成 pointermove,使 tap 成为 spec §2.2 描述的「瞬移点击」(首轮欠刺激:单击无位移)。

修正后双轮重校准,仍按预注册规则锁定;push 等用户确认。

**修正二(诊断 round 3 后)**:16ms dtFn 在 touch 上存在派发时序双峰性——dt = sleep + CDP 往返(~17ms 绝对抖动,偶发 ≈0),dtCv ≈ 抖动/均值,字节级相同代码实测 0.019(两码齐发,38 分)与 0.094(零码,100 分)两种结果(bisect 四臂,report §10)。SDK 行为本身确定。修正:`cdpTouchDrag(cdp, pts, () => 16)` → `() => 200`,dtCv ≈ 0.03-0.04 确定性低于阈值(绝对抖动不变,均值主导)。锁码结果:`touch-drag-slider` = `sl.uniform_dt` + `sl.synthetic_trail`(client==server,serverRequired true);`synthetic-tap` = `bh.cursor_teleport`;严格门 9/9。

---

## Self-Review 记录

- **Spec 覆盖**:§2.1/§2.2 场景 → Task 1 Step 1-3 + Task 2 锁定;§2.1 预注册 STOP → Task 1 Step 4 判定规则;§2.3 null 决策 → THREAT-MODEL touch 表 + Global Constraints;§3 文档五段 → Task 3 Step 1 全文;§4 版本/门禁 → Task 3-4。§5 非目标:不动 tracker 守卫、不动 7 场景、不实现会话密钥 ✓
- **占位符**:场景代码、THREAT-MODEL 全文、README 替换规则全部落地;锁定 spec 是数据驱动(实测码→模板规则),属设计预注册,非占位。
- **类型一致性**:`cdpTouchDrag(cdp, pts, dtFn)` 与既有 `cdpDrag` 签名对齐;场景返回形状(label/botScore/codes/settleTimeout/server)与 `runSliderEvasion` 一致,gate 消费无新增字段。
