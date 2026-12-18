import type { CollectorExecutionOutput } from '../core/collector';

export interface AutomationFingerprint {
  riskMask: number;
  flags: {
    webdriver: boolean;
    headlessUa: boolean;
    zeroOuterSize: boolean;
    automationGlobals: string[];
    nativeToStringTampered: boolean;
    coarsePerformanceClock: boolean;
  };
}

const KNOWN_AUTOMATION_GLOBALS = [
  '__playwright',
  '__pw_manual',
  '__puppeteer_evaluation_script__',
  '_phantom',
  'callPhantom',
  '__nightmare',
  '_Selenium_IDE_Recorder',
  'domAutomation',
  'domAutomationController'
];

export function collectAutomation(): CollectorExecutionOutput<AutomationFingerprint> {
  const webdriver = typeof navigator !== 'undefined' && Boolean((navigator as Navigator & { webdriver?: boolean }).webdriver);
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const headlessUa = /HeadlessChrome|PhantomJS|Playwright|Puppeteer/i.test(ua);

  const zeroOuterSize =
    typeof window !== 'undefined' &&
    window.outerWidth === 0 &&
    window.outerHeight === 0 &&
    (window.innerWidth > 0 || window.innerHeight > 0);

  const automationGlobals: string[] = [];
  if (typeof window !== 'undefined') {
    const winRec = window as unknown as Record<string, unknown>;
    for (const key of KNOWN_AUTOMATION_GLOBALS) {
      if (key in winRec && winRec[key] !== undefined) {
        automationGlobals.push(key);
      }
    }
    for (const key of Object.keys(winRec)) {
      if (/^cdc_|\$cdc_/.test(key)) {
        automationGlobals.push(key);
      }
    }
  }

  let nativeToStringTampered = false;
  try {
    const str = Function.prototype.toString.call(Function.prototype.toString);
    nativeToStringTampered = !str.includes('[native code]');
  } catch {
    nativeToStringTampered = true;
  }

  let coarsePerformanceClock = false;
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    const t0 = performance.now();
    const t1 = performance.now();
    coarsePerformanceClock = Number.isInteger(t0) && Number.isInteger(t1);
  }

  let riskMask = 0;
  if (webdriver) riskMask |= 1 << 0;
  if (headlessUa) riskMask |= 1 << 1;
  if (zeroOuterSize) riskMask |= 1 << 2;
  if (automationGlobals.length > 0) riskMask |= 1 << 3;
  if (nativeToStringTampered) riskMask |= 1 << 4;
  if (coarsePerformanceClock) riskMask |= 1 << 5;

  return {
    status: 'ok',
    value: {
      riskMask,
      flags: {
        webdriver,
        headlessUa,
        zeroOuterSize,
        automationGlobals: automationGlobals.sort(),
        nativeToStringTampered,
        coarsePerformanceClock
      }
    }
  };
}
