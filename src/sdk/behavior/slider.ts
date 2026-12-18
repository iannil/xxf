import type { SliderPoint, SliderReport, SliderSession } from '../types';
import { clamp, round, stddev } from '../core/utils';

export interface SliderAnalysisContext { approachedBeforeDrag?: boolean; }

function downsampleTrail(pts: SliderPoint[], max = 32): Array<[number, number, number]> {
  if (!pts.length) return [];
  const picked = pts.length <= max ? pts : Array.from({ length: max }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (max - 1))]);
  let accX = picked[0].x, accY = picked[0].y, accT = picked[0].t;
  return picked.map((p, i) => {
    if (!i) return [0, 0, 0] as [number, number, number];
    const dx = Math.round(p.x - accX), dy = Math.round(p.y - accY), dt = Math.round(p.t - accT);
    accX += dx; accY += dy; accT += dt;
    return [dx, dy, dt] as [number, number, number];
  });
}

export function analyzeSliderTrajectory(
  points: SliderPoint[], targetDistance: number, tolerancePx = 8, context: SliderAnalysisContext = {}
): SliderReport {
  const approachedBeforeDrag = context.approachedBeforeDrag ?? true;
  if (points.length < 2) {
    return {
      pointCount: points.length, durationMs: 0, distanceX: 0, targetDistance, completed: false,
      avgSpeedPxPerMs: 0, maxSpeedPxPerMs: 0, accelerationJitter: 0, yDeviationStd: 0, linearity: 1,
      overshootPx: 0, dtCv: 0, zeroMovementRatio: 0, approachedBeforeDrag,
      anomalies: ['insufficient-points'], humanScore: 0, compactTrail: downsampleTrail(points), points: [...points]
    };
  }

  // Trim ALL consecutive leading & trailing stationary points so bots cannot inflate durationMs
  // or inject speed=0 samples to fake acceleration jitter and bypass instant-teleport / robotic-linear.
  let startIdx = 0, endIdx = points.length - 1;
  while (endIdx > startIdx && Math.hypot(points[endIdx].x - points[endIdx - 1].x, points[endIdx].y - points[endIdx - 1].y) === 0) endIdx--;
  while (startIdx < endIdx && Math.hypot(points[startIdx + 1].x - points[startIdx].x, points[startIdx + 1].y - points[startIdx].y) === 0) startIdx++;

  const first = points[startIdx], last = points[endIdx];
  const activeCount = endIdx - startIdx + 1;
  const durationMs = Math.max(1, Math.round(last.t - first.t));
  const distanceX = round(last.x - first.x, 2);
  const speeds: number[] = [], accels: number[] = [], dts: number[] = [], yOffsets: number[] = [];
  let pathLen = 0, maxX = first.x, mvChecked = 0, zeroMv = 0;

  for (let i = startIdx; i <= endIdx; i++) {
    const p = points[i];
    yOffsets.push(p.y - first.y);
    if (p.x > maxX) maxX = p.x;
    if (i === startIdx) continue;
    const prev = points[i - 1], dt = Math.max(1, p.t - prev.t), seg = Math.hypot(p.x - prev.x, p.y - prev.y);
    pathLen += seg;
    dts.push(dt);
    const sp = seg / dt;
    speeds.push(sp);
    if (speeds.length >= 2) accels.push((sp - speeds[speeds.length - 2]) / dt);
    if (seg > 1 && typeof p.mx === 'number' && typeof p.my === 'number') {
      mvChecked += 1;
      if (p.mx === 0 && p.my === 0) zeroMv += 1;
    }
  }

  const effectiveDur = Math.max(durationMs, dts.reduce((a, b) => a + b, 0));
  const accelerationJitter = round(stddev(accels), 5), yDeviationStd = round(stddev(yOffsets), 3);
  const straightDist = Math.hypot(last.x - first.x, last.y - first.y);
  const linearity = Number.isFinite(straightDist) && Number.isFinite(pathLen) && pathLen > 0 ? clamp(round(straightDist / pathLen, 4), 0, 1) : 1;
  const overshootPx = round(Math.max(0, maxX - last.x), 2);
  const meanDt = dts.length ? dts.reduce((a, b) => a + b, 0) / dts.length : 0;
  const dtCv = meanDt > 0 ? round(stddev(dts) / meanDt, 4) : 0;
  const zeroMovementRatio = mvChecked >= 6 ? round(zeroMv / mvChecked, 3) : 0;
  const speedStd = stddev(speeds), anomalies: string[] = [];

  let score = 15 + (activeCount >= 12 ? 15 : activeCount >= 6 ? 7 : 0)
    + (speedStd > 0.05 && accelerationJitter > 0.0005 ? 20 : speedStd > 0.01 ? 8 : 0)
    + (linearity < 0.9995 || overshootPx > 0.5 ? 10 : 0);

  if (durationMs >= 220 && durationMs <= 4500) score += 22;
  else if (durationMs >= 120 && durationMs < 220) score += 8;
  else if (durationMs < 80) { score -= 12; anomalies.push('instant-teleport'); }

  if (yDeviationStd >= 0.4 && yDeviationStd <= 18) score += 22;
  else if (yDeviationStd > 0 && yDeviationStd < 0.4) score += 8;
  else if (yDeviationStd === 0 && activeCount >= 6) anomalies.push('zero-y-jitter');

  if (dts.length >= 8 && dtCv < 0.08) { score -= 26; anomalies.push('uniform-dt-cadence'); }
  if (mvChecked >= 6 && zeroMovementRatio >= 0.8) { score -= 24; anomalies.push('zero-movement-delta'); }
  if (!approachedBeforeDrag) { score -= 20; anomalies.push('no-approach-before-drag'); }
  if (yDeviationStd === 0 && speedStd < 0.02) { score = Math.min(score, 32); anomalies.push('robotic-linear'); }

  return {
    pointCount: points.length, durationMs, distanceX, targetDistance, completed: Math.abs(distanceX - targetDistance) <= tolerancePx,
    avgSpeedPxPerMs: round(Math.abs(distanceX) / effectiveDur, 4), maxSpeedPxPerMs: round(Math.max(...speeds, 0), 4),
    accelerationJitter, yDeviationStd, linearity, overshootPx, dtCv, zeroMovementRatio, approachedBeforeDrag, anomalies,
    humanScore: clamp(Math.round(score), 0, 100), compactTrail: downsampleTrail(points), points: [...points]
  };
}

export function createSliderSession(
  targetDistance: number, onComplete?: (report: SliderReport) => void, checkApproached?: (x: number, y: number) => boolean
): SliderSession {
  const pts: SliderPoint[] = [];
  let started = false, approached = true, isTouch = false;
  const ts = (t?: number) => (typeof t === 'number' ? t : Date.now());
  return {
    start(x, y, t, pointerType) {
      pts.length = 0; started = true; isTouch = pointerType === 'touch' || pointerType === 'pen';
      approached = isTouch ? true : checkApproached ? checkApproached(x, y) : true;
      pts.push({ x, y, t: ts(t) });
    },
    move(x, y, t, mx, my) {
      if (started) pts.push({ x, y, t: ts(t), ...(!isTouch && typeof mx === 'number' ? { mx } : {}), ...(!isTouch && typeof my === 'number' ? { my } : {}) });
    },
    end(x, y, t) { pts.push({ x, y, t: ts(t) }); started = false; const r = analyzeSliderTrajectory(pts, targetDistance, 8, { approachedBeforeDrag: approached }); onComplete?.(r); return r; },
    getPoints: () => [...pts]
  };
}
