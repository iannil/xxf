# XXF Real Red-Team Browser CI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `npm run redteam:browsers` — a Chromium red-team gate that drives the obfuscated production bundle with real Playwright/CDP automation (6 attack scenarios + 1 humanized control) with layered assertions and a Node-side `verifyRiskHeaders` closed loop.

**Architecture:** Single self-contained script `scripts/redteam-browser.mjs` (harness HTML template + `node:http` static server + scenario registry + assertion engine + report), mirroring `scripts/e2e-browser.mjs` conventions. Pure helpers are exported behind a main-guard so vitest can unit-test them. CI gains a parallel `redteam` job.

**Tech Stack:** Node ESM (.mjs), Playwright (ad-hoc, Chromium only), raw CDP (`Input.*`, `Runtime.enable`), vitest (new `.test.mjs` file), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-19-xxf-redteam-ci-design.md`

## Global Constraints

- Zero runtime dependencies. Playwright is **never** added to `package.json` — CI installs it with `npm install --no-save --no-package-lock playwright`.
- Chromium only. No Firefox/WebKit scenarios.
- Node >= 20; script is ESM `.mjs`; top-level `await` allowed.
- Do NOT modify anything under `src/sdk/**`. Do NOT modify existing tests. The only new test file is `tests/redteam-assert.test.mjs`.
- The script must be importable with **no side effects** (main-guard) so vitest can import pure helpers.
- Harness loads `dist/obfuscated/xxf.min.js` (built by `npm run build:all -- --clean`); Node imports `dist/sdk/xxf.es.js` for server-side verification.
- Determinism: every random value comes from `mulberry32(fnv1a(scenarioId))`. No `Math.random` in scenario code.
- `requiredCodes` contains only high-confidence kinematics-semantic codes, locked during calibration (Tasks 4–6). `softCodes` are recorded, never fail.
- `tsconfig.json` has `allowJs` off and includes `tests` — so the new test file MUST be `.test.mjs` (tsc ignores it; vitest's default glob `**/*.test.mjs` picks it up).
- README changes must be mirrored in `README.zh-CN.md` (bilingual parity is repo convention).
- Conventional Commits, as in recent repo history.

---

### Task 1: Pure helpers (assertion engine + PRNG) with unit tests

**Files:**
- Create: `scripts/redteam-browser.mjs` (initial state: imports + helpers + main-guard)
- Test: `tests/redteam-assert.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces (later tasks import from `'../scripts/redteam-browser.mjs'` or in-script):
  - `VERDICT_LADDER: string[]` = `['HUMAN', 'SUSPICIOUS', 'BOT_OR_AI']`
  - `verdictMeets(label: string, atLeast: string): boolean`
  - `checkScenario(spec, observed) => { pass: boolean, failures: string[], soft: string[] }` where `spec = { expectedVerdict?: {atLeast?}|{never?}, requiredCodes?: string[], forbiddenCodes?: string[], forbiddenCodePrefixes?: string[], softCodes?: string[] }` and `observed = { label: string, codes: string[] }`
  - `fnv1a(str: string): number` (32-bit, `>>> 0`)
  - `mulberry32(seed: number): () => number` (values in `[0,1)`)

- [ ] **Step 1: Write the failing tests**

Create `tests/redteam-assert.test.mjs`:

