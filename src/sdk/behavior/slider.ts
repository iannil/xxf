import type { SliderPoint, SliderReport, SliderSession } from '../types';

function stddev(nums: number[]): number {
  if (nums.length < 2) return 0;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((acc, v) => acc + (v - mean) ** 2, 0) / nums.length;
  return Math.sqrt(variance);
}

function downsampleTrail(points: SliderPoint[], maxPoints = 32): Array<[number, number, number]> {
  if (points.length === 0) return [];
  const picked: SliderPoint[] = [];
  if (points.length <= maxPoints) {
    picked.push(...points);
  } else {
    for (let i = 0; i < maxPoints; i++) {
      const idx = Math.round((i * (points.length - 1)) / (maxPoints - 1));
      picked.push(points[idx]);
    }
  }
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i < picked.length; i++) {
    const prev = i === 0 ? picked[0] : picked[i - 1];
    out.push([
      Math.round(picked[i].x - prev.x),
      Math.round(picked[i].y - prev.y),
      Math.round(picked[i].t - prev.t)
    ]);
  }
  return out;
}

export function analyzeSliderTrajectory(
  points: SliderPoint[],
  targetDistance: number,
  tolerancePx = 8
): SliderReport {
  if (points.length < 2) {
    return {
      pointCount: points.length,
      durationMs: 0,
      distanceX: 0,
      targetDistance,
      completed: false,
      avgSpeedPxPerMs: 0,
      maxSpeedPxPerMs: 0,
      accelerationJitter: 0,
      yDeviationStd: 0,
      linearity: 1,
      overshootPx: 0,
      humanScore: 0,
      compactTrail: downsampleTrail(points),
      points: [...points]
    };
  }

  const first = points[0];
  const last = points[points.length - 1];
  const durationMs = Math.max(1, Math.round(last.t - first.t));
  const distanceX = Number((last.x - first.x).toFixed(2));
  const completed = Math.abs(distanceX - targetDistance) <= tolerancePx;

  const speeds: number[] = [];
  const accels: number[] = [];
  const yOffsets: number[] = [];
  let pathLength = 0;
  let maxX = first.x;

  for (let i = 0; i < points.length; i++) {
    yOffsets.push(points[i].y - first.y);
    if (points[i].x > maxX) maxX = points[i].x;
    if (i > 0) {
      const dx = points[i].x - points[i - 1].x;
      const dy = points[i].y - points[i - 1].y;
      const dt = Math.max(1, points[i].t - points[i - 1].t);
      const seg = Math.hypot(dx, dy);
      pathLength += seg;
      // Ignore trailing stationary pointerup/release at the exact last move coordinate
      // so it does not synthesize false velocity/acceleration variance on linear drags.
      if (!(i === points.length - 1 && seg === 0)) {
        const speed = seg / dt;
        speeds.push(speed);
        if (speeds.length >= 2) {
          accels.push((speeds[speeds.length - 1] - speeds[speeds.length - 2]) / dt);
        }
      }
    }
  }

  const avgSpeedPxPerMs = Number((Math.abs(distanceX) / durationMs).toFixed(4));
  const maxSpeedPxPerMs = Number(Math.max(...speeds, 0).toFixed(4));
  const accelerationJitter = Number(stddev(accels).toFixed(5));
  const yDeviationStd = Number(stddev(yOffsets).toFixed(3));
  const straightDist = Math.hypot(last.x - first.x, last.y - first.y);
  const linearity = pathLength > 0 ? Number((straightDist / pathLength).toFixed(4)) : 1;
  const overshootPx = Number(Math.max(0, maxX - last.x).toFixed(2));

  // Transparent heuristic score (0..100) for behavioral risk feature
  let score = 15;
  // 1. Realistic duration window (200ms..4500ms)
  if (durationMs >= 220 && durationMs <= 4500) score += 22;
  else if (durationMs >= 120 && durationMs < 220) score += 8;
  else if (durationMs < 80) score -= 12;

  // 2. Sample density
  if (points.length >= 12) score += 15;
  else if (points.length >= 6) score += 7;

  // 3. Natural Y micro-jitter (robots often have yDeviationStd === 0)
  if (yDeviationStd >= 0.4 && yDeviationStd <= 18) score += 22;
  else if (yDeviationStd > 0 && yDeviationStd < 0.4) score += 8;

  // 4. Velocity/acceleration variance (ease-in / ease-out vs constant velocity)
  const speedStd = stddev(speeds);
  if (speedStd > 0.05 && accelerationJitter > 0.0005) score += 20;
  else if (speedStd > 0.01) score += 8;

  // 5. Mild non-linearity or micro-overshoot
  if (linearity < 0.9995 || overshootPx > 0.5) score += 10;

  // Hard penalty for completely uniform zero-Y robotic line
  if (yDeviationStd === 0 && speedStd < 0.02) {
    score = Math.min(score, 32);
  }

  const humanScore = Math.max(0, Math.min(100, Math.round(score)));

  return {
    pointCount: points.length,
    durationMs,
    distanceX,
    targetDistance,
    completed,
    avgSpeedPxPerMs,
    maxSpeedPxPerMs,
    accelerationJitter,
    yDeviationStd,
    linearity,
    overshootPx,
    humanScore,
    compactTrail: downsampleTrail(points),
    points: [...points]
  };
}

export function createSliderSession(
  targetDistance: number,
  onComplete?: (report: SliderReport) => void
): SliderSession {
  const points: SliderPoint[] = [];
  let started = false;

  const now = (t?: number) => (typeof t === 'number' ? t : Date.now());

  return {
    start(x: number, y: number, t?: number) {
      points.length = 0;
      started = true;
      points.push({ x, y, t: now(t) });
    },
    move(x: number, y: number, t?: number) {
      if (!started) return;
      points.push({ x, y, t: now(t) });
    },
    end(x: number, y: number, t?: number) {
      if (!started) {
        points.push({ x, y, t: now(t) });
      } else {
        points.push({ x, y, t: now(t) });
        started = false;
      }
      const report = analyzeSliderTrajectory(points, targetDistance);
      onComplete?.(report);
      return report;
    },
    getPoints: () => [...points]
  };
}
