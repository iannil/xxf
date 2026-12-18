import type { AutomationFingerprint } from '../collectors/automation';
import type { CanvasFingerprint } from '../collectors/canvas';
import type { FontsFingerprint } from '../collectors/fonts';
import type { NavigatorFingerprint } from '../collectors/navigator';
import type { ScreenFingerprint } from '../collectors/screen';
import type { WebGLFingerprint } from '../collectors/webgl';
import type {
  AudioCollectorValue, BehaviorSummary, CollectorId, CollectorResult,
  RiskPolicy, RiskReasonCode, RiskVerdict, SliderReport
} from '../types';
import { clamp } from './utils';

const RULES: Readonly<Record<RiskReasonCode, readonly [number, string]>> = {
  'auto.webdriver': [45, 'navigator.webdriver === true'],
  'auto.headless_ua': [40, 'Headless / automation User-Agent'],
  'auto.globals': [45, 'Automation globals'],
  'auto.cdp_runtime': [45, 'CDP Runtime.enable side-channel triggered'],
  'auto.zero_outer': [25, 'Zero outer window dimensions'],
  'auto.tostring_tamper': [30, 'Function.prototype.toString tampered'],
  'auto.coarse_clock': [5, 'Coarse performance.now() clock'],
  'auto.webdriver_own_prop': [35, 'Stealth navigator.webdriver own-property override'],
  'auto.chrome_missing': [25, 'Desktop Chrome UA missing window.chrome runtime'],
  'auto.empty_languages': [20, 'Empty navigator.languages array'],
  'auto.iframe_mismatch': [40, 'Top-window vs iframe navigator mismatch'],
  'xcol.software_webgl': [20, 'Software / virtual WebGL renderer'],
  'xcol.os_font_mismatch': [22, 'Claimed OS contradicts detected system fonts'],
  'xcol.mobile_touch_mismatch': [20, 'Mobile UA contradicts desktop pointer/touch hardware'],
  'xcol.screen_bounds': [20, 'Impossible screen available bounds (> physical dimensions)'],
  'xcol.fp_noise_poisoned': [18, 'Randomized Canvas/Audio anti-fingerprint noise detected'],
  'bh.untrusted_events': [35, 'Untrusted synthetic DOM events'],
  'bh.cursor_teleport': [22, 'Cursor teleported without path'],
  'bh.no_approach_multi': [30, 'Clicks without pointer approach'],
  'bh.no_approach_once': [18, 'Clicked without prior pointer approach (1x)'],
  'bh.center_clicks': [28, 'Exact element-center clicks'],
  'bh.zero_movement': [30, 'CDP-like pointermove: movementX/Y=0'],
  'bh.low_pointer_entropy': [15, 'Low pointer directional entropy'],
  'bh.short_click_hold': [16, 'Programmatic <=5ms click holds'],
  'bh.uniform_key_cadence': [18, 'Robotic uniform typing cadence'],
  'bh.zero_key_hold': [20, 'Synthetic near-zero key hold time'],
  'bh.synthetic_input': [22, 'DOM insertText without keydown'],
  'sl.uniform_dt': [20, 'Uniform slider timing interval'],
  'sl.zero_movement': [20, 'Slider drag missing hardware movementX/Y'],
  'sl.no_approach': [15, 'Slider grabbed without pointer approach'],
  'sl.synthetic_trail': [30, 'Slider trajectory synthetic']
};

export const DEFAULT_RISK_WEIGHTS: Readonly<Record<RiskReasonCode, number>> = Object.fromEntries(
  Object.entries(RULES).map(([k, [w]]) => [k, w])
) as Record<RiskReasonCode, number>;

export const REASON_CODE_LABELS: Readonly<Record<RiskReasonCode, string>> = Object.fromEntries(
  Object.entries(RULES).map(([k, [, label]]) => [k, label])
) as Record<RiskReasonCode, string>;

export const DEFAULT_RISK_POLICY: Readonly<{
  suspiciousThreshold: number;
  botThreshold: number;
  weights: Readonly<Record<RiskReasonCode, number>>;
}> = {
  suspiciousThreshold: 25,
  botThreshold: 50,
  weights: DEFAULT_RISK_WEIGHTS
};

