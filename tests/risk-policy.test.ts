import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analyzeSliderTrajectory,
  createRiskSDK,
  decodeToken,
  evaluateRisk,
  evaluateRiskFromCodes,
  reconstructSliderFromCompactTrail,
  uninstallGlobalFacade,
  type CollectorId,
  type CollectorResult,
  type RiskPolicy
} from '../src/sdk';
import { createBehaviorTracker } from '../src/sdk/behavior/tracker';
import { createRealtimeAudioCollector } from '../src/sdk/collectors/audio';
import { collectAutomation } from '../src/sdk/collectors/automation';
import { collectCanvas } from '../src/sdk/collectors/canvas';
import { collectFonts } from '../src/sdk/collectors/fonts';
import { collectNavigator } from '../src/sdk/collectors/navigator';
import { collectScreen } from '../src/sdk/collectors/screen';
import { collectWebGL } from '../src/sdk/collectors/webgl';
import { runCollector } from '../src/sdk/core/collector';

const origUserAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
const origWebdriver = Object.getOwnPropertyDescriptor(navigator, 'webdriver');
const origLanguages = Object.getOwnPropertyDescriptor(navigator, 'languages');
const origDnt = Object.getOwnPropertyDescriptor(navigator, 'doNotTrack');
const origScreenWidth = Object.getOwnPropertyDescriptor(screen, 'width');
const origScreenHeight = Object.getOwnPropertyDescriptor(screen, 'height');
const origAvailWidth = Object.getOwnPropertyDescriptor(screen, 'availWidth');
const origAvailHeight = Object.getOwnPropertyDescriptor(screen, 'availHeight');
const origOrientation = Object.getOwnPropertyDescriptor(screen, 'orientation');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  uninstallGlobalFacade();
  localStorage.clear();
  document.body.innerHTML = '';
  // @ts-expect-error clean mock
  delete window.OfflineAudioContext;
  // @ts-expect-error clean mock
  delete window.chrome;
  if (origUserAgent) Object.defineProperty(navigator, 'userAgent', origUserAgent);
  if (origWebdriver) Object.defineProperty(navigator, 'webdriver', origWebdriver);
  else delete (navigator as unknown as Record<string, unknown>).webdriver;
  if (origLanguages) Object.defineProperty(navigator, 'languages', origLanguages);
  if (origDnt) Object.defineProperty(navigator, 'doNotTrack', origDnt);
  if (origScreenWidth) Object.defineProperty(screen, 'width', origScreenWidth);
  if (origScreenHeight) Object.defineProperty(screen, 'height', origScreenHeight);
  if (origAvailWidth) Object.defineProperty(screen, 'availWidth', origAvailWidth);
  if (origAvailHeight) Object.defineProperty(screen, 'availHeight', origAvailHeight);
  if (origOrientation) Object.defineProperty(screen, 'orientation', origOrientation);
});

const okCol = <T>(id: CollectorId, value: T): CollectorResult<T> => ({
  id, status: 'ok', hash: '0123456789abcdef', value, durationMs: 1
});

