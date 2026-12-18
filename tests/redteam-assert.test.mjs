import { describe, expect, it } from 'vitest';
import {
  VERDICT_LADDER, checkScenario, fnv1a, mulberry32, verdictMeets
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