```js
import { describe, expect, it } from 'vitest';
import {
  VERDICT_LADDER, checkScenario, fnv1a, mulberry32, verdictMeets
} from '../scripts/redteam-browser.mjs';

describe('verdict ladder', () => {
  it('orders HUMAN < SUSPICIOUS < BOT_OR_AI', () => {
    expect(VERDICT_LADDER).toEqual(['HUMAN', 'SUSPICIOUS', 'BOT_OR_AI']);
    expect(verdictMeets('BOT_OR_AI', 'SUSPICIOUS')).toBe(true);
    expect(verdictMeets('SUSPICIOUS', 'SUSPICIOUS')).toBe(true);
    expect(verdictMeets('HUMAN', 'SUSPICIOUS')).toBe(false);
  });
});

describe('checkScenario', () => {
  const spec = {
    expectedVerdict: { atLeast: 'BOT_OR_AI' },
    requiredCodes: ['auto.webdriver', 'bh.center_clicks'],
    softCodes: ['bh.zero_hover_dwell']
  };
  it('passes when verdict and required codes match, collects soft hits', () => {
    const r = checkScenario(spec, { label: 'BOT_OR_AI', codes: ['auto.webdriver', 'bh.center_clicks', 'bh.zero_hover_dwell'] });
    expect(r.pass).toBe(true);
    expect(r.soft).toEqual(['bh.zero_hover_dwell']);
  });
  it('fails on verdict below threshold', () => {
    expect(checkScenario(spec, { label: 'SUSPICIOUS', codes: spec.requiredCodes }).pass).toBe(false);
  });
  it('fails on missing required code; soft hits never fail', () => {
    const r = checkScenario(spec, { label: 'BOT_OR_AI', codes: ['auto.webdriver'] });
    expect(r.pass).toBe(false);
    expect(r.failures.some((f) => f.includes('bh.center_clicks'))).toBe(true);
    expect(r.soft).toEqual([]);
  });
  it('never-label + forbidden prefixes (humanized control semantics)', () => {
    const s = { expectedVerdict: { never: 'BOT_OR_AI' }, forbiddenCodePrefixes: ['bh.', 'sl.'] };
    expect(checkScenario(s, { label: 'BOT_OR_AI', codes: [] }).pass).toBe(false);
    expect(checkScenario(s, { label: 'SUSPICIOUS', codes: ['auto.headless_ua'] }).pass).toBe(true);
    expect(checkScenario(s, { label: 'SUSPICIOUS', codes: ['bh.center_clicks'] }).pass).toBe(false);
    expect(checkScenario(s, { label: 'SUSPICIOUS', codes: ['sl.uniform_dt'] }).pass).toBe(false);
  });
  it('forbiddenCodes exact match fails', () => {
    const s = { forbiddenCodes: ['bh.untrusted_events'] };
    expect(checkScenario(s, { label: 'SUSPICIOUS', codes: ['bh.untrusted_events'] }).pass).toBe(false);
  });
});

describe('deterministic primitives', () => {
  it('fnv1a: empty-string basis + determinism', () => {
    expect(fnv1a('')).toBe(0x811c9dc5);
    expect(fnv1a('xxf')).toBe(fnv1a('xxf'));
    expect(fnv1a('a')).not.toBe(fnv1a('b'));
  });
  it('mulberry32: reproducible, in [0,1), seed-sensitive', () => {
    const a = mulberry32(42);
    const seq = Array.from({ length: 8 }, () => a());
    expect(seq).toEqual(Array.from({ length: 8 }, () => mulberry32(42)()));
    expect(seq.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(Array.from({ length: 8 }, () => mulberry32(43)())).not.toEqual(seq);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/redteam-assert.test.mjs`
Expected: FAIL — "Cannot find module '../scripts/redteam-browser.mjs'".

- [ ] **Step 3: Write the helpers (initial script state)**

Create `scripts/redteam-browser.mjs`:

```js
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

// ---------- 5. entrypoint (filled in Task 2) ----------

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  console.log('[xxf-redteam] skeleton — runner lands in Task 2');
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/redteam-assert.test.mjs`
Expected: PASS (3 suites / 9 tests).

- [ ] **Step 5: Run full existing suite to verify no regression**

Run: `npm test`
Expected: PASS (existing 14 suites + new file; all green).

- [ ] **Step 6: Commit**

```bash
git add scripts/redteam-browser.mjs tests/redteam-assert.test.mjs
git commit -m "feat(redteam): assertion engine + seeded PRNG helpers with vitest coverage"
```

---

### Task 2: Harness page, static server, runner skeleton

**Files:**
- Modify: `scripts/redteam-browser.mjs` (add sections 2–3: geometry/HTML/server/runner skeleton)

**Interfaces:**
- Consumes: `dist/obfuscated/xxf.min.js` (auto-mounts `window.__xxfModule` via `__XXF_OPTIONS__`).
- Produces (later tasks rely on):
  - `RT_GEOMETRY` — `{ btn:{x,y,w,h}, track:{x,y,w,h}, thumb:{w,h}, name:{x,y,w,h}, mail:{x,y,w,h}, scroll:{x,y,w,h} }` with derived centers exported as `centers()` helper returning `{ btn:{x,y}, thumb:{x,y}, mail:{x,y} }`
  - `startServer(port=0) => { server, url }`
  - `launchChromium() => Browser` (exits with install hint if Playwright missing)
  - `waitBehaviorStable(page, capMs=3000)` — resolves with parsed `BehaviorSummary` once two consecutive reads ≥120 ms apart serialize identically
  - `SCENARIOS: Array<{ id, spec, run }>` (empty in this task; filled in Tasks 4–7)
  - `main()` iterates `SCENARIOS` (skips report/exit-code logic until Task 8; prints smoke verdict when `SCENARIOS` is empty)

- [ ] **Step 1: Add harness HTML, geometry, server, runner**

