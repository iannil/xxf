import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const sdkPath = pathToFileURL(resolve(process.cwd(), 'dist/sdk/xxf.es.js')).href;
const {
  analyzeSliderTrajectory,
  encodeToken,
  evaluateRisk,
  verifyRiskHeaders
} = await import(sdkPath);

const ok = (id, value) => ({ id, status: 'ok', hash: '0123456789abcdef', value, durationMs: 1 });
const cleanAuto = (over = {}) => ok('automation', {
  riskMask: 0,
  flags: {
    webdriver: false, headlessUa: false, zeroOuterSize: false, automationGlobals: [],
    nativeToStringTampered: false, coarsePerformanceClock: false, cdpRuntimeDetected: false,
    webdriverOwnProperty: false, chromeRuntimeMissing: false, languagesEmpty: false, iframeMismatch: false,
    ...over
  }
});
const baseBehavior = (over = {}) => ({
  dwellMs: 4200, pointerMoves: 38, rawPointerMoves: 42, clicks: 3, keyPresses: 12, scrolls: 4,
  visibilityChanges: 0, totalEvents: 57, trustedRatio: 1, pointerEntropy: 2.35, keyIntervalStdMs: 48,
  teleportCount: 0, clickWithoutApproachCount: 0, centerClickCount: 0, centerClickRatio: 0,
  zeroMovementRatio: 0, avgClickHoldMs: 82, shortHoldClickCount: 0, avgHoverDwellMs: 190,
  keyHoldAvgMs: 74, keyHoldSamples: 12, keyIntervalCv: 0.34, pasteOrAutofillCount: 0, syntheticInputCount: 0,
  ...over
});

// Build realistic curved human slider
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

// ---------------------------------------------------------------------------
// 1. Benign Human Profiles (Target FPR = 0% SUSPICIOUS / 0% BOT_OR_AI)
// ---------------------------------------------------------------------------
const benignProfiles = [
  {
    name: 'Human: Desktop Mouse + Curved Slider',
    run: () => evaluateRisk({
      collectors: {
        automation: cleanAuto(),
        navigator: ok('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0', platform: 'MacIntel', uaPlatform: 'macOS', uaMobile: false, maxTouchPoints: 0 }),
        fonts: ok('fonts', { detected: ['Arial', 'PingFang SC', 'Helvetica Neue', 'Menlo'], detectedCount: 4, testedCount: 34, method: 'canvas' }),
        webgl: ok('webgl', { unmaskedRenderer: 'Apple M3 Pro', isSoftwareRenderer: false }),
        screen: ok('screen', { width: 1728, height: 1117, availWidth: 1728, availHeight: 1079, pointerCoarse: false, hoverCapable: true }),
        canvas: ok('canvas', { noisePoisoned: false }),
        audio: ok('audio', { noisePoisoned: false })
      },
      behavior: baseBehavior(),
      slider: humanSlider()
    })
  },
  {
    name: 'Human: Mobile Touch User (iOS/Android)',
    run: () => evaluateRisk({
      collectors: {
        automation: cleanAuto(),
        navigator: ok('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148', platform: 'iPhone', uaPlatform: 'iOS', uaMobile: true, maxTouchPoints: 5 }),
        screen: ok('screen', { width: 390, height: 844, availWidth: 390, availHeight: 844, pointerCoarse: true, hoverCapable: false }),
        webgl: ok('webgl', { unmaskedRenderer: 'Apple GPU', isSoftwareRenderer: false })
      },
      behavior: baseBehavior({ pointerMoves: 0, rawPointerMoves: 0, pointerEntropy: 0, avgClickHoldMs: 0 }),
      slider: humanSlider()
    })
  },
  {
    name: 'Human: Safari/Firefox 1ms Coarse Clock + 1 Unhovered Click',
    run: () => evaluateRisk({
      collectors: { automation: cleanAuto({ coarsePerformanceClock: true }) },
      behavior: baseBehavior({ clickWithoutApproachCount: 1 })
    })
  },
  {
    name: 'Human: Privacy Browser (Canvas Farbling Only)',
    run: () => evaluateRisk({
      collectors: {
        automation: cleanAuto(),
        canvas: ok('canvas', { noisePoisoned: true })
      },
      behavior: baseBehavior()
    })
  },
  {
    name: 'Human: Software WebGL / Low-End VM Alone',
    run: () => evaluateRisk({
      collectors: {
        automation: cleanAuto(),
        webgl: ok('webgl', { unmaskedRenderer: 'llvmpipe', isSoftwareRenderer: true })
      },
      behavior: baseBehavior()
    })
  },
  {
    name: 'Human: MacBook Safari Trackpad Tap-to-Click (1ms Clock + Short Taps)',
    run: () => evaluateRisk({
      collectors: { automation: cleanAuto({ coarsePerformanceClock: true }) },
      behavior: baseBehavior({ clicks: 4, shortHoldClickCount: 4, avgClickHoldMs: 4 })
    })
  },
  {
    name: 'Human: Keyboard Accessibility + Password-Manager Autofill',
    run: () => evaluateRisk({
      collectors: { automation: cleanAuto() },
      behavior: baseBehavior({ pointerMoves: 0, rawPointerMoves: 0, clicks: 4, pasteOrAutofillCount: 2, syntheticInputCount: 0 })
    })
  }
];

