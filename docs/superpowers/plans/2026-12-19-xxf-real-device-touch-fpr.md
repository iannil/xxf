# 真机触控 FPR 实证实施计划(第九轮③)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用物理设备上的真人手指实测触控 FPR:新 harness(指引卡片页 + 采集服务)→ 42 reps 四类手势 → 预注册 FP 规则判定 → 三角化 → THREAT-MODEL 证据节 + v1.11.0。

**Architecture:** 一个 dev-only harness 脚本(`scripts/real-device-fpr.mjs`,node http + adb,零新依赖)服务指引卡片页并逐 rep 采集(每 rep 全新页面加载 = 全新 SDK 实例);真机会话由控制者操作 harness、用户手指执行;数据文件进 SDD workspace,最终证据固化进 THREAT-MODEL。`src/` 零改动。

**Tech Stack:** 既有 build.mjs 产物(dist/obfuscated/xxf.min.js + dist/sdk/xxf.es.js + xxf-server.es.js)、`adb reverse` + `am start`、playwright(本机 smoke + unit 回放对照)、THREAT-MODEL/README 文档面。

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-real-device-touch-fpr-design.md`

**Workspace:** `.superpowers/sdd/2026-12-19-xxf-real-device-touch-fpr/`(Task 2 的数据交接点;git-ignored)

## Global Constraints

- **`src/` 零改动**(检测器、阈值、tracker、engine 全不动);红队/e2e/bench 场景定义与锁码零改动;测试计数 178 不变。
- **FP 判定规则(预注册,机械,无判断空间)**:任何 rep 出现 `bh.*`/`sl.*` 行为码,或 verdict > HUMAN(即 SUSPICIOUS/BOT_OR_AI)= FP 命中。与动作难度、用户自评无关,照判。FP 发现不是 STOP——走三角化 + 分派(可容忍 → bounded 残余记录;系统性缺陷 → 独立修复 arc 提案,本 arc 不动手)。
- **测量诚实**:失败/异常步骤照记不美化;手势做错补跑标明;FP=0 也抽 2-3 个 B 族 rep 做 sanity 回放(证明证据链可用)。
- **STOP(仅 harness 灾难)**:页面无法采集(浏览器加载失败/POST 不通)且现场无法修复、设备中途失联不可恢复——改期重测,不带病出数据。
- 真机无自动化,`auto.*` 预期为零;Mi Browser 环境误触 automation 类 flag 如实记录分析(非 FP 但进证据)。
- 版本 `1.10.0 → 1.11.0`;新脚本**不进 CI**;单设备(Mi Browser on Redmi K60 Pro)单会话,不做设备矩阵。
- 页面/服务端代码 **模板字面量陷阱规避**:内联页 JS 不用反引号、不用带反斜杠的正则(谓词一律 startsWith)。

---

### Task 1: FPR harness 脚本 + npm script

**Files:**
- Create: `scripts/real-device-fpr.mjs`(完整代码如下)
- Modify: `package.json`(scripts 增一行 + version 不在此任务动)

**Interfaces:**
- Consumes: `dist/obfuscated/xxf.min.js`(生产快档产物)、`dist/sdk/xxf.es.js`(plain 模块:decodeToken/DEFAULT_SECRET_KEY)、`dist/sdk/xxf-server.es.js`(Task 2 unit 回放 import)
- Produces: `npm run fpr:device -- [--serial <adb-serial>] [--smoke] [--append]`;每 rep POST payload 形状 `{id, family, rep, ts, ua, screen, verdict: {label, botScore, codes, reasons}, behavior, collectors: {behavior, slider}, events, truncated, inputLen, chainOk}`;数据落 `<workspace>/reps.jsonl`(smoke 模式 = `smoke-reps.jsonl`)与 `session-header.json`

- [ ] **Step 1: 确认 dist 现态**

```bash
ls -la dist/obfuscated/xxf.min.js dist/sdk/xxf.es.js dist/sdk/xxf-server.es.js
```
缺失则先 `npm run build:all -- --clean`。

- [ ] **Step 2: 写 `scripts/real-device-fpr.mjs`**

全文如下(逐字转写):

```js
// scripts/real-device-fpr.mjs
// Real-device touch FPR harness. Dev-only: needs a physical Android device
// with USB debugging authorized; never runs in CI. See spec
// docs/superpowers/specs/2026-12-19-xxf-real-device-touch-fpr-design.md.
//
// Usage:
//   npm run fpr:device -- --serial <adb-serial>   # device session
//   npm run fpr:device -- --smoke                 # no-device pipeline smoke (Playwright/Chromium)
//   --append    append to an existing reps.jsonl instead of refusing
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const WS = path.join(ROOT, '.superpowers', 'sdd', '2026-12-19-xxf-real-device-touch-fpr');
const PORT = Number(process.env.FPR_PORT || 4190);

const args = process.argv.slice(2);
const SMOKE = args.includes('--smoke');
const APPEND = args.includes('--append');
const serialIdx = args.indexOf('--serial');
const SERIAL = serialIdx !== -1 ? args[serialIdx + 1] : null;

const REPS_FILE = path.join(WS, SMOKE ? 'smoke-reps.jsonl' : 'reps.jsonl');
const HEADER_FILE = path.join(WS, 'session-header.json');