export interface RiskEvaluationInput {
  collectors?: Partial<Record<CollectorId, CollectorResult>>;
  behavior?: Partial<BehaviorSummary> | null;
  slider?: Pick<SliderReport, 'humanScore' | 'dtCv' | 'anomalies'> | null;
  presetCodes?: readonly RiskReasonCode[];
}

const MAC_FONTS = ['PingFang SC', 'Helvetica Neue', 'Menlo', 'Monaco', 'SF Pro Display', 'Optima', 'Avenir', 'Hiragino Sans GB', 'Heiti SC', 'STSong'];
const WIN_FONTS = ['Segoe UI', 'Calibri', 'Cambria', 'Consolas', 'Tahoma', 'Microsoft YaHei', 'SimSun', 'SimHei'];
const LINUX_FONTS = ['DejaVu Sans', 'Liberation Mono', 'Ubuntu', 'Noto Sans CJK SC'];

export function isRiskReasonCode(value: string): value is RiskReasonCode {
  return Object.prototype.hasOwnProperty.call(RULES, value);
}

export function formatRiskReason(code: RiskReasonCode): string {
  return RULES[code]?.[1] ?? code;
}

function detectOsFontMismatch(nav: NavigatorFingerprint | null, fonts: FontsFingerprint | null): boolean {
  if (!nav || !fonts || fonts.detectedCount < 3) return false;
  const set = new Set(fonts.detected);
  if (LINUX_FONTS.filter((f) => set.has(f)).length < 2) return false;
  const sig = `${nav.userAgent} ${nav.platform} ${nav.uaPlatform ?? ''}`;
  if (/Macintosh|Mac OS X|MacIntel/i.test(sig) && !/iPhone|iPad|iPod/i.test(sig)) return !MAC_FONTS.some((f) => set.has(f));
  if (/Windows NT|Win32|Win64|Windows/i.test(sig)) return !WIN_FONTS.some((f) => set.has(f));
  return false;
}