// ---------------------------------------------------------------------------
// 2. Adversarial Bot / AI Agent Profiles (Target TPR = 100%)
// ---------------------------------------------------------------------------
const adversarialProfiles = [
  {
    name: 'Attack 1: Raw Playwright / Headless Chrome',
    expectMin: 'BOT_OR_AI',
    run: () => evaluateRisk({
      collectors: { automation: cleanAuto({ webdriver: true, headlessUa: true }) },
      behavior: baseBehavior()
    })
  },
  {
    name: 'Attack 2: Stealth Docker Container (Spoofed macOS + SwiftShader + Linux Fonts)',
    expectMin: 'BOT_OR_AI',
    run: () => evaluateRisk({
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
    run: () => evaluateRisk({
      collectors: { automation: cleanAuto({ cdpRuntimeDetected: true }) },
      behavior: baseBehavior({ rawPointerMoves: 15, zeroMovementRatio: 1, clicks: 3, centerClickCount: 3, centerClickRatio: 1 })
    })
  },
  {
    name: 'Attack 4: OS Computer-Use Agent (Real MoveXY, <=5ms Holds + Center Clicks + Linear Path)',
    expectMin: 'BOT_OR_AI',
    run: () => evaluateRisk({
      collectors: { automation: cleanAuto() },
      behavior: baseBehavior({ pointerMoves: 25, pointerEntropy: 0.2, clicks: 3, centerClickCount: 3, centerClickRatio: 1, shortHoldClickCount: 3, avgClickHoldMs: 5 })
    })
  },
  {
    name: 'Attack 5: Form-Filling AI Agent (CDP insertText + Zero Key Hold + Uniform Typing)',
    expectMin: 'BOT_OR_AI',
    run: () => evaluateRisk({
      collectors: { automation: cleanAuto() },
      behavior: baseBehavior({ syntheticInputCount: 3, keyPresses: 12, keyHoldSamples: 12, keyHoldAvgMs: 2, keyIntervalCv: 0.02 })
    })
  },
  {
    name: 'Attack 6: Evasion Slider Bot A (Linear-X + Alternating White-Noise Y)',
    expectMin: 'SUSPICIOUS',
    run: () => {
      const pts = [{ x: 10, y: 40, t: 1000 }];
      for (let i = 1; i <= 20; i++) pts.push({ x: 10 + i * 11, y: 40 + (i % 2 === 0 ? 2 : -2), t: 1000 + i * 25 + (i % 3) });
      return evaluateRisk({
        collectors: { automation: cleanAuto() },
        behavior: baseBehavior(),
        slider: analyzeSliderTrajectory(pts, 220)
      });
    }
  },
  {
    name: 'Attack 7: Evasion Slider Bot B (Curved Ease + Uniform dt + Zero MoveXY + No Approach)',
    expectMin: 'BOT_OR_AI',
    run: () => {
      const pts = [{ x: 10, y: 40, t: 1000 }];
      for (let i = 1; i <= 20; i++) {
        const p = i / 20;
        const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        pts.push({ x: 10 + eased * 220, y: 40 + Math.sin(p * Math.PI * 2) * 3, t: 1000 + i * 25, mx: 0, my: 0 });
      }
      pts.push({ x: 230, y: 40, t: 1525 });
      return evaluateRisk({
        collectors: { automation: cleanAuto() },
        behavior: baseBehavior(),
        slider: analyzeSliderTrajectory(pts, 220, 8, { approachedBeforeDrag: false })
      });
    }
  }
];

const KEY = 'bench-secret-key';
const rank = { HUMAN: 0, SUSPICIOUS: 1, BOT_OR_AI: 2 };
let fpCount = 0;
let tpCount = 0;

console.log('\n=== XXF Detection Benchmark (TPR / FPR Matrix) ===\n');
console.log('--- Benign Human Profiles (Expected: HUMAN) ---');
for (const p of benignProfiles) {
  const v = p.run();
  const okPass = v.label === 'HUMAN';
  if (!okPass) fpCount += 1;
  console.log(`${okPass ? 'PASS' : 'FAIL'} | score=${String(v.botScore).padStart(3)} | ${v.label.padEnd(10)} | ${p.name}${v.codes.length ? ` [${v.codes.join(', ')}]` : ''}`);
}

console.log('\n--- Adversarial Bot / AI Agent Profiles ---');
for (const p of adversarialProfiles) {
  const v = p.run();
  const okPass = rank[v.label] >= rank[p.expectMin];
  if (okPass) tpCount += 1;
  console.log(`${okPass ? 'PASS' : 'FAIL'} | score=${String(v.botScore).padStart(3)} | ${v.label.padEnd(10)} | ${p.name} [${v.codes.join(', ')}]`);
}

// Attack 8: Server-side cross-scene replay & tampered slider trail defense
const now = Date.now();
const browseUa = encodeToken('XXF', {
  v: 1, app: 'bench', sc: 'browse', ts: now, nc: '1'.repeat(32), uid: '2'.repeat(32),
  au: 'closed', am: 0, bs: 0, vl: 'HUMAN', br: [], fp: {}, st: {}, bh: {}, sl: null
}, KEY);
const crossSceneRes = await verifyRiskHeaders({ 'xxf-ua': browseUa }, KEY, { expectedAppKey: 'bench', expectedScene: 'checkout', maxAgeMs: 60_000 });
const serverBlocked = !crossSceneRes.valid;
if (serverBlocked) tpCount += 1;
console.log(`${serverBlocked ? 'PASS' : 'FAIL'} | blocked=${String(serverBlocked).padEnd(5)} | SERVER     | Attack 8: Cross-Scene Replay (browse -> checkout) [${crossSceneRes.error}]`);

const totalAttacks = adversarialProfiles.length + 1;
const fpr = ((fpCount / benignProfiles.length) * 100).toFixed(1);
const tpr = ((tpCount / totalAttacks) * 100).toFixed(1);
console.log(`\nSummary: FPR = ${fpr}% (${fpCount}/${benignProfiles.length}) | TPR = ${tpr}% (${tpCount}/${totalAttacks})\n`);

if (fpCount > 0 || tpCount < totalAttacks) {
  process.exit(1);
}