describe('Cross-collector consistency & isomorphic RiskPolicy engine', () => {
  it('flags stealth containerized browser via cross-collector contradictions (SwiftShader + OS/font mismatch + mobile/touch mismatch + screen bounds + farbling)', () => {
    // 1. Software WebGL alone stays HUMAN (<25) to preserve low-end/VM human headroom
    const swOnly = evaluateRisk({
      collectors: {
        webgl: okCol('webgl', {
          vendor: 'Google', renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))',
          unmaskedVendor: 'Google Inc.', unmaskedRenderer: 'Google SwiftShader', isSoftwareRenderer: true
        })
      }
    });
    expect(swOnly.codes).toContain('xcol.software_webgl');
    expect(swOnly.botScore).toBe(20);
    expect(swOnly.label).toBe('HUMAN');

    // 2. Canvas/Audio farbling alone stays HUMAN (<25) so privacy browsers are not falsely blocked
    const noiseOnly = evaluateRisk({
      collectors: {
        canvas: okCol('canvas', { winding: true, dataUrlHash: 'a', dataUrlLength: 10, dataUrl: '', noisePoisoned: true })
      }
    });
    expect(noiseOnly.codes).toContain('xcol.fp_noise_poisoned');
    expect(noiseOnly.botScore).toBe(18);
    expect(noiseOnly.label).toBe('HUMAN');

    // 3. Stealth Docker container claiming macOS Chrome with Linux fonts + SwiftShader -> BOT_OR_AI
    const stealthContainer = evaluateRisk({
      collectors: {
        navigator: okCol('navigator', {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          platform: 'MacIntel', vendor: 'Google Inc.', language: 'en-US', languages: ['en-US'],
          hardwareConcurrency: 4, deviceMemory: 8, maxTouchPoints: 0, cookieEnabled: true, doNotTrack: null,
          timezone: 'UTC', timezoneOffset: 0, uaBrands: [], uaPlatform: 'macOS', uaMobile: false
        }),
        fonts: okCol('fonts', {
          detected: ['Arial', 'DejaVu Sans', 'Liberation Mono', 'Ubuntu'],
          detectedCount: 4, testedCount: 34, method: 'canvas'
        }),
        webgl: okCol('webgl', {
          vendor: 'Google', renderer: 'SwiftShader', unmaskedVendor: 'Google', unmaskedRenderer: 'Google SwiftShader', isSoftwareRenderer: true
        }),
        automation: okCol('automation', {
          riskMask: 1 << 7,
          flags: {
            webdriver: false, headlessUa: false, zeroOuterSize: false, automationGlobals: [],
            nativeToStringTampered: false, coarsePerformanceClock: false, cdpRuntimeDetected: false,
            webdriverOwnProperty: true, chromeRuntimeMissing: false, languagesEmpty: false, iframeMismatch: false
          }
        })
      }
    });
    expect(stealthContainer.codes).toEqual(
      expect.arrayContaining(['auto.webdriver_own_prop', 'xcol.software_webgl', 'xcol.os_font_mismatch'])
    );
    expect(stealthContainer.label).toBe('BOT_OR_AI');
    expect(stealthContainer.botScore).toBeGreaterThanOrEqual(70);

    // 4. Mobile UA on non-touch desktop + impossible screen bounds
    const mobileSpoof = evaluateRisk({
      collectors: {
        navigator: okCol('navigator', {
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148',
          platform: 'iPhone', vendor: 'Apple', language: 'en-US', languages: ['en-US'],
          hardwareConcurrency: 8, deviceMemory: null, maxTouchPoints: 0, cookieEnabled: true, doNotTrack: null,
          timezone: 'UTC', timezoneOffset: 0, uaBrands: [], uaPlatform: 'iOS', uaMobile: true
        }),
        screen: okCol('screen', {
          width: 390, height: 844, availWidth: 500, availHeight: 844,
          colorDepth: 24, pixelDepth: 24, devicePixelRatio: 3, orientation: 'portrait-primary',
          prefersDark: false, pointerCoarse: false, hoverCapable: true
        })
      }
    });
    expect(mobileSpoof.codes).toEqual(expect.arrayContaining(['xcol.mobile_touch_mismatch', 'xcol.screen_bounds']));
    expect(mobileSpoof.label).toBe('SUSPICIOUS');
  });

  it('supports custom RiskPolicy thresholds, custom weights, and disabledCodes', () => {
    const strictPolicy: RiskPolicy = {
      suspiciousThreshold: 15,
      botThreshold: 35,
      weights: { 'xcol.software_webgl': 40 },
      disabledCodes: ['auto.coarse_clock']
    };
    const res = evaluateRisk({
      collectors: {
        webgl: okCol('webgl', { isSoftwareRenderer: true, unmaskedRenderer: 'llvmpipe' }),
        automation: okCol('automation', {
          riskMask: 1 << 5,
          flags: {
            webdriver: false, headlessUa: false, zeroOuterSize: false, automationGlobals: [],
            nativeToStringTampered: false, coarsePerformanceClock: true, cdpRuntimeDetected: false,
            webdriverOwnProperty: false, chromeRuntimeMissing: false, languagesEmpty: false, iframeMismatch: false
          }
        })
      }
    }, strictPolicy);
    expect(res.codes).toEqual(['xcol.software_webgl']);
    expect(res.botScore).toBe(40);
    expect(res.label).toBe('BOT_OR_AI');

    const reScored = evaluateRiskFromCodes(['xcol.software_webgl', 'auto.coarse_clock'], strictPolicy);
    expect(reScored.botScore).toBe(40);
    expect(reScored.label).toBe('BOT_OR_AI');
  });

  it('detects stealth webdriver own-property spoof, missing window.chrome, empty languages, and opt-in iframe mismatch', () => {
    Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => false });
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
    });
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [] });

    const out = collectAutomation(false, false);
    expect(out.status).toBe('ok');
    expect(out.value?.flags.webdriver).toBe(false);
    expect(out.value?.flags.webdriverOwnProperty).toBe(true);
    expect(out.value?.flags.chromeRuntimeMissing).toBe(true);
    expect(out.value?.flags.languagesEmpty).toBe(true);
    expect((out.value?.riskMask ?? 0) & ((1 << 7) | (1 << 8) | (1 << 9))).toBe((1 << 7) | (1 << 8) | (1 << 9));

    // Opt-in iframe mismatch check (mock iframe returning different navigator.platform)
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = origCreate(tag);
      if (tag === 'iframe') {
        Object.defineProperty(el, 'contentWindow', {
          value: { navigator: { webdriver: true, userAgent: navigator.userAgent, platform: 'Linux x86_64' } }
        });
      }
      return el;
    }) as typeof document.createElement);
    const withIframe = collectAutomation(false, true);
    expect(withIframe.value?.flags.iframeMismatch).toBe(true);
    expect((withIframe.value?.riskMask ?? 0) & (1 << 10)).toBe(1 << 10);
  });
});

