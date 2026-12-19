// scripts/real-device-fpr.mjs
// Real-device touch FPR harness. Dev-only: needs a physical Android device
// with USB debugging authorized; never runs in CI. See spec
// docs/superpowers/specs/2026-12-19-xxf-real-device-touch-fpr-design.md.
//
// Usage:
//   npm run fpr:device -- --serial <adb-serial>        # device session (adb reverse loopback)
//   npm run fpr:device -- --serial <adb-serial> --lan  # device session over Wi-Fi: binds 0.0.0.0, skips adb reverse (Mi Browser blocks loopback XHR POST)
//   npm run fpr:device -- --smoke                      # no-device pipeline smoke (Playwright/Chromium)
//   --append    append to an existing reps.jsonl instead of refusing
// Transport: rep payloads go through a native HTML form POST + 303 redirect —
// Mi Browser intercepts fetch/XHR POSTs; a navigation-level form submit is
// the only reliable channel on that browser.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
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
const LAN = args.includes('--lan');
const serialIdx = args.indexOf('--serial');
const SERIAL = serialIdx !== -1 ? args[serialIdx + 1] : null;

// --lan: serve over Wi-Fi instead of the adb reverse loopback tunnel
// (Mi Browser blocks loopback XHR POST). Bind all interfaces and point the
// device at the host's LAN IPv4.
function lanIPv4() {
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    const list = ifs[name] || [];
    for (const it of list) {
      if (it && !it.internal && it.family === 'IPv4' && it.address) return it.address;
    }
  }
  return null;
}
const LAN_IP = LAN ? lanIPv4() : null;
if (LAN && !LAN_IP) {
  console.error('[xxf-fpr] --lan:未找到非 internal 的 IPv4 地址——请确认本机已接入局域网/Wi-Fi');
  process.exit(1);
}
const bindHost = LAN ? '0.0.0.0' : '127.0.0.1';
const urlHost = LAN ? LAN_IP : '127.0.0.1';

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
  '    const sdk = window.__XXF_CREATE__({ profile: "production", allowDefaultSecret: true, autoMountFacade: true, mountGlobalShortcuts: true, exposeSnapshotOnFacade: true });',
  '    sdk.init();',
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
  '    if (FAM === "B") {',
  '      const sliderEl = document.getElementById("slider");',
  '      let sliderSession = null;',
  '      sliderEl.addEventListener("pointerdown", (ev) => { sliderSession = sdk.createSliderSession(Math.max(40, Math.round(sliderEl.clientWidth - 54))); sliderSession.start(ev.clientX, ev.clientY, ev.timeStamp, ev.pointerType); });',
  '      window.addEventListener("pointermove", (ev) => { if (!sliderSession) return; const touch = ev.pointerType === "touch" || ev.pointerType === "pen"; sliderSession.move(ev.clientX, ev.clientY, ev.timeStamp, touch ? undefined : ev.movementX, touch ? undefined : ev.movementY); });',
  '      window.addEventListener("pointerup", (ev) => { if (!sliderSession) return; sliderSession.end(ev.clientX, ev.clientY, ev.timeStamp); sliderSession = null; });',
  '      window.addEventListener("pointercancel", (ev) => { if (!sliderSession) return; sliderSession.end(ev.clientX, ev.clientY, ev.timeStamp); sliderSession = null; });',
  '    }',
  '    const statusEl = document.getElementById("status");',
  '    const finishBtn = document.getElementById("finish-rep");',
  '    let sending = false;',
  '    finishBtn.addEventListener("click", () => {',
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
  '      let behavior = null;',
  '      try { behavior = JSON.parse(JSON.stringify(snap.behavior || null)); } catch (e) {}',
  '      const payload = {',
  '        id, family: FAM, rep: REP, ts: new Date().toISOString(),',
  '        ua: navigator.userAgent,',
  '        screen: { w: screen.width, h: screen.height, dpr: window.devicePixelRatio },',
  '        verdict: snap.verdict ? { label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes || [], reasons: snap.verdict.reasons || [] } : null,',
  '        behavior, lastSlider: snap.lastSlider ? JSON.parse(JSON.stringify(snap.lastSlider)) : null,',
  '        events, truncated,',
  '        inputLen: typeInput ? typeInput.value.length : null,',
  '        chainOk',
  '      };',
  '      let body = JSON.stringify(payload);',
  '      if (body.length > 900000) { payload.events = payload.events.slice(0, 2000); payload.truncated = true; body = JSON.stringify(payload); }',
  '      const f = document.createElement("form");',
  '      f.method = "POST"; f.action = "/api/rep"; f.style.display = "none";',
  '      const h = document.createElement("input");',
  '      h.type = "hidden"; h.name = "payload"; h.value = body;',
  '      f.appendChild(h); document.body.appendChild(f);',
  '      f.submit();',
  '    });',
  '    window.addEventListener("error", (e) => { statusEl.textContent = "页面错误:" + String(e.message || e.error); });'
].join('\n');

