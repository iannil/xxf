import type { CollectorExecutionOutput } from '../core/collector';
import { safe } from '../core/utils';

export interface NavigatorFingerprint {
  userAgent: string; platform: string; vendor: string; language: string; languages: string[];
  hardwareConcurrency: number | null; deviceMemory: number | null; maxTouchPoints: number;
  cookieEnabled: boolean; doNotTrack: string | null; timezone: string; timezoneOffset: number;
  uaBrands: string[]; uaPlatform: string | null; uaMobile: boolean | null;
}

type NavExt = Navigator & {
  deviceMemory?: number;
  userAgentData?: { brands?: Array<{ brand: string; version: string }>; mobile?: boolean; platform?: string };
};

// Strip minor/patch version numbers so routine Chrome/Safari/Firefox silent updates do not drift device UID
const normalizeMajorVersions = (ua: string): string => ua.replace(/(\d+)\.\d+(?:[._]\d+)*/g, '$1');

export function collectNavigator(): CollectorExecutionOutput<NavigatorFingerprint> {
  if (typeof navigator === 'undefined') return { status: 'unsupported', value: null, error: 'navigator unavailable' };
  const nav = navigator as NavExt;
  const uad = nav.userAgentData;
  const userAgent = nav.userAgent || '';
  const platform = nav.platform || '';
  const vendor = nav.vendor || '';
  const language = nav.language || '';
  const languages = Array.isArray(nav.languages) ? [...nav.languages] : [];
  const hardwareConcurrency = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null;
  const deviceMemory = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  const maxTouchPoints = typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;
  const uaBrands = uad?.brands ? uad.brands.map((b) => `${b.brand}/${b.version}`) : [];
  const uaPlatform = uad?.platform ?? null;
  const uaMobile = typeof uad?.mobile === 'boolean' ? uad.mobile : null;

  const value: NavigatorFingerprint = {
    userAgent, platform, vendor, language, languages, hardwareConcurrency, deviceMemory, maxTouchPoints,
    cookieEnabled: Boolean(nav.cookieEnabled), doNotTrack: nav.doNotTrack ?? null,
    timezone: safe(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown', 'unknown'),
    timezoneOffset: new Date().getTimezoneOffset(),
    uaBrands, uaPlatform, uaMobile
  };

  // Stable hardware/OS kernel for UID (excludes DST timezoneOffset, DNT/cookie toggles, minor browser patch versions)
  const stableUaFamily = uad?.brands?.length
    ? uad.brands.map((b) => b.brand).filter((b) => !/not.?a.?brand/i.test(b)).sort().join(',')
    : normalizeMajorVersions(userAgent);
  const hashInput = [
    stableUaFamily, platform, vendor, uaPlatform ?? '', String(uaMobile ?? ''),
    String(hardwareConcurrency ?? ''), String(deviceMemory ?? ''), String(maxTouchPoints), language.split('-')[0] || ''
  ].join('|');

  return { status: 'ok', hashInput, value };
}