describe('UID stability kernels, farbling detection & DynamicsCompressorNode', () => {
  it('keeps screen hash stable across dark-mode switch, portrait/landscape rotation, and Dock availHeight resize', async () => {
    let isDark = false;
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
      matches: q.includes('dark') ? isDark : q.includes('hover'),
      media: q, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false
    }) as MediaQueryList);

    const setScreen = (w: number, h: number, aw: number, ah: number, orient: string) => {
      Object.defineProperty(screen, 'width', { configurable: true, value: w });
      Object.defineProperty(screen, 'height', { configurable: true, value: h });
      Object.defineProperty(screen, 'availWidth', { configurable: true, value: aw });
      Object.defineProperty(screen, 'availHeight', { configurable: true, value: ah });
      Object.defineProperty(screen, 'orientation', { configurable: true, value: { type: orient } });
    };

    setScreen(390, 844, 390, 812, 'portrait-primary');
    const r1 = await runCollector('screen', collectScreen);

    // Flip to dark mode + rotate to landscape + change available dock area
    isDark = true;
    setScreen(844, 390, 800, 390, 'landscape-primary');
    const r2 = await runCollector('screen', collectScreen);

    expect(r1.status).toBe('ok');
    expect(r2.status).toBe('ok');
    expect(r1.hash).toBe(r2.hash);
    expect(r1.value?.prefersDark).toBe(false);
    expect(r2.value?.prefersDark).toBe(true);
  });

  it('keeps navigator hash stable across minor browser patch updates and doNotTrack changes', async () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.6778.85 Safari/537.36'
    });
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, get: () => null });
    const n1 = await runCollector('navigator', collectNavigator);

    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.6778.204 Safari/537.36'
    });
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, get: () => '1' });
    const n2 = await runCollector('navigator', collectNavigator);

    expect(n1.hash).toBe(n2.hash);
  });

  it('detects randomized canvas noise poisoning and stabilizes canvas UID hash', async () => {
    const mockCtx = {
      textBaseline: '', font: '', fillStyle: '', strokeStyle: '', globalCompositeOperation: '',
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
      stroke: vi.fn(), bezierCurveTo: vi.fn(), moveTo: vi.fn(), fillText: vi.fn(), rect: vi.fn(),
      isPointInPath: () => false
    };
    let readCount = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => `data:image/png;base64,NOISE_${++readCount}`);

    const c1 = await runCollector('canvas', collectCanvas);
    const c2 = await runCollector('canvas', collectCanvas);
    expect(c1.status).toBe('ok');
    expect(c1.value?.noisePoisoned).toBe(true);
    expect(c2.value?.noisePoisoned).toBe(true);
    // Stabilized hash despite randomized toDataURL output
    expect(c1.hash).toBe(c2.hash);
  });

  it('wires DynamicsCompressorNode on OfflineAudioContext and detects per-render audio farbling', async () => {
    let compressorWired = false;
    let renderCall = 0;

    class FarblingOfflineAudioContext {
      sampleRate = 44100;
      destination = { maxChannelCount: 1 };
      createOscillator() {
        return { type: 'sawtooth', frequency: { setValueAtTime: vi.fn(), value: 10000 }, connect: vi.fn(), start: vi.fn() };
      }
      createDynamicsCompressor() {
        compressorWired = true;
        const p = () => ({ setValueAtTime: vi.fn(), value: 0 });
        return { threshold: p(), knee: p(), ratio: p(), attack: p(), release: p(), connect: vi.fn() };
      }
      async startRendering() {
        renderCall += 1;
        return { getChannelData: () => new Float32Array(4096).fill(renderCall === 1 ? 0.25 : 0.26) };
      }
    }
    Object.defineProperty(window, 'OfflineAudioContext', { configurable: true, writable: true, value: FarblingOfflineAudioContext });

    const ctrl = createRealtimeAudioCollector({ keepStreamAlive: false });
    const res = await ctrl.start();
    expect(compressorWired).toBe(true);
    expect(res.status).toBe('ok');
    expect(res.value?.compressorUsed).toBe(true);
    expect(res.value?.noisePoisoned).toBe(true);
  });

  it('uses zero-DOM Canvas measureText for fonts when 2D context supports measureText', async () => {
    const spyAppend = vi.spyOn(document.body, 'appendChild');
    const mockCtx = {
      font: '',
      measureText: (txt: string) => ({
        width: mockCtx.font.includes('Arial') ? txt.length * 14.5 : txt.length * 10,
        actualBoundingBoxAscent: 50,
        actualBoundingBoxDescent: 12
      })
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D);

    const res = await runCollector('fonts', collectFonts);
    expect(res.status).toBe('ok');
    expect(res.value?.method).toBe('canvas');
    expect(res.value?.detected).toContain('Arial');
    expect(spyAppend).not.toHaveBeenCalled();
  });

  it('flags software WebGL renderers cleanly in collectWebGL', async () => {
    const mockGl = {
      VENDOR: 1, RENDERER: 2, VERSION: 3, SHADING_LANGUAGE_VERSION: 4,
      MAX_TEXTURE_SIZE: 5, MAX_VERTEX_ATTRIBS: 6, MAX_VIEWPORT_DIMS: 7,
      FRAGMENT_SHADER: 8, VERTEX_SHADER: 9, HIGH_FLOAT: 10, ARRAY_BUFFER: 11,
      STATIC_DRAW: 12, FLOAT: 13, COLOR_BUFFER_BIT: 14, TRIANGLES: 15, RGBA: 16, UNSIGNED_BYTE: 17,
      getExtension: (n: string) => (n === 'WEBGL_debug_renderer_info' ? { UNMASKED_VENDOR_WEBGL: 100, UNMASKED_RENDERER_WEBGL: 101 } : null),
      getParameter: (p: number) => (p === 101 ? 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))' : 'v'),
      getSupportedExtensions: () => [], getShaderPrecisionFormat: () => null,
      createShader: () => ({}), createProgram: () => ({}), shaderSource: () => {}, compileShader: () => {},
      attachShader: () => {}, linkProgram: () => {}, useProgram: () => {}, createBuffer: () => ({}),
      bindBuffer: () => {}, bufferData: () => {}, getAttribLocation: () => 0, enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {}, clearColor: () => {}, clear: () => {}, drawArrays: () => {},
      readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, buf: Uint8Array) => buf.fill(7),
      deleteShader: () => {}, deleteProgram: () => {}, deleteBuffer: () => {}
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockGl as unknown as WebGLRenderingContext);
    const res = await runCollector('webgl', collectWebGL);
    expect(res.status).toBe('ok');
    expect(res.value?.isSoftwareRenderer).toBe(true);
  });
});

