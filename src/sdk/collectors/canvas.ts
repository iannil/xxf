import type { CollectorExecutionOutput } from '../core/collector';
import { safe } from '../core/utils';
import { hash64 } from '../crypto/hash';

export interface CanvasFingerprint {
  winding: boolean; dataUrlHash: string; dataUrlLength: number; dataUrl: string; noisePoisoned: boolean;
}

function drawProbe(ctx: CanvasRenderingContext2D): void {
  const grad = ctx.createLinearGradient(0, 0, 300, 80);
  for (const [stop, color] of [[0, '#0f172a'], [0.5, '#1d4ed8'], [1, '#10b981']] as const) grad.addColorStop(stop, color);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 300, 80);

  ctx.globalCompositeOperation = 'multiply';
  for (const [color, cx] of [['rgba(244, 63, 94, 0.65)', 64], ['rgba(250, 204, 21, 0.72)', 92]] as const) {
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(cx, 42, 26, 0, Math.PI * 2, true); ctx.closePath(); ctx.fill();
  }

  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = '#38bdf8';
  ctx.beginPath(); ctx.moveTo(12, 68); ctx.bezierCurveTo(90, 8, 190, 76, 288, 18); ctx.stroke();

  ctx.textBaseline = 'alphabetic';
  ctx.font = '14px "Arial", sans-serif'; ctx.fillStyle = '#f8fafc';
  ctx.fillText('XXF-FP 0123456789 汉字指纹 🔊', 12, 34);
  ctx.font = '13px "Times New Roman", serif'; ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
  ctx.fillText('Cwm fjordbank glyphs vext quiz!', 14, 58);
}

export function collectCanvas(includeDataUrl = true): CollectorExecutionOutput<CanvasFingerprint> {
  if (typeof document === 'undefined') return { status: 'unsupported', value: null, error: 'document unavailable' };
  const canvas = document.createElement('canvas');
  canvas.width = 300; canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { status: 'unsupported', value: null, error: '2D canvas context unavailable' };

  const winding = safe(() => { ctx.rect(0, 0, 10, 10); ctx.rect(2, 2, 6, 6); return !ctx.isPointInPath(5, 5, 'evenodd'); }, false);
  drawProbe(ctx);
  const dataUrl = canvas.toDataURL('image/png');

  // Second identical offscreen render detects per-read & per-canvas random noise poisoning (CanvasBlocker / anti-detect)
  let noisePoisoned = false;
  const canvas2 = document.createElement('canvas');
  canvas2.width = 300; canvas2.height = 80;
  const ctx2 = canvas2.getContext('2d');
  if (ctx2) {
    drawProbe(ctx2);
    noisePoisoned = safe(() => canvas2.toDataURL('image/png') !== dataUrl, false);
  }

  const dataUrlHash = hash64(dataUrl);
  // Keep UID stable when canvas output is actively randomized by noise-poisoning extensions
  const hashInput = noisePoisoned ? `${winding}|poisoned` : `${winding}|${dataUrlHash}`;
  return { status: 'ok', hashInput, value: { winding, dataUrlHash, dataUrlLength: dataUrl.length, dataUrl: includeDataUrl ? dataUrl : '', noisePoisoned } };
}
