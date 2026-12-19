import type { CollectorExecutionOutput } from '../core/collector';
import { safe } from '../core/utils';

export interface AutomationFingerprint {
  riskMask: number;
  flags: {
    webdriver: boolean; headlessUa: boolean; zeroOuterSize: boolean; automationGlobals: string[];
    nativeToStringTampered: boolean; coarsePerformanceClock: boolean; cdpRuntimeDetected: boolean;
    webdriverOwnProperty: boolean; chromeRuntimeMissing: boolean; languagesEmpty: boolean; iframeMismatch: boolean;
    prototypeHooked: boolean; engineUaMismatch: boolean;
  };
}

const KNOWN_GLOBALS = [
  '__playwright', '__pw_manual', '__puppeteer_evaluation_script__', '_phantom',
  'callPhantom', '__nightmare', '_Selenium_IDE_Recorder', 'domAutomation', 'domAutomationController'
];

const isNativeFn = (fn: unknown): boolean =>
  typeof fn !== 'function' || safe(() => Function.prototype.toString.call(fn).includes('[native code]'), false);

function checkPrototypeHooks(): boolean {
  const navProto = typeof Navigator !== 'undefined' ? Navigator.prototype : null;
  // Always check Navigator.prototype.webdriver getter if present (catches prototype-level stealth patches even in jsdom)
  if (navProto) {
    const wdDesc = safe(() => Object.getOwnPropertyDescriptor(navProto, 'webdriver'));
    if (wdDesc?.get && !isNativeFn(wdDesc.get)) return true;
  }
  // Gate broader DOM prototype checks on a native control method so pure-JS DOM emulators (jsdom) never false-positive
  const domIsNative = typeof Document !== 'undefined' && typeof Document.prototype?.createElement === 'function' && isNativeFn(Document.prototype.createElement);
  if (!domIsNative) return false;
  if (navProto) {
    for (const prop of ['plugins', 'languages', 'hardwareConcurrency']) {
      const desc = safe(() => Object.getOwnPropertyDescriptor(navProto, prop));
      if (desc?.get && !isNativeFn(desc.get)) return true;
    }
  }
  if (typeof HTMLCanvasElement !== 'undefined' && !isNativeFn(HTMLCanvasElement.prototype?.toDataURL)) return true;
  if (typeof WebGLRenderingContext !== 'undefined' && !isNativeFn(WebGLRenderingContext.prototype?.getParameter)) return true;
  if (typeof AudioBuffer !== 'undefined' && !isNativeFn(AudioBuffer.prototype?.getChannelData)) return true;
  return false;
}

function checkEngineUaMismatch(ua: string): boolean {
  if (!ua || /jsdom/i.test(ua)) return false;
  const evalLen = safe(() => Function.prototype.toString.call(eval).length, 0);
  // V8 formats eval.toString() on a single 33-char line and exposes Error.captureStackTrace
  const isV8 = evalLen === 33 && typeof (Error as ErrorConstructor & { captureStackTrace?: unknown }).captureStackTrace === 'function';
  const isGecko = typeof window !== 'undefined' && typeof (window as unknown as { mozInnerScreenX?: unknown }).mozInnerScreenX === 'number';
  const claimsSafari = /Version\/\d+.*Safari\//i.test(ua) && !/Chrome|Chromium|Edg|OPR|CriOS|FxiOS/i.test(ua);
  const claimsFirefox = /Firefox\/\d+/i.test(ua) && !/Seamonkey/i.test(ua);
  const claimsChrome = /Chrome\/\d+/i.test(ua) && !/Edg\/|OPR\//i.test(ua);
  return Boolean((isV8 && (claimsSafari || claimsFirefox)) || (isGecko && claimsChrome));
}