export function evaluateRisk(input: RiskEvaluationInput, policy: RiskPolicy = {}): RiskVerdict {
  const disabled = new Set<RiskReasonCode>(policy.disabledCodes ?? []);
  const w = (code: RiskReasonCode): number => {
    if (disabled.has(code)) return 0;
    const custom = policy.weights?.[code];
    return typeof custom === 'number' && Number.isFinite(custom) && custom >= 0 ? custom : RULES[code][0];
  };

  let score = 0;
  const seen = new Set<RiskReasonCode>();
  const codes: RiskReasonCode[] = [];
  const reasons: string[] = [];
  const add = (cond: boolean, code: RiskReasonCode, detail?: string, overridePts?: number): number => {
    if (!cond || disabled.has(code) || seen.has(code)) return 0;
    const pts = overridePts !== undefined ? overridePts : w(code);
    seen.add(code);
    score += pts;
    codes.push(code);
    reasons.push(detail ? `${RULES[code][1]} ${detail}` : RULES[code][1]);
    return pts;
  };

  if (input.presetCodes) {
    for (const code of input.presetCodes) if (isRiskReasonCode(code)) add(true, code);
  }

  const cols = input.collectors;
  const auto = (cols?.automation?.value as AutomationFingerprint | null)?.flags;
  if (auto) {
    add(auto.webdriver, 'auto.webdriver');
    add(auto.headlessUa, 'auto.headless_ua');
    add(auto.automationGlobals.length > 0, 'auto.globals', `(${auto.automationGlobals.join(', ')})`);
    add(auto.cdpRuntimeDetected, 'auto.cdp_runtime');
    add(auto.zeroOuterSize, 'auto.zero_outer');
    add(auto.nativeToStringTampered, 'auto.tostring_tamper');
    add(auto.coarsePerformanceClock, 'auto.coarse_clock');
    add(auto.webdriverOwnProperty, 'auto.webdriver_own_prop');
    add(auto.chromeRuntimeMissing, 'auto.chrome_missing');
    add(auto.languagesEmpty, 'auto.empty_languages');
    add(auto.iframeMismatch, 'auto.iframe_mismatch');
  }

  const nav = cols?.navigator?.status === 'ok' ? (cols.navigator.value as NavigatorFingerprint | null) : null;
  const scr = cols?.screen?.status === 'ok' ? (cols.screen.value as ScreenFingerprint | null) : null;
  const webgl = cols?.webgl?.status === 'ok' ? (cols.webgl.value as WebGLFingerprint | null) : null;
  const fonts = cols?.fonts?.status === 'ok' ? (cols.fonts.value as FontsFingerprint | null) : null;
  const canvas = cols?.canvas?.status === 'ok' ? (cols.canvas.value as CanvasFingerprint | null) : null;
  const audio = cols?.audio?.status === 'ok' ? (cols.audio.value as AudioCollectorValue | null) : null;

  add(Boolean(webgl?.isSoftwareRenderer), 'xcol.software_webgl', `(${webgl?.unmaskedRenderer || webgl?.renderer || 'sw'})`);
  add(detectOsFontMismatch(nav, fonts), 'xcol.os_font_mismatch');
  if (nav && scr) {
    const claimsMobile = nav.uaMobile === true || /Android|iPhone|iPad|Mobile/i.test(nav.userAgent);
    add(claimsMobile && nav.maxTouchPoints === 0 && scr.pointerCoarse === false && scr.hoverCapable === true, 'xcol.mobile_touch_mismatch');
  }
  if (scr) add((scr.width > 0 && scr.availWidth > scr.width) || (scr.height > 0 && scr.availHeight > scr.height), 'xcol.screen_bounds');
  add(Boolean(canvas?.noisePoisoned || audio?.noisePoisoned), 'xcol.fp_noise_poisoned');

  const b = input.behavior;
  if (b) {
    const totalEvents = b.totalEvents ?? 0, trustedRatio = b.trustedRatio ?? 1;
    const teleportCount = b.teleportCount ?? 0, noApp = b.clickWithoutApproachCount ?? 0;
    const clicks = b.clicks ?? 0, cc = b.centerClickCount ?? 0, ccRatio = b.centerClickRatio ?? 0;
    const rawMv = b.rawPointerMoves ?? 0, zm = b.zeroMovementRatio ?? 0;
    const pm = b.pointerMoves ?? 0, pe = b.pointerEntropy ?? 0, sh = b.shortHoldClickCount ?? 0;
    const kp = b.keyPresses ?? 0, kc = b.keyIntervalCv ?? 0, khs = b.keyHoldSamples ?? 0, kh = b.keyHoldAvgMs ?? 0;
    const si = b.syntheticInputCount ?? 0;

    add(totalEvents >= 3 && trustedRatio < 0.5, 'bh.untrusted_events', `(${Math.round(trustedRatio * 100)}% trusted)`);
    if (teleportCount > 0) {
      const unit = w('bh.cursor_teleport');
      add(true, 'bh.cursor_teleport', `(${teleportCount}x)`, Math.min(Math.max(40, unit), teleportCount * unit));
    }
    add(noApp >= 2, 'bh.no_approach_multi', `(${noApp}x)`);
    add(noApp === 1, 'bh.no_approach_once');
    add(clicks >= 2 && ccRatio >= 0.6, 'bh.center_clicks', `(${cc}/${clicks})`);
    add(rawMv >= 8 && zm >= 0.75, 'bh.zero_movement', `(${Math.round(zm * 100)}%)`);
    const hasPointerEntropy = b.pointerEntropy !== undefined && rawMv >= 15 && pm >= 20;
    add(hasPointerEntropy && pe >= 0 && pe < 0.35, 'bh.low_pointer_entropy', `(${pe})`);
    add(clicks >= 3 && sh >= 3 && sh / clicks >= 0.6, 'bh.short_click_hold', `(${sh}/${clicks})`);
    const hasKeyCadence = b.keyIntervalCv !== undefined && (b.keyIntervalSamples !== undefined ? b.keyIntervalSamples >= 5 : b.keyIntervalCv > 0);
    add(kp >= 8 && hasKeyCadence && kc >= 0 && kc < 0.08, 'bh.uniform_key_cadence', `(cv=${kc})`);
    add(khs >= 5 && kh >= 0 && kh < 8, 'bh.zero_key_hold', `(${kh}ms)`);
    add(si >= 2, 'bh.synthetic_input', `(${si}x)`);
  }

  const s = input.slider;
  if (s) {
    let anomalyPts = 0;
    anomalyPts += add(s.anomalies.includes('uniform-dt-cadence'), 'sl.uniform_dt', `(dtCv=${s.dtCv})`);
    anomalyPts += add(s.anomalies.includes('zero-movement-delta'), 'sl.zero_movement');
    anomalyPts += add(s.anomalies.includes('no-approach-before-drag'), 'sl.no_approach');
    if (s.humanScore < 45) {
      const detail = s.anomalies.length ? `: ${s.anomalies.join(', ')}` : '';
      add(true, 'sl.synthetic_trail', `(${s.humanScore}/100${detail})`, Math.max(0, w('sl.synthetic_trail') - anomalyPts));
    }
  }

  const botScore = clamp(Math.round(score), 0, 100);
  const suspTh = policy.suspiciousThreshold ?? DEFAULT_RISK_POLICY.suspiciousThreshold;
  const botTh = policy.botThreshold ?? DEFAULT_RISK_POLICY.botThreshold;
  return { label: botScore >= botTh ? 'BOT_OR_AI' : botScore >= suspTh ? 'SUSPICIOUS' : 'HUMAN', botScore, codes, reasons };
}

