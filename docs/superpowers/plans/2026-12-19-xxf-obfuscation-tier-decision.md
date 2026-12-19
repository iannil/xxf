# 混淆档位决策(控制流平坦化是否转正)实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按预注册判据裁决 hardened(控制流平坦化)是否转正默认混淆档;产出 THREAT-MODEL ADR + README 档位说明 + 徽章回填,版本 1.10.0。两分支(转正/维持)均合法,`src/` 零改动。

**Architecture:** 四个测量/裁决任务 + 收尾:双档构建度量 → hardened 过全部门禁(历史首次)→ 攻击者视角 RE 探针(固定预算)→ 机械裁决规则分派分支 → 文档落地 → 全量门禁 push。测量数据经 SDD workspace 文件交接,最终证据固化进 THREAT-MODEL ADR。

**Tech Stack:** 既有 build.mjs 双档(`fastObfuscate` vs `--profile=hardened` → javascript-obfuscator)、`verify:obfuscated`、`redteam:browsers`(自载 dist/obfuscated/xxf.min.js)、`e2e:browsers`(--browsers= 可选)、`bench:detection`(plain IIFE)、rea 逆向工具(MCP)。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-obfuscation-tier-decision-design.md`

**Workspace:** `.superpowers/sdd/2026-12-19-xxf-obfuscation-tier-decision/`(Task 1-3 的数据文件交接点;git-ignored,最终证据由 Task 4 固化进 THREAT-MODEL)

## Global Constraints

- **`src/` 零改动**;`fastObfuscate` 实现零改动;javascript-obfuscator 配置菜单零改动(现有 hardened 配置即为被测对象);红队/e2e 场景定义与锁码零改动。
- 测试计数 **178 不变**(零 src 改动);`package.json` `1.9.0 → 1.10.0`(两分支都升)。
- **测量诚实**:所有数字如实记录,失败/异常步骤照记不美化;探针 transcript 完整(含无发现的调用)。
- **预注册裁决规则(机械执行,无判断空间)**——记 C1-C5:
  - C1 = hardened 红队 14/14 且锁码零漂移(对照表见 Task 2);
  - C2 = hardened e2e 全过(chromium+firefox+webkit + touch 流);
  - C3 = `verify:obfuscated` 快档与 hardened 双双通过;
  - C4 = hardened gzip ≤ 2 × 快档 gzip(同一 gzip 方法);
  - C5 = hardened 探针命中档**严格低于**快档(全命中 > 部分命中 > 未命中;即快档=全命中且 hardened∈{部分,未命中} 才算 C5 满足;若快档本身非全命中,C5 自动不满足——混淆不是杠杆,维持快档);
  - **转正 iff C1∧C2∧C3∧C4∧C5**;否则维持快档分支。
- **STOP(仅工具链灾难)**:javascript-obfuscator 产物损坏致 verify 工程性失败、红队/e2e harness 自身崩、rea 工具链不可用。判据数字不满足走裁决分支,不 STOP。
- gzip 方法统一:`gzip -c <file> | wc -c`。

---

### Task 1: 双档构建度量矩阵

**Files:**
- Modify: 无(纯测量)
- Produces: `<workspace>/tier-measurements.md`(Task 4 消费)

**Interfaces:**
- Consumes: build.mjs 双档、verify:obfuscated
- Produces: 快档/hardened 的耗时(3 次中位)、raw/gzip 体积、verify 结果表;README 徽章回填数值(供 Task 4)

- [ ] **Step 1: 快档构建 ×3**

Run(每次独立执行,记录 stdout 的 `in <N>ms`):
```bash
for i in 1 2 3; do npm run build:all -- --clean 2>&1 | tail -1; done
```

- [ ] **Step 2: 快档产物度量**

```bash
ls -l dist/obfuscated/xxf.min.js dist/sdk/xxf-client.es.js dist/sdk/xxf-server.es.js | awk '{print $5, $9}'
for f in dist/obfuscated/xxf.min.js dist/sdk/xxf-client.es.js dist/sdk/xxf-server.es.js; do echo "$f gzip: $(gzip -c $f | wc -c)"; done
npm run verify:obfuscated 2>&1 | tail -3
```
记录:四文件 raw/gzip + verify 结果。

- [ ] **Step 3: hardened 构建 ×3 + 度量**

```bash
for i in 1 2 3; do npm run build:all -- --clean --profile=hardened 2>&1 | tail -1; done
ls -l dist/obfuscated/xxf.min.js | awk '{print $5}'
echo "hardened gzip: $(gzip -c dist/obfuscated/xxf.min.js | wc -c)"
npm run verify:obfuscated 2>&1 | tail -3
```
(hardened 构建耗时含 javascript-obfuscator;若单次 >60s 记录实际值。verify 失败 ≠ STOP——先记判据 C3=不满足,除非失败原因是产物损坏/工具崩溃。)

- [ ] **Step 4: 恢复快档构建 + 写数据文件**

```bash
npm run build:all -- --clean 2>&1 | tail -1
```
写 `<workspace>/tier-measurements.md`:两档耗时中位、体积表(raw+gzip)、verify 双档结果、徽章回填数值(client/server gzip 取 `dist/sdk/xxf-client.es.js`/`xxf-server.es.js` 本次实测;obfuscated gzip 按裁决分支取对应档实测)。

- [ ] **Step 5: 报告**

写 `<workspace>/task-1-report.md`,返回 status + 一行数据摘要 + 无 commit(纯测量)。

---

### Task 2: hardened 门禁矩阵(转正硬前置)

**Files:**
- Modify: 无(纯测量;本地装浏览器二进制)
- Produces: `<workspace>/hardened-gates.md`(Task 4 消费)

**Interfaces:**
- Consumes: Task 1 尾部的快档恢复态
- Produces: hardened 下红队/e2e/bench 判据数据(C1/C2 + bench 确认行);快档对照

- [ ] **Step 1: hardened 构建 + verify**

```bash
npm run build:all -- --clean --profile=hardened 2>&1 | tail -1
npm run verify:obfuscated 2>&1 | tail -2
```

- [ ] **Step 2: 红队 14/14(hardened 产物)**

```bash
npm run redteam:browsers -- --calibrate 2>&1 | tail -17   # 第一轮
npm run redteam:browsers -- --calibrate 2>&1 | tail -17   # 第二轮(校准双轮惯例)
npm run redteam:browsers 2>&1 | tail -15                   # 严格门
```
逐场景核对锁码(hardened 下任何漂移 = C1 不满足,合法分支;harness 崩 = STOP):

| 场景 | 必需码 |
| --- | --- |
| raw-playwright | auto.webdriver + bh.center_clicks(+文档化 racy extra 可容忍) |
| stealth-patched / cdp-agent | bh.center_clicks |
| computer-use | bh.low_pointer_entropy(+文档化确定性 bh.ring_stuffing extra 可容忍) |
| form-filler | bh.uniform_key_cadence(auto.coarse_clock 翻转可容忍) |
| slider-evasion | sl.no_approach(server=ok) |
| touch-drag-slider | sl.synthetic_trail |
| synthetic-tap | bh.cursor_teleport |
| ring-stuffing-cdp | bh.ring_stuffing |
| ring-stuffing-dom | bh.untrusted_events + sl.zero_movement + sl.no_approach |
| entropy-dilution | bh.low_pointer_entropy |
| humanized-bezier / humanized-touch / flood-control | 零行为码 |

三轮输出码不一致(除上表容忍项)→ 记 C1=不满足并记录漂移场景。

- [ ] **Step 3: e2e(hardened 产物,全三浏览器)**

```bash
npx playwright install firefox webkit 2>&1 | tail -2   # 本地缺二进制,一次装齐
npm run e2e:browsers 2>&1 | tail -6
```
期望三浏览器 PASSED(chromium 已证 24 checks);任何 FAIL = C2 不满足(合法分支)。

- [ ] **Step 4: bench 确认 + 快档对照**

```bash
npm run bench:detection 2>&1 | tail -2    # 期望 FPR 0/11 TPR 15/15(bench 吃 plain IIFE,不受 obfuscated 档影响,记录确认行)
npm run build:all -- --clean 2>&1 | tail -1   # 恢复快档
npm run redteam:browsers 2>&1 | tail -3      # 快档对照 14/14
```

- [ ] **Step 5: 写数据文件 + 报告**

写 `<workspace>/hardened-gates.md`(红队三轮码表 + 漂移判定 + e2e 结果 + bench 行 + 快档对照)与 `<workspace>/task-2-report.md`;无 commit。返回 status + C1/C2 初判一行。

---

### Task 3: RE 探针(攻击者视角,固定预算)

**Files:**
- Modify: 无(纯探测)
- Produces: `<workspace>/probe-plain.md`、`probe-fast.md`、`probe-hardened.md`、`probe-verdicts.md`(Task 4 消费)

**Interfaces:**
- Consumes: Task 1 尾部快档态产物(`dist/obfuscated/xxf.min.js`=快档;`dist/sdk/xxf.es.js` + `dist/sdk/xxf.es.js.map`=plain);hardened 产物在 Task 2 Step 2 构建时生成过——若 `dist/` 已被快档恢复覆盖,先 `npm run build:all -- --clean --profile=hardened` 重建一次并把 hardened `xxf.min.js` **复制**到 `<workspace>/xxf-hardened.min.js` 留底,再恢复快档
- Produces: 三档命中判定(C5 输入)

**探针协议(三档同一形状;预算 = 每档 ≤15 次 rea 工具调用,本地文本工具(grep/node/sed)免费但逐条记录)**

目标:定位 **ring-stuffing 按压谓词**(pointerdown 时 approach ring 的三条件检查:400ms 窗内 ≥3 项、距按下 <100ms 无 settle、项间距 dtCv < 0.35)及三个阈值常量。攻击者约束:只有 bundle 文件,无源码。

- [ ] **Step 1: plain 档探针**

1. 本地:`grep -c` 三个常量在 `dist/sdk/xxf.es.js` 的出现;确认 `dist/sdk/xxf.es.js.map` 存在。
2. rea:`recover_javascript_sources`(map 在手,预期即时恢复)。
3. 本地:恢复源码中 grep `ringStuffing`/`400`/`0.35`,提取谓词函数体。
4. 写 `probe-plain.md`:调用数、动作、判定(预期:即时全命中——实证「plain+map = RE 免费」)。

- [ ] **Step 2: 快档探针**

1. 本地:`grep -o` 数 `400`/`100`/`0.35`/`.35` 在 `dist/obfuscated/xxf.min.js` 的出现次数与上下文(数值字面量未被 RC4 表编码,应为明文;记录候选点数)。
2. rea:`analyze_web_bundle`(快档 bundle)→ 记录其暴露的结构/字符串洞察。
3. 本地:对候选点提取所在函数体(node 脚本切 40 行窗口),判读三条件语义是否可直读(RC4 表解字符串后,控制流/比较运算仍直读)。
4. rea:`recover_javascript_sources`(预期失败,记录)。
5. 写 `probe-fast.md` + 判定。

- [ ] **Step 3: hardened 探针**

1. 本地:同 Step 2.1 对 `<workspace>/xxf-hardened.min.js`(平坦化后常量可能被死代码注入复制出诱饵,记录候选点数对比)。
2. rea:`analyze_web_bundle`(hardened bundle)→ 对比快档暴露面。
3. 本地:候选函数体判读——控制流平坦化把谓词拆成 switch 状态机后,三条件语义是否仍可直读;记录判读所需额外步骤。
4. rea:`recover_javascript_sources`(预期失败,记录)。
5. 写 `probe-hardened.md` + 判定。

- [ ] **Step 4: 汇总裁决输入**

写 `probe-verdicts.md`:三档命中档位(全命中/部分命中/未命中)+ 各自 rea 调用数 + 一行实质差异结论。判定规则:谓词函数定位 + 三阈值语义全部确认 = 全命中;定位但语义不全 = 部分;都未达 = 未命中。

- [ ] **Step 5: 报告**

`<workspace>/task-3-report.md`;无 commit。返回 status + 三档判定一行。**rea 调用超预算 15 次/档** → 如实记录并声明(超预算本身是证据,不是失败)。

---

### Task 4: 机械裁决 + 分支落地 + 文档

**Files:**
- Modify(转正分支): `scripts/build.mjs:967`(默认翻转 + `--profile=fast` 逃生口)
- Modify(两分支): `THREAT-MODEL.md`(新 ADR 节)、`README.md`、`README.zh-CN.md`(徽章 + 档位说明)、`package.json`

**Interfaces:**
- Consumes: Task 1-3 三个数据文件 + C1-C5 规则
- Produces: 裁决结果 + THREAT-MODEL ADR 节全文 + README 档位段 + v1.10.0

- [ ] **Step 1: 机械裁决**

读三个数据文件,逐条列 C1-C5 真值表,**转正 iff 全真**。C5 判定按 Global Constraints 的严格低于规则。裁决结果写入报告(真值表 + 分支名)。

- [ ] **Step 2(仅转正分支): build 默认翻转**

`scripts/build.mjs:967`:
```js
    legacyObfuscator: args.includes('--legacy') || profile === 'hardened',
