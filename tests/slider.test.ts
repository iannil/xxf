import { describe, expect, it } from 'vitest';
import { analyzeSliderTrajectory, createSliderSession } from '../src/sdk/behavior/slider';
import type { SliderPoint, SliderReport } from '../src/sdk/types';

describe('behavior/slider', () => {
  it('scores a realistic curved human drag high (>70)', () => {
    let reported: SliderReport | null = null;
    const session = createSliderSession(220, (r) => {
      reported = r;
    });

    // Ease-in-out curve with slight natural Y drift & slight overshoot
    session.start(10, 40, 1000);
    const totalSteps = 28;
    for (let i = 1; i <= totalSteps; i++) {
      const p = i / totalSteps;
      const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      const overshoot = i === totalSteps - 2 ? 4 : i === totalSteps - 1 ? 2 : 0;
      const x = 10 + eased * 220 + overshoot;
      const y = 40 + Math.sin(p * Math.PI * 2.5) * 3.5 + (i % 3 === 0 ? 0.8 : -0.4);
      const t = 1000 + i * 24 + (i % 4) * 3;
      session.move(x, y, t);
    }
    const report = session.end(230, 41.2, 1740);

    expect(reported).toEqual(report);
    expect(report.completed).toBe(true);
    expect(report.humanScore).toBeGreaterThanOrEqual(70);
    expect(report.yDeviationStd).toBeGreaterThan(0.5);
    expect(report.compactTrail.length).toBeLessThanOrEqual(32);
  });

  it('penalizes robotic constant-speed zero-jitter linear drag (<45)', () => {
    const session = createSliderSession(220);
    session.start(0, 50, 1000);
    for (let i = 1; i <= 20; i++) {
      session.move(i * 11, 50, 1000 + i * 10);
    }
    const report = session.end(220, 50, 1210);

    expect(report.completed).toBe(true);
    expect(report.yDeviationStd).toBe(0);
    expect(report.humanScore).toBeLessThan(45);
  });

  it('penalizes instant teleport drag (<30)', () => {
    const session = createSliderSession(200);
    session.start(0, 0, 1000);
    const report = session.end(200, 0, 1015);
    expect(report.durationMs).toBe(15);
    expect(report.humanScore).toBeLessThan(30);
  });

  it('handles edge cases: <2 points, move before start, downsampling >32 points, and incomplete distance', () => {
    const emptyReport = analyzeSliderTrajectory([], 200);
    expect(emptyReport.pointCount).toBe(0);
    expect(emptyReport.completed).toBe(false);
    expect(emptyReport.humanScore).toBe(0);
    expect(emptyReport.compactTrail).toEqual([]);

    const singleReport = analyzeSliderTrajectory([{ x: 10, y: 20, t: 1000 }], 200);
    expect(singleReport.pointCount).toBe(1);
    expect(singleReport.completed).toBe(false);
    expect(singleReport.humanScore).toBe(0);

    const session = createSliderSession(200);
    // move before start is ignored
    session.move(50, 50, 1010);
    expect(session.getPoints()).toEqual([]);

    // > 32 points should downsample compactTrail to 32 while keeping all points
    const manyPoints: SliderPoint[] = [];
    for (let i = 0; i < 60; i++) {
      manyPoints.push({ x: i * 2, y: 10 + Math.sin(i / 4) * 2, t: 1000 + i * 15 });
    }
    const manyReport = analyzeSliderTrajectory(manyPoints, 200);
    expect(manyReport.pointCount).toBe(60);
    expect(manyReport.points.length).toBe(60);
    expect(manyReport.compactTrail.length).toBe(32);
    expect(manyReport.completed).toBe(false);
  });

  it('flags synthetic curved drag with uniform dt cadence, zero movementX/Y, and no prior pointer approach', () => {
    const session = createSliderSession(220, undefined, () => false);
    session.start(10, 40, 1000);
    const totalSteps = 20;
    for (let i = 1; i <= totalSteps; i++) {
      const p = i / totalSteps;
      const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      const x = 10 + eased * 220;
      const y = 40 + Math.sin(p * Math.PI * 2) * 3;
      // Uniform 25ms cadence + CDP zero movementX/Y
      session.move(x, y, 1000 + i * 25, 0, 0);
    }
    const report = session.end(230, 40, 1000 + (totalSteps + 1) * 25);

    expect(report.dtCv).toBeLessThan(0.08);
    expect(report.zeroMovementRatio).toBeGreaterThanOrEqual(0.8);
    expect(report.approachedBeforeDrag).toBe(false);
    expect(report.anomalies).toEqual(
      expect.arrayContaining(['uniform-dt-cadence', 'zero-movement-delta', 'no-approach-before-drag'])
    );
    expect(report.humanScore).toBeLessThan(45);
  });
});