function checkIframeMismatch(): boolean {
  if (typeof document === 'undefined' || !document.body || typeof navigator === 'undefined') return false;
  return safe(() => {
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none;';
    document.body.appendChild(iframe);
    try {
      const iw = iframe.contentWindow;
      const inav = iw?.navigator as (Navigator & { webdriver?: boolean }) | undefined;
      if (!inav) return false;
      const topWd = Boolean((navigator as Navigator & { webdriver?: boolean }).webdriver);
      const subWd = Boolean(inav.webdriver);
      return topWd !== subWd || (Boolean(inav.userAgent) && inav.userAgent !== navigator.userAgent) || (Boolean(inav.platform) && inav.platform !== navigator.platform);
    } finally {
      iframe.remove();
    }
  }, false);
}

export function collectAutomation(
  enableCdpConsoleProbe = true,
  enableIframeProbe = false
): CollectorExecutionOutput<AutomationFingerprint> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { webdriver?: boolean }) : undefined;
  const ua = nav?.userAgent || '';
  const webdriver = Boolean(nav?.webdriver);
  const headlessUa = /HeadlessChrome|PhantomJS|Playwright|Puppeteer/i.test(ua);
  const zeroOuterSize =
    typeof window !== 'undefined' && window.outerWidth === 0 && window.outerHeight === 0 && (window.innerWidth > 0 || window.innerHeight > 0);

  const automationGlobals: string[] = [];
  if (typeof window !== 'undefined') {
    const rec = window as unknown as Record<string, unknown>;
    for (const k of KNOWN_GLOBALS) if (k in rec && rec[k] !== undefined) automationGlobals.push(k);
    for (const k of Object.keys(rec)) if (/^cdc_|\$cdc_/.test(k)) automationGlobals.push(k);
  }

  const nativeToStringTampered = safe(
    () => !Function.prototype.toString.call(Function.prototype.toString).includes('[native code]'),
    true
  );

  let coarsePerformanceClock = false;
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    const samples: number[] = [];
    for (let i = 0, spin = 0; i < 6; i++) {
      samples.push(performance.now());
      for (let k = 0; k < 250; k++) spin += k;
      void spin;
    }
    coarsePerformanceClock = samples.every(Number.isInteger);
  }

  let cdpRuntimeDetected = false;
  if (enableCdpConsoleProbe && typeof console !== 'undefined' && typeof console.debug === 'function') {
    safe(() => {
      const probe = new Error();
      Object.defineProperty(probe, 'stack', { configurable: true, get: () => ((cdpRuntimeDetected = true), '') });
      console.debug(probe);
    });
  }

  // Stealth patches commonly shadow Navigator.prototype.webdriver with an own property on navigator
  const webdriverOwnProperty = Boolean(nav && Object.prototype.hasOwnProperty.call(nav, 'webdriver'));
  const claimsDesktopChrome = /Chrome\/\d+/i.test(ua) && !/Edg\/|OPR\/|CriOS|HeadlessChrome|Mobile|Android|Electron|wv\)/i.test(ua);
  const chromeRuntimeMissing = claimsDesktopChrome && typeof window !== 'undefined' && typeof (window as unknown as { chrome?: unknown }).chrome === 'undefined';
  const languagesEmpty = Boolean(nav && Array.isArray(nav.languages) && nav.languages.length === 0);
  const iframeMismatch = enableIframeProbe ? checkIframeMismatch() : false;
  const prototypeHooked = checkPrototypeHooks();
  const engineUaMismatch = checkEngineUaMismatch(ua);

  const bits = [
    webdriver, headlessUa, zeroOuterSize, automationGlobals.length > 0,
    nativeToStringTampered, coarsePerformanceClock, cdpRuntimeDetected,
    webdriverOwnProperty, chromeRuntimeMissing, languagesEmpty, iframeMismatch,
    prototypeHooked, engineUaMismatch
  ];
  const riskMask = bits.reduce((mask, on, idx) => (on ? mask | (1 << idx) : mask), 0);
  return {
    status: 'ok',
    value: {
      riskMask,
      flags: {
        webdriver, headlessUa, zeroOuterSize, automationGlobals: automationGlobals.sort(),
        nativeToStringTampered, coarsePerformanceClock, cdpRuntimeDetected,
        webdriverOwnProperty, chromeRuntimeMissing, languagesEmpty, iframeMismatch,
        prototypeHooked, engineUaMismatch
      }
    }
  };
}