// Single source of truth for the gesture protocol (spec section 3).
// Family B pacing hint: reps 1-4 slow, 5-8 medium, 9-12 fast.
const PROTOCOL = [
  { family: 'A', reps: 10, title: '点按', instruction: '用手指自然点按下方大按钮,共 10 次,节奏自然。第 4 次和第 8 次:快速连点 2 下再算完成。做完点「完成本次」。' },
  { family: 'B', reps: 12, title: '滑块拖动', instruction: '把滑块从最左拖到最右、再拖回最左,算一次。本轮节奏见卡片提示。做完点「完成本次」。' },
  { family: 'C', reps: 10, title: '快速滑动', instruction: '在滚动区里自然地快速滑动 / flick 滚动,上下交替,大约滑 3-5 屏。做完点「完成本次」。' },
  { family: 'D', reps: 10, title: '软键盘输入', instruction: '点下方输入框,用软键盘自然输入:「今天下午三点在老地方见面讨论」。联想 / 自动纠错照常用。输完后收起键盘,点「完成本次」。' }
];
const bPace = (rep) => (rep <= 4 ? '本轮节奏:慢(稳稳拖)' : rep <= 8 ? '本轮节奏:中速' : '本轮节奏:快(利索地拖)');
const FAMILY_ORDER = PROTOCOL.map((p) => p.family);
const TOTAL_REPS = PROTOCOL.reduce((n, p) => n + p.reps, 0);

function nextUrl(family, rep) {
  const cfg = PROTOCOL.find((p) => p.family === family);
  if (!cfg) return '/done';
  if (rep < cfg.reps) return '/?fam=' + family + '&rep=' + (rep + 1);
  const idx = FAMILY_ORDER.indexOf(family);
  if (idx === -1 || idx === FAMILY_ORDER.length - 1) return '/done';
  const nxt = FAMILY_ORDER[idx + 1];
  return '/?fam=' + nxt + '&rep=1';
}

