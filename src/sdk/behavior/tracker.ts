import type { BehaviorSummary } from '../types';

export interface BehaviorTracker {
  start(): void;
  stop(): void;
  getSummary(): BehaviorSummary;
  hasRecentApproach(x: number, y: number, now?: number): boolean;
}

interface PointerSample {
  x: number;
  y: number;
}

interface RawPointerSample {
  x: number;
  y: number;
  t: number;
}

const MAX_POINTER_SAMPLES = 120;
const MAX_RAW_APPROACH_SAMPLES = 24;
const MAX_KEY_INTERVALS = 60;
const TELEPORT_CLICK_PX = 120;
const TELEPORT_MOVE_PX = 260;
const APPROACH_WINDOW_MS = 600;
const CLICK_APPROACH_WINDOW_MS = 350;
const CENTER_TOLERANCE_PX = 1.5;

export function createBehaviorTracker(onSignalChange?: () => void): BehaviorTracker {
  let startedAt = Date.now();
  let active = false;
  let pointerMoves = 0;
  let rawPointerMoves = 0;
  let zeroMovementMoves = 0;
  let clicks = 0;
  let measurableClicks = 0;
  let keyPresses = 0;
  let scrolls = 0;
  let visibilityChanges = 0;
  let totalEvents = 0;
  let trustedEvents = 0;
  let teleportCount = 0;
  let clickWithoutApproachCount = 0;
  let centerClickCount = 0;

  let lastPointerTs = 0;
  let lastScrollTs = 0;
  let lastKeyTs = 0;
  let lastNotifyTs = 0;
  let lastRawPointer: RawPointerSample | null = null;

  const pointerRing: PointerSample[] = [];
  const approachRing: RawPointerSample[] = [];
  const keyIntervals: number[] = [];

  const emitChange = (immediate = false) => {
    if (!onSignalChange) return;
    const now = Date.now();
    if (immediate || now - lastNotifyTs >= 250) {
      lastNotifyTs = now;
      onSignalChange();
    }
  };

  const recordTrust = (ev: Event) => {
    totalEvents += 1;
    if (ev.isTrusted) trustedEvents += 1;
  };

  const onPointerMove = (ev: Event) => {
    const now = Date.now();
    const pe = ev as PointerEvent & { movementX?: number; movementY?: number };
    const x = pe.clientX ?? 0;
    const y = pe.clientY ?? 0;

    // Unthrottled low-level pointer kinematics (detects CDP movementX/Y === 0 & instant jumps)
    if (lastRawPointer) {
      const dist = Math.hypot(x - lastRawPointer.x, y - lastRawPointer.y);
      const dt = now - lastRawPointer.t;
      if (dist > 0.5) {
        rawPointerMoves += 1;
        const hasMovementFields = typeof pe.movementX === 'number' && typeof pe.movementY === 'number';
        const zeroMovement = hasMovementFields && pe.movementX === 0 && pe.movementY === 0;
        if (zeroMovement) {
          zeroMovementMoves += 1;
        }
        if (dt <= 120 && dist > TELEPORT_MOVE_PX && zeroMovement) {
          teleportCount += 1;
        }
      }
    }
    lastRawPointer = { x, y, t: now };
    if (approachRing.length >= MAX_RAW_APPROACH_SAMPLES) approachRing.shift();
    approachRing.push(lastRawPointer);

    // Throttled summary ring (preserves 50ms throttle contract)
    if (now - lastPointerTs < 50) return;
    lastPointerTs = now;
    pointerMoves += 1;
    recordTrust(ev);
    if (pointerRing.length >= MAX_POINTER_SAMPLES) pointerRing.shift();
    pointerRing.push({ x, y });
    emitChange(false);
  };

  const onClick = (ev: Event) => {
    clicks += 1;
    recordTrust(ev);

    const me = ev as MouseEvent;
    const cx = me.clientX ?? 0;
    const cy = me.clientY ?? 0;
    const isKeyboardSyntheticClick = cx === 0 && cy === 0 && me.detail === 0;

    if (!isKeyboardSyntheticClick) {
      const now = Date.now();
      if (!lastRawPointer || now - lastRawPointer.t > CLICK_APPROACH_WINDOW_MS) {
        clickWithoutApproachCount += 1;
      } else {
        const dist = Math.hypot(cx - lastRawPointer.x, cy - lastRawPointer.y);
        if (dist > TELEPORT_CLICK_PX) {
          teleportCount += 1;
        }
      }

      const target = ev.target;
      if (target && typeof (target as Element).getBoundingClientRect === 'function') {
        const rect = (target as Element).getBoundingClientRect();
        if (rect.width >= 16 && rect.height >= 16) {
          measurableClicks += 1;
          const centerX = rect.left + rect.width / 2;
          const centerY = rect.top + rect.height / 2;
          if (Math.hypot(cx - centerX, cy - centerY) <= CENTER_TOLERANCE_PX) {
            centerClickCount += 1;
          }
        }
      }
    }

    emitChange(true);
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
    emitChange(false);
  };

  const onScroll = (ev: Event) => {
    const now = Date.now();
    if (now - lastScrollTs < 50) return;
    lastScrollTs = now;
    scrolls += 1;
    recordTrust(ev);
    emitChange(false);
  };

  const onVisibility = (ev: Event) => {
    visibilityChanges += 1;
    recordTrust(ev);
    emitChange(false);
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

  const hasRecentApproach = (x: number, y: number, now = Date.now()): boolean => {
    let recentMoves = 0;
    let nearTarget = false;
    for (let i = approachRing.length - 1; i >= 0; i--) {
      const sample = approachRing[i];
      if (now - sample.t > APPROACH_WINDOW_MS) break;
      recentMoves += 1;
      if (Math.hypot(sample.x - x, sample.y - y) <= 90) {
        nearTarget = true;
      }
    }
    return recentMoves >= 2 && nearTarget;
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
    rawPointerMoves,
    clicks,
    keyPresses,
    scrolls,
    visibilityChanges,
    totalEvents,
    trustedRatio: totalEvents === 0 ? 0 : Number((trustedEvents / totalEvents).toFixed(3)),
    pointerEntropy: computePointerEntropy(),
    keyIntervalStdMs: computeStd(keyIntervals),
    teleportCount,
    clickWithoutApproachCount,
    centerClickCount,
    centerClickRatio:
      measurableClicks === 0 ? 0 : Number((centerClickCount / measurableClicks).toFixed(3)),
    zeroMovementRatio:
      rawPointerMoves < 5 ? 0 : Number((zeroMovementMoves / rawPointerMoves).toFixed(3))
  });

  return { start, stop, getSummary, hasRecentApproach };
}
