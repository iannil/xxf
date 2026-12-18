import type { CollectorExecutionOutput } from '../core/collector';

export interface FontsFingerprint { detected: string[]; detectedCount: number; testedCount: number; }

const BASE_FONTS = ['monospace', 'sans-serif', 'serif'] as const;
const CANDIDATE_FONTS = [
  'Arial', 'Arial Black', 'Avenir', 'Calibri', 'Cambria', 'Comic Sans MS', 'Consolas', 'Courier New',
  'Georgia', 'Helvetica', 'Helvetica Neue', 'Impact', 'Lucida Console', 'Menlo', 'Monaco', 'Optima',
  'Palatino', 'Segoe UI', 'SF Pro Display', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
  'PingFang SC', 'Hiragino Sans GB', 'Heiti SC', 'STSong', 'Microsoft YaHei', 'SimSun', 'SimHei',
  'Noto Sans CJK SC', 'Ubuntu', 'DejaVu Sans', 'Liberation Mono'
];

function measureFonts(): CollectorExecutionOutput<FontsFingerprint> {
  if (typeof document === 'undefined' || !document.body) {
    return { status: 'unsupported', value: null, error: 'document.body unavailable' };
  }
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;contain:layout style;font-size:72px;line-height:normal;white-space:nowrap;';
  const addSpan = (family: string) => {
    const span = document.createElement('span');
    span.style.fontFamily = family;
    span.textContent = 'mmmmmmmmmmlli中文测试123';
    container.appendChild(span);
    return span;
  };
  const baseSpans = BASE_FONTS.map(addSpan);
  const probes = CANDIDATE_FONTS.map((font) => ({ font, spans: BASE_FONTS.map((b) => addSpan(`"${font}",${b}`)) }));

  document.body.appendChild(container);
  try {
    const baseMetrics = baseSpans.map((s) => [s.offsetWidth, s.offsetHeight] as const);
    const detected = probes
      .filter(({ spans }) => spans.some((s, i) => s.offsetWidth !== baseMetrics[i][0] || s.offsetHeight !== baseMetrics[i][1]))
      .map(({ font }) => font);
    return { status: 'ok', value: { detected, detectedCount: detected.length, testedCount: CANDIDATE_FONTS.length } };
  } finally {
    container.remove();
  }
}

export function collectFonts(): CollectorExecutionOutput<FontsFingerprint> | Promise<CollectorExecutionOutput<FontsFingerprint>> {
  if (typeof document === 'undefined') return { status: 'unsupported', value: null, error: 'document unavailable' };
  if (document.body) return measureFonts();
  if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
    return new Promise((resolve) => document.addEventListener('DOMContentLoaded', () => resolve(measureFonts()), { once: true }));
  }
  return { status: 'unsupported', value: null, error: 'document.body unavailable' };
}
