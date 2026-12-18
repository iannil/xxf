import { ALL_COLLECTOR_IDS, type AudioCollectorValue, type RiskSnapshot } from '../../sdk';
import type { CanvasFingerprint } from '../../sdk/collectors/canvas';
import type { FontsFingerprint } from '../../sdk/collectors/fonts';
import type { WebGLFingerprint } from '../../sdk/collectors/webgl';
import { DICT, type Copy } from '../i18n';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);
const badgeCls = (s: string) => (s === 'ok' ? 'ok' : s === 'waiting-gesture' || s === 'pending' ? 'warn' : s === 'error' || s === 'timeout' ? 'danger' : 'neutral');

function drawWave(canvas: HTMLCanvasElement, samples: number[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || !samples.length) return;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = '#e5e4df'; ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  ctx.strokeStyle = '#18181b'; ctx.lineWidth = 1.4; ctx.beginPath();
  samples.forEach((v, i) => { const x = (i / Math.max(1, samples.length - 1)) * w, y = h / 2 - v * (h * 0.42); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
}

export function renderCollectorGrid(container: HTMLElement, snapshot: RiskSnapshot, t: Copy = DICT.zh): void {
  const openIds = new Set(Array.from(container.querySelectorAll<HTMLDetailsElement>('details[data-collector-id][open]'), (el) => el.dataset.collectorId!).filter(Boolean));
  const okCount = ALL_COLLECTOR_IDS.filter((id) => snapshot.collectors[id].status === 'ok').length;
  const cards = ALL_COLLECTOR_IDS.map((id) => {
    const res = snapshot.collectors[id];
    const visual = id === 'canvas' && res.status === 'ok' && res.value && /^data:image\//.test((res.value as CanvasFingerprint).dataUrl)
      ? `<img class="canvas-preview" src="${esc((res.value as CanvasFingerprint).dataUrl)}" alt="Canvas fingerprint preview" /><div class="collector-meta"><span>farbling=${(res.value as CanvasFingerprint).noisePoisoned ? 'yes' : 'no'}</span></div>`
      : id === 'audio' && res.value
        ? `<canvas class="wave-canvas" data-audio-wave="1" width="320" height="72"></canvas><div class="collector-meta"><span>rate=${(res.value as AudioCollectorValue).sampleRate ?? '-'}Hz</span><span>sum=${(res.value as AudioCollectorValue).sampleSum ?? '-'}</span><span>rms=${(res.value as AudioCollectorValue).rms ?? '-'}</span><span>comp=${(res.value as AudioCollectorValue).compressorUsed ? 'on' : 'off'}</span></div>`
        : id === 'webgl' && res.status === 'ok' && res.value
          ? `<div class="collector-meta"><span>${esc((res.value as WebGLFingerprint).unmaskedRenderer || (res.value as WebGLFingerprint).renderer || '-')}</span>${(res.value as WebGLFingerprint).isSoftwareRenderer ? '<span class="badge warn">SW</span>' : ''}</div>`
          : id === 'fonts' && res.status === 'ok' && res.value
            ? `<div class="collector-meta"><span>method=${esc((res.value as FontsFingerprint).method)}</span><span>detected=${(res.value as FontsFingerprint).detectedCount}/${(res.value as FontsFingerprint).testedCount}</span></div>`
            : '';
    const displayVal = id === 'canvas' && res.value ? { ...(res.value as Record<string, unknown>), dataUrl: '<omitted>' } : res.value;
    return `<div class="collector-card">
      <div class="collector-head"><span class="collector-name">${id}</span><span class="badge ${badgeCls(res.status)}">${esc(res.status)}</span></div>
      <div class="collector-meta"><span>hash: ${res.hash || '—'}</span><span>${res.durationMs}ms</span></div>${visual}
      ${res.error ? `<div class="collector-err">${esc(res.error)}</div>` : ''}
      <details data-collector-id="${esc(id)}"${openIds.has(id) ? ' open' : ''}><summary>${esc(t.details)}</summary><pre>${esc(JSON.stringify(displayVal, null, 2))}</pre></details>
    </div>`;
  }).join('');

  const { behavior: b } = snapshot;
  const hasFacade = typeof (window as unknown as { __xxfModule?: unknown }).__xxfModule !== 'undefined';
  const metrics = [
    [t.mUid, snapshot.uid], [t.mHash, snapshot.compositeHash],
    [t.mBehavior, `moves=${b.pointerMoves} clicks=${b.clicks} keys=${b.keyPresses} trusted=${Math.round(b.trustedRatio * 100)}%`],
    [t.mFacade, `window.__xxfModule · ${hasFacade ? t.mounted : t.unmounted}`]
  ].map(([k, v]) => `<div class="metric-box"><div class="metric-label">${esc(k)}</div><div class="metric-value">${esc(v)}</div></div>`).join('');

  container.innerHTML = `<div class="panel-title"><span>${esc(t.probesTitle)} (${okCount}/${ALL_COLLECTOR_IDS.length} ${esc(t.readySuffix)})</span><span class="badge ${snapshot.automationMask === 0 ? 'ok' : 'danger'}">mask 0x${snapshot.automationMask.toString(16)}</span></div>
    <div class="summary-strip" style="margin-bottom:14px;">${metrics}</div><div class="collector-grid">${cards}</div>`;

  const waveCanvas = container.querySelector<HTMLCanvasElement>('canvas[data-audio-wave="1"]');
  const av = snapshot.collectors.audio.value as AudioCollectorValue | null;
  if (waveCanvas && av?.waveformPreview?.length) drawWave(waveCanvas, av.waveformPreview);
}