Insert above the entrypoint section in `scripts/redteam-browser.mjs`:

```js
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
  <script>window.__XXF_OPTIONS__ = { exposeSnapshotOnFacade: true };</script>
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

// ---------- 4. scenario registry (filled in Tasks 4–7) ----------

export const SCENARIOS = [];

// ---------- 5. entrypoint ----------

export async function main() {
  const args = process.argv.slice(2);
  const calibrate = args.includes('--calibrate');
  if (!fs.existsSync(path.join(DIST, 'obfuscated', 'xxf.min.js'))) {
    console.error('[xxf-redteam] dist/obfuscated/xxf.min.js missing — run `npm run build:all -- --clean` first.');
    process.exit(1);
  }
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
    // scenario iteration + assertions land in Task 8
  } finally {
    await browser.close();
    server.close();
  }
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) await main();
```

Replace the old entrypoint block (skeleton log + `isMain`) with the `main()` above.

- [ ] **Step 2: Build and run the smoke check**

Run: `npm run build:all -- --clean && node scripts/redteam-browser.mjs`
Expected: prints `[xxf-redteam] smoke: label=… botScore=… codes=[…]` and exits 0. Note: in headless Chromium the bare page load already shows `auto.webdriver` / `auto.headless_ua` — expected and recorded in the report later. If `waitSettled` times out with collectors stuck at 10, inspect `snap.collectors` for the failing probe before proceeding.

- [ ] **Step 3: Commit**

```bash
git add scripts/redteam-browser.mjs
git commit -m "feat(redteam): harness page, static server, chromium runner skeleton"
```

---

### Task 3: CDP injection helpers + humanizer

**Files:**
- Modify: `scripts/redteam-browser.mjs` (add section 3.5: CDP helpers + humanizer, after server/bootstrap)
- Test: `tests/redteam-assert.test.mjs` (append geometry/path determinism tests)

**Interfaces:**
- Consumes: `mulberry32`, `fnv1a` (Task 1).
- Produces:
  - `sleep(ms) => Promise`
  - `cdpMove(cdp, x, y) => Promise` — `Input.dispatchMouseEvent` `mouseMoved` (no movementX/Y fields; CDP events carry none)
  - `cdpClick(cdp, x, y, { holdMs = 0, clickCount = 1 } = {}) => Promise` — `mousePressed` … `mouseReleased`
  - `cdpDrag(cdp, pts, dtFn) => Promise` — press at `pts[0]`, `mouseMoved` with `dtFn(i)` sleeps between points, release at last
  - `cdpKeyRun(cdp, text, { holdMsFn, gapMsFn }) => Promise` — per char: `keyDown` (with `text`) → `holdMsFn()` sleep → `keyUp` → `gapMsFn()` sleep
  - `cdpWheel(cdp, x, y, deltaY) => Promise`
  - `bezierPath(p0, p1, { segments = 24, overshootPx = 0, rng = Math.random } = {}) => Array<{x,y}>` — cubic Bezier with perpendicular-wobbled control points; with `overshootPx > 0` the path overshoots along the main direction then corrects back so the LAST point equals `p1`
  - `humanizeTimings(n, rng, { minMs = 12, maxMs = 24 } = {}) => number[]`
  - `addTremor(pts, rng, { freqHz = 9, ampPx = 1.5, walkPx = 2, dtMs = 16 } = {}) => Array<{x,y}>` — sinusoid (8–12 Hz band via `freqHz`) + bounded random walk

- [ ] **Step 1: Write failing determinism/shape tests (append to `tests/redteam-assert.test.mjs`)**

