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
          if ((vals.length >= 11 && vals.every((c) => c.status !== 'pending')) || performance.now() - t0 > maxMs) return resolve(true);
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
    const rtSdk = window.__XXF_CREATE__({ profile: 'production', autoMountFacade: true, mountGlobalShortcuts: true, allowDefaultSecret: true });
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
  try { playwright = await import('playwright'); }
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
  await page.evaluate(() => window.__RT_API__.waitSettled());
  return { context, page };
}

async function snapshotOf(page) {
  const s = await page.evaluate(() => window.__RT_API__.getSnapshot());
  return { label: s.verdict.label, botScore: s.verdict.botScore, codes: s.verdict.codes, behavior: s.behavior };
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
  await cdpDrag(cdp, pts, () => 16);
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
  // 31 pts (Ruling C): start+30 moves+end record 32 points ≤ downsampleTrail max,
  // so raw dt cadence stays visible to the server-side reconstruction.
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
  await context.close();
  return {
    label: snap.verdict.label, botScore: snap.verdict.botScore, codes: snap.verdict.codes,
    server: {
      ok: slCodes.length >= 1 || anomalies.length >= 1,
      slCodes, anomalies,
      humanScore: res.serverSliderReport?.humanScore ?? null,
      label: res.verdict?.label ?? null
    }
  };
}

SCENARIOS.push(
  {
    id: 'computer-use',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      // calibrated 2026-12-19 (post slider-wiring): bh.low_pointer_entropy unchanged;
      // the now-live slider session records bh.sl but yields no sl.* codes (approach
      // history satisfies hasRecentApproach; humanScore >= 45; zero-y-jitter maps to no code).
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
    for (const sc of SCENARIOS) {
      const observed = await sc.run({ browser, url });
      const verdict = checkScenario(sc.spec, observed);
      if (sc.spec.serverRequired && observed.server?.ok !== true) {
        verdict.pass = false;
        verdict.failures.push(`server: no sl.* code or anomaly reproduced from live trail (${JSON.stringify(observed.server)})`);
      }
      // sanctioned deviation from the brief (controller Ruling 3): Node's console.log
      // lacks printf width flags, so the format string uses plain %s/%j separators.
      console.log('[xxf-redteam] scenario=%s label=%s score=%s pass=%s codes=%j soft=%j',
        sc.id, observed.label, observed.botScore, verdict.pass, observed.codes, verdict.soft);
      if (!verdict.pass) console.log('  failures:', verdict.failures);
    }
    // full orchestration (CI entrypoint, exit codes, summaries) lands in Task 8
  } finally {
    await browser.close();
    server.close();
  }
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) await main();