const PAGE_JS = [
  '    const params = new URLSearchParams(location.search);',
  '    const FAM = params.get("fam");',
  '    const REP = Number(params.get("rep") || "1");',
  '    const CAP = 6000;',
  '    const events = [];',
  '    let truncated = false;',
  '    const rec = (type) => (e) => {',
  '      if (events.length >= CAP) { truncated = true; return; }',
  '      const t = e.touches && e.touches[0];',
  '      events.push({ t: Math.round(performance.now()), type, pt: e.pointerType || "", x: (e.clientX !== undefined ? e.clientX : (t ? Math.round(t.clientX) : null)), y: (e.clientY !== undefined ? e.clientY : (t ? Math.round(t.clientY) : null)) });',
  '    };',
  '    for (const tt of ["pointerdown", "pointermove", "pointerup", "pointercancel", "touchstart", "touchend"]) {',
  '      document.addEventListener(tt, rec(tt), { capture: true, passive: true });',
  '    }',
  '    const statusEl = document.getElementById("status");',
  '    const finishBtn = document.getElementById("finish-rep");',
  '    let sending = false;',
  '    finishBtn.addEventListener("click", async () => {',
  '      if (sending) return;',
  '      sending = true;',
  '      finishBtn.disabled = true;',
  '      statusEl.textContent = "采集中...";',
  '      const id = (crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + "-" + Math.random();',
  '      const snap = window.__xxfModule.getSnapshot();',
  '      let chainOk = null;',
  '      if (REP === 1) {',
  '        try {',
  '          const headers = window.__xxfModule.getRiskParams("fpr_" + FAM, { challenge: "fpr-ch-" + FAM });',
  '          const dec = decodeToken(headers["xxf-ua"], DEFAULT_SECRET_KEY, { maxAgeMs: 60000 });',
  '          chainOk = dec.valid === true;',
  '        } catch (err) { chainOk = false; }',
  '      }',
  '      const typeInput = document.getElementById("type-input");',
  '      let behavior = null, colBehavior = null, colSlider = null;',
  '      try { behavior = JSON.parse(JSON.stringify(snap.behavior || null)); } catch (e) {}',
  '      try { colBehavior = JSON.parse(JSON.stringify((snap.collectors && snap.collectors.behavior ? snap.collectors.behavior.value : null) || null)); } catch (e) {}',
  '      try { colSlider = JSON.parse(JSON.stringify((snap.collectors && snap.collectors.slider ? snap.collectors.slider.value : null) || null)); } catch (e) {}',
  '      const payload = {',
  '        id, family: FAM, rep: REP, ts: new Date().toISOString(),',
  '        ua: navigator.userAgent,',
  '        screen: { w: screen.width, h: screen.height, dpr: window.devicePixelRatio },',
  '        verdict: snap.verdict ? { label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes || [], reasons: snap.verdict.reasons || [] } : null,',
  '        behavior, collectors: { behavior: colBehavior, slider: colSlider },',
  '        events, truncated,',
  '        inputLen: typeInput ? typeInput.value.length : null,',
  '        chainOk',
  '      };',
  '      let body = JSON.stringify(payload);',
  '      if (body.length > 900000) { payload.events = payload.events.slice(0, 2000); payload.truncated = true; body = JSON.stringify(payload); }',
  '      let resp = null;',
  '      for (let attempt = 0; attempt < 3; attempt++) {',
  '        try {',
  '          resp = await fetch("/api/rep", { method: "POST", headers: { "Content-Type": "application/json" }, body });',
  '          if (resp.ok) break;',
  '        } catch (err) { resp = null; }',
  '        await new Promise((r) => setTimeout(r, 800));',
  '      }',
  '      if (!resp || !resp.ok) { statusEl.textContent = "POST 失败——请再点一次「完成本次」"; finishBtn.disabled = false; sending = false; return; }',
  '      const data = await resp.json();',
  '      if (data.conflict) { statusEl.textContent = "本次已记录过——点「继续」进入下一张卡"; finishBtn.textContent = "继续"; finishBtn.disabled = false; sending = false; finishBtn.onclick = () => location.assign(data.nextUrl || "/done"); return; }',
  '      location.assign(data.nextUrl || "/done");',
  '    });',
  '    window.addEventListener("error", (e) => { statusEl.textContent = "页面错误:" + String(e.message || e.error); });'
].join('\n');
```

组装规则:server 用**一个**模板字面量拼 HTML,`${PAGE_JS}` 只插页 JS 段;页 JS **不用反引号**(上面 join 写法即规避);decodeToken/DEFAULT_SECRET_KEY 来自页内顶部 `import { decodeToken, DEFAULT_SECRET_KEY } from '/sdk/xxf.es.js';`。

完整 HTML 组装(服务端):

```js
function renderCard(family, rep) {
  const cfg = PROTOCOL.find((p) => p.family === family);
  if (!cfg) return renderDone();
  const pace = family === 'B' ? '<div class="pace">' + bPace(rep) + '</div>' : '';
  const typeRow = family === 'D' ? '<input id="type-input" type="text" readonly placeholder="点这里输入" />' : '';
  const gestureEl =
    family === 'A' ? '<button id="tap-target" type="button">点我</button>' :
    family === 'B' ? '<input id="slider" type="range" min="0" max="100" value="0" />' :
    family === 'C' ? '<div id="scroll-area"><div class="filler"></div></div>' :
    typeRow;
  const html = [
'<!doctype html>',
'<html lang="zh-CN">',
'<head>',
'  <meta charset="UTF-8" />',
'  <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no" />',
'  <title>XXF 真机触控 FPR</title>',
'  <style>',
'    body { font-family: system-ui, sans-serif; background: #0f172a; color: #e2e8f0; padding: 16px; margin: 0; }',
'    .card { background: #1e293b; border-radius: 10px; padding: 16px; margin-bottom: 12px; }',
'    .title { font-size: 20px; font-weight: bold; color: #38bdf8; }',
'    .count { color: #94a3b8; }',
'    .pace { color: #fbbf24; font-weight: bold; margin: 8px 0; }',
'    .instruction { font-size: 15px; line-height: 1.6; }',
'    #tap-target { width: 100%; min-height: 72px; font-size: 20px; border-radius: 10px; border: 2px solid #334155; background: #0ea5e9; color: #082f49; margin: 16px 0; }',
'    #slider { width: 100%; height: 44px; margin: 24px 0; }',
'    #scroll-area { height: 46vh; overflow: auto; border: 2px solid #334155; border-radius: 10px; margin: 12px 0; }',
'    .filler { height: 300vh; background: repeating-linear-gradient(0deg, #1e293b 0 120px, #334155 120px 122px); }',
'    #type-input { width: 100%; height: 52px; font-size: 16px; border-radius: 8px; border: 2px solid #334155; background: #0f172a; color: #e2e8f0; margin: 12px 0; }',
'    #finish-rep { width: 100%; min-height: 64px; font-size: 18px; font-weight: bold; border-radius: 10px; border: none; background: #22c55e; color: #052e16; }',
'    #status { margin-top: 10px; color: #94a3b8; min-height: 20px; }',
'  </style>',
'  <script>',
'    window.__XXF_OPTIONS__ = { exposeSnapshotOnFacade: true };',
'  </script>',
'  <script src="/obfuscated/xxf.min.js"></script>',
'</head>',
'<body>',
'  <div class="card">',
'    <div class="title">' + cfg.title + ' <span class="count">' + family + ' 第 ' + rep + ' / ' + cfg.reps + ' 次</span></div>',
'    ' + pace,
'    <div class="instruction">' + cfg.instruction + '</div>',
'  </div>',
'  ' + gestureEl,
'  <button id="finish-rep" type="button">完成本次</button>',
'  <div id="status"></div>',
'  <script type="module">',
'    import { decodeToken, DEFAULT_SECRET_KEY } from "/sdk/xxf.es.js";',
PAGE_JS,
'  </script>',
'</body>',
'</html>'
  ].join('\n');
  return html;
}

