import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';

const sdkPath = pathToFileURL(resolve(process.cwd(), 'dist/sdk/xxf.es.js')).href;
const serverPath = pathToFileURL(resolve(process.cwd(), 'dist/sdk/xxf-server.es.js')).href;
const {
  analyzeSliderTrajectory,
  createRiskSDK,
  encodeToken,
  evaluateRisk
} = await import(sdkPath);
const {
  compareFingerprints,
  decodeToken,
  verifyRiskHeaders
} = await import(serverPath);

const ok = (id, value) => ({ id, status: 'ok', hash: '0123456789abcdef', value, durationMs: 1 });
const cleanAuto = (over = {}) => ok('automation', {
  riskMask: 0,
  flags: {
    webdriver: false, headlessUa: false, zeroOuterSize: false, automationGlobals: [],
    nativeToStringTampered: false, coarsePerformanceClock: false, cdpRuntimeDetected: false,
    webdriverOwnProperty: false, chromeRuntimeMissing: false, languagesEmpty: false, iframeMismatch: false,
    prototypeHooked: false, engineUaMismatch: false,
    ...over
  }
});
const baseBehavior = (over = {}) => ({
  dwellMs: 4200, pointerMoves: 38, rawPointerMoves: 42, clicks: 3, keyPresses: 12, scrolls: 4,
  visibilityChanges: 0, totalEvents: 57, trustedRatio: 1, pointerEntropy: 2.35, keyIntervalStdMs: 48,
  teleportCount: 0, clickWithoutApproachCount: 0, centerClickCount: 0, centerClickRatio: 0,
  zeroMovementRatio: 0, avgClickHoldMs: 82, shortHoldClickCount: 0, avgHoverDwellMs: 190,
  hoverDwellSamples: 3, wheelEvents: 4, programmaticScrollCount: 0, coalescedMoveCount: 12,
  keyHoldAvgMs: 74, keyHoldSamples: 12, keyIntervalSamples: 11, keyIntervalCv: 0.34,
  pasteOrAutofillCount: 0, syntheticInputCount: 0,
  ...over
});

function humanSlider() {
  const pts = [{ x: 10, y: 40, t: 1000 }];
  for (let i = 1; i <= 26; i++) {
    const p = i / 26;
    const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const overshoot = i === 24 ? 4 : i === 25 ? 2 : 0;
    pts.push({
      x: 10 + eased * 220 + overshoot,
      y: 40 + Math.sin(p * Math.PI * 2.5) * 3.2 + (i % 3 === 0 ? 0.7 : -0.3),
      t: 1000 + i * 24 + (i % 4) * 3,
      mx: Math.max(1, Math.round(eased * 10)),
      my: i % 2 === 0 ? 1 : -1
    });
  }
  pts.push({ x: 230, y: 41, t: 1680 });
  return analyzeSliderTrajectory(pts, 220, 8, { approachedBeforeDrag: true });
}

function humanTouchSlider() {
  // Real-device touch form: compositor-cadence dt (16.7ms, integer-rounded — measured
  // dtCv = 0.0267 on the built bundle), eased X, single-hump bezier Y, NO movement flags
  // (touch has none). Release point is t=1485 so dt = 17ms stays uniform-cadence-consistent
  // (t=1470 gave dt=2ms → dtCv 0.1679 > 0.08, OUTSIDE the uniform-dt FP zone — review
  // Important #1). Post-v1.5.0 this must score clean: uniform-dt is mouse-only; the
  // geometry here is human-form; with isTouch absent the same trail fires
  // uniform-dt-cadence (measured), so the row is a real regression sensor for the gate.
  const pts = [{ x: 10, y: 40, t: 1000 }];
  for (let i = 1; i <= 28; i++) {
    const p = i / 28;
    const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    pts.push({ x: 10 + eased * 210, y: 40 + Math.sin(p * Math.PI) * 3.5, t: 1000 + Math.round(i * 16.7) });
  }
  pts.push({ x: 220, y: 41, t: 1485 });
  return analyzeSliderTrajectory(pts, 210, 8, { approachedBeforeDrag: true, isTouch: true });
}

