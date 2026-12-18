import type { CollectorExecutionOutput } from '../core/collector';

export interface NavigatorFingerprint {
  userAgent: string;
  platform: string;
  vendor: string;
  language: string;
  languages: string[];
  hardwareConcurrency: number | null;
  deviceMemory: number | null;
  maxTouchPoints: number;
  cookieEnabled: boolean;
  doNotTrack: string | null;
  timezone: string;
  timezoneOffset: number;
  uaBrands: string[];
  uaPlatform: string | null;
  uaMobile: boolean | null;
}

interface NavigatorWithExtras extends Navigator {
  deviceMemory?: number;
  userAgentData?: {
    brands?: Array<{ brand: string; version: string }>;
    mobile?: boolean;
    platform?: string;
  };
}

export function collectNavigator(): CollectorExecutionOutput<NavigatorFingerprint> {
  if (typeof navigator === 'undefined') {
    return { status: 'unsupported', value: null, error: 'navigator unavailable' };
  }

  const nav = navigator as NavigatorWithExtras;
  let timezone = 'unknown';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown';
  } catch {
    timezone = 'unknown';
  }

  const uad = nav.userAgentData;
  const value: NavigatorFingerprint = {
    userAgent: nav.userAgent || '',
    platform: nav.platform || '',
    vendor: nav.vendor || '',
    language: nav.language || '',
    languages: Array.isArray(nav.languages) ? [...nav.languages] : [],
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    maxTouchPoints: typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0,
    cookieEnabled: Boolean(nav.cookieEnabled),
    doNotTrack: nav.doNotTrack ?? null,
    timezone,
    timezoneOffset: new Date().getTimezoneOffset(),
    uaBrands: uad?.brands ? uad.brands.map((b) => `${b.brand}/${b.version}`) : [],
    uaPlatform: uad?.platform ?? null,
    uaMobile: typeof uad?.mobile === 'boolean' ? uad.mobile : null
  };

  return { status: 'ok', value };
}