```js
import { bezierPath, humanizeTimings, addTremor } from '../scripts/redteam-browser.mjs';

describe('humanizer geometry', () => {
  it('bezierPath starts at p0 and lands exactly on p1 (with overshoot correction)', () => {
    const rng = mulberry32(7);
    const p0 = { x: 10, y: 10 }, p1 = { x: 200, y: 150 };
    const pts = bezierPath(p0, p1, { segments: 20, overshootPx: 15, rng });
    expect(pts[0].x).toBeCloseTo(p0.x, 6);
    expect(pts[0].y).toBeCloseTo(p0.y, 6);
    expect(pts[pts.length - 1].x).toBeCloseTo(p1.x, 6);
    expect(pts[pts.length - 1].y).toBeCloseTo(p1.y, 6);
    expect(pts.length).toBe(20 + 1 + 4); // bezier + corrective return
  });
  it('bezierPath is deterministic for a seeded rng', () => {
    const a = bezierPath({ x: 0, y: 0 }, { x: 300, y: 200 }, { segments: 12, rng: mulberry32(9) });
    const b = bezierPath({ x: 0, y: 0 }, { x: 300, y: 200 }, { segments: 12, rng: mulberry32(9) });
    expect(a).toEqual(b);
  });
  it('humanizeTimings stay in [minMs, maxMs] and are deterministic', () => {
    const t = humanizeTimings(20, mulberry32(3), { minMs: 12, maxMs: 24 });
    expect(t.every((v) => v >= 12 && v <= 24)).toBe(true);
    expect(t).toEqual(humanizeTimings(20, mulberry32(3), { minMs: 12, maxMs: 24 }));
  });
  it('addTremor keeps deterministic y offsets within a small band', () => {
    const base = Array.from({ length: 30 }, (_, i) => ({ x: i * 10, y: 100 }));
    const t = addTremor(base, mulberry32(11), { ampPx: 1.5, walkPx: 2 });
    expect(t).toEqual(addTremor(base, mulberry32(11), { ampPx: 1.5, walkPx: 2 }));
    expect(t.every((p, i) => Math.abs(p.y - 100) <= 1.5 + 2 + 0.01)).toBe(true);
    expect(t.every((p, i) => Math.abs(p.x - base[i].x) < 1e-9)).toBe(true);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/redteam-assert.test.mjs`
Expected: FAIL — `bezierPath` not exported.

- [ ] **Step 3: Implement helpers (insert after `launchChromium`/`waitBehaviorStable`)**

```js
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
  const nx = dy / dist, ny = dx / dist; // perpendicular unit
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
```

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/redteam-assert.test.mjs`
Expected: PASS (all suites, including new humanizer tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/redteam-browser.mjs tests/redteam-assert.test.mjs
git commit -m "feat(redteam): CDP input injection helpers + seeded humanized-trajectory generator"
```

---

### Task 4: Scenarios 1–3 (raw-playwright, stealth-patched, cdp-agent) + calibration lock

**Files:**
- Modify: `scripts/redteam-browser.mjs` (fill `SCENARIOS`; add per-scenario runner functions; wire minimal iteration into `main()`)

**Interfaces:**
- Consumes: Task 2 runner (`browser`, `url`, `waitBehaviorStable`, `centers`, `RT_GEOMETRY`), Task 3 CDP helpers.
- Produces: `SCENARIOS` entries shaped `{ id: string, spec: object, run: async (ctx) => observed }` where `ctx = { browser, url }` and `observed = { label, botScore, codes, extra? }`. The spec objects' `requiredCodes`/`softCodes` get **locked from calibration output** in Step 3.

- [ ] **Step 1: Implement the three scenario runners and specs**

Insert into the scenario registry section:

```js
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

SCENARIOS.push(
  {
    id: 'raw-playwright',
    spec: {
      expectedVerdict: { atLeast: 'BOT_OR_AI' },
      requiredCodes: ['auto.webdriver', 'bh.cursor_teleport', 'bh.center_clicks'],
      softCodes: ['bh.zero_hover_dwell', 'bh.synthetic_input', 'bh.no_approach_once']
    },
    run: runRawPlaywright
  },
  {
    id: 'stealth-patched',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      requiredCodes: ['bh.cursor_teleport', 'bh.center_clicks'],
      softCodes: ['auto.tostring_tamper', 'auto.proto_hook', 'xcol.gpu_os_mismatch']
    },
    run: runStealthPatched
  },
  {
    id: 'cdp-agent',
    spec: {
      expectedVerdict: { atLeast: 'BOT_OR_AI' },
      requiredCodes: ['auto.cdp_runtime', 'bh.center_clicks'],
      softCodes: ['bh.zero_movement', 'bh.short_click_hold', 'bh.low_pointer_entropy']
    },
    run: runCdpAgent
  }
);
```