function touchBotSlider() {
  // TPR symmetry: compositor-cadence dt + robotic geometry (linear X, alternating ±2px Y).
  // uniform-dt no longer applies on touch — this must still be caught by synthetic-y-noise.
  const pts = [{ x: 0, y: 40, t: 1000 }];
  for (let i = 1; i <= 20; i++) pts.push({ x: i * 10, y: 40 + (i % 2 === 0 ? 2 : -2), t: 1000 + Math.round(i * 16.7) });
  pts.push({ x: 200, y: 40, t: 1335 });
  return analyzeSliderTrajectory(pts, 200, 8, { approachedBeforeDrag: true, isTouch: true });
}

// Helper to run real DOM event-stream replays through the production SDK tracker
async function replayDomBehavior(runEvents) {
  const dom = new JSDOM('<!doctype html><html><body><button id="b1">Pay</button></body></html>', { url: 'https://shop.test/' });
  const origWin = globalThis.window;
  const origDoc = globalThis.document;
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origDateNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

  try {
    const sdk = createRiskSDK({
      appKey: 'bench-replay', profile: 'production', secretKey: 'bench-replay-secret',
      autoMountFacade: false, persistUid: false, asyncTimeoutMs: 20,
      disabledCollectors: ['canvas', 'webgl', 'audio', 'webrtc', 'mediaDevices', 'fonts']
    }).init();
    const advance = (ms) => { fakeNow += ms; };
    runEvents(dom.window, advance);
    const snap = sdk.getSnapshot();
    await sdk.destroy();
    return snap.behavior;
  } finally {
    Date.now = origDateNow;
    globalThis.window = origWin;
    globalThis.document = origDoc;
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
    dom.window.close();
  }
}

// Helper to run real-browser CDP trusted-input replays through the production SDK
// tracker. page.mouse dispatches via Chromium's Input domain — the same channel real
// user input delivers — so isTrusted=true is browser-enforced and unreachable from
// in-page dispatchEvent. Mounts the SDK with identical options to replayDomBehavior,
// from the IIFE build of the same dist entry (the ES module build does not execute as
// an inline module on an about:blank page; the IIFE is that entry as a classic script).
async function replayCdpBehavior(runEvents) {
  let playwright;
  // Non-literal specifier: playwright is an ad-hoc (--no-save) dev dependency; keep it
  // unresolvable by vite/vitest at transform time (same trick as redteam-browser.mjs).
  const spec = 'play' + 'wright';
  try { playwright = await import(spec); }
  catch {
    console.error('[xxf-bench] Playwright is not installed. Run: npm install --no-save --no-package-lock playwright && npx playwright install chromium');
    process.exit(1);
  }
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage();
    // Body tall enough for real wheel-driven scrolling; button rect matches the replay
    // trace geometry (left 100, top 100, 120x40 -> center 160,120; clicks are off-center)
    await page.setContent('<!doctype html><html><body style="height:2400px">'
      + '<button id="b1" type="button" style="position:absolute;left:100px;top:100px;width:120px;height:40px">Pay</button>'
      + '</body></html>');
    await page.addScriptTag({ path: resolve(process.cwd(), 'dist/sdk/xxf.iife.js') });
    await page.evaluate(() => {
      globalThis.__XXF_BENCH_SDK__ = XXF.createRiskSDK({
        appKey: 'bench-replay', profile: 'production', secretKey: 'bench-replay-secret',
        autoMountFacade: false, persistUid: false, asyncTimeoutMs: 20,
        disabledCollectors: ['canvas', 'webgl', 'audio', 'webrtc', 'mediaDevices', 'fonts']
      }).init();
    });
    await runEvents(page, (ms) => new Promise((r) => setTimeout(r, ms)));
    return await page.evaluate(() => globalThis.__XXF_BENCH_SDK__.getSnapshot().behavior);
  } finally {
    await browser.close();
  }
}

const KEY = 'bench-secret-key';
const rank = { HUMAN: 0, SUSPICIOUS: 1, BOT_OR_AI: 2 };

