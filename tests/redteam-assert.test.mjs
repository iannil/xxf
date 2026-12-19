import { describe, expect, it } from 'vitest';
import {
  VERDICT_LADDER, checkScenario, fnv1a, mulberry32, verdictMeets,
  bezierPath, humanizeTimings, addTremor
} from '../scripts/redteam-browser.mjs';

describe('verdict ladder', () => {
  it('orders HUMAN < SUSPICIOUS < BOT_OR_AI', () => {
    expect(VERDICT_LADDER).toEqual(['HUMAN', 'SUSPICIOUS', 'BOT_OR_AI']);
    expect(verdictMeets('BOT_OR_AI', 'SUSPICIOUS')).toBe(true);
    expect(verdictMeets('SUSPICIOUS', 'SUSPICIOUS')).toBe(true);
    expect(verdictMeets('HUMAN', 'SUSPICIOUS')).toBe(false);
  });
});

describe('checkScenario', () => {
  const spec = {
    expectedVerdict: { atLeast: 'BOT_OR_AI' },
    requiredCodes: ['auto.webdriver', 'bh.center_clicks'],
    softCodes: ['bh.zero_hover_dwell']
  };
  it('passes when verdict and required codes match, collects soft hits', () => {
    const r = checkScenario(spec, { label: 'BOT_OR_AI', codes: ['auto.webdriver', 'bh.center_clicks', 'bh.zero_hover_dwell'] });
    expect(r.pass).toBe(true);
    expect(r.soft).toEqual(['bh.zero_hover_dwell']);
  });
  it('fails on verdict below threshold', () => {
    expect(checkScenario(spec, { label: 'SUSPICIOUS', codes: spec.requiredCodes }).pass).toBe(false);
  });
  it('fails on missing required code; soft hits never fail', () => {
    const r = checkScenario(spec, { label: 'BOT_OR_AI', codes: ['auto.webdriver'] });
    expect(r.pass).toBe(false);
    expect(r.failures.some((f) => f.includes('bh.center_clicks'))).toBe(true);
    expect(r.soft).toEqual([]);
  });
  it('never-label + forbidden prefixes (humanized control semantics)', () => {
    const s = { expectedVerdict: { never: 'BOT_OR_AI' }, forbiddenCodePrefixes: ['bh.', 'sl.'] };
    expect(checkScenario(s, { label: 'BOT_OR_AI', codes: [] }).pass).toBe(false);
    expect(checkScenario(s, { label: 'SUSPICIOUS', codes: ['auto.headless_ua'] }).pass).toBe(true);
    expect(checkScenario(s, { label: 'SUSPICIOUS', codes: ['bh.center_clicks'] }).pass).toBe(false);
    expect(checkScenario(s, { label: 'SUSPICIOUS', codes: ['sl.uniform_dt'] }).pass).toBe(false);
  });
  it('forbiddenCodes exact match fails', () => {
    const s = { forbiddenCodes: ['bh.untrusted_events'] };
    expect(checkScenario(s, { label: 'SUSPICIOUS', codes: ['bh.untrusted_events'] }).pass).toBe(false);
  });
});

describe('deterministic primitives', () => {
  it('fnv1a: empty-string basis + determinism', () => {
    expect(fnv1a('')).toBe(0x811c9dc5);
    expect(fnv1a('xxf')).toBe(fnv1a('xxf'));
    expect(fnv1a('a')).not.toBe(fnv1a('b'));
  });
  it('mulberry32: reproducible, in [0,1), seed-sensitive', () => {
    const a = mulberry32(42);
    const seq = Array.from({ length: 8 }, () => a());
    // Brief verbatim form `mulberry32(42)()` built a fresh PRNG per element; draw
    // from one replay instance instead so this checks same-seed reproducibility.
    const b = mulberry32(42);
    const c = mulberry32(43);
    expect(seq).toEqual(Array.from({ length: 8 }, () => b()));
    expect(seq.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(Array.from({ length: 8 }, () => c())).not.toEqual(seq);
  });
});

describe('humanizer geometry', () => {
  it('bezierPath starts at p0 and lands exactly on p1 (with overshoot correction)', () => {
    const rng = mulberry32(7);
    const p0 = { x: 10, y: 10 }, p1 = { x: 200, y: 150 };
    const pts = bezierPath(p0, p1, { segments: 20, overshootPx: 15, rng });
    expect(pts[0].x).toBeCloseTo(p0.x, 6);
    expect(pts[0].y).toBeCloseTo(p0.y, 6);
    expect(pts[pts.length - 1].x).toBeCloseTo(p1.x, 6);
    expect(pts[pts.length - 1].y).toBeCloseTo(p1.y, 6);
    expect(pts.length).toBe(20 + 1 + 4); // bezier + corrective return
  });
  it('bezierPath is deterministic for a seeded rng', () => {
    const a = bezierPath({ x: 0, y: 0 }, { x: 300, y: 200 }, { segments: 12, rng: mulberry32(9) });
    const b = bezierPath({ x: 0, y: 0 }, { x: 300, y: 200 }, { segments: 12, rng: mulberry32(9) });
    expect(a).toEqual(b);
  });
  it('humanizeTimings stay in [minMs, maxMs] and are deterministic', () => {
    const t = humanizeTimings(20, mulberry32(3), { minMs: 12, maxMs: 24 });
    expect(t.every((v) => v >= 12 && v <= 24)).toBe(true);
    expect(t).toEqual(humanizeTimings(20, mulberry32(3), { minMs: 12, maxMs: 24 }));
  });
  it('addTremor keeps deterministic y offsets within a small band', () => {
    const base = Array.from({ length: 30 }, (_, i) => ({ x: i * 10, y: 100 }));
    const t = addTremor(base, mulberry32(11), { ampPx: 1.5, walkPx: 2 });
    expect(t).toEqual(addTremor(base, mulberry32(11), { ampPx: 1.5, walkPx: 2 }));
    expect(t.every((p, i) => Math.abs(p.y - 100) <= 1.5 + 2 + 0.01)).toBe(true);
    expect(t.every((p, i) => Math.abs(p.x - base[i].x) < 1e-9)).toBe(true);
  });
});