Also wire temporary iteration into `main()` (replacing the smoke block's condition — keep smoke only when `SCENARIOS.length === 0`, otherwise):

```js
for (const sc of SCENARIOS) {
  const observed = await sc.run({ browser, url });
  const verdict = checkScenario(sc.spec, observed);
  console.log('[xxf-redteam] %-16s label=%-9s score=%-3s pass=%s codes=%j%s',
    sc.id, observed.label, observed.botScore, verdict.pass, observed.codes,
    verdict.soft.length ? ` soft=${JSON.stringify(verdict.soft)}` : '');
  if (!verdict.pass) console.log('  failures:', verdict.failures);
}
```

- [ ] **Step 2: Calibration run (twice, determinism check)**

Run: `npm run build:all -- --clean && node scripts/redteam-browser.mjs --calibrate` then run the same command again.
Expected: identical printed code sets across the two runs (determinism). Record the OBSERVED codes per scenario.

- [ ] **Step 3: Lock codes into specs**

Apply the promotion rules:
- Observed on both runs **and** kinematics-semantic (`bh.*`/`sl.*`) or unambiguous automation signal → move to (or keep in) `requiredCodes`.
- Observed but fragile (depends on Playwright version's move stepping) → `softCodes`.
- Guessed-but-not-observed codes → remove from both lists.

Edit each scenario's `spec` in `scripts/redteam-browser.mjs` accordingly, with a one-line comment above each `requiredCodes` recording the calibration date: `// calibrated 2026-12-19`.

- [ ] **Step 4: Verify locked specs pass**

Run: `node scripts/redteam-browser.mjs --calibrate`
Expected: all three scenarios `pass=true` with the locked code sets.

- [ ] **Step 5: Commit**

```bash
git add scripts/redteam-browser.mjs
git commit -m "feat(redteam): raw-playwright, stealth-patched, cdp-agent scenarios (calibration-locked)"
```

---

### Task 5: Scenarios 4–5 (computer-use, form-filler) + calibration lock

**Files:**
- Modify: `scripts/redteam-browser.mjs` (add two runners, push two `SCENARIOS` entries)

**Interfaces:**
- Consumes: `cdpMove`, `cdpClick`, `cdpDrag`, `cdpKeyRun`, `sleep`, `centers`, `RT_GEOMETRY`, `openHarness`, `waitBehaviorStable`, `snapshotOf`.
- Produces: two more `{ id, spec, run }` entries, same `observed` shape.

- [ ] **Step 1: Implement runners**

```js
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
  await page.fill('#rt-form-name', 'agent@example.com'); // CDP synthetic-input path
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
    id: 'computer-use',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      requiredCodes: ['bh.short_click_hold'],
      softCodes: ['bh.center_clicks', 'sl.uniform_dt', 'sl.no_approach', 'bh.low_pointer_entropy']
    },
    run: runComputerUse
  },
  {
    id: 'form-filler',
    spec: {
      expectedVerdict: { atLeast: 'SUSPICIOUS' },
      requiredCodes: ['bh.synthetic_input'],
      softCodes: ['bh.zero_key_hold', 'bh.uniform_key_cadence', 'bh.center_clicks']
    },
    run: runFormFiller
  }
);
```

- [ ] **Step 2: Calibrate (twice) and lock**

Run: `node scripts/redteam-browser.mjs --calibrate` twice; apply Task 4 Step 3 promotion rules to these two scenarios; record `// calibrated <date>` comment.

- [ ] **Step 3: Verify**

Run: `node scripts/redteam-browser.mjs --calibrate`
Expected: all five scenarios pass with locked codes.

- [ ] **Step 4: Commit**

```bash
git add scripts/redteam-browser.mjs
git commit -m "feat(redteam): computer-use and form-filler scenarios (calibration-locked)"
```

---

### Task 6: Scenario 6 (slider-evasion) + Node-side server assert

**Files:**
- Modify: `scripts/redteam-browser.mjs`

**Interfaces:**
- Consumes: `cdpDrag`, `mulberry32`, `fnv1a`, `centers`, `RT_GEOMETRY`; `dist/sdk/xxf.es.js` exports `verifyRiskHeaders`, `DEFAULT_SECRET_KEY`.
- Produces: scenario entry whose `observed` gains `server: { ok, slCodes, anomalies, humanScore, label }`. Runner-level `main()` treats `spec.serverRequired === true` + `observed.server.ok !== true` as a failure (wire this in Step 2; Task 8 keeps it).

- [ ] **Step 1: Implement runner + server verification**

```js
async function runSliderEvasion({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const cdp = await context.newCDPSession(page);
  const t = centers().thumb;
  await cdpMove(cdp, t.x, t.y);
  const rng = mulberry32(fnv1a('slider-evasion'));
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  const pts = Array.from({ length: 41 }, (_, i) => ({
    x: t.x + (usable * i) / 40,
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

SCENARIOS.push({
  id: 'slider-evasion',
  spec: {
    expectedVerdict: { atLeast: 'SUSPICIOUS' },
    requiredCodes: ['sl.uniform_dt'],
    softCodes: ['sl.synthetic_trail', 'sl.zero_movement'],
    serverRequired: true
  },
  run: runSliderEvasion
});
```

- [ ] **Step 2: Wire `serverRequired` into the iteration check**

In `main()`'s loop, after `checkScenario`:

```js
if (sc.spec.serverRequired && observed.server?.ok !== true) {
  verdict.pass = false;
  verdict.failures.push(`server: no sl.* code or anomaly reproduced from live trail (${JSON.stringify(observed.server)})`);
}
```

- [ ] **Step 3: Calibrate (twice), lock client codes**

Run: `node scripts/redteam-browser.mjs --calibrate` twice. Record `server.slCodes` / `server.anomalies`; confirm determinism. Apply promotion rules to `sl.*` codes. If `res.valid` is `false`, print `res.error` and fix the harness context binding (scene/challenge/bind must match exactly) before locking anything.

- [ ] **Step 4: Verify**

Run: `node scripts/redteam-browser.mjs --calibrate`
Expected: all six scenarios pass; `slider-evasion` shows `server.ok=true`.

- [ ] **Step 5: Commit**

```bash
git add scripts/redteam-browser.mjs
git commit -m "feat(redteam): slider-evasion scenario with live verifyRiskHeaders trail re-eval"
```

---

### Task 7: Scenario C (humanized-bezier control) + tuning loop

**Files:**
- Modify: `scripts/redteam-browser.mjs`

**Interfaces:**
- Consumes: `bezierPath`, `addTremor`, `humanizeTimings`, `cdpDrag`, `cdpKeyRun`, `cdpWheel`, `cdpClick`, `mulberry32`, `fnv1a`, `centers`, `RT_GEOMETRY`, `openHarness`, `waitBehaviorStable`, `snapshotOf`.
- Produces: seventh scenario entry `humanized-bezier` with control semantics (`{ never: 'BOT_OR_AI' }` + `forbiddenCodePrefixes: ['bh.', 'sl.']`).

- [ ] **Step 1: Implement the full humanized session**

```js
async function runHumanizedBezier({ browser, url }) {
  const { context, page } = await openHarness(browser, url);
  const rng = mulberry32(fnv1a('humanized-bezier'));
  const cdp = await context.newCDPSession(page);
  const pick = (a, b) => a + rng() * (b - a);

  // 1. curved approach to the button with hover pause, then OFF-CENTER click
  //    (click point at 30-60% offset within the button bounds, per spec §5.1)
  let cur = { x: 30, y: 30 };
  const bpts = addTremor(bezierPath(cur, { x: RT_GEOMETRY.btn.x + RT_GEOMETRY.btn.w * pick(0.3, 0.6), y: RT_GEOMETRY.btn.y + RT_GEOMETRY.btn.h * pick(0.3, 0.6) }, { segments: 28, overshootPx: 12, rng }), rng);
  await cdpMove(cdp, bpts[0].x, bpts[0].y);
  const dts = humanizeTimings(bpts.length - 1, rng, { minMs: 12, maxMs: 24 });
  for (let i = 1; i < bpts.length; i++) { await sleep(dts[i - 1]); await cdpMove(cdp, bpts[i].x, bpts[i].y); }
  await sleep(pick(150, 500)); // reading pause
  await cdpClick(cdp, bpts[bpts.length - 1].x, bpts[bpts.length - 1].y, { holdMs: pick(80, 150) });
  cur = bpts[bpts.length - 1];

  // 2. curved move to the mail field, click it, humanized typing
  const m = centers().mail;
  const mpts = addTremor(bezierPath(cur, { x: m.x, y: m.y }, { segments: 24, overshootPx: 8, rng }), rng);
  const mdts = humanizeTimings(mpts.length - 1, rng, { minMs: 12, maxMs: 24 });
  for (let i = 1; i < mpts.length; i++) { await sleep(mdts[i - 1]); await cdpMove(cdp, mpts[i].x, mpts[i].y); }
  await sleep(pick(120, 350));
  await cdpClick(cdp, m.x, m.y, { holdMs: pick(80, 150) });
  await cdpKeyRun(cdp, 'human@ok.dev', { holdMsFn: () => pick(80, 220), gapMsFn: () => pick(70, 220) });

  // 3. real wheel scrolling
  for (let i = 0; i < 3; i++) { await cdpWheel(cdp, 200, 500, pick(80, 240)); await sleep(pick(100, 300)); }

  // 4. eased humanized slider drag with tremor + overshoot correction
  const t = centers().thumb;
  const usable = RT_GEOMETRY.track.w - RT_GEOMETRY.thumb.w;
  const tpts = addTremor(
    bezierPath({ x: t.x, y: t.y }, { x: t.x + usable, y: t.y }, { segments: 45, overshootPx: 14, rng }),
    rng, { ampPx: 1.5, walkPx: 2 }
  );
  await cdpMove(cdp, tpts[0].x, tpts[0].y);
  await sleep(pick(150, 400)); // approach pause at thumb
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
    expectedVerdict: { never: 'BOT_OR_AI' },
    forbiddenCodePrefixes: ['bh.', 'sl.'],
    softCodes: []
  },
  run: runHumanizedBezier
});
```

The bezier end point is the off-center click target, so `cdpClick` at `bpts`'s last point is already off-center (30–60% within the button bounds).

- [ ] **Step 2: Tuning loop (calibrate until clean)**

Run: `node scripts/redteam-browser.mjs --calibrate`
Expected target: `humanized-bezier` has **zero** `bh.*`/`sl.*` codes and label ≠ `BOT_OR_AI` (SUSPICIOUS from headless environment codes is acceptable).

If a behavioral code fires: adjust the humanizer FIRST (more entropy points, slower holds, larger tremor amplitude, longer pauses), rerun. If a code cannot be cleared without abandoning realism (e.g., a threshold so tight that a 900 ms eased drag still trips), **STOP** — record the code, the humanizer parameters used, and the snapshot digest, and report it as a policy-question escalation per spec §9.2. Do not weaken SDK thresholds and do not fake inputs to dodge detection.

Iterate until clean; record the final humanizer parameters in a comment above `runHumanizedBezier`.

- [ ] **Step 3: Determinism check**

Run: `node scripts/redteam-browser.mjs --calibrate` twice.
Expected: identical code sets for all 7 scenarios.

- [ ] **Step 4: Commit**

```bash
git add scripts/redteam-browser.mjs
git commit -m "feat(redteam): humanized-bezier control scenario (zero behavioral codes)"
```

---

### Task 8: Strict gate — timeouts, report JSON, exit codes

**Files:**
- Modify: `scripts/redteam-browser.mjs` (replace the temporary iteration in `main()` with the final gate)

**Interfaces:**
- Consumes: all seven scenarios; `checkScenario`.
- Produces: final CLI behavior — strict mode exits 1 on any failure; `--calibrate` always exits 0; writes `dist/redteam-report.json`.

- [ ] **Step 1: Implement the gate**

Replace the scenario-iteration block in `main()`:

```js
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
  if (!verdict.pass) allPass = false;
  rows.push({ scenario: sc.id, label: observed?.label ?? 'ERROR', score: observed?.botScore ?? '-', pass: verdict.pass, codes: observed?.codes ?? [] });
  report.scenarios.push({ id: sc.id, spec: sc.spec, observed, verdict, error });
  console.log('[xxf-redteam] %-16s %-9s score=%-4s server=%-4s %s', sc.id, observed?.label ?? 'ERROR', observed?.botScore ?? '-', sc.spec.serverRequired ? (observed?.server?.ok ? 'ok' : 'FAIL') : '-', verdict.pass ? 'PASS' : 'FAIL');
  if (!verdict.pass) console.log('  expected=%j observed codes=%j failures=%j', sc.spec, observed?.codes ?? [], verdict.failures);
}

console.log('\n[xxf-redteam] %d/%d scenarios passed', rows.filter((r) => r.pass).length, rows.length);
fs.writeFileSync(path.join(DIST, 'redteam-report.json'), JSON.stringify(report, null, 2));
if (calibrate) { console.log('[xxf-redteam] calibrate mode: exit 0 regardless'); }
else if (!allPass) process.exitCode = 1;
```

- [ ] **Step 2: Full strict run**

Run: `npm run build:all -- --clean && node scripts/redteam-browser.mjs`
Expected: `7/7 scenarios passed`, exit code 0, `dist/redteam-report.json` written with `calibrate: false` and all 7 entries. Then run `node scripts/redteam-browser.mjs --calibrate` and confirm exit 0 plus `calibrate: true` in the report.

- [ ] **Step 3: Run full unit suite**

Run: `npm test`
Expected: PASS — existing suites + `redteam-assert` all green.

- [ ] **Step 4: Commit**

```bash
git add scripts/redteam-browser.mjs
git commit -m "feat(redteam): strict gate with per-scenario timeout, JSON report, exit codes"
```

---

### Task 9: npm script, CI job, README (EN + zh-CN), spec-gate doc update

**Files:**
- Modify: `package.json` (scripts block only)
- Modify: `.github/workflows/ci.yml` (append `redteam` job)
- Modify: `README.md`, `README.zh-CN.md` (intro sentence + benchmarks row)
- Modify: `docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md` (§5 Verification Gates — append gate 7)

**Interfaces:**
- Consumes: everything built in Tasks 1–8.
- Produces: `npm run redteam:browsers`; CI `redteam` job; documented gate.

- [ ] **Step 1: Add npm script**

In `package.json` `scripts`, after `"e2e:browsers"`:

```json
"redteam:browsers": "node scripts/redteam-browser.mjs",
```

Verify: `npm run redteam:browsers` runs the gate (needs Playwright installed locally; if not installed it prints the hint and exits 1 — acceptable locally).

- [ ] **Step 2: Add CI job**

Append to `.github/workflows/ci.yml` (same level as `verify` and `browser-e2e`):

```yaml
  redteam:
    needs: verify
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run build:all -- --clean
      - name: Install Playwright (ad-hoc, never a dependency)
        run: npm install --no-save --no-package-lock playwright && npx playwright install --with-deps chromium
      - name: Run real red-team scenarios (obfuscated bundle)
        run: npm run redteam:browsers
      - name: Upload red-team report
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: redteam-report
          path: dist/redteam-report.json
```

- [ ] **Step 3: README.md edits**

1. Intro paragraph — after the sentence ending `without SaaS vendor lock-in.` append:

```markdown
 The detection engine is continuously red-teamed in CI with real Playwright/CDP automation — raw, stealth-patched, and humanized-bezier agents — so `100% TPR` is measured against live attack tooling, not only synthetic replays.
```

2. Verified Benchmarks table — add row after the adversarial TPR/FPR row:

```markdown
| **Real red-team matrix (live Playwright/CDP)** | 6 attack scenarios flagged · humanized-bezier control: `0` behavioral codes | `npm run redteam:browsers` |
```

- [ ] **Step 4: README.zh-CN.md mirror edits**

Apply the same two changes in Chinese (match each file's existing structure; locate the corresponding intro paragraph and benchmark table):

```markdown
检测引擎在 CI 中持续接受真实 Playwright/CDP 自动化的红队验证——覆盖裸自动化、stealth 补丁与人类化贝塞尔轨迹 agent——让 `100% TPR` 对真实攻击工具成立，而不仅对合成重放。
```

```markdown
| **真实红队矩阵（实时 Playwright/CDP）** | 6 个攻击场景全部命中 · humanized-bezier 对照组 `0` 行为码 | `npm run redteam:browsers` |
```

- [ ] **Step 5: Add gate 7 to the v1.2 spec's Verification Gates**

Append to `docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md` §5:

```markdown
7. `npm run redteam:browsers` — Chromium red-team gate driving the obfuscated production bundle with real Playwright/CDP automation: 6 adversarial scenarios (raw, stealth-patched, CDP agent, computer-use, form-filler, slider-evasion + live `verifyRiskHeaders` trail re-eval) must hit their calibrated `auto.*`/`bh.*`/`sl.*` codes, and a seeded humanized-bezier control must produce zero `bh.*`/`sl.*` codes. See `docs/superpowers/specs/2026-12-19-xxf-redteam-ci-design.md`.
```

- [ ] **Step 6: Verify + commit**

Run: `node --check scripts/redteam-browser.mjs && git diff --stat`
Expected: no syntax errors; diff touches only the 5 listed files.

```bash
git add package.json .github/workflows/ci.yml README.md README.zh-CN.md docs/superpowers/specs/2026-12-18-xxf-risk-sdk-design.md
git commit -m "feat(ci): red-team gate job, npm script, bilingual README claims, spec gate row"
```

---

### Task 10: Final verification pass

**Files:**
- Modify: none expected (fix-forward only if something fails)

**Interfaces:**
- Consumes: full repo gates.

- [ ] **Step 1: Full local gate**

Run: `npm run prepublishOnly`
Expected: PASS (typecheck, clean build, obfuscated verification, all tests, bench). `prepublishOnly` intentionally does NOT include redteam (spec §7).

- [ ] **Step 2: Red-team gate**

Run: `npm run redteam:browsers`
Expected: `7/7 scenarios passed`, exit 0.

- [ ] **Step 3: Working-tree hygiene**

Run: `git status --short`
Expected: no new untracked files beyond known pre-existing working-tree changes (this repo has other in-flight edits — leave them untouched). Nothing from Tasks 1–9 should remain uncommitted.

- [ ] **Step 4: Commit any fix-forwards**

```bash
git add -A -- scripts/redteam-browser.mjs tests/redteam-assert.test.mjs package.json .github/workflows/ci.yml README.md README.zh-CN.md docs/superpowers/specs
git commit -m "fix(redteam): final verification pass adjustments"  # only if Step 1–2 required changes
```