// ---------------------------------------------------------------------------
// 1. Benign Human Profiles + Real Event-Stream Replays (Target FPR = 0.0%)
// ---------------------------------------------------------------------------
const benignProfiles = [
  {
    name: 'Human 1: Desktop Mouse + Curved Slider',
    run: async () => evaluateRisk({
      collectors: {
        automation: cleanAuto(),
        navigator: ok('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0', platform: 'MacIntel', uaPlatform: 'macOS', uaMobile: false, maxTouchPoints: 0 }),
        fonts: ok('fonts', { detected: ['Arial', 'PingFang SC', 'Helvetica Neue', 'Menlo'], detectedCount: 4, testedCount: 34, method: 'canvas' }),
        webgl: ok('webgl', { unmaskedRenderer: 'Apple M3 Pro', isSoftwareRenderer: false, noisePoisoned: false }),
        screen: ok('screen', { width: 1728, height: 1117, availWidth: 1728, availHeight: 1079, pointerCoarse: false, hoverCapable: true }),
        canvas: ok('canvas', { noisePoisoned: false }),
        audio: ok('audio', { noisePoisoned: false })
      },
      behavior: baseBehavior(),
      slider: humanSlider()
    })
  },
  {
    name: 'Human 2: Mobile Touch User (iOS/Android)',
    run: async () => evaluateRisk({
      collectors: {
        automation: cleanAuto(),
        navigator: ok('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148', platform: 'iPhone', uaPlatform: 'iOS', uaMobile: true, maxTouchPoints: 5 }),
        screen: ok('screen', { width: 390, height: 844, availWidth: 390, availHeight: 844, pointerCoarse: true, hoverCapable: false }),
        webgl: ok('webgl', { unmaskedRenderer: 'Apple GPU', isSoftwareRenderer: false, noisePoisoned: false })
      },
      behavior: baseBehavior({ pointerMoves: 0, rawPointerMoves: 0, pointerEntropy: 0, avgClickHoldMs: 0, hoverDwellSamples: 0, avgHoverDwellMs: 0 }),
      slider: humanSlider()
    })
  },
  {
    name: 'Human 3: Safari/Firefox 1ms Coarse Clock + 1 Unhovered Click',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto({ coarsePerformanceClock: true }) },
      behavior: baseBehavior({ clickWithoutApproachCount: 1 })
    })
  },
  {
    name: 'Human 4: Privacy Browser (Canvas Farbling Only)',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto(), canvas: ok('canvas', { noisePoisoned: true }) },
      behavior: baseBehavior()
    })
  },
  {
    name: 'Human 5: Software WebGL / Low-End VM Alone',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto(), webgl: ok('webgl', { unmaskedRenderer: 'llvmpipe', isSoftwareRenderer: true }) },
      behavior: baseBehavior()
    })
  },
  {
    name: 'Human 6: MacBook Safari Trackpad Tap-to-Click (1ms Clock + Short Taps)',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto({ coarsePerformanceClock: true }) },
      behavior: baseBehavior({ clicks: 4, shortHoldClickCount: 4, avgClickHoldMs: 4 })
    })
  },
  {
    name: 'Human 7: Keyboard Accessibility + Password-Manager Autofill',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto() },
      behavior: baseBehavior({ pointerMoves: 0, rawPointerMoves: 0, clicks: 4, pasteOrAutofillCount: 2, syntheticInputCount: 0, hoverDwellSamples: 0 })
    })
  },
  {
    name: 'Human 8 (Event Replay): Hover Button -> 700ms Reading Pause -> Off-Center Click + Wheel Scroll',
    run: async () => {
      const bh = await replayCdpBehavior(async (page, sleep) => {
        // Hover onto the button: same 6-step path as the trace (x 112->137 in 5px steps
        // at y=112), 22ms per step — CDP mouseMoved, so the renderer derives real
        // movementX/Y and marks every event isTrusted=true
        await page.mouse.move(112, 112);
        for (let i = 1; i < 6; i++) {
          await sleep(22);
          await page.mouse.move(112 + i * 5, 112);
        }
        // Pause 700ms reading order summary before clicking off-center
        await sleep(700);
        await page.mouse.click(138, 112, { delay: 80 });
        await sleep(850);
        await page.mouse.click(140, 114, { delay: 80 });
        for (let i = 0; i < 6; i++) {
          await sleep(65);
          await page.mouse.wheel(0, 120);
          await sleep(8);
        }
      });
      // CDP Input events are trusted by construction; the trustedRatio pin restates the
      // real-browser invariant the old JSDOM replay had to fake via dispatchEvent
      return evaluateRisk({ collectors: { automation: cleanAuto() }, behavior: { ...bh, trustedRatio: 1 } });
    }
  },
  {
    name: 'Human 9 (Server Cross-Layer): Matching macOS Chrome HTTP Headers + JS env',
    run: async () => {
      const tok = encodeToken('XXF', {
        v: 1, app: 'bench', sc: 'checkout', ts: Date.now(), nc: 'a'.repeat(32), uid: '1'.repeat(32),
        au: 'closed', am: 0, bs: 0, vl: 'HUMAN', br: [],
        env: { br: 'chrome', os: 'macos', mob: false, lang: 'en' },
        fp: { navigator: '1', screen: '2', canvas: '3', webgl: '4', fonts: '5', mediaCodecs: '6', audio: '7' },
        st: { automation: 'ok', navigator: 'ok', webgl: 'ok' }, bh: {}, sl: null
      }, KEY);
      const res = await verifyRiskHeaders({
        'xxf-ua': tok,
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'sec-ch-ua-platform': '"macOS"',
        'sec-ch-ua-mobile': '?0'
      }, KEY, { requiredCollectors: ['automation', 'webgl'] });
      if (!res.valid || res.httpConsistency?.mismatch) return { label: 'BOT_OR_AI', botScore: 100, codes: ['xcol.http_ua_mismatch'] };
      return res.verdict;
    }
  },
  {
    name: 'Human 10 (Stateless Drift): External Monitor Swap Recognized as Same Device (compareFingerprints)',
    run: async () => {
      const fpA = { navigator: '1', screen: '2', canvas: '3', webgl: '4', fonts: '5', mediaCodecs: '6', audio: '7' };
      const cmp = compareFingerprints(fpA, { ...fpA, screen: '9' });
      return cmp.sameDeviceLikelihood === 'high'
        ? { label: 'HUMAN', botScore: 0, codes: [] }
        : { label: 'SUSPICIOUS', botScore: 50, codes: ['xcol.uid_drifted'] };
    }
  },
  {
    name: 'Human 11: Mobile Touch Compositor-Cadence Slider',
    // touch-FPR round: appended at the array END per the brief ("数组末尾"); the brief's
    // literal name 'Human 5' collided with the existing Human 5 above (the brief's
    // "(Human 4 之后)" parenthetical predates the v1.2 file, which already has Human 5-10),
    // so the entry is renumbered — all profile values are verbatim.
    run: async () => evaluateRisk({
      collectors: {
        automation: cleanAuto(),
        navigator: ok('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', platform: 'Linux armv8l', uaPlatform: 'Android', uaMobile: true, maxTouchPoints: 5 }),
        screen: ok('screen', { width: 412, height: 915, availWidth: 412, availHeight: 915, pointerCoarse: true, hoverCapable: false }),
        webgl: ok('webgl', { unmaskedRenderer: 'Adreno (TM) 740', isSoftwareRenderer: false, noisePoisoned: false })
      },
      behavior: baseBehavior({ pointerMoves: 0, rawPointerMoves: 0, pointerEntropy: 0, avgClickHoldMs: 0, hoverDwellSamples: 0, avgHoverDwellMs: 0 }),
      slider: humanTouchSlider()
    })
  }
];