// Real-device-form touch trail: compositor-cadence dt (16.7ms, integer-rounded),
// eased X over 210px, single-hump bezier Y (±3.5px). No mx/my — touch has no
// hardware movement deltas. This is the FPR measurement shape (touch-FPR spec §2.1).
function realDeviceTouchTrail(): SliderPoint[] {
  const pts: SliderPoint[] = [{ x: 10, y: 40, t: 1000 }];
  const totalSteps = 28;
  for (let i = 1; i <= totalSteps; i++) {
    const p = i / totalSteps;
    const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    pts.push({
      x: 10 + eased * 210,
      y: 40 + Math.sin(p * Math.PI) * 3.5,
      t: 1000 + Math.round(i * 16.7)
    });
  }
  return pts;
}

describe('touch FPR — uniform-dt is a mouse-only signal (v1.5.0)', () => {
  const trail = realDeviceTouchTrail();

  it('MEASUREMENT (pre-fix pin): a real-device-form touch trail trips uniform-dt-cadence under the legacy context', () => {
    // dtCv from integer-rounded 16.7ms cadence ≈ 0.03 < 0.08 → the dtCv-only check
    // (slider.ts:103) fires on what a real phone produces. If this EVER fails,
    // the analyzer has unseen gating and the fix premise is wrong — STOP per spec §2.1.
    const r = analyzeSliderTrajectory(trail, 210, 8, { approachedBeforeDrag: true });
    expect(r.dtCv).toBeLessThan(0.08);
    expect(r.anomalies).toContain('uniform-dt-cadence');
    expect(r.humanScore).toBeGreaterThanOrEqual(60); // geometry is human-form; only the dt check fires
  });

  it('isTouch context gates the uniform-dt check; geometry checks stay armed', () => {
    const r = analyzeSliderTrajectory(trail, 210, 8, { approachedBeforeDrag: true, isTouch: true });
    expect(r.anomalies).not.toContain('uniform-dt-cadence');
    expect(r.anomalies).toEqual([]);
    expect(r.humanScore).toBeGreaterThanOrEqual(80);
  });

  it('mouse signal semantics preserved: jittered-dt touch stays clean, uniform-dt mouse still fires', () => {
    // hand-jittered dt (10/11ms alternating) touch trail → dtCv >= 0.08 → nothing to gate, still clean
    const jitterPts: SliderPoint[] = trail.map((p, i) => ({ ...p, t: 1000 + i * 10 + (i % 4 === 3 ? 1 : 0) }));
    const rj = analyzeSliderTrajectory(jitterPts, 210, 8, { approachedBeforeDrag: true, isTouch: true });
    expect(rj.anomalies).toEqual([]);
    // mouse-form uniform-dt trail with isTouch false → check still runs (signal kept)
    const rm = analyzeSliderTrajectory(trail, 210, 8, { approachedBeforeDrag: true, isTouch: false });
    expect(rm.anomalies).toContain('uniform-dt-cadence');
  });
});