```
改为:
```js
    // flipped 2026-12-19 (obfuscation-tier ADR): hardened (control-flow flattening) is
    // the default obfuscated tier — gates proven under it (see THREAT-MODEL ADR section).
    // Escape hatch keeps the fast tier one flag away.
    legacyObfuscator: !(args.includes('--fast') || profile === 'fast'),
```
(`--legacy`/`--profile=hardened` 变为与默认同义的兼容 flag;cache digest :630 已含 legacy 位,自动失效旧缓存。)改后 `npm run build:all -- --clean` 重建,确认产物为 hardened(`head -c 200 dist/obfuscated/xxf.min.js` 体积/特征对比)。

- [ ] **Step 3: THREAT-MODEL ADR 节**

在文件末尾追加(§5 之后,保持既有小节风格):

```markdown
## 混淆档位决策 ADR(2026-12-19)

**决策:<转正为默认档 / 维持快档,--profile=hardened 为可选高摩擦档>**(判据 C1-C5 真值表:<逐条>)

实测数据(Task 1/2):
| 指标 | 快档 | hardened |
| --- | --- | --- |
| 构建耗时(中位,3 次) | <N>ms | <N>ms |
| xxf.min.js raw / gzip | <N>B / <N>B | <N>B / <N>B |
| verify:obfuscated | 通过 | <通过/失败> |
| 红队 14/14 | 通过 | <通过/漂移场景> |
| e2e | 通过 | <通过/失败> |