// ---------------------------------------------------------------------------
// 2. Adversarial Bot / AI Agent Profiles + Real Event Replays (Target TPR = 100%)
// ---------------------------------------------------------------------------
const adversarialProfiles = [
  {
    name: 'Attack 1: Raw Playwright / Headless Chrome',
    expectMin: 'BOT_OR_AI',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto({ webdriver: true, headlessUa: true }) },
      behavior: baseBehavior()
    })
  },
  {
    name: 'Attack 2: Stealth Docker Container (Spoofed macOS + SwiftShader + Linux Fonts)',
    expectMin: 'BOT_OR_AI',
    run: async () => evaluateRisk({
      collectors: {
        automation: cleanAuto({ webdriverOwnProperty: true }),
        navigator: ok('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0', platform: 'MacIntel', uaPlatform: 'macOS', uaMobile: false, maxTouchPoints: 0 }),
        fonts: ok('fonts', { detected: ['DejaVu Sans', 'Liberation Mono', 'Ubuntu'], detectedCount: 3, testedCount: 34, method: 'canvas' }),
        webgl: ok('webgl', { unmaskedRenderer: 'Google SwiftShader', isSoftwareRenderer: true })
      },
      behavior: baseBehavior()
    })
  },
  {
    name: 'Attack 3: CDP Stealth AI Agent (Runtime.enable + Zero MoveXY + Center Clicks)',
    expectMin: 'BOT_OR_AI',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto({ cdpRuntimeDetected: true }) },
      behavior: baseBehavior({ rawPointerMoves: 15, zeroMovementRatio: 1, clicks: 3, centerClickCount: 3, centerClickRatio: 1 })
    })
  },
  {
    name: 'Attack 4: OS Computer-Use Agent (Real MoveXY, <=5ms Holds + Center Clicks + Linear Path)',
    expectMin: 'BOT_OR_AI',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto() },
      behavior: baseBehavior({ pointerMoves: 25, pointerEntropy: 0.2, clicks: 3, centerClickCount: 3, centerClickRatio: 1, shortHoldClickCount: 3, avgClickHoldMs: 5 })
    })
  },
  {
    name: 'Attack 5: Form-Filling AI Agent (CDP insertText + Zero Key Hold + Uniform Typing)',
    expectMin: 'BOT_OR_AI',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto() },
      behavior: baseBehavior({ syntheticInputCount: 3, keyPresses: 12, keyHoldSamples: 12, keyHoldAvgMs: 2, keyIntervalCv: 0.02 })
    })
  },
  {
    name: 'Attack 6: Evasion Slider Bot A (Linear-X + Alternating White-Noise Y)',
    expectMin: 'SUSPICIOUS',
    run: async () => {
      const pts = [{ x: 10, y: 40, t: 1000 }];
      for (let i = 1; i <= 20; i++) pts.push({ x: 10 + i * 11, y: 40 + (i % 2 === 0 ? 2 : -2), t: 1000 + i * 25 + (i % 3) });
      return evaluateRisk({ collectors: { automation: cleanAuto() }, behavior: baseBehavior(), slider: analyzeSliderTrajectory(pts, 220) });
    }
  },
  {
    name: 'Touch Bot: Compositor-Cadence Linear Drag (post-v1.5.0: geometry must catch)',
    // expectMin SUSPICIOUS mirrors Attack 6's grading: synthetic_trail (30) alone clears
    // suspiciousThreshold 25 but not botThreshold 50 on a clean env — BOT_OR_AI there
    // required the uniform_dt co-fire, which is mouse-only post-v1.5.0.
    expectMin: 'SUSPICIOUS',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto() },
      behavior: baseBehavior({ pointerMoves: 0, rawPointerMoves: 0, pointerEntropy: 0 }),
      slider: touchBotSlider()
    })
  },
  {
    name: 'Attack 7: Evasion Slider Bot B (Curved Ease + Uniform dt + Zero MoveXY + No Approach)',
    expectMin: 'BOT_OR_AI',
    run: async () => {
      const pts = [{ x: 10, y: 40, t: 1000 }];
      for (let i = 1; i <= 20; i++) {
        const p = i / 20;
        const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        pts.push({ x: 10 + eased * 220, y: 40 + Math.sin(p * Math.PI * 2) * 3, t: 1000 + i * 25, mx: 0, my: 0 });
      }
      pts.push({ x: 230, y: 40, t: 1525 });
      return evaluateRisk({ collectors: { automation: cleanAuto() }, behavior: baseBehavior(), slider: analyzeSliderTrajectory(pts, 220, 8, { approachedBeforeDrag: false }) });
    }
  },
  {
    name: 'Attack 8 (Event Replay): OS Single-Hop Cursor Warp + Instant Hover Click + Plain Input + Script Scroll',
    expectMin: 'BOT_OR_AI',
    run: async () => {
      const bh = await replayDomBehavior((win, advance) => {
        const m0 = new win.MouseEvent('pointermove', { bubbles: true, clientX: 60, clientY: 60 });
        Object.defineProperty(m0, 'movementX', { value: 4 }); Object.defineProperty(m0, 'movementY', { value: 2 });
        win.dispatchEvent(m0);
        // Single-hop OS cursor warp (+740px in 10ms, real movementX/Y) + 2ms instant clicks
        for (let i = 0; i < 3; i++) {
          advance(10);
          const x = i % 2 === 0 ? 800 : 80;
          const warp = new win.MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: 420 });
          Object.defineProperty(warp, 'movementX', { value: 720 }); Object.defineProperty(warp, 'movementY', { value: 360 });
          win.dispatchEvent(warp);
          advance(2);
          win.dispatchEvent(new win.MouseEvent('click', { bubbles: true, clientX: x, clientY: 420, detail: 1 }));
        }
        // Programmatic React/DOM value fill with plain Event('input') + window.scrollBy loop
        win.dispatchEvent(new win.Event('input', { bubbles: true }));
        win.dispatchEvent(new win.Event('input', { bubbles: true }));
        for (let i = 0; i < 6; i++) { advance(60); win.dispatchEvent(new win.Event('scroll')); }
      });
      return evaluateRisk({ collectors: { automation: cleanAuto() }, behavior: { ...bh, trustedRatio: 1 } });
    }
  },
  {
    name: 'Attack 9: Windows Server Spoofing macOS (D3D11 GPU + Win Fonts + Platform Mismatch + Zero Peripherals)',
    expectMin: 'BOT_OR_AI',
    run: async () => evaluateRisk({
      collectors: {
        automation: cleanAuto(),
        navigator: ok('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0', platform: 'Win32', uaPlatform: 'Windows', uaMobile: false, maxTouchPoints: 0 }),
        webgl: ok('webgl', { unmaskedRenderer: 'ANGLE (NVIDIA, Direct3D11 vs_5_0)', isSoftwareRenderer: false }),
        fonts: ok('fonts', { detected: ['Arial', 'Segoe UI', 'Calibri', 'Consolas'], detectedCount: 4, testedCount: 34, method: 'canvas' }),
        mediaDevices: ok('mediaDevices', { counts: { audioinput: 0, audiooutput: 0, videoinput: 0 }, total: 0, hasLabels: false, structureHash: '0' }),
        plugins: ok('plugins', { pdfViewerEnabled: false, pluginCount: 0, plugins: [], mimeTypeCount: 0, mimeTypes: [] })
      },
      behavior: baseBehavior()
    })
  },
  {
    name: 'Attack 10: Prototype-Hooked Stealth Injector + V8 Spoofing Safari UA',
    expectMin: 'BOT_OR_AI',
    run: async () => evaluateRisk({
      collectors: { automation: cleanAuto({ prototypeHooked: true, engineUaMismatch: true }) },
      behavior: baseBehavior()
    })
  },
  {
    name: 'Attack 11 (Server Cross-Layer): HTTP Linux Headers vs JS macOS + UID Drift + Missing WebGL Probe',
    expectMin: 'BOT_OR_AI',
    run: async () => {
      const uaTok = encodeToken('XXF', {
        v: 1, app: 'bench', sc: 'checkout', ts: Date.now(), nc: 'c'.repeat(32), uid: '1'.repeat(32),
        au: 'closed', am: 0, bs: 0, vl: 'HUMAN', br: [],
        env: { br: 'chrome', os: 'macos', mob: false, lang: 'en' },
        fp: {}, st: { automation: 'ok', webgl: 'error' }, bh: {}, sl: null
      }, KEY);
      const uidTok = encodeToken('UID', { v: 1, uid: '1'.repeat(32), fpCount: 7, persistedUid: '9'.repeat(32) }, KEY);
      const res = await verifyRiskHeaders({
        'xxf-ua': uaTok, 'xxf-uid': uidTok,
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'sec-ch-ua-platform': '"Linux"', 'sec-ch-ua-mobile': '?0'
      }, KEY, { requiredCollectors: ['automation', 'webgl'] });
      return res.verdict;
    }
  },
  {
    name: 'Attack 12 (Server Bitmask Reconcile): Client Strips auto.* Codes -> Server Restores from ua.am',
    expectMin: 'BOT_OR_AI',
    run: async () => {
      const uaTok = encodeToken('XXF', {
        v: 1, app: 'bench', sc: 'checkout', ts: Date.now(), nc: 'd'.repeat(32), uid: '1'.repeat(32),
        au: 'closed', am: (1 << 0) | (1 << 11), bs: 0, vl: 'HUMAN', br: [], fp: {}, st: { automation: 'ok' }, bh: {}, sl: null
      }, KEY);
      const res = await verifyRiskHeaders({ 'xxf-ua': uaTok }, KEY);
      return res.verdict;
    }
  }
];