function renderCard(family, rep) {
  const cfg = PROTOCOL.find((p) => p.family === family);
  if (!cfg) return renderDone();
  const pace = family === 'B' ? '<div class="pace">' + bPace(rep) + '</div>' : '';
  const typeRow = family === 'D' ? '<input id="type-input" type="text" placeholder="点这里输入" />' : '';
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
'    window.__XXF_NO_AUTO_INIT__ = true; window.__XXF_OPTIONS__ = { exposeSnapshotOnFacade: true };',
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

// Rep flow is navigation-level: the page submits a native form POST
// (payload=<urlencoded JSON>); accepted reps 303-redirect to the next card.
// Old clients may still POST the raw JSON body — accept both.
// Key-level dedup: a re-done gesture (new id) on an already-accepted
// family#rep key is treated as already recorded and forwarded silently.
const acceptedKeys = new Set();

function extractPayload(req, raw) {
  const ctype = String(req.headers['content-type'] || '');
  if (ctype.includes('application/x-www-form-urlencoded')) {
    return new URLSearchParams(raw).get('payload');
  }
  return raw;
}

function handleRep(req, res, raw) {
  const rawPayload = extractPayload(req, raw);
  if (rawPayload === null) { res.writeHead(400); res.end('missing payload field'); return; }
  let p;
  try { p = JSON.parse(rawPayload); } catch { res.writeHead(400); res.end('bad json'); return; }
  const cfg = PROTOCOL.find((x) => x.family === p.family);
  if (!cfg || !Number.isInteger(p.rep) || p.rep < 1 || p.rep > cfg.reps) {
    res.writeHead(400); res.end('bad family/rep'); return;
  }
  const key = p.family + '#' + p.rep;
  const next = nextUrl(p.family, p.rep);
  if (acceptedKeys.has(key)) { res.writeHead(303, { Location: next }); res.end(); return; }
  fs.mkdirSync(WS, { recursive: true });
  fs.appendFileSync(REPS_FILE, JSON.stringify(p) + '\n');
  if (!SMOKE && !fs.existsSync(HEADER_FILE)) {
    fs.writeFileSync(HEADER_FILE, JSON.stringify({ startedAt: p.ts, ua: p.ua, screen: p.screen, smoke: false, protocol: PROTOCOL, serial: SERIAL }, null, 2));
  }
  acceptedKeys.add(key);
  const codes = (p.verdict && p.verdict.codes ? p.verdict.codes : []).filter((c) => String(c).startsWith('bh.') || String(c).startsWith('sl.'));
  console.log('[' + new Date().toLocaleTimeString() + '] ' + key + ' label=' + (p.verdict && p.verdict.label) + ' behaviorCodes=' + JSON.stringify(codes) + (SMOKE ? ' (smoke)' : ''));
  res.writeHead(303, { Location: next });
  res.end();
}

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
    if (!fam) { // 无参数 → 跳到首卡(page JS 从 query 读 fam,缺参会让 payload family=null 被 400)
      res.writeHead(303, { Location: '/?fam=' + FAMILY_ORDER[0] + '&rep=1' }); res.end(); return;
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

function startHttp() {
  return new Promise((resolve, reject) => {
    server.once('error', (err) => reject(err));
    server.listen(PORT, bindHost, () => resolve());
  });
}

try {
  await startHttp();
} catch (err) {
  console.error('[xxf-fpr] 端口 ' + PORT + ' 监听失败(' + (err && err.code ? err.code : err) + ')——可能有旧会话残留,先 kill 占用进程或设 FPR_PORT 换端口');
  process.exit(1);
}
console.log('[xxf-fpr] listening http://' + urlHost + ':' + PORT);

if (!SMOKE) {
  const devs = adb(['devices']);
  if (!devs.includes(SERIAL || '\tdevice')) {
    console.error('[xxf-fpr] 未发现已授权设备——adb devices 输出:\n' + devs);
    process.exit(1);
  }
  if (!LAN) adb(['reverse', 'tcp:' + PORT, 'tcp:' + PORT]); // --lan: 无需反向隧道
  const url = 'http://' + urlHost + ':' + PORT + '/';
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

process.on('SIGINT', () => {
  try {
    const lines = fs.existsSync(REPS_FILE) ? fs.readFileSync(REPS_FILE, 'utf8').trim().split('\n').filter(Boolean) : [];
    const counts = {};
    for (const l of lines) { const p = JSON.parse(l); counts[p.family] = (counts[p.family] || 0) + 1; }
    console.log('[xxf-fpr] 会话汇总: ' + JSON.stringify(counts) + ' / 目标 A10 B12 C10 D10 = ' + TOTAL_REPS + ' — ' + REPS_FILE);
  } catch {}
  process.exit(0);
});
