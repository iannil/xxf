import type { RiskSDK, SliderReport } from '../../sdk';

function drawTrail(canvas: HTMLCanvasElement, report: SliderReport | null): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!report || report.points.length < 2) {
    ctx.fillStyle = '#64748b';
    ctx.font = '12px monospace';
    ctx.fillText('拖动滑块或点击“模拟脚本直线拖动”以绘制轨迹', 12, h / 2);
    return;
  }

  const pts = report.points;
  const t0 = pts[0].t;
  const dur = Math.max(1, pts[pts.length - 1].t - t0);
  const y0 = pts[0].y;
  const maxX = Math.max(1, report.targetDistance + 30);

  // X progress curve (cyan)
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const px = ((p.t - t0) / dur) * (w - 20) + 10;
    const py = h - 14 - Math.min(1, Math.max(0, (p.x - pts[0].x) / maxX)) * (h - 28);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();

  // Y deviation curve (amber)
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const px = ((p.t - t0) / dur) * (w - 20) + 10;
    const dy = Math.max(-25, Math.min(25, p.y - y0));
    const py = h / 2 + dy * 1.4;
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
}

export function mountSliderLab(
  container: HTMLElement,
  getSdk: () => RiskSDK,
  onReport: (report: SliderReport) => void
): void {
  let targetDistance = 210;

  container.innerHTML = `
    <div class="panel-title">
      <span>滑块验证码轨迹采集实验室</span>
      <div class="btn-row">
        <button id="btn-sim-bot">模拟脚本直线拖动</button>
        <button id="btn-reset-slider">重置目标</button>
      </div>
    </div>
    <div style="font-size:0.84rem;color:var(--muted);">
      将滑块拖入黄色虚线框内，实时采集 (x, y, t) 序列并注入下一份 <code>XXF token</code> 与 <code>xxf-bh</code>。
    </div>
    <div class="slider-track" id="slider-track">
      <div class="slider-fill" id="slider-fill"></div>
      <div class="slider-target" id="slider-target"></div>
      <div class="slider-thumb" id="slider-thumb">➜</div>
    </div>
    <canvas class="trail-canvas" id="trail-canvas" width="520" height="110"></canvas>
    <div class="summary-strip" id="slider-metrics" style="margin-top:10px;"></div>
  `;

  const track = container.querySelector<HTMLDivElement>('#slider-track')!;
  const fill = container.querySelector<HTMLDivElement>('#slider-fill')!;
  const targetEl = container.querySelector<HTMLDivElement>('#slider-target')!;
  const thumb = container.querySelector<HTMLDivElement>('#slider-thumb')!;
  const trailCanvas = container.querySelector<HTMLCanvasElement>('#trail-canvas')!;
  const metricsEl = container.querySelector<HTMLDivElement>('#slider-metrics')!;

  const positionTarget = () => {
    const maxTrack = Math.max(40, track.clientWidth - 54);
    targetDistance = Math.round(maxTrack * (0.55 + Math.random() * 0.35));
    targetEl.style.left = `${targetDistance}px`;
    thumb.style.left = '3px';
    fill.style.width = '0px';
  };

  const clampToTrack = () => {
    if (track.clientWidth <= 0) return;
    const maxTrack = Math.max(40, track.clientWidth - 54);
    targetDistance = Math.min(maxTrack, Math.max(40, targetDistance));
    targetEl.style.left = `${targetDistance}px`;

    const maxOffset = Math.max(1, track.clientWidth - 48);
    const currentLeft = parseFloat(thumb.style.left || '3');
    if (Number.isFinite(currentLeft)) {
      const clampedOffset = Math.max(0, Math.min(maxOffset, currentLeft - 3));
      thumb.style.left = `${3 + clampedOffset}px`;
      fill.style.width = clampedOffset > 0 ? `${clampedOffset + 20}px` : '0px';
    }
  };

  const renderReport = (report: SliderReport | null) => {
    drawTrail(trailCanvas, report);
    if (!report) {
      metricsEl.innerHTML = '';
      return;
    }
    const scoreCls = report.humanScore >= 70 ? 'ok' : report.humanScore >= 45 ? 'warn' : 'danger';
    const anomalyText = report.anomalies.length > 0 ? report.anomalies.join(', ') : 'none';
    metricsEl.innerHTML = `
      <div class="metric-box">
        <div class="metric-label">Human Score</div>
        <div class="metric-value"><span class="badge ${scoreCls}">${report.humanScore} / 100</span></div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Duration / dt CV</div>
        <div class="metric-value">${report.durationMs}ms · ${report.pointCount}pts · dtCv=${report.dtCv}</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Y-Jitter / Zero MoveXY</div>
        <div class="metric-value">std=${report.yDeviationStd}px · zm=${Math.round(report.zeroMovementRatio * 100)}%</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Anomalies / Align</div>
        <div class="metric-value">${report.completed ? 'ALIGNED ✓' : 'MISSED'} · ${anomalyText}</div>
      </div>
    `;
  };

  let dragging = false;
  let startClientX = 0;
  let resetTimer: ReturnType<typeof setTimeout> | null = null;
  let activeSession: ReturnType<RiskSDK['createSliderSession']> | null = null;

  const clearResetTimer = () => {
    if (resetTimer !== null) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
  };

  const scheduleThumbReturn = () => {
    clearResetTimer();
    resetTimer = setTimeout(() => {
      resetTimer = null;
      if (!dragging) {
        thumb.style.left = '3px';
        fill.style.width = '0px';
      }
    }, 650);
  };

  thumb.addEventListener('pointerdown', (ev) => {
    clearResetTimer();
    dragging = true;
    startClientX = ev.clientX;
    thumb.style.left = '3px';
    fill.style.width = '0px';
    thumb.setPointerCapture(ev.pointerId);
    activeSession = getSdk().createSliderSession(targetDistance);
    activeSession.start(ev.clientX, ev.clientY, ev.timeStamp);
  });

  thumb.addEventListener('pointermove', (ev) => {
    if (!dragging || !activeSession) return;
    const maxOffset = Math.max(1, track.clientWidth - 48);
    const dx = Math.max(0, Math.min(maxOffset, ev.clientX - startClientX));
    thumb.style.left = `${3 + dx}px`;
    fill.style.width = `${dx + 20}px`;
    activeSession.move(ev.clientX, ev.clientY, ev.timeStamp, ev.movementX, ev.movementY);
  });

  const finishDrag = (ev: PointerEvent) => {
    if (!dragging || !activeSession) return;
    dragging = false;
    const report = activeSession.end(ev.clientX, ev.clientY, ev.timeStamp);
    activeSession = null;
    renderReport(report);
    onReport(report);
    scheduleThumbReturn();
  };

  thumb.addEventListener('pointerup', finishDrag);
  thumb.addEventListener('pointercancel', finishDrag);

  container.querySelector('#btn-reset-slider')?.addEventListener('click', () => {
    clearResetTimer();
    positionTarget();
    renderReport(null);
  });

  container.querySelector('#btn-sim-bot')?.addEventListener('click', () => {
    clearResetTimer();
    const session = getSdk().createSliderSession(targetDistance);
    const t0 = performance.now();
    session.start(0, 24, t0);
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
      session.move((targetDistance * i) / steps, 24, t0 + i * 9, 0, 0);
    }
    const report = session.end(targetDistance, 24, t0 + (steps + 1) * 9);
    const maxOffset = Math.max(1, track.clientWidth - 48);
    const visualOffset = Math.min(maxOffset, Math.max(0, targetDistance));
    thumb.style.left = `${3 + visualOffset}px`;
    fill.style.width = `${visualOffset + 20}px`;
    renderReport(report);
    onReport(report);
    scheduleThumbReturn();
  });

  window.addEventListener('resize', clampToTrack);

  requestAnimationFrame(() => {
    positionTarget();
    drawTrail(trailCanvas, null);
  });
}
