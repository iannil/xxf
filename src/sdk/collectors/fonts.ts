import type { CollectorExecutionOutput } from '../core/collector';
import { safe } from '../core/utils';

export interface FontsFingerprint {
  detected: string[]; detectedCount: number; testedCount: number; method: 'canvas' | 'dom';
}

const BASE_FONTS = ['monospace', 'sans-serif', 'serif'] as const;
const PROBE_TEXT = 'mmmmmmmmmmlli中文测试123';
const CANDIDATE_FONTS = [
  'Arial', 'Arial Black', 'Avenir', 'Calibri', 'Cambria', 'Comic Sans MS', 'Consolas', 'Courier New',
  'Georgia', 'Helvetica', 'Helvetica Neue', 'Impact', 'Lucida Console', 'Menlo', 'Monaco', 'Optima',
  'Palatino', 'Segoe UI', 'SF Pro Display', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
  'PingFang SC', 'Hiragino Sans GB', 'Heiti SC', 'STSong', 'Microsoft YaHei', 'SimSun', 'SimHei',
  'Noto Sans CJK SC', 'Ubuntu', 'DejaVu Sans', 'Liberation Mono'
];

// Zero-DOM-reflow font measurement via Canvas 2D measureText (works even inside <head> before document.body)
function measureFontsCanvas(): CollectorExecutionOutput<FontsFingerprint> | null {
  return safe(() => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.measureText !== 'function') return null;
    const metricOf = (family: string) => {
      ctx.font = `72px ${family}`;
      const m = ctx.measureText(PROBE_TEXT);
      return [m.width, m.actualBoundingBoxAscent ?? 0, m.actualBoundingBoxDescent ?? 0] as const;
    };
    const baseMetrics = BASE_FONTS.map(metricOf);
    if (!baseMetrics.every(([w]) => Number.isFinite(w) && w > 0)) return null;
    const detected = CANDIDATE_FONTS.filter((font) =>
      BASE_FONTS.some((b, i) => {
        const [w, asc, desc] = metricOf(`"${font}",${b}`);
        return Math.abs(w - baseMetrics[i][0]) > 0.05 || Math.abs(asc - baseMetrics[i][1]) > 0.05 || Math.abs(desc - baseMetrics[i][2]) > 0.05;
      })
    );
    return {
      status: 'ok' as const,
      hashInput: detected.join(','),
      value: { detected, detectedCount: detected.length, testedCount: CANDIDATE_FONTS.length, method: 'canvas' as const }
    };
  }, null);
}

function measureFontsDom(): CollectorExecutionOutput<FontsFingerprint> {
  if (typeof document === 'undefined' || !document.body) {
    return { status: 'unsupported', value: null, error: 'document.body unavailable' };
  }
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;contain:layout style;font-size:72px;line-height:normal;white-space:nowrap;';
  const addSpan = (family: string) => {
    const span = document.createElement('span');
    span.style.fontFamily = family;
    span.textContent = PROBE_TEXT;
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
    return {
      status: 'ok',
      hashInput: detected.join(','),
      value: { detected, detectedCount: detected.length, testedCount: CANDIDATE_FONTS.length, method: 'dom' }
    };
  } finally {
    container.remove();
  }
}

export function collectFonts(): CollectorExecutionOutput<FontsFingerprint> | Promise<CollectorExecutionOutput<FontsFingerprint>> {
  if (typeof document === 'undefined') return { status: 'unsupported', value: null, error: 'document unavailable' };
  const canvasOut = measureFontsCanvas();
  if (canvasOut) return canvasOut;
  if (document.body) return measureFontsDom();
  if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
    return new Promise((resolve) => document.addEventListener('DOMContentLoaded', () => resolve(measureFontsCanvas() ?? measureFontsDom()), { once: true }));
  }
  return { status: 'unsupported', value: null, error: 'document.body unavailable' };
}