function renderDone() {
  return [
'<!doctype html>',
'<html lang="zh-CN"><head><meta charset="UTF-8" />',
'<meta name="viewport" content="width=device-width, initial-scale=1" />',
'<title>会话完成</title><style>body { font-family: system-ui, sans-serif; background: #0f172a; color: #86efac; padding: 32px; font-size: 18px; }</style></head>',
'<body><div>✅ 会话完成。请回到电脑侧继续(核对话次数与 FP 分析)。</div></body></html>'
  ].join('\n');
}
```

服务端 /api/rep(幂等 + 冲突守卫 + 落盘):

```js
const seenIds = new Set();
let lastAcceptedKey = null;

function handleRep(req, res, body) {
  let p;
  try { p = JSON.parse(body); } catch { res.writeHead(400); res.end('bad json'); return; }
  const cfg = PROTOCOL.find((x) => x.family === p.family);
  if (!cfg || !Number.isInteger(p.rep) || p.rep < 1 || p.rep > cfg.reps) {
    res.writeHead(400); res.end('bad family/rep'); return;
  }
  if (seenIds.has(p.id)) { res.writeHead(200); res.end(JSON.stringify({ ok: true, nextUrl: nextUrl(p.family, p.rep) })); return; }
  const key = p.family + '#' + p.rep;
  if (key === lastAcceptedKey) {
    res.writeHead(409, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ conflict: true, nextUrl: nextUrl(p.family, p.rep) }));
    return;
  }
  fs.mkdirSync(WS, { recursive: true });
  fs.appendFileSync(REPS_FILE, JSON.stringify(p) + '\n');
  if (!SMOKE && !fs.existsSync(HEADER_FILE)) {
    fs.writeFileSync(HEADER_FILE, JSON.stringify({ startedAt: p.ts, smoke: false, protocol: PROTOCOL, serial: SERIAL }, null, 2));
  }
  seenIds.add(p.id);
  lastAcceptedKey = key;
  const codes = (p.verdict && p.verdict.codes ? p.verdict.codes : []).filter((c) => String(c).startsWith('bh.') || String(c).startsWith('sl.'));
  console.log('[' + new Date().toLocaleTimeString() + '] ' + key + ' label=' + (p.verdict && p.verdict.label) + ' behaviorCodes=' + JSON.stringify(codes) + (SMOKE ? ' (smoke)' : ''));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, nextUrl: nextUrl(p.family, p.rep) }));
}
```

server main + 静态路由 + adb:

```js
function serveFile(res, abs, type) {
  if (!fs.existsSync(abs)) { res.writeHead(404); res.end('build dist first'); return; }
  res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(fs.readFileSync(abs));
}

const server = http.createServer((req, res) => {
  const u = (req.url || '/').split('?')[0];
  if (u === '/' ) {
    const q = new URL(req.url, 'http://x').searchParams;
    const fam = q.get('fam'), rep = Number(q.get('rep') || '1');
    if (!fam) { // 无参数 → 首卡
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(renderCard(FAMILY_ORDER[0], 1)); return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(renderCard(fam, rep)); return;
  }
  if (u === '/done') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(renderDone()); return; }
  if (u === '/obfuscated/xxf.min.js') { serveFile(res, path.join(DIST, 'obfuscated', 'xxf.min.js'), 'application/javascript'); return; }
  if (u === '/sdk/xxf.es.js') { serveFile(res, path.join(DIST, 'sdk', 'xxf.es.js'), 'application/javascript'); return; }
  if (u === '/api/rep' && req.method === 'POST') {
    let chunks = [], size = 0;
    req.on('data', (c) => { size += c.length; if (size > 5e6) { req.destroy(); return; } chunks.push(c); });
    req.on('end', () => handleRep(req, res, Buffer.concat(chunks).toString('utf8')));
    return;
  }
  res.writeHead(404); res.end('not found');
});