RE 探针(固定 ≤15 次 rea 调用/档,目标:ring-stuffing 谓词 + 400ms/100ms/0.35 三阈值):
- plain + shipped map:即时全命中(RE 免费实证——plain 发布面接受事实)。
- 快档:<判定 + 关键暴露点>
- hardened:<判定 + 关键暴露点>

诚实边界:混淆是 T3 入门级阻力;平坦化提高的是攻击者定制规避的边际成本,不改变任何信任边界。selfDefending/反调试保持关闭(既有取舍)。
```

- [ ] **Step 4: README ×2**

1. 徽章回填(Task 1 实测):`:12-13` client/server gzip 徽章数字;`:39`/`:58`/`:106`/`:132-133` 行内数字;`:134` 单文件行——**按裁决分支填对应档的 obfuscated gzip 实测值**。
2. 档位说明(两语言同构;插在 `:134` 单文件行所在表格之后或部署相关段):
   - 转正:`xxf.min.js` 默认为控制流平坦化档;构建期 `--profile=fast` 逃生回 RC4 快档(体积/构建优先时)。
   - 维持:默认为 RC4 快档(~2ms);高摩擦部署可 `--profile=hardened` 开控制流平坦化(实测代价见 THREAT-MODEL ADR)。
3. changelog 上方加(两语言):`- **v1.10.0** — 混淆档位决策:全量实测(门禁矩阵 + RE 探针)后<转正控制流平坦化为默认档 / 维持 RC4 快档,数据见 THREAT-MODEL ADR>;体积徽章重测回填。` / 英文同构。

- [ ] **Step 5: package.json + Commit**

`"version": "1.9.0"` → `"1.10.0"`。

```bash
git add scripts/build.mjs THREAT-MODEL.md README.md README.zh-CN.md package.json
git commit -m "docs(security): obfuscation-tier ADR — <PROMOTE: hardened default / KEEP: fast default, measured>

