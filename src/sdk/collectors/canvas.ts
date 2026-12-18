import type { CollectorExecutionOutput } from '../core/collector';
import { hash64 } from '../crypto/hash';

export interface CanvasFingerprint {
  winding: boolean;
  dataUrlHash: string;
  dataUrlLength: number;
  dataUrl: string;
}

export function collectCanvas(): CollectorExecutionOutput<CanvasFingerprint> {
  if (typeof document === 'undefined') {
    return { status: 'unsupported', value: null, error: 'document unavailable' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 300;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { status: 'unsupported', value: null, error: '2D canvas context unavailable' };
  }

  // Winding rule check
  let winding = false;
  try {
    ctx.rect(0, 0, 10, 10);
    ctx.rect(2, 2, 6, 6);
    winding = !ctx.isPointInPath(5, 5, 'evenodd');
  } catch {
    winding = false;
  }

  // Gradient background + overlapping translucent shapes + multi-script text
  const grad = ctx.createLinearGradient(0, 0, 300, 80);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(0.5, '#1d4ed8');
  grad.addColorStop(1, '#10b981');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 300, 80);

  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = 'rgba(244, 63, 94, 0.65)';
  ctx.beginPath();
  ctx.arc(64, 42, 26, 0, Math.PI * 2, true);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(250, 204, 21, 0.72)';
  ctx.beginPath();
  ctx.arc(92, 42, 26, 0, Math.PI * 2, true);
  ctx.closePath();
  ctx.fill();

  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = '#38bdf8';
  ctx.beginPath();
  ctx.moveTo(12, 68);
  ctx.bezierCurveTo(90, 8, 190, 76, 288, 18);
  ctx.stroke();

  ctx.textBaseline = 'alphabetic';
  ctx.font = '14px "Arial", sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('XXF-FP 0123456789 汉字指纹 🔊', 12, 34);
  ctx.font = '13px "Times New Roman", serif';
  ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
  ctx.fillText('Cwm fjordbank glyphs vext quiz!', 14, 58);

  const dataUrl = canvas.toDataURL('image/png');
  const dataUrlHash = hash64(dataUrl);

  return {
    status: 'ok',
    hashInput: `${winding}|${dataUrlHash}`,
    value: {
      winding,
      dataUrlHash,
      dataUrlLength: dataUrl.length,
      dataUrl
    }
  };
}