describe('Upgraded behavior, keyboard/autofill, dual-monitor & slider kinematics', () => {
  it('detects OS Computer-Use sub-15ms click holds, robotic typing, zero key holds, synthetic insertText while exempting paste/autofill and blur', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const tracker = createBehaviorTracker();
    tracker.start();

    // Dual-monitor blur resets lastRaw so re-entering elsewhere does NOT count as teleport
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 20, clientY: 20 }));
    vi.advanceTimersByTime(30);
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(20);
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 800, clientY: 600 }));
    expect(tracker.getSummary().teleportCount).toBe(0);

    // Sub-15ms desktop mouse clicks (programmatic OS Computer-Use)
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(100);
      const pd = new MouseEvent('pointerdown', { clientX: 100 + i * 2, clientY: 100 });
      Object.defineProperty(pd, 'pointerType', { value: 'mouse' });
      window.dispatchEvent(pd);
      vi.advanceTimersByTime(4);
      const pu = new MouseEvent('pointerup', { clientX: 100 + i * 2, clientY: 100 });
      Object.defineProperty(pu, 'pointerType', { value: 'mouse' });
      window.dispatchEvent(pu);
      window.dispatchEvent(new MouseEvent('click', { clientX: 100 + i * 2, clientY: 100, detail: 1 }));
    }

    // Paste & autofill MUST NOT increment syntheticInputCount
    const pasteEv = new Event('input', { bubbles: true });
    Object.defineProperty(pasteEv, 'inputType', { value: 'insertFromPaste' });
    window.dispatchEvent(pasteEv);
    const autofillEv = new Event('input', { bubbles: true });
    Object.defineProperty(autofillEv, 'inputType', { value: 'insertReplacementText' });
    window.dispatchEvent(autofillEv);
    expect(tracker.getSummary().pasteOrAutofillCount).toBe(2);
    expect(tracker.getSummary().syntheticInputCount).toBe(0);

    // CDP insertText without prior keydown MUST increment syntheticInputCount
    for (let i = 0; i < 2; i++) {
      const ins = new Event('input', { bubbles: true });
      Object.defineProperty(ins, 'inputType', { value: 'insertText' });
      window.dispatchEvent(ins);
    }

    // Uniform-cadence typing with 2ms key holds (CDP dispatchKeyEvent)
    for (let i = 0; i < 9; i++) {
      vi.advanceTimersByTime(80);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: `KeyA${i}` }));
      vi.advanceTimersByTime(2);
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', code: `KeyA${i}` }));
    }

    const s = tracker.getSummary();
    expect(s.shortHoldClickCount).toBe(3);
    expect(s.avgClickHoldMs).toBeLessThan(15);
    expect(s.syntheticInputCount).toBe(2);
    expect(s.keyHoldSamples).toBe(9);
    expect(s.keyHoldAvgMs).toBeLessThan(8);
    expect(s.keyIntervalCv).toBeLessThan(0.08);
    // INV-21 conservation check
    expect(s.totalEvents).toBe(s.pointerMoves + s.clicks + s.keyPresses + s.scrolls + s.visibilityChanges);

    const verdict = evaluateRisk({ behavior: s });
    expect(verdict.codes).toEqual(
      expect.arrayContaining(['bh.short_click_hold', 'bh.synthetic_input', 'bh.zero_key_hold', 'bh.uniform_key_cadence'])
    );
    expect(verdict.label).toBe('BOT_OR_AI');

    // MacBook Safari trackpad Tap-to-Click (1ms coarse clock + rapid <=5ms taps, normal pointer approach) MUST stay HUMAN (<25)
    const macSafariTap = evaluateRisk({
      collectors: {
        automation: okCol('automation', {
          riskMask: 1 << 5,
          flags: {
            webdriver: false, headlessUa: false, zeroOuterSize: false, automationGlobals: [],
            nativeToStringTampered: false, coarsePerformanceClock: true, cdpRuntimeDetected: false,
            webdriverOwnProperty: false, chromeRuntimeMissing: false, languagesEmpty: false, iframeMismatch: false
          }
        })
      },
      behavior: { clicks: 4, shortHoldClickCount: 4, totalEvents: 20, trustedRatio: 1 }
    });
    expect(macSafariTap.botScore).toBe(21);
    expect(macSafariTap.label).toBe('HUMAN');
    tracker.stop();
  });

  it('catches constant-velocity linear-X + alternating synthetic Y white-noise slider evasion and reconstructs compactTrail accurately', () => {
    const pts = [{ x: 10, y: 40, t: 1000 }];
    for (let i = 1; i <= 20; i++) {
      // Linear X speed (11px per 25ms) with alternating white-noise Y jitter (+/- 2px every frame)
      pts.push({ x: 10 + i * 11, y: 40 + (i % 2 === 0 ? 2 : -2), t: 1000 + i * 25 + (i % 3 === 0 ? 1 : 0) });
    }
    const report = analyzeSliderTrajectory(pts, 220);
    expect(report.xSpeedCv).toBeLessThan(0.05);
    expect(report.ySignFlipRatio).toBeGreaterThanOrEqual(0.65);
    expect(report.anomalies).toContain('synthetic-y-noise');
    expect(report.humanScore).toBeLessThan(45);

    const reconstructed = reconstructSliderFromCompactTrail(report.compactTrail, 220);
    expect(Math.abs(reconstructed.distanceX - report.distanceX)).toBeLessThanOrEqual(1);
    expect(reconstructed.humanScore).toBeLessThan(45);
  });

  it('supports SPA resetBehavior(), clearSliderReport(), sliderFreshnessMs, getCompactHeaders(), and attachHeaders()', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));

    const sdk = createRiskSDK({
      appKey: 'spa-app',
      profile: 'production',
      secretKey: 'spa-prod-secret-key',
      keyId: 'k2026',
      sliderFreshnessMs: 5_000,
      autoMountFacade: false,
      persistUid: false,
      asyncTimeoutMs: 50
    });
    sdk.init();

    // Complete a slider drag
    const session = sdk.createSliderSession(200);
    session.start(0, 20, 1000);
    session.end(200, 20, 1010); // instant teleport
    expect(sdk.getLastSliderReport()).not.toBeNull();

    // Compact headers omit xxf-token duplicate and use compact reason codes in production
    const compact = sdk.getCompactHeaders('checkout', { challenge: 'ch-123', bind: '/api/pay' });
    expect('xxf-token' in compact).toBe(false);
    const decUa = decodeToken<{ br: string[]; kid?: string; ch?: string; bd?: string }>(compact['xxf-ua'], 'spa-prod-secret-key');
    expect(decUa.valid).toBe(true);
    expect(decUa.keyId).toBe('k2026');
    expect(decUa.payload?.ch).toBe('ch-123');
    expect(decUa.payload?.bd).toBe('/api/pay');
    expect(decUa.payload?.br).toContain('sl.synthetic_trail');

    // attachHeaders merges risk headers onto fetch RequestInit
    const reqInit = sdk.attachHeaders({ method: 'POST', headers: { 'X-Custom': '1' } }, 'checkout');
    const hdrs = reqInit.headers as Headers;
    expect(hdrs.get('x-custom')).toBe('1');
    expect(hdrs.get('xxf-ua')?.startsWith('XXF1!')).toBe(true);
    expect(hdrs.get('xxf-bh')?.startsWith('BH1!')).toBe(true);
    expect(hdrs.get('xxf-uid')?.startsWith('UID1.')).toBe(true);

    // Stale slider expires after sliderFreshnessMs
    vi.advanceTimersByTime(6_000);
    expect(sdk.getLastSliderReport()).toBeNull();
    expect(sdk.getSnapshot().lastSlider).toBeNull();

    // resetBehavior clears accumulated clicks & slider cleanly
    window.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 50, detail: 1 }));
    expect(sdk.getSnapshot().behavior.clicks).toBe(1);
    sdk.resetBehavior();
    expect(sdk.getSnapshot().behavior.clicks).toBe(0);

    await sdk.destroy();
  });
});

