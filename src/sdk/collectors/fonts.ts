import type { CollectorExecutionOutput } from '../core/collector';

export interface FontsFingerprint {
  detected: string[];
  detectedCount: number;
  testedCount: number;
}

const BASE_FONTS = ['monospace', 'sans-serif', 'serif'] as const;

const CANDIDATE_FONTS = [
  'Arial',
  'Arial Black',
  'Avenir',
  'Calibri',
  'Cambria',
  'Comic Sans MS',
  'Consolas',
  'Courier New',
  'Georgia',
  'Helvetica',
  'Helvetica Neue',
  'Impact',
  'Lucida Console',
  'Menlo',
  'Monaco',
  'Optima',
  'Palatino',
  'Segoe UI',
  'SF Pro Display',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
  'PingFang SC',
  'Hiragino Sans GB',
  'Heiti SC',
  'STSong',
  'Microsoft YaHei',
  'SimSun',
  'SimHei',
  'Noto Sans CJK SC',
  'Ubuntu',
  'DejaVu Sans',
  'Liberation Mono'
];

export function collectFonts(): CollectorExecutionOutput<FontsFingerprint> {
  if (typeof document === 'undefined' || !document.body) {
    return {
      status: 'ok',
      value: { detected: [], detectedCount: 0, testedCount: CANDIDATE_FONTS.length }
    };
  }

  const container = document.createElement('div');
  container.style.cssText =
    'position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;font-size:72px;line-height:normal;white-space:nowrap;';

  const sampleText = 'mmmmmmmmmmlli中文测试123';
  const baseSpans = BASE_FONTS.map((base) => {
    const span = document.createElement('span');
    span.style.fontFamily = base;
    span.textContent = sampleText;
    container.appendChild(span);
    return span;
  });

  const probeSpans: Array<{ font: string; spans: HTMLSpanElement[] }> = CANDIDATE_FONTS.map((font) => {
    const spans = BASE_FONTS.map((base) => {
      const span = document.createElement('span');
      span.style.fontFamily = `"${font}",${base}`;
      span.textContent = sampleText;
      container.appendChild(span);
      return span;
    });
    return { font, spans };
  });

  document.body.appendChild(container);
  try {
    const baseMetrics = baseSpans.map((s) => ({ w: s.offsetWidth, h: s.offsetHeight }));
    const detected: string[] = [];

    for (const entry of probeSpans) {
      let matched = false;
      for (let i = 0; i < BASE_FONTS.length; i++) {
        const s = entry.spans[i];
        if (s.offsetWidth !== baseMetrics[i].w || s.offsetHeight !== baseMetrics[i].h) {
          matched = true;
          break;
        }
      }
      if (matched) detected.push(entry.font);
    }

    return {
      status: 'ok',
      value: {
        detected,
        detectedCount: detected.length,
        testedCount: CANDIDATE_FONTS.length
      }
    };
  } finally {
    container.remove();
  }
}