let fpCount = 0;
let tpCount = 0;

console.log('\n=== XXF v1.2 Detection Benchmark (TPR / FPR Matrix + Real Event Replays) ===\n');
console.log('--- Benign Human Profiles (Expected: HUMAN) ---');
for (const p of benignProfiles) {
  const v = await p.run();
  const okPass = v.label === 'HUMAN';
  if (!okPass) fpCount += 1;
  console.log(`${okPass ? 'PASS' : 'FAIL'} | score=${String(v.botScore).padStart(3)} | ${v.label.padEnd(10)} | ${p.name}${v.codes.length ? ` [${v.codes.join(', ')}]` : ''}`);
}

console.log('\n--- Adversarial Bot / AI Agent Profiles ---');
for (const p of adversarialProfiles) {
  const v = await p.run();
  const okPass = rank[v.label] >= rank[p.expectMin];
  if (okPass) tpCount += 1;
  console.log(`${okPass ? 'PASS' : 'FAIL'} | score=${String(v.botScore).padStart(3)} | ${v.label.padEnd(10)} | ${p.name} [${v.codes.join(', ')}]`);
}

// Attack 13: Cross-scene replay blocked at server verifier
const browseUa = encodeToken('XXF', {
  v: 1, app: 'bench', sc: 'browse', ts: Date.now(), nc: '1'.repeat(32), uid: '2'.repeat(32),
  au: 'closed', am: 0, bs: 0, vl: 'HUMAN', br: [], fp: {}, st: {}, bh: {}, sl: null
}, KEY);
const crossSceneRes = await verifyRiskHeaders({ 'xxf-ua': browseUa }, KEY, { expectedAppKey: 'bench', expectedScene: 'checkout', maxAgeMs: 60_000 });
const crossBlocked = !crossSceneRes.valid;
if (crossBlocked) tpCount += 1;
console.log(`${crossBlocked ? 'PASS' : 'FAIL'} | blocked=${String(crossBlocked).padEnd(5)} | SERVER     | Attack 13: Cross-Scene Replay (browse -> checkout) [${crossSceneRes.error}]`);

// Attack 14: Oversized 24KB token CPU DoS blocked fail-closed before decode/HMAC
const dosDec = decodeToken('XXF1!' + 'A'.repeat(24_000), KEY);
const dosBlocked = !dosDec.valid && /maximum|size/i.test(dosDec.error || '');
if (dosBlocked) tpCount += 1;
console.log(`${dosBlocked ? 'PASS' : 'FAIL'} | blocked=${String(dosBlocked).padEnd(5)} | SERVER     | Attack 14: Oversized 24KB Token DoS [${dosDec.error}]`);

const totalAttacks = adversarialProfiles.length + 2;
const fpr = ((fpCount / benignProfiles.length) * 100).toFixed(1);
const tpr = ((tpCount / totalAttacks) * 100).toFixed(1);
console.log(`\nSummary: FPR = ${fpr}% (${fpCount}/${benignProfiles.length}) | TPR = ${tpr}% (${tpCount}/${totalAttacks})\n`);

if (fpCount > 0 || tpCount < totalAttacks) {
  process.exit(1);
}