describe('v1.2 Stealth prototype integrity, expanded cross-collector checks & production slimming', () => {
  it('detects Navigator.prototype getter hooks (bit 11) and V8-vs-Safari engine/UA mismatch (bit 12)', () => {
    const protoDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'webdriver');
    try {
      // Stealth prototype-level hook (leaves navigator own-property clean)
      Object.defineProperty(Navigator.prototype, 'webdriver', {
        configurable: true,
        get: () => false
      });
      Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
      });

      const out = collectAutomation(false, false);
      expect(out.status).toBe('ok');
      expect(out.value?.flags.webdriverOwnProperty).toBe(false);
      expect(out.value?.flags.prototypeHooked).toBe(true);
      expect(out.value?.flags.engineUaMismatch).toBe(true);
      expect((out.value?.riskMask ?? 0) & ((1 << 11) | (1 << 12))).toBe((1 << 11) | (1 << 12));

      const v = evaluateRisk({ collectors: { automation: okCol('automation', out.value) } });
      expect(v.codes).toEqual(expect.arrayContaining(['auto.proto_hook', 'auto.engine_ua_mismatch']));
      expect(v.label).toBe('BOT_OR_AI');
    } finally {
      if (protoDesc) Object.defineProperty(Navigator.prototype, 'webdriver', protoDesc);
      else delete (Navigator.prototype as unknown as Record<string, unknown>).webdriver;
    }
  });

  it('catches GPU/OS mismatch, UA/Client-Hints mismatch, bidirectional Win<->Mac font mismatch, headless peripherals, and new behavior rules', () => {
    // 1. Windows server spoofing macOS (Direct3D11 GPU + Win fonts + Linux/Win platform mismatch)
    const winSpoofingMac = evaluateRisk({
      collectors: {
        navigator: okCol('navigator', {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          platform: 'Win32', vendor: 'Google Inc.', language: 'en-US', languages: ['en-US'],
          hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0, cookieEnabled: true, doNotTrack: null,
          timezone: 'UTC', timezoneOffset: 0, uaBrands: [], uaPlatform: 'Windows', uaMobile: false
        }),
        webgl: okCol('webgl', {
          vendor: 'Google', renderer: 'ANGLE (NVIDIA, Direct3D11 vs_5_0)',
          unmaskedVendor: 'Google Inc. (NVIDIA)', unmaskedRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0)',
          isSoftwareRenderer: false, noisePoisoned: false
        }),
        fonts: okCol('fonts', {
          detected: ['Arial', 'Segoe UI', 'Calibri', 'Consolas'],
          detectedCount: 4, testedCount: 34, method: 'canvas'
        }),
        mediaDevices: okCol('mediaDevices', {
          counts: { audioinput: 0, audiooutput: 0, videoinput: 0 }, total: 0, hasLabels: false, structureHash: '0'
        }),
        plugins: okCol('plugins', {
          pdfViewerEnabled: false, pluginCount: 0, plugins: [], mimeTypeCount: 0, mimeTypes: []
        })
      },
      behavior: { hoverDwellSamples: 4, avgHoverDwellMs: 3, programmaticScrollCount: 6 }
    });
    expect(winSpoofingMac.codes).toEqual(
      expect.arrayContaining([
        'xcol.gpu_os_mismatch',
        'xcol.ua_ch_mismatch',
        'xcol.os_font_mismatch',
        'xcol.headless_peripherals',
        'bh.zero_hover_dwell',
        'bh.programmatic_scroll'
      ])
    );
    expect(winSpoofingMac.label).toBe('BOT_OR_AI');

    // 2. macOS spoofing Windows (Apple GPU + Mac fonts)
    const macSpoofingWin = evaluateRisk({
      collectors: {
        navigator: okCol('navigator', {
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          platform: 'Win32', vendor: 'Google Inc.', language: 'en-US', languages: ['en-US'],
          hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0, cookieEnabled: true, doNotTrack: null,
          timezone: 'UTC', timezoneOffset: 0, uaBrands: [], uaPlatform: 'Windows', uaMobile: false
        }),
        webgl: okCol('webgl', {
          vendor: 'Apple', renderer: 'Apple M3 Pro', unmaskedVendor: 'Apple', unmaskedRenderer: 'Apple M3 Pro',
          isSoftwareRenderer: false, noisePoisoned: false
        }),
        fonts: okCol('fonts', {
          detected: ['Arial', 'PingFang SC', 'Helvetica Neue', 'Menlo'],
          detectedCount: 4, testedCount: 34, method: 'canvas'
        })
      }
    });
    expect(macSpoofingWin.codes).toEqual(expect.arrayContaining(['xcol.gpu_os_mismatch', 'xcol.os_font_mismatch']));
  });

  it('detects WebGL readPixels noise poisoning, stabilizes WebGL UID hash, and keeps screen hash invariant to browser DPR zoom', async () => {
    let readCall = 0;
    const mockGl = {
      VENDOR: 1, RENDERER: 2, VERSION: 3, SHADING_LANGUAGE_VERSION: 4,
      MAX_TEXTURE_SIZE: 5, MAX_VERTEX_ATTRIBS: 6, MAX_VIEWPORT_DIMS: 7,
      FRAGMENT_SHADER: 8, VERTEX_SHADER: 9, HIGH_FLOAT: 10, ARRAY_BUFFER: 11,
      STATIC_DRAW: 12, FLOAT: 13, COLOR_BUFFER_BIT: 14, TRIANGLES: 15, RGBA: 16, UNSIGNED_BYTE: 17,
      getExtension: () => null, getParameter: () => 'Apple M3', getSupportedExtensions: () => ['EXT_a'],
      getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
      createShader: () => ({}), createProgram: () => ({}), shaderSource: () => {}, compileShader: () => {},
      attachShader: () => {}, linkProgram: () => {}, useProgram: () => {}, createBuffer: () => ({}),
      bindBuffer: () => {}, bufferData: () => {}, getAttribLocation: () => 0, enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {}, clearColor: () => {}, clear: () => {}, drawArrays: () => {},
      readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, buf: Uint8Array) => {
        buf.fill(++readCall);
      },
      deleteShader: () => {}, deleteProgram: () => {}, deleteBuffer: () => {}
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockGl as unknown as WebGLRenderingContext);

    const w1 = await runCollector('webgl', collectWebGL);
    const w2 = await runCollector('webgl', collectWebGL);
    expect(w1.status).toBe('ok');
    expect(w1.value?.noisePoisoned).toBe(true);
    expect(w1.hash).toBe(w2.hash);
    expect(evaluateRisk({ collectors: { webgl: w1 } }).codes).toContain('xcol.fp_noise_poisoned');

    // Screen hash invariant to browser zoom (devicePixelRatio 2 -> 2.5)
    const origDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    try {
      Object.defineProperty(screen, 'width', { configurable: true, value: 1440 });
      Object.defineProperty(screen, 'height', { configurable: true, value: 900 });
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
      const s1 = await runCollector('screen', collectScreen);
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2.5 });
      const s2 = await runCollector('screen', collectScreen);
      expect(s1.hash).toBe(s2.hash);
    } finally {
      if (origDpr) Object.defineProperty(window, 'devicePixelRatio', origDpr);
    }
  });

  it('omits bulky canvas.dataUrl & audio.waveformPreview in production profile and supports nonBlockingCollectors for fast ready()', async () => {
    const mockCtx = {
      textBaseline: '', font: '', fillStyle: '', strokeStyle: '', globalCompositeOperation: '',
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
      stroke: vi.fn(), bezierCurveTo: vi.fn(), moveTo: vi.fn(), fillText: vi.fn(), rect: vi.fn(),
      isPointInPath: () => false
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,LARGEPAYLOAD');

    class MockOffline {
      sampleRate = 44100;
      destination = { maxChannelCount: 1 };
      createOscillator() { return { type: 'sawtooth', frequency: { setValueAtTime: vi.fn(), value: 10000 }, connect: vi.fn(), start: vi.fn() }; }
      async startRendering() { return { getChannelData: () => new Float32Array(4096).fill(0.3) }; }
    }
    class HangingPeerConnection {
      onicecandidate = null;
      createDataChannel() { return {}; }
      async createOffer() { return { type: 'offer', sdp: 'v=0\r\n' }; }
      async setLocalDescription() {}
      close() {}
    }
    Object.defineProperty(window, 'OfflineAudioContext', { configurable: true, writable: true, value: MockOffline });
    Object.defineProperty(window, 'RTCPeerConnection', { configurable: true, writable: true, value: HangingPeerConnection });

    try {
      const sdk = createRiskSDK({
        appKey: 'prod-fast', profile: 'production', secretKey: 'prod-fast-secret-key',
        autoMountFacade: false, persistUid: false, asyncTimeoutMs: 800,
        nonBlockingCollectors: ['webrtc']
      });
      const t0 = performance.now();
      const snap = await sdk.ready(800);
      const elapsed = performance.now() - t0;

      // ready() did NOT block waiting on hanging WebRTC (600-900ms)
      expect(elapsed).toBeLessThan(350);
      // Production slimming drops bulky raw dataUrl and waveformPreview while retaining hashes
      const cv = snap.collectors.canvas.value as { dataUrl: string; dataUrlHash: string; dataUrlLength: number } | null;
      const av = snap.collectors.audio.value as { waveformPreview: number[]; sliceHash: string } | null;
      expect(cv?.dataUrl).toBe('');
      expect(cv?.dataUrlHash).toMatch(/^[0-9a-f]{16}$/);
      expect(cv?.dataUrlLength).toBeGreaterThan(0);
      expect(av?.waveformPreview).toEqual([]);
      expect(av?.sliceHash).toMatch(/^[0-9a-f]{16}$/);
      await sdk.destroy();
    } finally {
      // @ts-expect-error clean mock
      delete window.RTCPeerConnection;
    }
  });
});
