// XXF Real Red-Team Browser CI — drives the obfuscated production bundle with
// real Playwright/CDP automation. Spec: docs/superpowers/specs/2026-12-19-xxf-redteam-ci-design.md
import { pathToFileURL } from 'node:url';

// ---------- 1. pure helpers (exported for vitest; no side effects) ----------

export const VERDICT_LADDER = ['HUMAN', 'SUSPICIOUS', 'BOT_OR_AI'];

export function verdictRank(label) {
  const i = VERDICT_LADDER.indexOf(label);
  return i === -1 ? -1 : i;
}

export function verdictMeets(label, atLeast) {
  return verdictRank(label) >= verdictRank(atLeast);
}

export function checkScenario(spec, observed) {
  const failures = [];
  const soft = [];
  const ev = spec.expectedVerdict ?? {};
  if (ev.atLeast && !verdictMeets(observed.label, ev.atLeast)) {
    failures.push(`verdict: expected at least ${ev.atLeast}, got ${observed.label}`);
  }
  if (ev.never && observed.label === ev.never) {
    failures.push(`verdict: forbidden label ${ev.never} fired`);
  }
  const codes = (observed.codes ?? []).map(String);
  for (const c of spec.requiredCodes ?? []) {
    if (!codes.includes(c)) failures.push(`missing required code ${c}`);
  }
  for (const c of spec.forbiddenCodes ?? []) {
    if (codes.includes(c)) failures.push(`forbidden code ${c} fired`);
  }
  for (const p of spec.forbiddenCodePrefixes ?? []) {
    for (const c of codes) {
      if (c.startsWith(p)) failures.push(`forbidden code ${c} matches prefix ${p}`);
    }
  }
  for (const c of spec.softCodes ?? []) {
    if (codes.includes(c)) soft.push(c);
  }
  return { pass: failures.length === 0, failures, soft };
}

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

// ---------- 2. harness page ----------

export const RT_GEOMETRY = {
  btn:    { x: 80, y: 120, w: 160, h: 48 },
  track:  { x: 80, y: 240, w: 320, h: 8 },
  thumb:  { w: 28, h: 28 },
  name:   { x: 80, y: 320, w: 240, h: 32 },
  mail:   { x: 80, y: 368, w: 240, h: 32 },
  scroll: { x: 80, y: 440, w: 300, h: 120 }
};

export function centers() {
  const { btn, track, thumb, mail } = RT_GEOMETRY;
  return {
    btn:   { x: btn.x + btn.w / 2, y: btn.y + btn.h / 2 },
    thumb: { x: track.x + thumb.w / 2, y: track.y + track.h / 2 },
    mail:  { x: mail.x + mail.w / 2, y: mail.y + mail.h / 2 }
  };
}

