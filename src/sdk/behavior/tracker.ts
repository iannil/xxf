import type { BehaviorSummary } from '../types';
import { round, stddev } from '../core/utils';

export interface BehaviorTracker {
  start(): void; stop(): void; reset(): void; getSummary(): BehaviorSummary;
  hasRecentApproach(x: number, y: number, now?: number): boolean; isRecentTouch(now?: number): boolean;
  snapshotApproachRing(downX: number, downY: number, downTWall: number): Array<[number, number, number]>;
}

const pushCap = <T>(a: T[], max: number, v: T) => { if (a.length >= max) a.shift(); a.push(v); };
const meanOf = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

// Trailing-window entropy (event-flood fix spec §2.2): a one-shot high-entropy flood
// ahead of a robotic tail used to dilute the 120-cap ring below the 0.35 code threshold
// (risk.ts). Scoring only the last ENTROPY_WINDOW entries makes the most recent segment
// dominate; shorter rings degrade to the full-ring computation. Residual: continuous
// in-window stuffing still dilutes (ACCEPTED — THREAT-MODEL).
const ENTROPY_WINDOW = 16;

export function createBehaviorTracker(onSignalChange?: () => void): BehaviorTracker {
  let startedAt = Date.now(), stoppedAt: number | null = null, active = false;
  let pointerMoves = 0, rawPointerMoves = 0, zeroMovementMoves = 0, clicks = 0, measurableClicks = 0;
  let keyPresses = 0, scrolls = 0, visibilityChanges = 0, totalEvents = 0, trustedEvents = 0;
  let teleportCount = 0, clickWithoutApproachCount = 0, centerClickCount = 0, ringStuffingCount = 0;
  let shortHoldClickCount = 0, keyHoldSamples = 0, pasteOrAutofillCount = 0, syntheticInputCount = 0;
  let wheelEvents = 0, programmaticScrollCount = 0, coalescedMoveCount = 0;
  let lastPointerTs = 0, lastScrollTs = 0, lastKeyTs = 0, lastNotifyTs = 0, lastTouchTs = 0, lastMouseDownTs = 0;
  let lastWheelTs = 0, lastPointerDownTs = 0;
  let lastTrustedPointerWasTouch = false;
  let lastRaw: { x: number; y: number; t: number } | null = null;
  let pendingMouseDown: { t: number; x: number; y: number } | null = null;
  const pointerRing: Array<{ x: number; y: number }> = [], approachRing: Array<{ x: number; y: number; t: number }> = [];
  const keyIntervals: number[] = [], keyHolds: number[] = [], clickHolds: number[] = [], hoverDwells: number[] = [];
  const keyDownAt = new Map<string, number>();

  const emit = (immediate = false) => {
    if (!onSignalChange) return;
    const now = Date.now();
    if (immediate || now - lastNotifyTs >= 250) { lastNotifyTs = now; onSignalChange(); }
  };
  const trust = (ev: Event) => { totalEvents += 1; if (ev.isTrusted) trustedEvents += 1; };

  // Soft keyboards (Android IME) dispatch keydown/keyup back-to-back, so genuine
  // holds are 3-5ms — the same shape as synthetic hardware-key dispatch. Hold timing
  // is hardware-keyboard-only evidence, like mouse-only slider dt. Gate sampling by
  // input modality: a trusted touch tap (last pointer modality) or a coarse-primary
  // touch device. Untrusted pointer events never flip the modality.
  const isSoftKeyboardInput = (): boolean => {
    if (lastTrustedPointerWasTouch) return true;
    if (typeof navigator === 'undefined' || (navigator.maxTouchPoints ?? 0) <= 0) return false;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    try { return window.matchMedia('(pointer: coarse)').matches; } catch { return false; }
  };

  const onPointerMove = (ev: Event) => {
    const now = Date.now(), pe = ev as PointerEvent & { movementX?: number; movementY?: number; getCoalescedEvents?: () => unknown[] };
    const x = pe.clientX ?? 0, y = pe.clientY ?? 0;
    const isTouchLike = pe.pointerType === 'touch' || pe.pointerType === 'pen';
    if (ev.isTrusted) lastTrustedPointerWasTouch = isTouchLike;
    if (isTouchLike && ev.isTrusted) lastTouchTs = now;
    if (!isTouchLike && typeof pe.getCoalescedEvents === 'function') {
      try { if (pe.getCoalescedEvents().length > 1) coalescedMoveCount += 1; } catch { /* ignore */ }
    }
    if (lastRaw && !isTouchLike) {
      const dist = Math.hypot(x - lastRaw.x, y - lastRaw.y), dt = now - lastRaw.t;
      if (dist > 0.5) {
        rawPointerMoves += 1;
        const zeroMv = typeof pe.movementX === 'number' && typeof pe.movementY === 'number' && pe.movementX === 0 && pe.movementY === 0;
        if (zeroMv) zeroMovementMoves += 1;
        if ((dt <= 120 && dist > 260 && zeroMv) || (dt <= 30 && dist > 320)) teleportCount += 1;
      }
    }
    // Trust-gate the evidence ring + lastRaw (event-flood fix spec §2.1): untrusted
    // synthetic pointermove must not fabricate approach evidence or rewrite the
    // teleport/click baselines. Kinematic trail, pointerRing (entropy source) and
    // trust(ev) counters deliberately stay untrusted-inclusive — they ARE the evidence
    // chain for untrusted drags (untrusted_events always fires; zero-movement evidence
    // needs a trusted lastRaw first, so a pure untrusted stream yields none — the
    // ring-gate trade recorded in THREAT-MODEL).
    if (ev.isTrusted) pushCap(approachRing, 24, (lastRaw = { x, y, t: now }));
    if (now - lastPointerTs < 50) return;
    lastPointerTs = now; pointerMoves += 1; trust(ev); pushCap(pointerRing, 120, { x, y }); emit();
  };

  const onPointerDown = (ev: Event) => {
    const now = Date.now(), pe = ev as PointerEvent, pt = pe.pointerType;
    const isTouchLike = pt === 'touch' || pt === 'pen';
    lastPointerDownTs = now;
    // Ring-stuffing press-shape detection (ring-stuffing spec §2): three ANDed conditions
    // on the trusted approach ring at press time — density (>=3 entries in the last
    // 400ms), no settle gap (<100ms between the last entry and the press), uniform
    // cadence (entry-interval dtCv < 0.35). Real approaches decelerate, settle, and
    // jitter; stuffing drives uniform-speed entries straight into the press.
    if (ev.isTrusted && !isTouchLike) {
      const win: Array<{ x: number; y: number; t: number }> = [];
      for (let i = approachRing.length - 1; i >= 0 && now - approachRing[i].t <= 400; i--) win.unshift(approachRing[i]);
      if (win.length >= 3) {
        const gap = now - win[win.length - 1].t;
        const dts: number[] = [];
        for (let i = 1; i < win.length; i++) dts.push(win[i].t - win[i - 1].t);
        const mean = dts.reduce((a, b) => a + b, 0) / dts.length;
        const dtCv = mean > 0 ? Math.sqrt(dts.reduce((a, b) => a + (b - mean) ** 2, 0) / dts.length) / mean : 0;
        if (gap < 100 && dtCv < 0.35) ringStuffingCount += 1;
      }
    }
    if (ev.isTrusted) {
      lastTrustedPointerWasTouch = isTouchLike;
      if (isTouchLike) lastTouchTs = now;
      else if (pt === 'mouse' && now - lastTouchTs > 50) lastMouseDownTs = now;
    }
    if (!isTouchLike && !(lastTouchTs > 0 && now - lastTouchTs <= 50)) {
      pendingMouseDown = { t: now, x: pe.clientX ?? 0, y: pe.clientY ?? 0 };
    }
  };

  const onPointerUp = (ev: Event) => {
    const now = Date.now(), pe = ev as PointerEvent, pt = pe.pointerType;
    const isTouchLike = pt === 'touch' || pt === 'pen';
    if (ev.isTrusted && isTouchLike) lastTouchTs = now;
    if (pendingMouseDown && !isTouchLike) {
      const hold = now - pendingMouseDown.t;
      if (hold >= 0 && hold <= 2000) {
        pushCap(clickHolds, 30, hold);
        if (hold <= 5) shortHoldClickCount += 1;
      }
      pendingMouseDown = null;
    }
  };

  const onTouchEvent = (ev: Event) => { if (ev.isTrusted) { lastTouchTs = Date.now(); lastTrustedPointerWasTouch = true; } };

  const onClick = (ev: Event) => {
    const now = Date.now();
    clicks += 1; trust(ev);
    const me = ev as MouseEvent & { pointerType?: string }, cx = me.clientX ?? 0, cy = me.clientY ?? 0;
    const isTouchClick = me.pointerType === 'touch' || me.pointerType === 'pen' || (lastTouchTs > 0 && lastTouchTs >= lastMouseDownTs && now - lastTouchTs <= 800);
    if (!(cx === 0 && cy === 0 && me.detail === 0)) {
      if (!isTouchClick) {
        const distToLast = lastRaw ? Math.hypot(cx - lastRaw.x, cy - lastRaw.y) : Infinity;
        // Exempt humans who already hovered onto the target and paused >350ms to read before clicking
        if (!lastRaw || (now - lastRaw.t > 350 && distToLast > 24)) clickWithoutApproachCount += 1;
        else if (distToLast > 120) teleportCount += 1;
        // Measure pre-click hover dwell near click coordinates
        let earliestNear = -1;
        for (let i = approachRing.length - 1; i >= 0 && now - approachRing[i].t <= 2000; i--) {
          if (Math.hypot(approachRing[i].x - cx, approachRing[i].y - cy) <= 24) earliestNear = approachRing[i].t;
          else if (earliestNear !== -1) break;
        }
        if (earliestNear !== -1) pushCap(hoverDwells, 30, Math.max(0, now - earliestNear));
      }
      const t = ev.target as Element | null;
      if (t && typeof t.getBoundingClientRect === 'function') {
        const r = t.getBoundingClientRect();
        if (r.width >= 16 && r.height >= 16) {
          measurableClicks += 1;
          // Proportionally tighten tolerance on tiny icon buttons (<24px) to reduce false center hits
          const centerTol = r.width < 24 || r.height < 24 ? Math.min(1.5, Math.min(r.width, r.height) * 0.06) : 1.5;
          if (Math.hypot(cx - (r.left + r.width / 2), cy - (r.top + r.height / 2)) <= centerTol) centerClickCount += 1;
        }
      }
    }
    emit(true);
  };

  const onKeyDown = (ev: Event) => {
    const now = Date.now(), ke = ev as KeyboardEvent, dt = now - lastKeyTs;
    if (lastKeyTs > 0 && dt > 0 && dt < 5000) pushCap(keyIntervals, 60, dt);
    const code = ke.code || ke.key || 'k';
    if (!ke.repeat && !keyDownAt.has(code) && !isSoftKeyboardInput()) {
      if (keyDownAt.size >= 32) keyDownAt.clear();
      keyDownAt.set(code, now);
    }
    lastKeyTs = now; keyPresses += 1; trust(ev); emit();
  };

  const onKeyUp = (ev: Event) => {
    const ke = ev as KeyboardEvent, code = ke.code || ke.key || 'k';
    const downTs = keyDownAt.get(code);
    if (downTs !== undefined) {
      keyDownAt.delete(code);
      const hold = Date.now() - downTs;
      if (hold >= 0 && hold <= 2000) { pushCap(keyHolds, 60, hold); keyHoldSamples += 1; }
    }
  };

  const onInput = (ev: Event) => {
    const ie = ev as InputEvent, it = ie.inputType;
    if (it === 'insertFromPaste' || it === 'insertReplacementText' || it === 'insertFromDrop') {
      pasteOrAutofillCount += 1;
      return;
    }
    const noRecentKey = lastKeyTs === 0 || Date.now() - lastKeyTs > 500;
    if (!ie.isComposing && noRecentKey && (it === 'insertText' || (it === undefined && !ev.isTrusted))) {
      syntheticInputCount += 1;
      emit();
    }
  };

  const onWheel = () => { lastWheelTs = Date.now(); wheelEvents += 1; };

  const onScroll = (ev: Event) => {
    const now = Date.now();
    if (now - lastScrollTs >= 50) {
      lastScrollTs = now; scrolls += 1; trust(ev);
      const hasPhysicalDriver =
        (lastWheelTs > 0 && now - lastWheelTs <= 400) ||
        (lastTouchTs > 0 && now - lastTouchTs <= 800) ||
        (lastPointerDownTs > 0 && now - lastPointerDownTs <= 1500) ||
        (lastKeyTs > 0 && now - lastKeyTs <= 400);
      if (!hasPhysicalDriver) programmaticScrollCount += 1;
      emit();
    }
  };

  // Reset stale pointer state when leaving window/tab to prevent dual-monitor false teleports
  const onLeaveOrBlur = () => { lastRaw = null; pendingMouseDown = null; };
  const onVisibility = (ev: Event) => {
    visibilityChanges += 1; trust(ev);
    if (typeof document !== 'undefined' && document.hidden) onLeaveOrBlur();
    emit();
  };

  const pointerEntropy = (): number => {
    const ring = pointerRing.length > ENTROPY_WINDOW ? pointerRing.slice(-ENTROPY_WINDOW) : pointerRing;
    if (ring.length < 3) return 0;
    const bins = new Uint16Array(8);
    let count = 0;
    for (let i = 1; i < ring.length; i++) {
      const dx = ring[i].x - ring[i - 1].x, dy = ring[i].y - ring[i - 1].y;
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
    const capOpt = on ? { passive: true, capture: true } : { capture: true };
    for (const [e, fn] of [
      ['pointermove', onPointerMove], ['click', onClick], ['keydown', onKeyDown],
      ['keyup', onKeyUp], ['wheel', onWheel], ['scroll', onScroll], ['blur', onLeaveOrBlur]
    ] as const) window[m](e, fn, opt);
    for (const [e, fn] of [
      ['pointerdown', onPointerDown], ['pointerup', onPointerUp],
      ['touchstart', onTouchEvent], ['touchend', onTouchEvent], ['input', onInput]
    ] as const) window[m](e, fn, capOpt);
    if (typeof document !== 'undefined') {
      document[m]('visibilitychange', onVisibility, opt);
      document[m]('pointerleave', onLeaveOrBlur, opt);
    }
  };

  const reset = () => {
    startedAt = Date.now(); stoppedAt = active ? null : startedAt;
    pointerMoves = rawPointerMoves = zeroMovementMoves = clicks = measurableClicks = 0;
    keyPresses = scrolls = visibilityChanges = totalEvents = trustedEvents = 0;
    teleportCount = clickWithoutApproachCount = centerClickCount = ringStuffingCount = 0;
    shortHoldClickCount = keyHoldSamples = pasteOrAutofillCount = syntheticInputCount = 0;
    wheelEvents = programmaticScrollCount = coalescedMoveCount = 0;
    lastPointerTs = lastScrollTs = lastKeyTs = lastNotifyTs = lastTouchTs = lastMouseDownTs = 0;
    lastWheelTs = lastPointerDownTs = 0;
    lastTrustedPointerWasTouch = false;
    lastRaw = null; pendingMouseDown = null; keyDownAt.clear();
    pointerRing.length = approachRing.length = keyIntervals.length = keyHolds.length = clickHolds.length = hoverDwells.length = 0;
  };

  return {
    start() { if (!active && typeof window !== 'undefined') { active = true; startedAt = Date.now(); stoppedAt = null; toggle(true); } },
    stop() { if (active && typeof window !== 'undefined') { active = false; stoppedAt = Date.now(); toggle(false); } },
    reset,
    hasRecentApproach,
    isRecentTouch: (now = Date.now()) => lastTouchTs > 0 && now - lastTouchTs <= 800,
    snapshotApproachRing: (downX, downY, downTWall) => approachRing.slice(-16).map(
      (r) => [Math.round(r.x - downX), Math.round(r.y - downY), Math.max(0, Math.round(downTWall - r.t))] as [number, number, number]
    ),
    getSummary: (): BehaviorSummary => {
      const keyStd = stddev(keyIntervals);
      const keyMean = meanOf(keyIntervals);
      return {
        dwellMs: Math.max(0, (stoppedAt ?? Date.now()) - startedAt),
        pointerMoves, rawPointerMoves, clicks, keyPresses, scrolls, visibilityChanges, totalEvents,
        trustedRatio: totalEvents ? round(trustedEvents / totalEvents, 3) : 0,
        pointerEntropy: pointerEntropy(), keyIntervalStdMs: round(keyStd, 2),
        teleportCount, clickWithoutApproachCount, centerClickCount,
        centerClickRatio: measurableClicks ? round(centerClickCount / measurableClicks, 3) : 0,
        zeroMovementRatio: rawPointerMoves < 5 ? 0 : round(zeroMovementMoves / rawPointerMoves, 3),
        avgClickHoldMs: round(meanOf(clickHolds), 2), shortHoldClickCount,
        avgHoverDwellMs: round(meanOf(hoverDwells), 2), hoverDwellSamples: hoverDwells.length,
        wheelEvents, programmaticScrollCount, coalescedMoveCount,
        keyHoldAvgMs: round(meanOf(keyHolds), 2), keyHoldSamples,
        keyIntervalSamples: keyIntervals.length,
        keyIntervalCv: keyIntervals.length >= 5 && keyMean > 0 ? round(keyStd / keyMean, 4) : 0,
        pasteOrAutofillCount, syntheticInputCount, ringStuffingCount
      };
    }
  };
}