function adb(argv) {
  const full = SERIAL ? ['-s', SERIAL].concat(argv) : argv;
  return execFileSync('adb', full, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

if (!fs.existsSync(path.join(DIST, 'obfuscated', 'xxf.min.js'))) {
  console.error('[xxf-fpr] dist/obfuscated/xxf.min.js 缺失——先 npm run build:all -- --clean');
  process.exit(1);
}
if (fs.existsSync(REPS_FILE) && !APPEND && !SMOKE) {
  console.error('[xxf-fpr] ' + REPS_FILE + ' 已存在——续跑请加 --append,重开请先移走该文件');
  process.exit(1);
}

if (!SMOKE) {
  const devs = adb(['devices']);
  if (!devs.includes(SERIAL || '\tdevice')) {
    console.error('[xxf-fpr] 未发现已授权设备——adb devices 输出:\n' + devs);
    process.exit(1);
  }
  adb(['reverse', 'tcp:' + PORT, 'tcp:' + PORT]);
  const url = 'http://127.0.0.1:' + PORT + '/';
  let launched = false;
  try {
    // Resolve the device's BROWSER handler (spec: no hardcoded activity name);
    // resolve-activity prints the component on the last --brief line.
    const lines = adb(['shell', 'cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.BROWSABLE', '-d', url]).trim().split('\n');
    const comp = (lines[lines.length - 1] || '').trim();
    if (comp.includes('/')) {
      adb(['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url, '-n', comp]);
      launched = true;
      console.log('[xxf-fpr] 已通过 resolve-activity 拉起:' + comp);
    }
  } catch {}
  if (!launched) {
    try {
      adb(['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url, 'com.android.browser']);
      launched = true;
      console.log('[xxf-fpr] 已按包名拉起 com.android.browser');
    } catch {
      console.log('[xxf-fpr] 包名拉起失败,回落默认浏览器(手机上若弹选择框请选 Mi Browser)');
      adb(['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url]);
    }
  }
  console.log('[xxf-fpr] 设备会话就绪:' + url + ' — 共 ' + TOTAL_REPS + ' 次。Ctrl-C 结束并打印汇总。');
} else {
  console.log('[xxf-fpr] smoke 模式:仅本机 ' + PORT + ' 端口,不碰 adb。共 ' + TOTAL_REPS + ' 卡位。');
}

server.listen(PORT, '127.0.0.1', () => console.log('[xxf-fpr] listening http://127.0.0.1:' + PORT));
process.on('SIGINT', () => {
  try {
    const lines = fs.existsSync(REPS_FILE) ? fs.readFileSync(REPS_FILE, 'utf8').trim().split('\n').filter(Boolean) : [];
    const counts = {};
    for (const l of lines) { const p = JSON.parse(l); counts[p.family] = (counts[p.family] || 0) + 1; }
    console.log('[xxf-fpr] 会话汇总: ' + JSON.stringify(counts) + ' / 目标 A10 B12 C10 D10 = ' + TOTAL_REPS + ' — ' + REPS_FILE);
  } catch {}
  process.exit(0);
});
```

- [ ] **Step 3: package.json 增 npm script**

在 `"redteam:browsers": "node scripts/redteam-browser.mjs",` 行后加:

```json
    "fpr:device": "node scripts/real-device-fpr.mjs",
```

- [ ] **Step 4: 本机 smoke(无设备,验证采集管线)**

```bash
npm run build:all -- --clean 2>&1 | tail -1
rm -f .superpowers/sdd/2026-12-19-xxf-real-device-touch-fpr/smoke-reps.jsonl   # smoke 可重跑:断言按恰好 2 行计
node scripts/real-device-fpr.mjs --smoke > /tmp/fpr-smoke.log 2>&1 & echo $! > /tmp/fpr-smoke.pid
curl --retry 10 --retry-connrefused --retry-delay 1 -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4190/  # 期望 200(启动等待用 curl 重试,不用 sleep)
curl -s http://127.0.0.1:4190/ | grep -c '完成本次'                                    # 期望 >= 1
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4190/obfuscated/xxf.min.js  # 期望 200
```

然后 Playwright 合成验证(工作区脚本 `.superpowers/sdd/2026-12-19-xxf-real-device-touch-fpr/smoke.mjs`):

```js
// smoke.mjs — 合成驱动 A 点按 + B 拖动各一次,验证 POST/落盘/verdict 提取
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://127.0.0.1:4190/?fam=A&rep=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__xxfModule), null, { timeout: 8000 });
const btn = page.locator('#tap-target');
for (let i = 0; i < 3; i++) { await btn.click(); }
await page.locator('#finish-rep').click();
await page.waitForURL('**/?fam=A&rep=2', { timeout: 8000 });
await page.goto('http://127.0.0.1:4190/?fam=B&rep=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__xxfModule), null, { timeout: 8000 });
const sl = page.locator('#slider');
const box = await sl.boundingBox();
await page.mouse.move(box.x + 4, box.y + box.height / 2);
await page.mouse.down();
for (let i = 1; i <= 10; i++) { await page.mouse.move(box.x + (box.width - 8) * (i / 10), box.y + box.height / 2); await page.waitForTimeout(30); }
await page.mouse.up();
await page.locator('#finish-rep').click();
await page.waitForURL('**/?fam=B&rep=2', { timeout: 8000 });
await browser.close();
console.log('SMOKE OK');
```

运行与断言:

```bash
node .superpowers/sdd/2026-12-19-xxf-real-device-touch-fpr/smoke.mjs
node -e '
const fs = require("fs");
const lines = fs.readFileSync(".superpowers/sdd/2026-12-19-xxf-real-device-touch-fpr/smoke-reps.jsonl", "utf8").trim().split("\n").map(JSON.parse);
if (lines.length !== 2) throw new Error("expect 2 smoke reps, got " + lines.length);
for (const r of lines) {
  if (!r.verdict || !r.verdict.label) throw new Error("verdict missing on " + r.family);
  if (!Array.isArray(r.events) || r.events.length === 0) throw new Error("events missing on " + r.family);
}
console.log("SMOKE ASSERTIONS PASS — A verdict=" + lines[0].verdict.label + " events=" + lines[0].events.length + "; B events=" + lines[1].events.length + " sliderNull=" + (lines[1].collectors.slider === null));
'
```
期望:`SMOKE OK` + `SMOKE ASSERTIONS PASS — ...`。(B 合成 mouse 拖动的 `collectors.slider` 可能为 null——plain mouse 快拖不构成 slider session 的形态差异如实记录,不阻塞;断言只要求 events 非空与 verdict 存在。)结束后 `kill $(cat /tmp/fpr-smoke.pid)` 停服务(pid 文件方式:每次 Bash 调用是新 shell,job control `%1` 不跨调用)。

- [ ] **Step 5: Commit**

```bash
git add scripts/real-device-fpr.mjs package.json
git commit -m "feat(scripts): real-device FPR harness — instruction cards + collector (dev-only)

Serves a per-rep clean-room card page (fresh bundle load per rep),
records the SDK verdict plus an independent capture-phase raw
pointer/touch stream, and lands one jsonl row per gesture rep.
adb reverse + VIEW intent open Mi Browser on the physical device.
Never in CI; --smoke drives the same pipeline headlessly."
```

---

### Task 2: 真机会话 + FP 判定 + 三角化(控制者 + 用户执行,零 commit)

**Files:**
- Modify: 无仓库文件(纯测量;workspace 数据文件)
- Produces: `<workspace>/reps.jsonl`(42 行)、`session-header.json`、`fp-analysis.md`、FP 命中时 `fp-cases/*.json`、`replay-unit-output.md`

**Interfaces:**
- Consumes: Task 1 harness(`npm run fpr:device`)、`dist/sdk/xxf-server.es.js` 的 `analyzeSliderTrajectory(points, targetDistance, tolerancePx, context)` 导出
- Produces: 机械 FP 判定结果(总 FP 数 + 逐族表)——Task 3 文档的唯一数据源

- [ ] **Step 1: 会话前检查**

```bash
adb devices -l     # 设备在列表且 state=device
npm run build:all -- --clean 2>&1 | tail -1   # 产物现态
```
告知用户:预计 ~15 分钟手指工作;中途可暂停(卡片页关闭即可,续跑 `--append` 从上次断点告知服务端?——**不加断点续传逻辑**:直接 `--append` 并由控制者告知用户从第几张卡续,页面 URL 直达 `/?fam=X&rep=N`)。

- [ ] **Step 2: 启动 harness**

```bash
npm run fpr:device -- --serial <adb-serial>   # <adb-serial> 由 adb devices 实际输出填入
```
Mi Browser 打开卡片页后,用户按卡片指引做 42 次(A10/B12/C10/D10)。控制者盯 stdout 逐条确认落盘(每行 `[时间] 族#次 label=... behaviorCodes=[...]`);用户侧异常(弹窗/网络错误提示)现场处理。会话结束 Ctrl-C,核对汇总行 `{"A":10,"B":12,"C":10,"D":10}`。

- [ ] **Step 3: 机械 FP 判定**

写 `<workspace>/analyze-fp.mjs`:

```js
import fs from 'node:fs';
const lines = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const RANK = { HUMAN: 0, SUSPICIOUS: 1, BOT_OR_AI: 2 };
const perFamily = {};
let fp = 0;
for (const r of lines) {
  const codes = ((r.verdict && r.verdict.codes) || []).map(String);
  const behaviorCodes = codes.filter((c) => c.startsWith('bh.') || c.startsWith('sl.'));
  const envCodes = codes.filter((c) => c.startsWith('auto.') || c.startsWith('xcol.'));
  const elevated = (RANK[r.verdict && r.verdict.label] ?? 0) > 0;
  const isFp = behaviorCodes.length > 0 || elevated;
  if (isFp) fp += 1;
  perFamily[r.family] = perFamily[r.family] || { reps: 0, fp: 0, behaviorCodes: {}, envCodes: {} };
  perFamily[r.family].reps += 1;
  if (isFp) perFamily[r.family].fp += 1;
  for (const c of behaviorCodes) perFamily[r.family].behaviorCodes[c] = (perFamily[r.family].behaviorCodes[c] || 0) + 1;
  for (const c of envCodes) perFamily[r.family].envCodes[c] = (perFamily[r.family].envCodes[c] || 0) + 1;
  console.log(r.family + '#' + r.rep + ' label=' + (r.verdict && r.verdict.label) + ' botScore=' + (r.verdict && r.verdict.botScore) + ' behaviorCodes=' + JSON.stringify(behaviorCodes) + ' envCodes=' + JSON.stringify(envCodes) + ' FP=' + isFp + ' events=' + r.events.length + ' chainOk=' + r.chainOk + ' inputLen=' + r.inputLen);
}
console.log('TOTAL FP: ' + fp + ' / ' + lines.length);
console.log(JSON.stringify(perFamily, null, 2));
```

运行:`node <workspace>/analyze-fp.mjs <workspace>/reps.jsonl | tee <workspace>/fp-analysis.md`。**预注册规则机械套用**:behaviorCodes 非空或 label > HUMAN = FP。若某族实跑次数不足(用户中断):如实记录缺额,分析只覆盖实跑 reps。

- [ ] **Step 4: 三角化**

FP=0 路径:
1. 从 B 族选 events 最多的 2 个 rep + A 族 1 个 rep;
2. 写 `<workspace>/replay-unit.mjs`:

```js
// Unit-layer sanity replay: feed captured B-family trails into analyzeSliderTrajectory
// (imported from the server bundle — same analyzer the decoder's server-side recomputation uses).
import { analyzeSliderTrajectory } from '../../../dist/sdk/xxf-server.es.js';
import fs from 'node:fs';
const lines = fs.readFileSync(new URL('./reps.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const picks = process.argv.slice(2); // e.g. "B#3" "B#7" "A#2"
for (const pick of picks) {
  const [fam, repStr] = pick.split('#');
  const r = lines.find((x) => x.family === fam && x.rep === Number(repStr));
  if (!r) { console.log(pick + ' not found'); continue; }
  // Reconstruct pressed pointer trails: events between pointerdown and its closing pointerup/pointercancel, pointerType includes touch.
  const trails = [];
  let cur = null;
  for (const e of r.events) {
    if (e.type === 'pointerdown') { cur = []; continue; }
    if ((e.type === 'pointerup' || e.type === 'pointercancel') && cur) { if (cur.length >= 2) trails.push(cur); cur = null; continue; }
    if (cur && e.type === 'pointermove' && e.x !== null && e.y !== null) cur.push({ x: e.x, y: e.y, t: e.t });
  }
  if (cur && cur.length >= 2) trails.push(cur);
  let i = 0;
  for (const pts of trails) {
    const target = Math.max(1, Math.round(Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))));
    const rep1 = analyzeSliderTrajectory(pts, target, 8, { isTouch: true, approachedBeforeDrag: false });
    console.log(pick + ' trail#' + (i++) + ' points=' + rep1.pointCount + ' dtCv=' + rep1.dtCv + ' anomalies=' + JSON.stringify(rep1.anomalies) + ' durationMs=' + rep1.durationMs);
  }
  if (trails.length === 0) console.log(pick + ': no pressed pointer trail reconstructible (family ' + fam + ' — expected for A/C/D, notable for B)');
}
```
(fam=A 的 rep 只会有 tap 短 trail——reconstruct 出 0-1 条属预期,脚本如实打印。)
3. `node <workspace>/replay-unit.mjs B#<n1> B#<n2> A#<n3> | tee <workspace>/replay-unit-output.md`。
4. **Sanity 通过规则(预注册)**:B 族两条 trail 至少各 reconstruct 出 ≥2 点且 analyzeSliderTrajectory 正常返回(无异常抛出)。anomalies 内容**照实记录**(哪怕非空——unit 层形态观察与 pipeline FP=0 结论并存,进分析文件,不改判 pipeline 结果)。

FP>0 路径:
1. 每个 FP rep 的完整 payload 复制到 `<workspace>/fp-cases/<fam>#<rep>.json`;
2. 同样跑 replay-unit(把 FP 的 B 族 rep 全部喂入),钉住 anomalies 里哪一项在什么阈值形态下触发(dtCv/ySignFlip/linearity 等逐项读数);
3. 非 B 族 FP(点按/滑动/键盘):提取该 rep 的 verdict.reasons 全文 + events 摘要进 fp-cases,unit 回放按对应面构造(tracker 面从 events 重放 pointer 序列读 behavior 字段;如实记录能钉住与钉不住的边界)。

- [ ] **Step 5: 写会话数据文件**

`<workspace>/fp-analysis.md` 已有逐 rep 表;补 `session-header.json`(harness 已自动写)。若 AUTO/xcol 环境码出现:逐条记入 fp-analysis.md 附录(非 FP,进证据)。

- [ ] **Step 6: 报告**

写 `<workspace>/task-2-report.md`:实跑 rep 计数、FP 总数与逐族分布、三角化结论、会话异常记录(弹窗/补跑/中断)。返回 status + 一行数据摘要(FP X/42 + 逐族)。零 commit。

---

### Task 3: THREAT-MODEL 证据节 + README ×2 + package.json

**Files:**
- Modify: `THREAT-MODEL.md`(文末追加证据节 + :40 行闭环引用)、`README.md`、`README.zh-CN.md`(changelog + 版本徽章)、`package.json`(version)

**Interfaces:**
- Consumes: Task 2 的 `fp-analysis.md` / `replay-unit-output.md` / task-2-report(所有数字唯一来源)
- Produces: THREAT-MODEL「真机触控 FPR 实证」节全文 + v1.11.0

- [ ] **Step 1: THREAT-MODEL 文末追加(保持既有节风格)**

```markdown
## 真机触控 FPR 实证(2026-12-19)

**协议**:四类真人手指手势——点按 ×10(含快速连点)/ 滑块拖动 ×12(慢中快混排)/ 快速滑动 ×10(flick)/ 软键盘输入 ×10;每 rep 全新 SDK 实例(clean-room 页面加载);**预注册 FP 规则** = 任何 rep 出现 bh.*/sl.* 行为码或 verdict > HUMAN。

**设备**:Redmi K60 Pro(mondrian),Android 15 / HyperOS 3.0.8(user build),Mi Browser(Chromium 内核),生产混淆 bundle(快档)。

**结果**:<Task 2 数据:总 FP X / 42;逐族表:族 × 实跑 × FP × 出现码;若 FP=0:「零误报」>

**三角化**:层1 SDK 判定(逐 rep verdict/codes)+ 层2 独立原始事件流(capture 相位 pointer/touch 全录)+ 层3 unit 回放(captured trail 喂 analyzeSliderTrajectory:<sanity 结果>/<FP 定性>)。<pointercancel / auto.* 等真机形态观察如实记录>

**诚实边界**:单设备单浏览器;每族 10-12 次是找雷任务,不是置信区间;Mi Browser ≠ Chrome 全集(Chromium 输入管线共享,结论迁移以此为界)。<FP 分派结果:无 / 有界残余 / 修复 arc 提案引述>
```

- [ ] **Step 2: THREAT-MODEL :40 uniform-dt 行闭环引用**

该行现有句尾「真机形态 trail 实测触发(FP 修复)」后追加「;真机手指实测见文末真机触控 FPR 实证节(2026-12-19)」。

- [ ] **Step 3: README ×2**

1. 版本徽章 v1.10.0 → v1.11.0(既有约定,见 f83309d);
2. changelog 上方插(顺序验证 v1.11.0 → v1.10.0 → v1.9.0 → …,两语言同构):
   - 中文:`- **v1.11.0** — 真机触控 FPR 实证:真人手指 × 物理设备(Redmi K60 Pro / Android 15 / Mi Browser)四类手势 42 次实测,<预注册 FP 规则下零误报 / N 项命中已三角化>,v1.5.0 的 harness 局限闭环;新增 dev-only 真机测量 harness(不进 CI)。`
   - 英文:`- **v1.11.0** — Real-device touch FPR evidence: 42 reps of genuine finger gestures on physical hardware (Redmi K60 Pro / Android 15 / Mi Browser) across four families under a pre-registered FP rule — <zero false positives / N hits triangulated>. Closes the v1.5.0 harness limitation; adds a dev-only measurement harness (never in CI).`
3. 测试计数徽章不动(178 不变)。

- [ ] **Step 4: package.json**

`"version": "1.10.0"` → `"1.11.0"`。

- [ ] **Step 5: Commit**

```bash
git add THREAT-MODEL.md README.md README.zh-CN.md package.json
git commit -m "docs(security): real-device touch FPR evidence — <zero FP on 42 human-finger reps / N FPs triangulated>

Four gesture families (taps x10, slider drags x12, fast flicks x10,
soft-keyboard typing x10) on physical hardware (Redmi K60 Pro, Android 15,
Mi Browser/Chromium) against the production obfuscated bundle, under a
pre-registered FP rule. Evidence triangulated: SDK verdict / independent
raw event stream / unit-layer replay of captured trails. src/ untouched;
v1.5.0 harness limitation closed. See THREAT-MODEL real-device FPR section."
```

- [ ] **Step 6: 报告**

`<workspace>/task-3-report.md`:文档 diff 摘要 + commit。

---

### Task 4: 全量门禁 + push 盯 CI(控制者执行)

**Files:** 无新改动(纯验证;`src/` 零改动 → 门禁全零变更预期)

- [ ] **Step 1: `npm test`** → 178/178 不变
- [ ] **Step 2: `npm run typecheck`** → 干净
- [ ] **Step 3: `npm run build:all -- --clean`** → 成功
- [ ] **Step 4: `npm run redteam:browsers`** → 14/14 不变
- [ ] **Step 5: `npm run bench:detection`** → FPR 0/11、TPR 15/15 不变
- [ ] **Step 6: `git push origin master` + 后台 `gh run watch --exit-status`** → 全绿(verify ×3 + bench + e2e + redteam;**盯 run 用 headSha 匹配本次 push 的 commit,勿抓旧 run**——上一 arc 踩过注册竞态假绿)
- [ ] **Step 7: 汇报**——会话数据、FP 判定、三角化结论、CI 结果

---

## Self-Review 记录

- **Spec 覆盖**:§2 harness 架构 → Task 1(卡片页/全新实例 per rep/原始事件流/会话头/adb reverse + am start resolve-activity 回落);§3 手势协议 → Task 1 PROTOCOL 常量(A10/B12/C10/D10,B 族慢中快提示)+ Task 2 执行;§4 三角化 → Task 2 Step 4(层3 unit 回放 + FP=0 sanity 预注册规则);§5 数据落地 → Task 3(THREAT-MODEL 节模板 + :40 闭环 + README ×2 + v1.11.0);§6 门禁与 STOP → Task 4 + Global Constraints;§7 非目标 → Global Constraints ✓
- **占位符**:harness 全文、smoke 脚本全文、analyze-fp 全文、replay-unit 全文、THREAT-MODEL 节模板、changelog 双语全文 ✓(数据 `<X>/<N>` 为实测填入位,属测量任务定义性输出;`<adb-serial>` 由执行时 adb devices 解析,不入库)
- **类型一致性**:payload 形状 Task 1 Interfaces ↔ analyze-fp/replay-unit 消费字段(verdict.codes/label/botScore、events[].type/x/y/t、chainOk、inputLen)一致;analyzeSliderTrajectory 签名与 slider.ts:27 实测一致;npm script 名 fpr:device 两处一致 ✓
- **已知风险预演**:facade 无 createRiskSDK 导出 → 每 rep 用整页刷新实现 clean-room(红队每场景新页同款模式);合成回放 isTrusted=false 会污染 → unit 回放走分析器不走事件管线(v1.5.0 方法论);reps.jsonl 撞文件 → 启动守卫 --append;双击「完成本次」→ id 幂等 + 同 rep 409 conflict;模板字面量陷阱 → 页 JS 无反引号无正则 ✓
