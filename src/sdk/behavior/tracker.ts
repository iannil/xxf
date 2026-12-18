import type { BehaviorSummary } from '../types';
import { round, stddev } from '../core/utils';

export interface BehaviorTracker {
  start(): void; stop(): void; reset(): void; getSummary(): BehaviorSummary;
  hasRecentApproach(x: number, y: number, now?: number): boolean; isRecentTouch(now?: number): boolean;
}

const pushCap = <T>(a: T[], max: number, v: T) => { if (a.length >= max) a.shift(); a.push(v); };

export function createBehaviorTracker(onSignalChange?: () => void): BehaviorTracker {
  let startedAt = Date.now(), stoppedAt: number | null = null, active = false;
  let pointerMoves = 0, rawPointerMoves = 0, zeroMovementMoves = 0, clicks = 0, measurableClicks = 0;
  let keyPresses = 0, scrolls = 0, visibilityChanges = 0, totalEvents = 0, trustedEvents = 0;
  let teleportCount = 0, clickWithoutApproachCount = 0, centerClickCount = 0;
  let lastPointerTs = 0, lastScrollTs = 0, lastKeyTs = 0, lastNotifyTs = 0, lastTouchTs = 0, lastMouseDownTs = 0;
  let lastRaw: { x: number; y: number; t: number } | null = null;
  const pointerRing: Array<{ x: number; y: number }> = [], approachRing: Array<{ x: number; y: number; t: number }> = [], keyIntervals: number[] = [];

  const emit = (immediate = false) => {
    if (!onSignalChange) return;
    const now = Date.now();
    if (immediate || now - lastNotifyTs >= 250) { lastNotifyTs = now; onSignalChange(); }
  };
  const trust = (ev: Event) => { totalEvents += 1; if (ev.isTrusted) trustedEvents += 1; };

  const onPointerMove = (ev: Event) => {
    const now = Date.now(), pe = ev as PointerEvent & { movementX?: number; movementY?: number };
    const x = pe.clientX ?? 0, y = pe.clientY ?? 0;
    const isTouchLike = pe.pointerType === 'touch' || pe.pointerType === 'pen';
    if (isTouchLike && ev.isTrusted) lastTouchTs = now;
    if (lastRaw && !isTouchLike) {
      const dist = Math.hypot(x - lastRaw.x, y - lastRaw.y);
      if (dist > 0.5) {
        rawPointerMoves += 1;
        const zeroMv = typeof pe.movementX === 'number' && typeof pe.movementY === 'number' && pe.movementX === 0 && pe.movementY === 0;
        if (zeroMv) zeroMovementMoves += 1;
        if (now - lastRaw.t <= 120 && dist > 260 && zeroMv) teleportCount += 1;
      }
    }
    pushCap(approachRing, 24, (lastRaw = { x, y, t: now }));
    if (now - lastPointerTs < 50) return;
    lastPointerTs = now; pointerMoves += 1; trust(ev); pushCap(pointerRing, 120, { x, y }); emit();
  };

  const onTouchHint = (ev: Event) => {
    const now = Date.now(), pt = (ev as PointerEvent).pointerType;
    if (ev.isTrusted) { if (ev.type[0] === 't' || pt === 'touch' || pt === 'pen') lastTouchTs = now; else if (pt === 'mouse' && now - lastTouchTs > 50) lastMouseDownTs = now; }
  };

  const onClick = (ev: Event) => {
    clicks += 1; trust(ev);
    const me = ev as MouseEvent & { pointerType?: string }, cx = me.clientX ?? 0, cy = me.clientY ?? 0;
    const isTouchClick = me.pointerType === 'touch' || me.pointerType === 'pen' || (lastTouchTs > 0 && lastTouchTs >= lastMouseDownTs && Date.now() - lastTouchTs <= 800);
    if (!(cx === 0 && cy === 0 && me.detail === 0)) {
      if (!isTouchClick) {
        if (!lastRaw || Date.now() - lastRaw.t > 350) clickWithoutApproachCount += 1;
        else if (Math.hypot(cx - lastRaw.x, cy - lastRaw.y) > 120) teleportCount += 1;
      }
      const t = ev.target as Element | null;
      if (t && typeof t.getBoundingClientRect === 'function') {
        const r = t.getBoundingClientRect();
        if (r.width >= 16 && r.height >= 16) {
          measurableClicks += 1;
          if (Math.hypot(cx - (r.left + r.width / 2), cy - (r.top + r.height / 2)) <= 1.5) centerClickCount += 1;
        }
      }
    }
    emit(true);
  };

  const onKeyDown = (ev: Event) => {
    const now = Date.now(), dt = now - lastKeyTs;
    if (lastKeyTs > 0 && dt > 0 && dt < 5000) pushCap(keyIntervals, 60, dt);
    lastKeyTs = now; keyPresses += 1; trust(ev); emit();
  };
  const onScroll = (ev: Event) => { const now = Date.now(); if (now - lastScrollTs >= 50) { lastScrollTs = now; scrolls += 1; trust(ev); emit(); } };
  const onVisibility = (ev: Event) => { visibilityChanges += 1; trust(ev); emit(); };

  const pointerEntropy = (): number => {
    if (pointerRing.length < 3) return 0;
    const bins = new Uint16Array(8);
    let count = 0;
    for (let i = 1; i < pointerRing.length; i++) {
      const dx = pointerRing[i].x - pointerRing[i - 1].x, dy = pointerRing[i].y - pointerRing[i - 1].y;
      if (dx || dy) { bins[Math.min(7, Math.floor(((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2)) * 8))] += 1; count += 1; }
    }
    if (!count) return 0;
    let h = 0;
    for (const b of bins) if (b > 0) h -= (b / count) * Math.log2(b / count);
    return round(h, 3);
  };

  const hasRecentApproach = (x: number, y: number, now = Date.now()): boolean => {
    let recent = 0, near = false;
    for (let i = approachRing.length - 1; i >= 0 && now - approachRing[i].t <= 600; i--) {
      recent += 1;
      if (Math.hypot(approachRing[i].x - x, approachRing[i].y - y) <= 90) near = true;
    }
    return recent >= 2 && near;
  };

  const toggle = (on: boolean) => {
    if (typeof window === 'undefined') return;
    const m = on ? 'addEventListener' : 'removeEventListener', opt = on ? { passive: true } : undefined;
    for (const [e, fn] of [['pointermove', onPointerMove], ['click', onClick], ['keydown', onKeyDown], ['scroll', onScroll]] as const) window[m](e, fn, opt);
    for (const e of ['pointerdown', 'pointerup', 'touchstart', 'touchend'] as const) window[m](e, onTouchHint, on ? { passive: true, capture: true } : { capture: true });
    if (typeof document !== 'undefined') document[m]('visibilitychange', onVisibility, opt);
  };

  const reset = () => {
    startedAt = Date.now(); stoppedAt = active ? null : startedAt;
    pointerMoves = rawPointerMoves = zeroMovementMoves = clicks = measurableClicks = 0;
    keyPresses = scrolls = visibilityChanges = totalEvents = trustedEvents = 0;
    teleportCount = clickWithoutApproachCount = centerClickCount = 0;
    lastPointerTs = lastScrollTs = lastKeyTs = lastNotifyTs = lastTouchTs = lastMouseDownTs = 0;
    lastRaw = null; pointerRing.length = approachRing.length = keyIntervals.length = 0;
  };

  return {
    start() { if (!active && typeof window !== 'undefined') { active = true; startedAt = Date.now(); stoppedAt = null; toggle(true); } },
    stop() { if (active && typeof window !== 'undefined') { active = false; stoppedAt = Date.now(); toggle(false); } },
    reset,
    hasRecentApproach,
    isRecentTouch: (now = Date.now()) => lastTouchTs > 0 && now - lastTouchTs <= 800,
    getSummary: (): BehaviorSummary => ({
      dwellMs: Math.max(0, (stoppedAt ?? Date.now()) - startedAt),
      pointerMoves, rawPointerMoves, clicks, keyPresses, scrolls, visibilityChanges, totalEvents,
      trustedRatio: totalEvents ? round(trustedEvents / totalEvents, 3) : 0,
      pointerEntropy: pointerEntropy(), keyIntervalStdMs: round(stddev(keyIntervals), 2),
      teleportCount, clickWithoutApproachCount, centerClickCount,
      centerClickRatio: measurableClicks ? round(centerClickCount / measurableClicks, 3) : 0,
      zeroMovementRatio: rawPointerMoves < 5 ? 0 : round(zeroMovementMoves / rawPointerMoves, 3)
    })
  };
}