Pre-registered criteria C1-C5 (redteam zero-drift, e2e green,
verify:dual-tier, gzip <= 2x, RE-probe exposure strictly lower):
<truth table>. Evidence: dual-tier build matrix, hardened bundle
through the full gate matrix for the first time, attacker-view RE
probe (<=15 rea calls/tier) targeting the ring-stuffing predicate.
src/ untouched on both branches; badge debt repaid with live numbers.
See THREAT-MODEL ADR section for the full evidence tables."
```
(转正分支 `git add` 含 `scripts/build.mjs`,维持分支从 add 列表去掉。)

- [ ] **Step 6: 报告**

`<workspace>/task-4-report.md`:真值表、分支、commit。

---

### Task 5: 全量门禁 + push 盯 CI

**Files:** 无新改动(纯验证)

- [ ] **Step 1: `npm test`** → 178/178 不变
- [ ] **Step 2: `npm run typecheck`** → 干净
- [ ] **Step 3: `npm run build:all -- --clean`** → 成功(最终形态产物)
- [ ] **Step 4: `npm run redteam:browsers`** → **14/14**(最终形态;维持分支=快档即 Task 2 对照,转正分支=hardened 即 Task 2 主跑)
- [ ] **Step 5: `npm run bench:detection`** → FPR 0/11、TPR 15/15 不变
- [ ] **Step 6: 控制器执行 `git push origin master` + 后台 `gh run watch --exit-status`** → 全绿(verify ×3 + bench + e2e + redteam;转正分支 CI e2e/红队首次吃 hardened 产物——本地已证,CI 为最终仲裁)
- [ ] **Step 7: 汇报**——裁决真值表、分支、数据、CI 结果

---

## Self-Review 记录

- **Spec 覆盖**:§2 度量矩阵 → Task 1(含徽章回填数值产出);§3 门禁矩阵 → Task 2(含快档对照与 bench 确认);§4 RE 探针协议 → Task 3(三档同形、预算、transcript);§5 裁决与落地 → Task 4(机械规则 + 两分支落地 + ADR + v1.10.0);§6 门禁与 STOP → Global Constraints + Task 5;§7 非目标 → Global Constraints(src/零改动、fastObfuscate 不动、selfDefending 不开、map 策略不动)✓
- **占位符**:build flip 全文、ADR 节模板全文、changelog 双语全文、锁码对照表全文、探针协议逐步 ✓(数据 `<N>` 均为实测填入位,属测量任务的定义性输出)
- **类型一致性**:C1-C5 定义 Global Constraints 与 Task 4 Step 1 同源;判据 5 严格低于规则两处一致;`--profile=fast`/`--fast` 逃生口 naming 两处一致;workspace 文件名四任务交接一致(tier-measurements / hardened-gates / probe-* / probe-verdicts)✓
- **已知风险预演**:本地 firefox/webkit 缺二进制 → Task 2 Step 3 显式安装;hardened 产物被快档恢复覆盖 → Task 3 Interfaces 显式留底复制;e2e/红队初次吃 hardened 的语义不变性由锁码门禁仲裁,工具损坏与判据不满足两路分流 ✅