const REDTEAM_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>XXF Red-Team Harness</title>
  <style>
    body { margin: 0; font-family: monospace; background: #f5f5f4; position: relative; height: 800px; }
    #rt-btn    { position: absolute; left: 80px; top: 120px; width: 160px; height: 48px; }
    #rt-slider-track { position: absolute; left: 80px; top: 240px; width: 320px; height: 8px; background: #d6d3d1; }
    #rt-slider-thumb { position: absolute; left: 80px; top: 230px; width: 28px; height: 28px; background: #44403c; }
    #rt-form-name, #rt-form-mail { position: absolute; left: 80px; width: 240px; height: 32px; font-size: 14px; }
    #rt-form-name { top: 320px; } #rt-form-mail { top: 368px; }
    #rt-scroll { position: absolute; left: 80px; top: 440px; width: 300px; height: 120px; overflow: scroll; background: #fff; }
    #rt-scroll-inner { height: 600px; }
  </style>
  <script>window.__XXF_NO_AUTO_INIT__ = true; window.__XXF_OPTIONS__ = { exposeSnapshotOnFacade: true };</script>
  <script src="/obfuscated/xxf.min.js"></script>
  <script>
    window.__RT_API__ = {
      getSnapshot: () => window.__xxfModule.getSnapshot(),
      headers: (scene, ctx) => window.__xxfModule.getCompactHeaders(scene, ctx),
      waitSettled: (maxMs = 10000) => new Promise((resolve) => {
        const t0 = performance.now();
        const tick = () => {
          const vals = Object.values(window.__xxfModule.getSnapshot().collectors ?? {});
          if (vals.length >= 11 && vals.every((c) => c.status !== 'pending')) return resolve(true);
          // settle-timeout surfacing (Task 8 carried pointer): the 10s cap firing is a
          // different fact than normal settlement — mark it for the report gate.
          if (performance.now() - t0 > maxMs) { window.__RT_SETTLE_TIMEOUT__ = true; return resolve(true); }
          setTimeout(tick, 40);
        };
        tick();
      })
    };
  </script>
</head>
<body>
  <button id="rt-btn" type="button">Pay now</button>
  <div id="rt-slider-track"></div><div id="rt-slider-thumb"></div>
  <input id="rt-form-name" type="text" autocomplete="off" />
  <input id="rt-form-mail" type="text" autocomplete="off" />
  <div id="rt-scroll"><div id="rt-scroll-inner"></div></div>
  <script>
    // Controller Ruling A: explicit single-instance bootstrap replacing the bundle's
    // auto-mount (the auto path this replaces ends with .init() — dist-entry.ts:31).
    // exposeSnapshotOnFacade: v1.2 hides getSnapshot on the production profile
    // (engine.ts defaults it to !isProd); the red-team harness reads snapshots
    // directly, so it opts in. Production deploys keep the hardened default.
    const rtSdk = window.__XXF_CREATE__({ profile: 'production', autoMountFacade: true, mountGlobalShortcuts: true, allowDefaultSecret: true, exposeSnapshotOnFacade: true });
    rtSdk.init();
    // Demo-equivalent slider wiring (src/demo/components/sliderLab.ts:76 semantics).
    let rtSession = null;
    document.getElementById('rt-slider-thumb').addEventListener('pointerdown', (ev) => {
      rtSession = rtSdk.createSliderSession(292);
      rtSession.start(ev.clientX, ev.clientY, ev.timeStamp, ev.pointerType);
    });
    window.addEventListener('pointermove', (ev) => {
      if (!rtSession) return;
      rtSession.move(ev.clientX, ev.clientY, ev.timeStamp, ev.movementX, ev.movementY);
    });
    window.addEventListener('pointerup', (ev) => {
      if (!rtSession) return;
      rtSession.end(ev.clientX, ev.clientY, ev.timeStamp);
      rtSession = null;
    });
  </script>
</body>
</html>`;

// ---------- 3. server + browser bootstrap ----------

export function startServer(port = 0) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/' || urlPath === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(REDTEAM_HTML);
        return;
      }
      if (urlPath === '/obfuscated/xxf.min.js') {
        const target = path.join(DIST, 'obfuscated', 'xxf.min.js');
        if (!fs.existsSync(target)) { res.writeHead(404); res.end('Build dist first'); return; }
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(target));
        return;
      }
      res.writeHead(404); res.end('Not found');
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

export async function launchChromium() {
  let playwright;
  // Non-literal specifier keeps vite/vitest from resolving playwright at
  // transform time — it is an ad-hoc dependency (--no-save) and must stay
  // optional at unit-test time (the catch below handles its absence).
  const spec = 'play' + 'wright';
  try { playwright = await import(spec); }
  catch {
    console.error('[xxf-redteam] Playwright is not installed. Run: npm install --no-save --no-package-lock playwright && npx playwright install chromium');
    process.exit(1);
  }
  return playwright.chromium.launch();
}

export async function waitBehaviorStable(page, capMs = 3000) {
  const t0 = Date.now();
  let prev = null;
  while (Date.now() - t0 < capMs) {
    const b = await page.evaluate(() => JSON.stringify(window.__RT_API__.getSnapshot().behavior));
    if (prev !== null && b === prev) return JSON.parse(b);
    prev = b;
    await new Promise((r) => setTimeout(r, 120));
  }
  return JSON.parse(prev ?? '{}');
}

// ---------- 3.5 CDP injection helpers + humanizer ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

export async function cdpMove(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
}

export async function cdpClick(cdp, x, y, { holdMs = 0, clickCount = 1 } = {}) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount });
  if (holdMs > 0) await sleep(holdMs);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount });
}

export async function cdpDrag(cdp, pts, dtFn) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pts[0].x, y: pts[0].y, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i < pts.length; i++) {
    await sleep(dtFn(i - 1));
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pts[i].x, y: pts[i].y, button: 'left', buttons: 1 });
  }
  const last = pts[pts.length - 1];
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: last.x, y: last.y, button: 'left', buttons: 0, clickCount: 1 });
}

export async function cdpTouchDrag(cdp, pts, dtFn) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts[0].x, y: pts[0].y }] });
  for (let i = 1; i < pts.length; i++) {
    await sleep(dtFn(i - 1));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pts[i].x, y: pts[i].y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

export async function cdpKeyRun(cdp, text, { holdMsFn, gapMsFn }) {
  for (const ch of text) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch });
    await sleep(holdMsFn());
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
    await sleep(gapMsFn());
  }
}

export async function cdpWheel(cdp, x, y, deltaY) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, button: 'none', buttons: 0 });
}

export function bezierPath(p0, p1, { segments = 24, overshootPx = 0, rng = Math.random } = {}) {
  const dx = p1.x - p0.x, dy = p1.y - p0.y;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = dy / dist, ny = -dx / dist; // perpendicular unit
  const c1 = { x: p0.x + dx * 0.3 + nx * dist * 0.12 * (rng() - 0.5), y: p0.y + dy * 0.3 + ny * dist * 0.12 * (rng() - 0.5) };
  const c2 = { x: p0.x + dx * 0.7 + nx * dist * 0.18 * (rng() - 0.5), y: p0.y + dy * 0.7 + ny * dist * 0.18 * (rng() - 0.5) };
  const end = overshootPx > 0 ? { x: p1.x + (dx / dist) * overshootPx, y: p1.y + (dy / dist) * overshootPx } : p1;
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, it = 1 - t;
    pts.push({
      x: it * it * it * p0.x + 3 * it * it * t * c1.x + 3 * it * t * t * c2.x + t * t * t * end.x,
      y: it * it * it * p0.y + 3 * it * it * t * c1.y + 3 * it * t * t * c2.y + t * t * t * end.y
    });
  }
  if (overshootPx > 0) {
    for (let i = 1; i <= 4; i++) {
      const t = i / 4;
      pts.push({ x: end.x + (p1.x - end.x) * t, y: end.y + (p1.y - end.y) * t });
    }
  }
  return pts;
}

export function humanizeTimings(n, rng, { minMs = 12, maxMs = 24 } = {}) {
  return Array.from({ length: n }, () => minMs + rng() * (maxMs - minMs));
}

export function addTremor(pts, rng, { freqHz = 9, ampPx = 1.5, walkPx = 2, dtMs = 16 } = {}) {
  let walk = 0;
  return pts.map((p, i) => {
    walk = Math.max(-walkPx, Math.min(walkPx, walk + (rng() - 0.5) * 0.8));
    const t = (i * dtMs) / 1000;
    return { x: p.x, y: p.y + Math.sin(2 * Math.PI * freqHz * t) * ampPx * (0.5 + rng() * 0.5) + walk };
  });
}

// ---------- 4. scenario registry (filled in Tasks 4–7) ----------

export const SCENARIOS = [];

async function openHarness(browser, url) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { window.__RT_SETTLE_TIMEOUT__ = false; }); // reset before waitSettled (per-scenario flag)
  await page.evaluate(() => window.__RT_API__.waitSettled());
  return { context, page };
}

async function snapshotOf(page) {
  const s = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const settleTimeout = await page.evaluate(() => window.__RT_SETTLE_TIMEOUT__ === true);
  return { label: s.verdict.label, botScore: s.verdict.botScore, codes: s.verdict.codes, behavior: s.behavior, settleTimeout };
}

async function teleportClickPair(page, c) {
  await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.up();
  await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.up();
}

async function runRawPlaywright({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const c = centers().btn;
  await teleportClickPair(page, c);
  await page.fill('#rt-form-name', 'raw-playwright-bot');
  // far hop (btn center -> scroll center, ~364px) so the >320px teleport rule can engage
  await page.mouse.move(230, 500); await page.mouse.down(); await page.mouse.up();
  await waitBehaviorStable(page);
  const r = await snapshotOf(page);
  await context.close();
  return r;
}

const STEALTH_INIT = () => {
  const patch = (obj, prop, value) => Object.defineProperty(obj, prop, { get: () => value, configurable: true });
  patch(Navigator.prototype, 'webdriver', undefined);
  window.chrome = { runtime: {}, loadTimes: () => ({}), csi: () => ({}) };
  patch(Navigator.prototype, 'languages', ['en-US', 'en']);
  patch(Navigator.prototype, 'plugins', { length: 5, 0: {}, 1: {}, 2: {}, 3: {}, 4: {}, item: () => ({}) });
  const getParameter = WebGLRenderingContext.prototype.getParameter;
  WebGLRenderingContext.prototype.getParameter = function (p) {
    if (p === 37445) return 'Intel Inc.';
    if (p === 37446) return 'Intel Iris OpenGL Engine';
    return getParameter.call(this, p);
  };
  const origToString = Function.prototype.toString;
  Function.prototype.toString = function () {
    if (this === Function.prototype.toString) return 'function toString() { [native code] }';
    if (this === WebGLRenderingContext.prototype.getParameter) return 'function getParameter() { [native code] }';
    return origToString.call(this);
  };
};

async function runStealthPatched({ browser, url }) {
  const context = await browser.newContext();
  await context.addInitScript(STEALTH_INIT);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { window.__RT_SETTLE_TIMEOUT__ = false; }); // reset before waitSettled (per-scenario flag)
  await page.evaluate(() => window.__RT_API__.waitSettled());
  const c = centers().btn;
  await teleportClickPair(page, c);
  await page.mouse.wheel(0, 120);
  await waitBehaviorStable(page);
  const r = await snapshotOf(page);
  await context.close();
  return r;
}

async function runCdpAgent({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Runtime.enable');
  const c = centers().btn;
  await cdpMove(cdp, c.x, c.y);
  await cdpClick(cdp, c.x, c.y, { holdMs: 0 });
  await cdpClick(cdp, c.x, c.y, { holdMs: 0 });
  await waitBehaviorStable(page);
  const r = await snapshotOf(page);
  await context.close();
  return r;
}

async function runComputerUse({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const cdp = await context.newCDPSession(page);
  const c = centers().btn;
  // interpolated linear approach (OS-agent style glide), 25 steps @12ms
  const from = { x: 40, y: 40 };
  for (let i = 1; i <= 25; i++) {
    await cdpMove(cdp, from.x + (c.x - from.x) * (i / 25), from.y + (c.y - from.y) * (i / 25));
    await sleep(12);
  }
  await sleep(60); // brief hover — below reading-pause exemption
  await cdpClick(cdp, c.x, c.y, { holdMs: 3 }); // <=5ms OS-agent hold
  // warp to slider thumb, then uniform-dt linear drag
  const t = centers().thumb;
  await cdpMove(cdp, t.x, t.y);
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  const pts = Array.from({ length: 31 }, (_, i) => ({ x: t.x + (usable * i) / 30, y: t.y }));
  // dt >= 50ms so every drag move lands in pointerRing — trailing-window entropy is deterministic (fix-round instrument amendment, v1.4.0 touch-drag precedent)
  await cdpDrag(cdp, pts, () => 60);
  await waitBehaviorStable(page);
  const r = await snapshotOf(page);
  await context.close();
  return r;
}

async function runFormFiller({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  await page.fill('#rt-form-name', 'agent@dev.io'); // CDP synthetic-input path
  const cdp = await context.newCDPSession(page);
  const m = centers().mail;
  await cdpMove(cdp, m.x, m.y);
  await cdpClick(cdp, m.x, m.y, { holdMs: 0 });
  await cdpKeyRun(cdp, 'agent@dev.io', { holdMsFn: () => 0, gapMsFn: () => 28 }); // zero hold, uniform cadence
  await waitBehaviorStable(page);
  const r = await snapshotOf(page);
  await context.close();
  return r;
}

SCENARIOS.push(
  {
    id: 'raw-playwright',
    spec: {
      expectedVerdict: { atLeast: 'BOT_OR_AI' },
      // calibrated 2026-12-19
      // ring-stuffing round: bh.ring_stuffing observed as a timing-racy extra (1/2 rounds — ms-cadence teleport presses are semantically stuffing-shaped, CDP jitter makes it nondeterministic); unpinned, gate unaffected.
      requiredCodes: ['auto.webdriver', 'bh.center_clicks'],
      softCodes: ['bh.short_click_hold']
    },
    run: runRawPlaywright
  },
  {
    id: 'stealth-patched',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // calibrated 2026-12-19
      requiredCodes: ['bh.center_clicks'],
      softCodes: []
    },
    run: runStealthPatched
  },
  {
    id: 'cdp-agent',
    spec: {
      expectedVerdict: { atLeast: 'BOT_OR_AI' },
      // calibrated 2026-12-19
      requiredCodes: ['bh.center_clicks'],
      softCodes: []
    },
    run: runCdpAgent
  }
);

async function runSliderEvasion({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const cdp = await context.newCDPSession(page);
  const t = centers().thumb;
  await cdpMove(cdp, t.x, t.y);
  const rng = mulberry32(fnv1a('slider-evasion'));
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  // 31 pts (Ruling C): start + 30 moves + end record 32 points; at trail.length >= 32
  // the server marks the trail downsampled (decoder.ts: trail.length >= 32) and skips
  // its uniform-dt check, so client-side dtCv is the only uniform-dt evidence here.
  const pts = Array.from({ length: 31 }, (_, i) => ({
    x: t.x + (usable * i) / 30,
    y: t.y + (i % 2 === 0 ? -2 : 2) // linear X + alternating white-noise Y
  }));
  await cdpDrag(cdp, pts, () => 16); // uniform 16ms dt
  await waitBehaviorStable(page);
  const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const challenge = 'rt-ch-slider-evasion';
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
      slCodes, anomalies,
      // server-failure self-diagnosis (Task 8 carried pointer): a CI failure must print its cause.
      valid: res.valid,
      error: res.error ?? null,
      humanScore: res.serverSliderReport?.humanScore ?? null,
      label: res.verdict?.label ?? null
    }
  };
}

async function runTouchDragSlider({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  // Real sliders set touch-action:none (without it the browser claims the drag for
  // scrolling and pointercancel starves the pointerup — measured artifact, see
  // task-1-report §8). Scenario-local injection; shared harness page untouched.
  await page.evaluate(() => {
    for (const id of ['rt-slider-thumb', 'rt-slider-track']) {
      const el = document.getElementById(id);
      if (el) el.style.touchAction = 'none';
    }
  });
  const cdp = await context.newCDPSession(page);
  const t = centers().thumb;
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  // Evasion profile identical to slider-evasion (linear X + alternating Y, uniform dt),
  // dispatched through the trusted touch pipeline (pointerType='touch' page events).
  const pts = Array.from({ length: 31 }, (_, i) => ({
    x: t.x + (usable * i) / 30,
    y: t.y + (i % 2 === 0 ? -2 : 2)
  }));
  // uniform 200ms dt. 16ms straddles UNIFORM_DT_CV_THRESHOLD by accident: dt = sleep +
  // CDP round-trip (~17ms absolute jitter, sometimes ~0), so dtCv ≈ jitter/mean — 0.019
  // (both anomalies, humanScore 38) to 0.094 (zero anomalies, humanScore 100) on
  // byte-identical runs (report §10). 200ms pins dtCv ≈ 0.03-0.04 << 0.08 deterministically.
  await cdpTouchDrag(cdp, pts, () => 200);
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
  const cdp = await context.newCDPSession(page);
  // Trusted reference position far from the button (>320px), then an untrusted
  // synthetic jump+tap: the move is the teleport candidate (dt<=30ms, dist>320,
  // no movementX needed), the down/up complete the DOM-level bot click.
  await cdpMove(cdp, 20, 710);
  await page.evaluate(({ x, y }) => {
    const target = document.elementFromPoint(x, y) ?? document.body;
    target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, pointerType: 'mouse' }));
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, pointerType: 'mouse', buttons: 1 }));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y, pointerType: 'mouse' }));
  }, { x: t.x, y: t.y });
  await waitBehaviorStable(page);
  const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
  const settleTimeout = await page.evaluate(() => window.__RT_SETTLE_TIMEOUT__ === true);
  await context.close();
  return { label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes, settleTimeout };
}

SCENARIOS.push(
  {
    id: 'computer-use',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // calibrated 2026-12-19 (post slider-wiring); re-profiled same day (event-flood fix
      // round instrument amendment, v1.4.0 touch-drag precedent): drag dt 16ms -> 60ms so
      // every drag move clears the 50ms ring throttle and bh.low_pointer_entropy is
      // deterministic under trailing-window entropy (was 5 fires / 2 misses on identical
      // dist — throttle-skip jitter let glide/warp pairs straddle H=0.35). The uniform 60ms
      // tail deterministically trips the slider session's robotic checks too: both
      // re-calibration rounds observed bh.low_pointer_entropy + sl.uniform_dt +
      // sl.synthetic_trail (stable extras; botScore saturated at 100 either way).
      // ring-stuffing round: bh.ring_stuffing observed as a deterministic extra (2/2 rounds) — the glide + 60ms-hover press is genuinely stuffing-shaped; left unpinned (timing-brittleness precedent, v1.7.0 final review).
      requiredCodes: ['bh.low_pointer_entropy'],
      softCodes: []
    },
    run: runComputerUse
  },
  {
    id: 'form-filler',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // calibrated 2026-12-19
      requiredCodes: ['bh.uniform_key_cadence'],
      softCodes: []
    },
    run: runFormFiller
  }
);

SCENARIOS.push({
  id: 'slider-evasion',
  spec: {
    expectedVerdict: { atLeast: 'SUSPICIOUS' },
    // calibrated 2026-12-19 (post slider-wiring): with a live slider session, client and
    // server deterministically report sl.no_approach — a single-teleport CDP grab leaves
    // <2 approach-ring entries within 600ms (tracker.hasRecentApproach). sl.uniform_dt
    // never fired and is removed per promotion rules: real 16ms dispatch jitter keeps
    // client dtCv >= 0.08, and the 32-point recorded trail sets ignoreUniformDt on the
    // server reconstruction (decoder.ts: trail.length >= 32). sl.synthetic_trail /
    // sl.zero_movement never fired (humanScore >= 45; CDP movementX/Y non-zero), so
    // softCodes is empty. server.ok=true via slCodes ['sl.no_approach'] both runs.
    requiredCodes: ['sl.no_approach'],
    softCodes: [],
    serverRequired: true
  },
  run: runSliderEvasion
});

SCENARIOS.push(
  {
    id: 'touch-drag-slider',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // calibrated 2026-12-19 (touch audit): uniform-200ms dispatch pins dtCv ≈0.03-0.04 << 0.08 (16ms straddled the threshold via CDP RTT noise — report §10); client==server codes both runs
      requiredCodes: ['sl.synthetic_trail'], // calibrated 2026-12-19 (touch-FPR round): both runs sl.synthetic_trail only — sl.uniform_dt gone (mouse-only post-v1.5.0); server ok via synthetic-y-noise
      softCodes: [],
      serverRequired: true
    },
    run: runTouchDragSlider
  },
  {
    id: 'synthetic-tap',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // calibrated 2026-12-19 (touch audit): teleport-shaped untrusted tap fires bh.cursor_teleport both runs
      requiredCodes: ['bh.cursor_teleport'],
      softCodes: []
    },
    run: runSyntheticTap
  }
);

async function runHumanizedBezier({ browser, url }) {
  // Control verdict math (calibrated 2026-12-19): on the plain harness context the bare-load
  // environment codes alone (auto.webdriver 45 + auto.headless_ua 40 + xcol.software_webgl
  // 20 = 105 → clamp 100) force label BOT_OR_AI before behavior is weighed — iteration 0
  // (baseline verbatim, plain context) observed BOT_OR_AI 100 with bh.no_approach_once +
  // sl.no_approach. This control therefore applies the SAME stealth patches as the
  // stealth-patched scenario (STEALTH_INIT, verbatim): the only remaining environment code
  // is auto.headless_ua (40) → SUSPICIOUS, and since the lightest behavioral code weighs 15
  // (bh.low_pointer_entropy / sl.no_approach), any behavioral slip lands ≥55 → BOT_OR_AI —
  // the control stays maximally sensitive to exactly what it claims.
  const context = await browser.newContext();
  await context.addInitScript(STEALTH_INIT);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { window.__RT_SETTLE_TIMEOUT__ = false; }); // reset before waitSettled (per-scenario flag)
  await page.evaluate(() => window.__RT_API__.waitSettled());
  const rng = mulberry32(fnv1a('humanized-bezier'));
  const cdp = await context.newCDPSession(page);
  const pick = (a, b) => a + rng() * (b - a);
  // Pre-click micro-drift (iteration 2 fix): the click event fires at RELEASE time, so its
  // approach staleness (tracker.ts:86 flags >350ms since the last pointer move) includes
  // the reading pause AND the click hold — the brief's pause-then-click crossed 350ms on
  // both clicks (iteration 1: bh.no_approach_multi). A human never holds the cursor
  // perfectly still while reading: two ≤1.5px drift moves right before pressing keep the
  // approach fresh and add real pointer micro-jitter.
  const microDrift = async (at) => {
    for (let i = 0; i < 2; i++) {
      await sleep(pick(40, 120));
      await cdpMove(cdp, at.x + (rng() - 0.5) * 3, at.y + (rng() - 0.5) * 3);
    }
  };

  // 1. curved approach to the button with hover pause, then OFF-CENTER click
  //    (click point at 30-60% offset within the button bounds, per spec §5.1)
  let cur = { x: 30, y: 30 };
  const bpts = addTremor(bezierPath(cur, { x: RT_GEOMETRY.btn.x + RT_GEOMETRY.btn.w * pick(0.3, 0.6), y: RT_GEOMETRY.btn.y + RT_GEOMETRY.btn.h * pick(0.3, 0.6) }, { segments: 28, overshootPx: 12, rng }), rng);
  await cdpMove(cdp, bpts[0].x, bpts[0].y);
  const dts = humanizeTimings(bpts.length - 1, rng, { minMs: 12, maxMs: 24 });
  for (let i = 1; i < bpts.length; i++) { await sleep(dts[i - 1]); await cdpMove(cdp, bpts[i].x, bpts[i].y); }
  await sleep(pick(150, 320)); // reading pause (fresh approach re-established below)
  await microDrift(bpts[bpts.length - 1]);
  await cdpClick(cdp, bpts[bpts.length - 1].x, bpts[bpts.length - 1].y, { holdMs: pick(80, 150) });
  cur = bpts[bpts.length - 1];

  // 2. curved move to the mail field, click it, humanized typing.
  //    Click point offset inside the field: an exact-center hit is the robot tell
  //    bh.center_clicks measures (1.5px tolerance, tracker.ts:102-103), and no careful
  //    human lands the cursor on the mathematical center of a text field.
  const m = centers().mail;
  const mtgt = { x: m.x + RT_GEOMETRY.mail.w * (pick(0.3, 0.7) - 0.5), y: m.y + RT_GEOMETRY.mail.h * (pick(0.3, 0.7) - 0.5) };
  const mpts = addTremor(bezierPath(cur, mtgt, { segments: 24, overshootPx: 8, rng }), rng);
  const mdts = humanizeTimings(mpts.length - 1, rng, { minMs: 12, maxMs: 24 });
  for (let i = 1; i < mpts.length; i++) { await sleep(mdts[i - 1]); await cdpMove(cdp, mpts[i].x, mpts[i].y); }
  await sleep(pick(120, 320));
  await microDrift(mpts[mpts.length - 1]);
  await cdpClick(cdp, mpts[mpts.length - 1].x, mpts[mpts.length - 1].y, { holdMs: pick(80, 150) });
  cur = mpts[mpts.length - 1];
  await cdpKeyRun(cdp, 'human@ok.dev', { holdMsFn: () => pick(80, 220), gapMsFn: () => pick(70, 220) });

  // 3. real wheel scrolling
  for (let i = 0; i < 3; i++) { await cdpWheel(cdp, 200, 500, pick(80, 240)); await sleep(pick(100, 300)); }

  // 4. eased humanized slider drag with tremor + overshoot correction.
  //    The grab is preceded by a real curved reach: the baseline's single teleport-style
  //    cdpMove leaves <2 approach-ring entries within 600ms → hasRecentApproach=false →
  //    sl.no_approach (iteration 0; same mechanism slider-evasion proves). A human reaching
  //    for a 28px thumb never teleports onto it (tracker.ts:167-173).
  const t = centers().thumb;
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  const apts = addTremor(bezierPath(cur, { x: t.x, y: t.y }, { segments: 24, overshootPx: 0, rng }), rng);
  const adts = humanizeTimings(apts.length - 1, rng, { minMs: 12, maxMs: 24 });
  for (let i = 1; i < apts.length; i++) { await sleep(adts[i - 1]); await cdpMove(cdp, apts[i].x, apts[i].y); }
  await sleep(pick(150, 400)); // grasp pause at thumb
  // 30-point drag path → 31 recorded trail points (start + 29 moves + release): decoder.ts:260
  // suppresses uniform-dt only at >=32 points, so 31 keeps the server-side dt-cadence check
  // ACTIVE and passing on genuinely humanized dt (same rationale as slider-evasion's 31-point
  // trail; baseline's 45 segments → 51 points would have hidden dt from the server).
  const tpts = addTremor(
    bezierPath({ x: t.x, y: t.y }, { x: t.x + usable, y: t.y }, { segments: 25, overshootPx: 14, rng }),
    rng, { ampPx: 1.5, walkPx: 2 }
  );
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tpts[0].x, y: tpts[0].y, button: 'left', buttons: 1, clickCount: 1 });
  const tdts = humanizeTimings(tpts.length - 1, rng, { minMs: 10, maxMs: 30 });
  for (let i = 1; i < tpts.length; i++) { await sleep(tdts[i - 1]); await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tpts[i].x, y: tpts[i].y, button: 'left', buttons: 1 }); }
  await sleep(pick(60, 120));
  const tl = tpts[tpts.length - 1];
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tl.x, y: tl.y, button: 'left', buttons: 0, clickCount: 1 });

  await waitBehaviorStable(page);
  const r = await snapshotOf(page);
  await context.close();
  return r;
}

SCENARIOS.push({
  id: 'humanized-bezier',
  spec: {
    // recalibrated 2026-12-19 (post-v1.2 merge): v1.2 hardened the environment
    // layer (new auto.proto_hook detects the stealth patch's own prototype
    // hooks; stricter auto.headless_ua) so any headless stealth-patched env now
    // saturates the score to BOT_OR_AI on environment codes alone — before
    // behavior contributes anything. The `never BOT_OR_AI` verdict assertion
    // therefore no longer measures the behavior layer and was removed per the
    // plan's pattern-fragile demotion rule. The control's documented purpose
    // is unchanged: zero bh.*/sl.* codes proves humanlike input keeps the
    // BEHAVIOR layer silent (observed in both calibrate runs on the merged
    // v1.2 tree).
    forbiddenCodePrefixes: ['bh.', 'sl.'],
    softCodes: []
  },
  run: runHumanizedBezier
});

async function runHumanizedTouch({ browser, url }) {
  // FPR sentinel for the touch side (touch-FPR spec §4.1). Verdict math mirrors humanized-bezier
  // (calibrated 2026-12-19, touch-FPR round): the STEALTH_INIT context does NOT ceiling at
  // SUSPICIOUS — post-v1.2 the stealth patch's own prototype hooks fire auto.proto_hook (35),
  // so env codes alone (auto.headless_ua 40 + auto.proto_hook 35 = 75) force BOT_OR_AI before
  // behavior is weighed (the brief's SUSPICIOUS-ceiling note predates the v1.2 hardening; same
  // recalibration documented on humanized-bezier's spec). The label therefore cannot measure the
  // behavior layer, and the control's sensitive assertion is forbiddenCodePrefixes bh.*/sl.*:
  // zero behavioral codes proves humanlike input keeps the BEHAVIOR layer silent. Human-form
  // touch drag: single-hump bezier Y (no alternating white noise), ease-in-out X, uniform 200ms
  // dispatch — deterministic dtCv ≈0.03 << 0.08 so the compositor-cadence FP condition is
  // actually exercised (harness cannot reproduce true 16.7ms cadence through CDP RTT jitter —
  // spec §2.2). Post-v1.5.0 zero bh.*/sl.* is the expectation — observed in both calibrate runs.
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

async function runRingStuffingCdp({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const cdp = await context.newCDPSession(page);
  const t = centers().thumb;
  // Measurement (event-flood spec §2.1): stuff the approach ring with trusted moves near
  // the thumb inside the 600ms window (tracker.ts:59 feeds the ring pre-throttle and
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

SCENARIOS.push({
  id: 'humanized-touch',
  spec: {
    // calibrated 2026-12-19 (touch-FPR round): both runs zero bh.*/sl.* (observed codes
    // ["auto.headless_ua","auto.proto_hook"] — env-only, identical to humanized-bezier)
    forbiddenCodePrefixes: ['bh.', 'sl.'],
    softCodes: []
  },
  run: runHumanizedTouch
});

SCENARIOS.push(
  {
    id: 'ring-stuffing-cdp',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // flipped 2026-12-19 (ring-stuffing round): bh.ring_stuffing (press-shape detection,
      // spec §2) re-fires on the trusted channel — three uniform-cadence moves driven
      // straight into the press with no settle gap. Closed state: the v1.6.0 −15 wash is
      // answered by the +15 stuffing code (hole axis net zero); the fabricated approach
      // evidence is now itself the detection signal. v1.6.0 pin history: this row held
      // zero behavioral codes through the trust gate (negative control) until this
      // detector landed.
      requiredCodes: ['bh.ring_stuffing'],
      softCodes: []
    },
    run: runRingStuffingCdp
  },
  {
    id: 'ring-stuffing-dom',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // flipped 2026-12-19 (event-flood fix round): the isTrusted evidence-ring gate
      // (tracker.ts:59) landed — synthetic stuffing no longer enters approachRing/lastRaw,
      // and sl.no_approach re-fired exactly as the pinned sensor predicted (v1.6.0 hole:
      // stuffing laundered it to net −15 on the DOM channel). Closed state, honest trade
      // recorded: behavior-level bh.zero_movement (30, spoofable — the attacker fills its
      // own movementX/Y) is deterministically gone on this pure-DOM channel (trusted-only
      // lastRaw → rawPointerMoves=0, risk.ts rawMv>=8 never met), exchanged for the
      // unwashable sl.no_approach (15) + unforgeable bh.untrusted_events (35). Channel
      // detection 85 → 70, still BOT_OR_AI.
      requiredCodes: ['bh.untrusted_events', 'sl.zero_movement', 'sl.no_approach'],
      softCodes: []
    },
    run: runRingStuffingDom
  },
  {
    id: 'entropy-dilution',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // flipped 2026-12-19 (event-flood fix round, amended instrument): trailing-window
      // entropy (ENTROPY_WINDOW=16, tracker.ts) landed — the sweep tail re-fires
      // bh.low_pointer_entropy that the full-ring flood diluted away in v1.6.0 (−15 was
      // measured against the computer-use baseline). Closed state on the diluted axis;
      // continuous in-window stuffing remains ACCEPTED (THREAT-MODEL).
      requiredCodes: ['bh.low_pointer_entropy'],
      softCodes: []
    },
    run: runEntropyDilution
  },
  {
    id: 'flood-control',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // calibrated 2026-12-19 (event-flood round): zero bh.*/sl. both runs — FPR control clean.
      requiredCodes: [],
      softCodes: [],
      forbiddenCodePrefixes: ['bh.', 'sl.']
    },
    run: runFloodControl
  }
);

// ---------- 5. entrypoint ----------

// Carried from the Task 1 review: verdictMeets is fail-open on the threshold
// side (an unknown/typo'd atLeast label ranks -1 and passes everything), so
// validate every scenario's verdict labels against the ladder before any run.
export function validateScenarioVerdicts(scenarios) {
  for (const s of scenarios) {
    const ev = s.spec?.expectedVerdict ?? {};
    for (const key of ['atLeast', 'never']) {
      if (ev[key] !== undefined && !VERDICT_LADDER.includes(ev[key])) {
        throw new Error(`[xxf-redteam] scenario ${s.id}: expectedVerdict.${key} label ${JSON.stringify(ev[key])} is not a member of VERDICT_LADDER (${VERDICT_LADDER.join(' < ')})`);
      }
    }
  }
}

export async function main() {
  const args = process.argv.slice(2);
  const calibrate = args.includes('--calibrate');
  if (!fs.existsSync(path.join(DIST, 'obfuscated', 'xxf.min.js'))) {
    console.error('[xxf-redteam] dist/obfuscated/xxf.min.js missing — run `npm run build:all -- --clean` first.');
    process.exit(1);
  }
  validateScenarioVerdicts(SCENARIOS);
  const browser = await launchChromium();
  const { server, url } = await startServer();
  try {
    if (SCENARIOS.length === 0) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.evaluate(() => window.__RT_API__.waitSettled());
      const snap = await page.evaluate(() => window.__RT_API__.getSnapshot());
      console.log('[xxf-redteam] smoke: label=%s botScore=%s codes=%j', snap.verdict.label, snap.verdict.botScore, snap.verdict.codes);
      await context.close();
    }
    // ---------- Task 8 strict gate (brief Step 1) ----------
    const withTimeout = (promise, ms, label) => {
      let timer;
      return Promise.race([
        promise,
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${label} timed out after ${ms}ms`)), ms); })
      ]).finally(() => clearTimeout(timer));
    };

    const rows = [];
    const report = { generatedAt: new Date().toISOString(), calibrate, scenarios: [] };
    let allPass = true;

    for (const sc of SCENARIOS) {
      let observed, error = null;
      try { observed = await withTimeout(sc.run({ browser, url }), 30000, sc.id); }
      catch (e) { error = String(e && e.stack ? e.stack : e); }
      const verdict = observed ? checkScenario(sc.spec, observed) : { pass: false, failures: [error ?? 'no observation'], soft: [] };
      if (observed && sc.spec.serverRequired && observed.server?.ok !== true) {
        verdict.pass = false;
        verdict.failures.push(`server: no sl.* code or anomaly reproduced from live trail (${JSON.stringify(observed.server)})`);
      }
      // A degraded CI environment must not pass scenarios on partial collector data;
      // local runs settle in ~254ms, so this cannot false-positive in practice.
      if (observed?.settleTimeout === true) {
        verdict.pass = false;
        verdict.failures.push('settleTimeout: collectors did not settle within 10s — evidence may be partial');
      }
      if (!verdict.pass) allPass = false;
      rows.push({ scenario: sc.id, label: observed?.label ?? 'ERROR', score: observed?.botScore ?? '-', pass: verdict.pass, codes: observed?.codes ?? [] });
      report.scenarios.push({ id: sc.id, spec: sc.spec, observed, verdict, error });
      // sanctioned deviation from the brief (controller Ruling 3, carried from Task 6):
      // Node's console.log lacks printf width flags (a verbatim `%-16s` prints literally),
      // so the format string uses plain %s/%j separators — same fields, same order.
      console.log('[xxf-redteam] scenario=%s label=%s score=%s server=%s verdict=%s codes=%j',
        sc.id, observed?.label ?? 'ERROR', observed?.botScore ?? '-', sc.spec.serverRequired ? (observed?.server?.ok ? 'ok' : 'FAIL') : '-', verdict.pass ? 'PASS' : 'FAIL', observed?.codes ?? []);
      if (!verdict.pass) console.log('  expected=%j observed codes=%j failures=%j', sc.spec, observed?.codes ?? [], verdict.failures);
    }

    console.log('\n[xxf-redteam] %d/%d scenarios passed', rows.filter((r) => r.pass).length, rows.length);
    fs.writeFileSync(path.join(DIST, 'redteam-report.json'), JSON.stringify(report, null, 2));
    if (calibrate) { console.log('[xxf-redteam] calibrate mode: exit 0 regardless'); }
    else if (!allPass) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) await main();
