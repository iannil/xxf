import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

const E2E_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>XXF Cross-Browser Production E2E</title>
  <style>
    body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: #0f172a; color: #e2e8f0; padding: 20px; }
    h1 { font-size: 18px; margin: 0 0 12px; color: #38bdf8; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 6px; font-weight: bold; margin-bottom: 12px; }
    .pass { background: #14532d; color: #86efac; }
    .fail { background: #7f1d1d; color: #fecaca; }
    .pending { background: #78350f; color: #fde68a; }
    .touch-row { display: flex; gap: 16px; margin-bottom: 12px; }
    .touch-row button { padding: 10px 24px; background: #1e293b; color: #e2e8f0; border: 1px solid #334155; border-radius: 6px; }
    pre { background: #1e293b; padding: 14px; border-radius: 8px; overflow: auto; font-size: 12px; line-height: 1.5; }
  </style>
  <script>
    window.__E2E_METRICS__ = {
      bodyWasNullInHead: document.body === null,
      offlineRenderCalls: 0,
      scriptProcessorCalls: 0,
      consoleErrors: [],
      consoleWarnings: [],
      pageErrors: []
    };
    window.addEventListener('error', (e) => window.__E2E_METRICS__.pageErrors.push(String(e.message || e.error)));
    window.addEventListener('unhandledrejection', (e) => window.__E2E_METRICS__.pageErrors.push(String(e.reason)));
    const origErr = console.error.bind(console);
    const origWarn = console.warn.bind(console);
    console.error = (...args) => { window.__E2E_METRICS__.consoleErrors.push(args.map(String).join(' ')); origErr(...args); };
    console.warn = (...args) => { window.__E2E_METRICS__.consoleWarnings.push(args.map(String).join(' ')); origWarn(...args); };

    const OfflineCtor = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (typeof OfflineCtor === 'function' && OfflineCtor.prototype.startRendering) {
      const origStart = OfflineCtor.prototype.startRendering;
      OfflineCtor.prototype.startRendering = function (...args) {
        window.__E2E_METRICS__.offlineRenderCalls += 1;
        return origStart.apply(this, args);
      };
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (typeof AudioCtor === 'function' && AudioCtor.prototype.createScriptProcessor) {
      const origSP = AudioCtor.prototype.createScriptProcessor;
      AudioCtor.prototype.createScriptProcessor = function (...args) {
        window.__E2E_METRICS__.scriptProcessorCalls += 1;
        return origSP.apply(this, args);
      };
    }
    window.__XXF_OPTIONS__ = { exposeSnapshotOnFacade: true };
  </script>
  <script src="/obfuscated/xxf.min.js"></script>
</head>
<body>
  <h1>XXF Cross-Browser Production Bundle E2E</h1>
  <div id="status" class="badge pending">RUNNING...</div>
  <div class="touch-row">
    <button id="touch-a" type="button">Touch Target A</button>
    <button id="touch-b" type="button">Touch Target B</button>
  </div>
  <pre id="report">Waiting for async collectors...</pre>
  <script type="module">
    import { decodeToken, decodeTokenAsync, verifyRiskHeaders, createRiskSDK, DEFAULT_SECRET_KEY } from '/sdk/xxf.es.js';

    const statusEl = document.getElementById('status');
    const reportEl = document.getElementById('report');
    const keepAlive = new URLSearchParams(location.search).get('keepAlive') === '1';

    async function waitSettled(maxMs = 5000) {
      const t0 = performance.now();
      while (performance.now() - t0 < maxMs) {
        const snap = window.__xxfModule.getSnapshot();
        const vals = Object.values(snap.collectors);
        if (vals.length === 11 && vals.every((c) => c.status !== 'pending')) return snap;
        await new Promise((r) => setTimeout(r, 40));
      }
      return window.__xxfModule.getSnapshot();
    }

    try {
      const checks = {};
      checks.loadedInsideHeadBeforeBody = window.__E2E_METRICS__.bodyWasNullInHead === true;
      checks.facadeMounted = Boolean(window.__xxfModule && typeof window.getXxfToken === 'function' && typeof window.getUidToken === 'function');
      checks.decoderStrippedFromFacade = typeof window.__xxfModule.decodeToken === 'undefined' && typeof window.__xxfModule.decodeTokenAsync === 'undefined';

      const snap = await waitSettled();
      const collectorStatuses = Object.fromEntries(Object.entries(snap.collectors).map(([k, v]) => [k, v.status]));
      const okCount = Object.values(snap.collectors).filter((c) => c.status === 'ok').length;
      const audioVal = snap.collectors.audio?.value;

      checks.all11Settled = Object.values(snap.collectors).every((c) => c.status !== 'pending');
      checks.headScriptFontsSettledOk = snap.collectors.fonts?.status === 'ok' && (snap.collectors.fonts?.value?.testedCount ?? 0) >= 30;
      checks.noFalseProtoHookOrEngineMismatch = snap.collectors.automation?.value?.flags?.prototypeHooked === false && snap.collectors.automation?.value?.flags?.engineUaMismatch === false;
      checks.prodSlimDroppedDataUrlAndWaveform = snap.collectors.canvas?.value?.dataUrl === '' && (audioVal?.waveformPreview?.length ?? 0) === 0;
      checks.audioOk = snap.collectors.audio?.status === 'ok' && Boolean(snap.collectors.audio?.hash);
      checks.audioUsedOfflineContext = window.__E2E_METRICS__.offlineRenderCalls >= 1;
      checks.audioZeroScriptProcessor = window.__E2E_METRICS__.scriptProcessorCalls === 0;
      checks.audioStreamClosedNotKept = audioVal?.state === 'closed' && audioVal?.streamKeptAlive === false && typeof audioVal?.sampleSum === 'number' && audioVal.sampleSum > 0 && audioVal?.compressorUsed === true;

      const headers = window.__xxfModule.getRiskParams('obf_e2e', { challenge: 'e2e-ch-1' });
      const compactHeaders = window.__xxfModule.getCompactHeaders('obf_e2e', { challenge: 'e2e-ch-2' });
      const syncXxf = window.getXxfToken('obf_e2e');
      const syncUid = window.getUidToken();

      const usedNonces = new Set();
      const consumeNonce = (nc) => (usedNonces.has(nc) ? false : (usedNonces.add(nc), true));
      const decXxf = decodeToken(headers['xxf-ua'], DEFAULT_SECRET_KEY, { maxAgeMs: 60_000, expectedScene: 'obf_e2e', expectedChallenge: 'e2e-ch-1', consumeNonce });
      const decXxfReplay = decodeToken(headers['xxf-ua'], DEFAULT_SECRET_KEY, { maxAgeMs: 60_000, consumeNonce });
      const decBh = decodeToken(headers['xxf-bh'], DEFAULT_SECRET_KEY, { maxAgeMs: 60_000, expectedScene: 'obf_e2e', expectedChallenge: 'e2e-ch-1', consumeNonce });
      const decBhReplay = decodeToken(headers['xxf-bh'], DEFAULT_SECRET_KEY, { maxAgeMs: 60_000, consumeNonce });
      const decUid = decodeToken(headers['xxf-uid'], DEFAULT_SECRET_KEY);
      const decGlobalXxf = decodeToken(syncXxf, DEFAULT_SECRET_KEY, { maxAgeMs: 60_000, consumeNonce });
      const syncFailClosed = decodeToken(syncXxf, DEFAULT_SECRET_KEY, { consumeNonce: async () => false });

      const asyncSeen = new Set();
      const asyncConsume = async (nc) => { await Promise.resolve(); if (asyncSeen.has(nc)) return false; asyncSeen.add(nc); return true; };
      const freshForAsync = window.getXxfToken('obf_async');
      const decAsyncOk = await decodeTokenAsync(freshForAsync, DEFAULT_SECRET_KEY, { maxAgeMs: 60_000, consumeNonce: asyncConsume });
      const decAsyncReplay = await decodeTokenAsync(freshForAsync, DEFAULT_SECRET_KEY, { maxAgeMs: 60_000, consumeNonce: asyncConsume });
      const verifiedBundle = await verifyRiskHeaders(compactHeaders, [DEFAULT_SECRET_KEY], {
        expectedScene: 'obf_e2e', expectedChallenge: 'e2e-ch-2', requireUid: true, requireBehavior: true, maxAgeMs: 60_000, consumeNonce: asyncConsume
      });
      const verifiedBundleReplay = await verifyRiskHeaders(compactHeaders, [DEFAULT_SECRET_KEY], {
        expectedScene: 'obf_e2e', expectedChallenge: 'e2e-ch-2', maxAgeMs: 60_000, consumeNonce: asyncConsume
      });

      checks.xxfValid128BitNonce = decXxf.valid === true && decXxf.payload?.sc === 'obf_e2e' && typeof decXxf.payload?.nc === 'string' && decXxf.payload.nc.length === 32 && Boolean(decXxf.payload?.fp?.audio);
      checks.xxfReplayRejected = decXxfReplay.valid === false && /Replayed/i.test(decXxfReplay.error || '');
      checks.bhValid128BitNonce = decBh.valid === true && typeof decBh.payload?.nc === 'string' && decBh.payload.nc.length === 32;
      checks.bhReplayRejected = decBhReplay.valid === false && /Replayed/i.test(decBhReplay.error || '');
      checks.uidValidMatchesGlobal = decUid.valid === true && headers['xxf-uid'] === syncUid;
      checks.globalXxfValid = decGlobalXxf.valid === true;
      checks.syncDecodeFailClosedOnAsync = syncFailClosed.valid === false && /decodeTokenAsync/i.test(syncFailClosed.error || '');
      checks.asyncDecodeReplayVerified = decAsyncOk.valid === true && decAsyncReplay.valid === false && /Replayed/i.test(decAsyncReplay.error || '');
      checks.verifyRiskHeadersBundleAndReplay = verifiedBundle.valid === true && verifiedBundleReplay.valid === false && /Replayed/i.test(verifiedBundleReplay.error || '');

      let prodGuardThrew = false;
      try { createRiskSDK({ profile: 'production' }); } catch (err) { prodGuardThrew = /secretKey/i.test(String(err)); }
      checks.prodDefaultSecretGuardThrew = prodGuardThrew;

      if (!keepAlive) {
        await window.__xxfModule.destroy();
        checks.destroyUnmountedFacade = typeof window.__xxfModule === 'undefined' && typeof window.getXxfToken === 'undefined';
        // Verify default production facade hides getSnapshot oracle
        const oracleSdk = createRiskSDK({ profile: 'production', secretKey: 'e2e-oracle-key', autoMountFacade: true, persistUid: false, disabledCollectors: ['audio', 'webrtc'] }).init();
        checks.prodDefaultHidesSnapshotOracle = Boolean(window.__xxfModule && typeof window.__xxfModule.getSnapshot === 'undefined');
        await oracleSdk.destroy();
      } else {
        checks.destroyUnmountedFacade = true;
        checks.prodDefaultHidesSnapshotOracle = true;
      }
      // v1.9.0 key-mgmt arc: the engine/decoder default-secretKey warnings are the
      // intentional P0 product signal (README "P0 requirement" section) and this lab
      // page runs a default-key SDK by design — those two prefixes are expected here.
      // Any other warning (or ANY error/pageError) still fails the gate.
      // (startsWith, not a regex: this file is a template literal — \[ would cook to [.)
      const isP0SecretWarn = (w) => w.startsWith('[xxf] Using the default secretKey') || w.startsWith('[xxf] Verifying with the default secretKey');
      const unexpectedWarnings = window.__E2E_METRICS__.consoleWarnings.filter((w) => !isP0SecretWarn(w));
      checks.zeroErrorsAndWarnings = window.__E2E_METRICS__.pageErrors.length === 0 && window.__E2E_METRICS__.consoleErrors.length === 0 && unexpectedWarnings.length === 0;

      const allPassed = Object.values(checks).every(Boolean);
      const summary = {
        allPassed,
        checks,
        okCount,
        fontsDetectedCount: snap.collectors.fonts?.value?.detectedCount ?? 0,
        collectorStatuses,
        audioSummary: {
          status: snap.collectors.audio?.status,
          hash: snap.collectors.audio?.hash,
          state: audioVal?.state,
          sampleRate: audioVal?.sampleRate,
          sampleSum: audioVal?.sampleSum,
          rms: audioVal?.rms,
          streamKeptAlive: audioVal?.streamKeptAlive
        },
        verdict: snap.verdict,
        metrics: window.__E2E_METRICS__
      };
      window.__E2E_RESULT__ = summary;
      statusEl.textContent = allPassed ? 'ALL CHECKS PASSED (' + Object.keys(checks).length + '/' + Object.keys(checks).length + ')' : 'FAILED';
      statusEl.className = 'badge ' + (allPassed ? 'pass' : 'fail');
      reportEl.textContent = JSON.stringify(summary, null, 2);
    } catch (err) {
      window.__E2E_RESULT__ = { allPassed: false, error: String(err && err.stack ? err.stack : err) };
      statusEl.textContent = 'CRASHED';
      statusEl.className = 'badge fail';
      reportEl.textContent = String(err && err.stack ? err.stack : err);
    }
  </script>
</body>
</html>`;

function startServer(port = 0) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/' || urlPath === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(E2E_HTML);
        return;
      }
      if (urlPath === '/obfuscated/xxf.min.js' || urlPath === '/sdk/xxf.es.js') {
        const target = path.join(DIST, urlPath);
        if (!fs.existsSync(target)) { res.writeHead(404); res.end('Build dist first'); return; }
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(target));
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

const args = process.argv.slice(2);
const portArgIdx = args.indexOf('--port');
const requestedPort = portArgIdx !== -1 ? Number(args[portArgIdx + 1]) || 4181 : 0;

if (args.includes('--serve-only')) {
  const { url } = await startServer(requestedPort || 4181);
  console.log(`XXF_E2E_SERVER_READY ${url}`);
} else {
  let playwright;
  try {
    playwright = await import('playwright');
  } catch {
    console.error('[xxf-e2e] Playwright is not installed locally. Install it or run in CI, or use `--serve-only` to inspect manually.');
    process.exit(1);
  }

  const browsersArg = args.find((a) => a.startsWith('--browsers='))?.split('=')[1];
  const engineNames = browsersArg ? browsersArg.split(',').filter(Boolean) : ['chromium', 'firefox', 'webkit'];
  const { server, url } = await startServer(requestedPort);

  try {
    for (const name of engineNames) {
      const engine = playwright[name];
      if (!engine) throw new Error(`Unknown Playwright browser engine: ${name}`);
      const browser = await engine.launch();
      try {
        // 1. Desktop production obfuscated bundle check (<head> load, OfflineAudioContext, replay, zero errors)
        const page = await browser.newPage();
        const extErrors = [];
        page.on('pageerror', (e) => extErrors.push(String(e)));
        page.on('console', (m) => { if (m.type() === 'error') extErrors.push(`console.error: ${m.text()}`); });
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(window.__E2E_RESULT__), null, { timeout: 10000 });
        const result = await page.evaluate(() => window.__E2E_RESULT__);
        if (!result?.allPassed || extErrors.length > 0) {
          throw new Error(`[${name}] desktop E2E failed: ${JSON.stringify({ result, extErrors }, null, 2)}`);
        }

        // 2. Touch device false-positive check (taps must NOT trigger hover-approach or teleport penalties;
        //    Playwright itself legitimately triggers webdriver/headlessUa so we assert touch-specific invariants)
        const touchCtx = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 844 } });
        const touchPage = await touchCtx.newPage();
        const touchErrors = [];
        touchPage.on('pageerror', (e) => touchErrors.push(String(e)));
        touchPage.on('console', (m) => { if (m.type() === 'error') touchErrors.push(`console.error: ${m.text()}`); });
        await touchPage.goto(`${url}?keepAlive=1`, { waitUntil: 'domcontentloaded' });
        await touchPage.waitForFunction(() => Boolean(window.__E2E_RESULT__), null, { timeout: 10000 });
        await touchPage.evaluate(() => {
          window.__TOUCH_EVENTS__ = [];
          for (const t of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'click']) {
            window.addEventListener(t, (e) => window.__TOUCH_EVENTS__.push({ t, pt: e.pointerType ?? null, tr: e.isTrusted }), { capture: true, passive: true });
          }
        });
        await touchPage.tap('#touch-a');
        await touchPage.tap('#touch-b');
        const touchSnap = await touchPage.evaluate(() => window.__xxfModule.getSnapshot());
        const touchTrace = await touchPage.evaluate(() => window.__TOUCH_EVENTS__);
        await touchPage.evaluate(() => window.__xxfModule.destroy());
        await touchCtx.close();

        const touchHoverPenalty = touchSnap.verdict.reasons.some((r) => /approach|teleport/i.test(r));
        if (
          touchErrors.length > 0 ||
          touchSnap.behavior.clicks !== 2 ||
          touchSnap.behavior.clickWithoutApproachCount !== 0 ||
          touchSnap.behavior.teleportCount !== 0 ||
          touchHoverPenalty
        ) {
          throw new Error(`[${name}] mobile touch E2E failed: ${JSON.stringify({ touchErrors, touchTrace, behavior: touchSnap.behavior, verdict: touchSnap.verdict })}`);
        }

        console.log(`[xxf-e2e] ${name.toUpperCase()} PASSED (${Object.keys(result.checks).length} checks, ok=${result.okCount}/11, fonts=${result.fontsDetectedCount}, touchClicks=${touchSnap.behavior.clicks}, hoverPenalties=0)`);
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.close();
  }
}
