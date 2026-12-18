import { ALL_COLLECTOR_IDS, type AudioCollectorValue, type RiskSnapshot } from '../../sdk';
import type { CanvasFingerprint } from '../../sdk/collectors/canvas';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

function statusBadge(status: string): string {
  const cls =
    status === 'ok'
      ? 'ok'
      : status === 'waiting-gesture' || status === 'pending'
        ? 'warn'
        : status === 'error' || status === 'timeout'
          ? 'danger'
          : 'neutral';
  return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
}

function drawWaveform(canvas: HTMLCanvasElement, samples: number[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || samples.length === 0) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(143, 163, 189, 0.25)';
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const x = (i / Math.max(1, samples.length - 1)) * w;
    const y = h / 2 - samples[i] * (h * 0.42);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

export function renderCollectorGrid(container: HTMLElement, snapshot: RiskSnapshot): void {
  const openIds = new Set<string>();
  container.querySelectorAll<HTMLDetailsElement>('details[data-collector-id][open]').forEach((el) => {
    const id = el.dataset.collectorId;
    if (id) openIds.add(id);
  });

  const okCount = ALL_COLLECTOR_IDS.filter((id) => snapshot.collectors[id].status === 'ok').length;

  const cardsHtml = ALL_COLLECTOR_IDS.map((id) => {
    const res = snapshot.collectors[id];
    let extraVisual = '';
    if (id === 'canvas' && res.status === 'ok' && res.value) {
      const cv = res.value as CanvasFingerprint;
      extraVisual = `<img class="canvas-preview" src="${cv.dataUrl}" alt="Canvas fingerprint preview" />`;
    }
    if (id === 'audio' && res.value) {
      const av = res.value as AudioCollectorValue;
      extraVisual = `
        <canvas class="wave-canvas" data-audio-wave="1" width="320" height="72"></canvas>
        <div class="collector-meta">
          <span>rate=${av.sampleRate ?? '-'}Hz</span>
          <span>sum=${av.sampleSum ?? '-'}</span>
          <span>rms=${av.rms ?? '-'}</span>
        </div>
      `;
    }

    const displayValue =
      id === 'canvas' && res.value
        ? { ...(res.value as Record<string, unknown>), dataUrl: '<omitted image preview>' }
        : res.value;

    return `
      <div class="collector-card">
        <div class="collector-head">
          <span class="collector-name">${id}</span>
          ${statusBadge(res.status)}
        </div>
        <div class="collector-meta">
          <span>hash: ${res.hash || '—'}</span>
          <span>${res.durationMs}ms</span>
        </div>
        ${extraVisual}
        ${res.error ? `<div style="color:#fca5a5;font-size:0.78rem;">${escapeHtml(res.error)}</div>` : ''}
        <details data-collector-id="${escapeHtml(id)}"${openIds.has(id) ? ' open' : ''}>
          <summary style="cursor:pointer;font-size:0.8rem;color:var(--muted);">查看采集详情</summary>
          <pre>${escapeHtml(JSON.stringify(displayValue, null, 2))}</pre>
        </details>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="panel-title">
      <span>11 项设备与浏览器指纹探针（${okCount}/${ALL_COLLECTOR_IDS.length} 就绪）</span>
      <span class="badge ${snapshot.automationMask === 0 ? 'ok' : 'danger'}">
        automationMask: 0x${snapshot.automationMask.toString(16)}
      </span>
    </div>
    <div class="summary-strip" style="margin-bottom:14px;">
      <div class="metric-box">
        <div class="metric-label">Device UID (128-bit)</div>
        <div class="metric-value">${snapshot.uid}</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Composite Fingerprint Hash</div>
        <div class="metric-value">${snapshot.compositeHash}</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Behavior Telemetry</div>
        <div class="metric-value">moves=${snapshot.behavior.pointerMoves} clicks=${snapshot.behavior.clicks} trusted=${Math.round(snapshot.behavior.trustedRatio * 100)}%</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Global Facade</div>
        <div class="metric-value">${typeof (window as unknown as { __xxfModule?: unknown }).__xxfModule !== 'undefined' ? 'window.__xxfModule ✓' : 'unmounted'}</div>
      </div>
    </div>
    <div class="collector-grid">${cardsHtml}</div>
  `;

  const waveCanvas = container.querySelector<HTMLCanvasElement>('canvas[data-audio-wave="1"]');
  const audioVal = snapshot.collectors.audio.value as AudioCollectorValue | null;
  if (waveCanvas && audioVal?.waveformPreview?.length) {
    drawWaveform(waveCanvas, audioVal.waveformPreview);
  }
}
