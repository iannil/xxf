import type { CollectorExecutionOutput } from '../core/collector';
import { safe } from '../core/utils';

export interface AutomationFingerprint {
  riskMask: number;
  flags: {
    webdriver: boolean; headlessUa: boolean; zeroOuterSize: boolean; automationGlobals: string[];
    nativeToStringTampered: boolean; coarsePerformanceClock: boolean; cdpRuntimeDetected: boolean;
  };
}

const KNOWN_GLOBALS = [
  '__playwright', '__pw_manual', '__puppeteer_evaluation_script__', '_phantom',
  'callPhantom', '__nightmare', '_Selenium_IDE_Recorder', 'domAutomation', 'domAutomationController'
];

export function collectAutomation(enableCdpConsoleProbe = true): CollectorExecutionOutput<AutomationFingerprint> {
  const webdriver = typeof navigator !== 'undefined' && Boolean((navigator as Navigator & { webdriver?: boolean }).webdriver);
  const headlessUa = /HeadlessChrome|PhantomJS|Playwright|Puppeteer/i.test(typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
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

  const bits = [webdriver, headlessUa, zeroOuterSize, automationGlobals.length > 0, nativeToStringTampered, coarsePerformanceClock, cdpRuntimeDetected];
  const riskMask = bits.reduce((mask, on, idx) => (on ? mask | (1 << idx) : mask), 0);
  return {
    status: 'ok',
    value: {
      riskMask,
      flags: { webdriver, headlessUa, zeroOuterSize, automationGlobals: automationGlobals.sort(), nativeToStringTampered, coarsePerformanceClock, cdpRuntimeDetected }
    }
  };
}
