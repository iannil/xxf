import type { RiskSDK, SliderReport } from '../../sdk';
import { DICT, type Copy } from '../i18n';

function drawTrail(canvas: HTMLCanvasElement, report: SliderReport | null, hint: string): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  if (!report || report.points.length < 2) {
    ctx.fillStyle = '#8f8e88'; ctx.font = '12px ui-monospace, monospace'; ctx.fillText(hint, 14, h / 2 + 4); return;
  }
  ctx.strokeStyle = '#e5e4df'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  const pts = report.points, t0 = pts[0].t, dur = Math.max(1, pts[pts.length - 1].t - t0), maxX = Math.max(1, report.targetDistance + 30);
  for (const [color, lw, yFn] of [
    ['#18181b', 1.8, (p: (typeof pts)[number]) => h - 14 - Math.min(1, Math.max(0, (p.x - pts[0].x) / maxX)) * (h - 28)],
    ['#8a5a00', 1.3, (p: (typeof pts)[number]) => h / 2 + Math.max(-25, Math.min(25, p.y - pts[0].y)) * 1.4]
  ] as const) {
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath();
    pts.forEach((p, i) => { const px = ((p.t - t0) / dur) * (w - 20) + 10, py = yFn(p); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke();
  }
}

export function mountSliderLab(
  container: HTMLElement, getSdk: () => RiskSDK, onReport: (r: SliderReport) => void, getCopy: () => Copy = () => DICT.zh
): { destroy: () => void; setLang: () => void } {
  let targetDist = 210, dragging = false, startX = 0, resetTimer: ReturnType<typeof setTimeout> | null = null;
  let session: ReturnType<RiskSDK['createSliderSession']> | null = null, lastRep: SliderReport | null = null;

  container.innerHTML = `<div class="panel-title"><span id="slider-title"></span><div class="btn-row"><button id="btn-sim-bot"></button><button id="btn-sim-noise"></button><button id="btn-reset-slider"></button></div></div>
    <p class="panel-sub" id="slider-sub"></p>
    <div class="slider-track" id="slider-track"><div class="slider-fill" id="slider-fill"></div><div class="slider-target" id="slider-target"></div><div class="slider-thumb" id="slider-thumb">&rarr;</div></div>
    <canvas class="trail-canvas" id="trail-canvas" width="520" height="112"></canvas><div class="summary-strip" id="slider-metrics" style="margin-top:12px;"></div>`;

  const q = <T extends HTMLElement>(s: string) => container.querySelector<T>(s)!;
  const track = q<HTMLDivElement>('#slider-track'), fill = q<HTMLDivElement>('#slider-fill');
  const targetEl = q<HTMLDivElement>('#slider-target'), thumb = q<HTMLDivElement>('#slider-thumb');
  const canvas = q<HTMLCanvasElement>('#trail-canvas'), metricsEl = q<HTMLDivElement>('#slider-metrics');
  const setThumb = (dx: number) => { thumb.style.left = `${3 + dx}px`; fill.style.width = dx > 0 ? `${dx + 20}px` : '0px'; };
  const clearTimer = () => { if (resetTimer !== null) { clearTimeout(resetTimer); resetTimer = null; } };
  const scheduleReturn = () => { clearTimer(); resetTimer = setTimeout(() => { resetTimer = null; if (!dragging) setThumb(0); }, 650); };

  const positionTarget = () => { targetDist = Math.round(Math.max(40, track.clientWidth - 54) * (0.55 + Math.random() * 0.35)); targetEl.style.left = `${targetDist}px`; setThumb(0); };
  const clampToTrack = () => {
    if (track.clientWidth <= 0) return;
    targetDist = Math.min(Math.max(40, track.clientWidth - 54), Math.max(40, targetDist));
    targetEl.style.left = `${targetDist}px`;
    const cur = parseFloat(thumb.style.left || '3');
    if (Number.isFinite(cur)) setThumb(Math.max(0, Math.min(Math.max(1, track.clientWidth - 48), cur - 3)));
  };

  const renderReport = (r: SliderReport | null) => {
    lastRep = r;
    const t = getCopy();
    drawTrail(canvas, r, t.canvasHint);
    if (!r) { metricsEl.innerHTML = ''; return; }
    const cls = r.humanScore >= 70 ? 'ok' : r.humanScore >= 45 ? 'warn' : 'danger';
    metricsEl.innerHTML = [
      [t.mHuman, `<span class="badge ${cls}">${r.humanScore} / 100</span>`],
      [t.mDur, `${r.durationMs}ms · ${r.pointCount}pts · dtCv=${r.dtCv}`],
      [t.mJitter, `std=${r.yDeviationStd}px · flip=${Math.round(r.ySignFlipRatio * 100)}% · zm=${Math.round(r.zeroMovementRatio * 100)}%`],
      [t.mAnom, `${r.completed ? t.aligned : t.missed} · ${r.anomalies.join(', ') || t.none}`]
    ].map(([k, v]) => `<div class="metric-box"><div class="metric-label">${k}</div><div class="metric-value">${v}</div></div>`).join('');
  };

  const setLang = () => {
    const t = getCopy();
    q('#slider-title').textContent = t.sliderTitle; q('#slider-sub').textContent = t.sliderSub;
    q('#btn-sim-bot').textContent = t.btnSimBot; q('#btn-sim-noise').textContent = t.btnSimNoise;
    q('#btn-reset-slider').textContent = t.btnReset;
    renderReport(lastRep);
  };

  thumb.addEventListener('pointerdown', (ev) => {
    clearTimer(); dragging = true; startX = ev.clientX; setThumb(0); thumb.setPointerCapture(ev.pointerId);
    session = getSdk().createSliderSession(targetDist); session.start(ev.clientX, ev.clientY, ev.timeStamp, ev.pointerType);
  });
  thumb.addEventListener('pointermove', (ev) => {
    if (!dragging || !session) return;
    setThumb(Math.max(0, Math.min(Math.max(1, track.clientWidth - 48), ev.clientX - startX)));
    const touch = ev.pointerType === 'touch' || ev.pointerType === 'pen';
    session.move(ev.clientX, ev.clientY, ev.timeStamp, touch ? undefined : ev.movementX, touch ? undefined : ev.movementY);
  });
  const finishDrag = (ev: PointerEvent) => {
    if (!dragging || !session) return;
    dragging = false;
    const report = session.end(ev.clientX, ev.clientY, ev.timeStamp);
    session = null; renderReport(report); onReport(report); scheduleReturn();
  };
  thumb.addEventListener('pointerup', finishDrag);
  thumb.addEventListener('pointercancel', finishDrag);
  q('#btn-reset-slider').addEventListener('click', () => { clearTimer(); positionTarget(); renderReport(null); });
  q('#btn-sim-bot').addEventListener('click', () => {
    clearTimer();
    const s = getSdk().createSliderSession(targetDist), t0 = performance.now();
    s.start(0, 24, t0);
    for (let i = 1; i <= 20; i++) s.move((targetDist * i) / 20, 24, t0 + i * 9, 0, 0);
    const report = s.end(targetDist, 24, t0 + 189);
    setThumb(Math.min(Math.max(1, track.clientWidth - 48), Math.max(0, targetDist)));
    renderReport(report); onReport(report); scheduleReturn();
  });
  q('#btn-sim-noise').addEventListener('click', () => {
    clearTimer();
    const s = getSdk().createSliderSession(targetDist), t0 = performance.now();
    s.start(0, 24, t0);
    for (let i = 1; i <= 20; i++) s.move((targetDist * i) / 20, 24 + (i % 2 === 0 ? 2 : -2), t0 + i * 25 + (i % 3), 0, 0);
    const report = s.end(targetDist, 24, t0 + 528);
    setThumb(Math.min(Math.max(1, track.clientWidth - 48), Math.max(0, targetDist)));
    renderReport(report); onReport(report); scheduleReturn();
  });
  window.addEventListener('resize', clampToTrack);
  setLang();
  requestAnimationFrame(() => { positionTarget(); drawTrail(canvas, lastRep, getCopy().canvasHint); });
  return { destroy: () => { clearTimer(); window.removeEventListener('resize', clampToTrack); }, setLang };
}
