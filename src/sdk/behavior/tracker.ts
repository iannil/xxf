import type { BehaviorSummary } from '../types';

export interface BehaviorTracker {
  start(): void;
  stop(): void;
  getSummary(): BehaviorSummary;
}

interface PointerSample {
  x: number;
  y: number;
}

const MAX_POINTER_SAMPLES = 120;
const MAX_KEY_INTERVALS = 60;

export function createBehaviorTracker(): BehaviorTracker {
  let startedAt = Date.now();
  let active = false;
  let pointerMoves = 0;
  let clicks = 0;
  let keyPresses = 0;
  let scrolls = 0;
  let visibilityChanges = 0;
  let totalEvents = 0;
  let trustedEvents = 0;
  let lastPointerTs = 0;
  let lastScrollTs = 0;
  let lastKeyTs = 0;

  const pointerRing: PointerSample[] = [];
  const keyIntervals: number[] = [];

  const recordTrust = (ev: Event) => {
    totalEvents += 1;
    if (ev.isTrusted) trustedEvents += 1;
  };

  const onPointerMove = (ev: Event) => {
    const now = Date.now();
    if (now - lastPointerTs < 50) return;
    lastPointerTs = now;
    pointerMoves += 1;
    recordTrust(ev);
    const pe = ev as PointerEvent;
    if (pointerRing.length >= MAX_POINTER_SAMPLES) pointerRing.shift();
    pointerRing.push({ x: pe.clientX ?? 0, y: pe.clientY ?? 0 });
  };

  const onClick = (ev: Event) => {
    clicks += 1;
    recordTrust(ev);
  };

  const onKeyDown = (ev: Event) => {
    const now = Date.now();
    if (lastKeyTs > 0) {
      const dt = now - lastKeyTs;
      if (dt > 0 && dt < 5000) {
        if (keyIntervals.length >= MAX_KEY_INTERVALS) keyIntervals.shift();
        keyIntervals.push(dt);
      }
    }
    lastKeyTs = now;
    keyPresses += 1;
    recordTrust(ev);
  };

  const onScroll = (ev: Event) => {
    const now = Date.now();
    if (now - lastScrollTs < 50) return;
    lastScrollTs = now;
    scrolls += 1;
    recordTrust(ev);
  };

  const onVisibility = (ev: Event) => {
    visibilityChanges += 1;
    recordTrust(ev);
  };

  const computePointerEntropy = (): number => {
    if (pointerRing.length < 3) return 0;
    const bins = new Array<number>(8).fill(0);
    let count = 0;
    for (let i = 1; i < pointerRing.length; i++) {
      const dx = pointerRing[i].x - pointerRing[i - 1].x;
      const dy = pointerRing[i].y - pointerRing[i - 1].y;
      if (dx === 0 && dy === 0) continue;
      const angle = Math.atan2(dy, dx) + Math.PI; // [0, 2pi]
      const bin = Math.min(7, Math.floor((angle / (Math.PI * 2)) * 8));
      bins[bin] += 1;
      count += 1;
    }
    if (count === 0) return 0;
    let entropy = 0;
    for (const b of bins) {
      if (b > 0) {
        const p = b / count;
        entropy -= p * Math.log2(p);
      }
    }
    return Number(entropy.toFixed(3));
  };

  const computeStd = (values: number[]): number => {
    if (values.length < 2) return 0;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
    return Number(Math.sqrt(variance).toFixed(2));
  };

  const start = () => {
    if (active || typeof window === 'undefined') return;
    active = true;
    startedAt = Date.now();
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('click', onClick, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility, { passive: true });
    }
  };

  const stop = () => {
    if (!active || typeof window === 'undefined') return;
    active = false;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('click', onClick);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('scroll', onScroll);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
  };

  const getSummary = (): BehaviorSummary => ({
    dwellMs: Math.max(0, Date.now() - startedAt),
    pointerMoves,
    clicks,
    keyPresses,
    scrolls,
    visibilityChanges,
    totalEvents,
    trustedRatio: totalEvents === 0 ? 0 : Number((trustedEvents / totalEvents).toFixed(3)),
    pointerEntropy: computePointerEntropy(),
    keyIntervalStdMs: computeStd(keyIntervals)
  });

  return { start, stop, getSummary };
}