export function evaluateRiskFromCodes(
  inputCodes: readonly RiskReasonCode[],
  policy: RiskPolicy = {},
  sliderFallback?: Pick<SliderReport, 'humanScore' | 'dtCv' | 'anomalies'> | null,
  counts?: { teleportCount?: number }
): RiskVerdict {
  const disabled = new Set<RiskReasonCode>(policy.disabledCodes ?? []);
  const seen = new Set<RiskReasonCode>();
  const codes: RiskReasonCode[] = [];
  const reasons: string[] = [];
  let score = 0, sliderAnomPts = 0;
  const w = (code: RiskReasonCode): number => {
    if (disabled.has(code)) return 0;
    const custom = policy.weights?.[code];
    return typeof custom === 'number' && Number.isFinite(custom) && custom >= 0 ? custom : RULES[code][0];
  };

  for (const code of inputCodes) {
    if (!isRiskReasonCode(code) || disabled.has(code) || seen.has(code)) continue;
    seen.add(code);
    if (code === 'sl.synthetic_trail') continue;
    let pts = w(code);
    if (code === 'bh.cursor_teleport') {
      const tp = typeof counts?.teleportCount === 'number' && counts.teleportCount > 1 ? counts.teleportCount : 1;
      pts = Math.min(Math.max(40, pts), tp * pts);
    }
    if (code === 'sl.uniform_dt' || code === 'sl.zero_movement' || code === 'sl.no_approach') sliderAnomPts += pts;
    score += pts;
    codes.push(code);
    reasons.push(RULES[code][1]);
  }

  if (seen.has('sl.synthetic_trail') || (sliderFallback && sliderFallback.humanScore < 45)) {
    if (!disabled.has('sl.synthetic_trail')) {
      score += Math.max(0, w('sl.synthetic_trail') - sliderAnomPts);
      codes.push('sl.synthetic_trail');
      reasons.push(RULES['sl.synthetic_trail'][1]);
    }
  }

  const botScore = clamp(Math.round(score), 0, 100);
  const suspTh = policy.suspiciousThreshold ?? DEFAULT_RISK_POLICY.suspiciousThreshold;
  const botTh = policy.botThreshold ?? DEFAULT_RISK_POLICY.botThreshold;
  return { label: botScore >= botTh ? 'BOT_OR_AI' : botScore >= suspTh ? 'SUSPICIOUS' : 'HUMAN', botScore, codes, reasons };
}
