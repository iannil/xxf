// XXF Real Red-Team Browser CI — drives the obfuscated production bundle with
// real Playwright/CDP automation. Spec: docs/superpowers/specs/2026-12-19-xxf-redteam-ci-design.md
import { pathToFileURL } from 'node:url';

// ---------- 1. pure helpers (exported for vitest; no side effects) ----------

export const VERDICT_LADDER = ['HUMAN', 'SUSPICIOUS', 'BOT_OR_AI'];

export function verdictRank(label) {
  const i = VERDICT_LADDER.indexOf(label);
  return i === -1 ? -1 : i;
}

export function verdictMeets(label, atLeast) {
  return verdictRank(label) >= verdictRank(atLeast);
}

export function checkScenario(spec, observed) {
  const failures = [];
  const soft = [];
  const ev = spec.expectedVerdict ?? {};
  if (ev.atLeast && !verdictMeets(observed.label, ev.atLeast)) {
    failures.push(`verdict: expected at least ${ev.atLeast}, got ${observed.label}`);
  }
  if (ev.never && observed.label === ev.never) {
    failures.push(`verdict: forbidden label ${ev.never} fired`);
  }
  const codes = (observed.codes ?? []).map(String);
  for (const c of spec.requiredCodes ?? []) {
    if (!codes.includes(c)) failures.push(`missing required code ${c}`);
  }
  for (const c of spec.forbiddenCodes ?? []) {
    if (codes.includes(c)) failures.push(`forbidden code ${c} fired`);
  }
  for (const p of spec.forbiddenCodePrefixes ?? []) {
    for (const c of codes) {
      if (c.startsWith(p)) failures.push(`forbidden code ${c} matches prefix ${p}`);
    }
  }
  for (const c of spec.softCodes ?? []) {
    if (codes.includes(c)) soft.push(c);
  }
  return { pass: failures.length === 0, failures, soft };
}

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 5. entrypoint (filled in Task 2) ----------

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  console.log('[xxf-redteam] skeleton — runner lands in Task 2');
}
