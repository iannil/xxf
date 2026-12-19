import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBehaviorTracker } from '../src/sdk/behavior/tracker';
import { createSliderSession } from '../src/sdk/behavior/slider';
import { evaluateRisk } from '../src/sdk/core/risk';

describe('behavior/tracker', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks clicks, keys, scrolls and cleans up listeners on stop()', () => {
    const tracker = createBehaviorTracker();
    tracker.start();

    window.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 60 }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' }));
    window.dispatchEvent(new Event('scroll'));

    const summary = tracker.getSummary();
    expect(summary.clicks).toBe(1);
    expect(summary.keyPresses).toBe(2);
    expect(summary.scrolls).toBe(1);
    expect(summary.totalEvents).toBeGreaterThanOrEqual(4);
    expect(summary.trustedRatio).toBe(0); // Synthetic jsdom events have isTrusted === false

    tracker.stop();
    window.dispatchEvent(new MouseEvent('click', { clientX: 70, clientY: 80 }));
    expect(tracker.getSummary().clicks).toBe(1);
  });

  it('throttles pointermove/scroll, computes pointerEntropy, keyIntervalStdMs, visibilityChanges and dwellMs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const tracker = createBehaviorTracker();
    tracker.start();
    // Repeated start() is idempotent
    tracker.start();

    // Pointer moves in different directions spaced >= 50ms apart
    const coords: Array<[number, number]> = [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
      [0, 0],
      [15, -15]
    ];
    for (const [clientX, clientY] of coords) {
      vi.advanceTimersByTime(60);
      window.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }));
    }
    // Immediate pointermove within 50ms should be throttled
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 99, clientY: 99 }));

    // Keystrokes with varying intervals to produce non-zero keyIntervalStdMs
    vi.advanceTimersByTime(100);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    vi.advanceTimersByTime(120);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y' }));
    vi.advanceTimersByTime(260);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }));

    // Scrolls: first recorded, immediate second throttled, third after 60ms recorded
    vi.advanceTimersByTime(60);
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(60);
    window.dispatchEvent(new Event('scroll'));

    document.dispatchEvent(new Event('visibilitychange'));

    const summary = tracker.getSummary();
    expect(summary.pointerMoves).toBe(coords.length);
    expect(summary.pointerEntropy).toBeGreaterThan(1);
    expect(summary.keyPresses).toBe(3);
    expect(summary.keyIntervalStdMs).toBeGreaterThan(0);
    expect(summary.scrolls).toBe(2);
    expect(summary.visibilityChanges).toBe(1);
    expect(summary.dwellMs).toBeGreaterThanOrEqual(900);

    tracker.stop();
    // Repeated stop() is idempotent
    tracker.stop();
  });

  it('detects cursor teleportation, click without approach, exact center clicks, and zero movementX/Y', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const btn = document.createElement('button');
    btn.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 100,
        width: 120,
        height: 40,
        right: 220,
        bottom: 140,
        x: 100,
        y: 100,
        toJSON: () => ({})
      }) as DOMRect;
    document.body.appendChild(btn);

    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});

    try {
      const tracker = createBehaviorTracker();
      tracker.start();

      // 1. Click exact button center (160, 120) with zero prior pointermove -> clickWithoutApproach + centerClick
      listeners.get('click')?.({ type: 'click', isTrusted: true, target: btn, clientX: 160, clientY: 120, detail: 1 } as unknown as Event);

      // 2. Move cursor across screen with movementX=0, movementY=0 (CDP-style)
      for (let i = 0; i < 8; i++) {
        vi.advanceTimersByTime(20);
        listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: 10 + i * 12, clientY: 10 + i * 5, movementX: 0, movementY: 0 } as unknown as Event);
      }

      // 3. Teleport >120px away from last pointer (94, 45) directly to button center (160, 120)? Use (400, 300) for clear >120px jump
      vi.advanceTimersByTime(30);
      btn.getBoundingClientRect = () =>
        ({
          left: 340,
          top: 280,
          width: 120,
          height: 40,
          right: 460,
          bottom: 320,
          x: 340,
          y: 280,
          toJSON: () => ({})
        }) as DOMRect;
      listeners.get('click')?.({ type: 'click', isTrusted: true, target: btn, clientX: 400, clientY: 300, detail: 1 } as unknown as Event);

      const summary = tracker.getSummary();
      expect(summary.clickWithoutApproachCount).toBe(1);
      expect(summary.teleportCount).toBeGreaterThanOrEqual(1);
      expect(summary.centerClickCount).toBe(2);
      expect(summary.centerClickRatio).toBe(1);
      expect(summary.rawPointerMoves).toBeGreaterThanOrEqual(7);
      expect(summary.zeroMovementRatio).toBeGreaterThanOrEqual(0.8);

      tracker.stop();
    } finally {
      addSpy.mockRestore();
      rmSpy.mockRestore();
    }
    btn.remove();
  });

  it('does not flag natural approaching pointer moves with non-zero movementX/Y and off-center click', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const btn = document.createElement('button');
    btn.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 100,
        width: 120,
        height: 40,
        right: 220,
        bottom: 140,
        x: 100,
        y: 100,
        toJSON: () => ({})
      }) as DOMRect;
    document.body.appendChild(btn);

    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});

    try {
      const tracker = createBehaviorTracker();
      tracker.start();

      let prevX = 110;
      let prevY = 105;
      for (let i = 1; i <= 8; i++) {
        vi.advanceTimersByTime(16 + (i % 3) * 4);
        const nextX = prevX + 4;
        const nextY = prevY + 2;
        listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: nextX, clientY: nextY, movementX: nextX - prevX, movementY: nextY - prevY } as unknown as Event);
        prevX = nextX;
        prevY = nextY;
      }

      vi.advanceTimersByTime(25);
      // Click off-center (center is 160,120; click at 142,121)
      listeners.get('click')?.({ type: 'click', isTrusted: true, target: btn, clientX: 142, clientY: 121, detail: 1 } as unknown as Event);

      const summary = tracker.getSummary();
      expect(summary.clickWithoutApproachCount).toBe(0);
      expect(summary.teleportCount).toBe(0);
      expect(summary.centerClickCount).toBe(0);
      expect(summary.zeroMovementRatio).toBe(0);

      tracker.stop();
    } finally {
      addSpy.mockRestore();
      rmSpy.mockRestore();
    }
    btn.remove();
  });

  it('exempts mobile touch taps and touch slider drags from desktop hover-approach and zero-movement false positives', () => {
    const btn1 = document.createElement('button');
    const btn2 = document.createElement('button');
    btn1.getBoundingClientRect = () => ({ left: 10, top: 10, width: 100, height: 40, right: 110, bottom: 50, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
    btn2.getBoundingClientRect = () => ({ left: 10, top: 200, width: 100, height: 40, right: 110, bottom: 240, x: 10, y: 200, toJSON: () => ({}) }) as DOMRect;
    document.body.append(btn1, btn2);

    const tracker = createBehaviorTracker();
    tracker.start();

    const mkTouchClick = (x: number, y: number) => {
      const ev = new MouseEvent('click', { bubbles: true, clientX: x, clientY: y, detail: 1 });
      Object.defineProperty(ev, 'pointerType', { value: 'touch' });
      return ev;
    };
    btn1.dispatchEvent(mkTouchClick(45, 25));
    btn2.dispatchEvent(mkTouchClick(70, 215));

    const summary = tracker.getSummary();
    expect(summary.clicks).toBe(2);
    expect(summary.clickWithoutApproachCount).toBe(0);
    expect(summary.teleportCount).toBe(0);
    expect(summary.totalEvents).toBe(2); // INV-21 conservation intact

    // Touch slider drag with zero movementX/Y and no prior hover must not false-positive
    const session = createSliderSession(200, undefined, () => false);
    session.start(20, 300, 1000, 'touch');
    for (let i = 1; i <= 16; i++) {
      session.move(20 + (i / 16) * 200, 300 + Math.sin(i * 0.7) * 2.5, 1000 + i * (18 + (i % 4) * 6), 0, 0);
    }
    const rep = session.end(220, 301, 1450);
    expect(rep.approachedBeforeDrag).toBe(true);
    expect(rep.zeroMovementRatio).toBe(0);
    expect(rep.anomalies).not.toContain('no-approach-before-drag');
    expect(rep.anomalies).not.toContain('zero-movement-delta');
    expect(rep.humanScore).toBeGreaterThanOrEqual(70);

    tracker.stop();
    btn1.remove();
    btn2.remove();
  });

  it('handles WebKit touch-synthesized click(pointerType=mouse) after trusted touchstart/touchend without exempting later real mouse clicks', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});

    try {
      const tracker = createBehaviorTracker();
      tracker.start();
      const emit = (type: string, extra: Record<string, unknown> = {}) => {
        listeners.get(type)?.({ type, isTrusted: true, ...extra } as unknown as Event);
      };

      // WebKit tap sequence: touchstart -> touchend -> compatibility click with pointerType='mouse'
      emit('touchstart');
      vi.advanceTimersByTime(15);
      emit('touchend');
      vi.advanceTimersByTime(5);
      emit('click', { pointerType: 'mouse', clientX: 50, clientY: 50, detail: 1 });
      expect(tracker.getSummary().clicks).toBe(1);
      expect(tracker.getSummary().clickWithoutApproachCount).toBe(0);

      // Hybrid laptop: 200ms later, real mouse pointerdown(mouse) -> click(mouse) without hover MUST still count
      vi.advanceTimersByTime(200);
      emit('pointerdown', { pointerType: 'mouse', clientX: 200, clientY: 200 });
      emit('click', { pointerType: 'mouse', clientX: 200, clientY: 200, detail: 1 });
      expect(tracker.getSummary().clicks).toBe(2);
      expect(tracker.getSummary().clickWithoutApproachCount).toBe(1);

      tracker.stop();
    } finally {
      addSpy.mockRestore();
      rmSpy.mockRestore();
    }
  });

  it('excludes untrusted synthetic pointermove from approachRing/lastRaw; trusted moves still count (event-flood fix spec §2.1)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});
    try {
      const tracker = createBehaviorTracker();
      tracker.start();
      // Pre-fix pin (v1.6.0 audit ring-stuffing-dom): this exact stuffing returned true —
      // synthetic moves laundered approach evidence. Post-fix it must stay false.
      for (const [dx, dy] of [[14, -8], [-10, 12], [8, 6]]) {
        vi.advanceTimersByTime(60);
        listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: false, pointerType: 'mouse', clientX: 100 + dx, clientY: 100 + dy } as unknown as Event);
      }
      expect(tracker.hasRecentApproach(100, 100)).toBe(false); // RED pre-fix, GREEN post-fix
      expect(tracker.snapshotApproachRing(0, 0, Date.now()).length).toBe(0); // ring untouched
      // lastRaw must not be set by untrusted moves: a click at the stuffed location
      // still counts as without-approach (pre-fix the fresh synthetic lastRaw exempted it)
      listeners.get('click')?.({ type: 'click', isTrusted: true, clientX: 100, clientY: 100, detail: 1 } as unknown as Event);
      expect(tracker.getSummary().clickWithoutApproachCount).toBe(1); // RED pre-fix, GREEN post-fix
      // Negative control: identical trusted geometry must still satisfy the predicate
      vi.advanceTimersByTime(700); // leave the 600ms window behind
      const emit = (extra: Record<string, unknown>) => {
        vi.advanceTimersByTime(60);
        listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', ...extra } as unknown as Event);
      };
      emit({ clientX: 114, clientY: 92 });
      emit({ clientX: 90, clientY: 112 });
      emit({ clientX: 108, clientY: 106 });
      expect(tracker.hasRecentApproach(100, 100)).toBe(true);
      expect(tracker.snapshotApproachRing(0, 0, Date.now()).length).toBe(3);
      tracker.stop();
    } finally {
      addSpy.mockRestore();
      rmSpy.mockRestore();
    }
  });

  it('scores entropy over the trailing window so a one-shot flood ahead of a robotic tail can no longer dilute it (event-flood fix spec §2.2)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const tracker = createBehaviorTracker();
    tracker.start();
    // 24 high-entropy moves (8 directions rotating) + 20 single-direction robotic tail:
    // pre-fix the 44-entry full ring dilutes H above 0.35; post-fix the trailing
    // ENTROPY_WINDOW=16 entries are all tail -> H = 0 -> bh.low_pointer_entropy zone.
    const dirs: Array<[number, number]> = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    for (let i = 0; i < 24; i++) {
      vi.advanceTimersByTime(60);
      const [ux, uy] = dirs[i % 8];
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 200 + i * 2 * ux, clientY: 200 + i * 2 * uy }));
    }
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(60);
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 300 + i * 10, clientY: 300 }));
    }
    expect(tracker.getSummary().pointerEntropy).toBeLessThan(0.35); // RED pre-fix, GREEN post-fix
    tracker.reset();
    // Degenerate: short ring (<= ENTROPY_WINDOW) keeps today's full-ring semantics
    for (const [clientX, clientY] of [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0], [15, -15]]) {
      vi.advanceTimersByTime(60);
      window.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }));
    }
    expect(tracker.getSummary().pointerEntropy).toBeGreaterThan(1);
    tracker.stop();
  });

  it('does not falsely penalize desktop users who hover a button, pause >350ms to read, then click it', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const btn = document.createElement('button');
    btn.getBoundingClientRect = () =>
      ({ left: 100, top: 100, width: 120, height: 40, right: 220, bottom: 140, x: 100, y: 100, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(btn);

    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});

    try {
      const tracker = createBehaviorTracker();
      tracker.start();

      // User smoothly moves onto button at (142, 118)
      for (let i = 0; i < 5; i++) {
        vi.advanceTimersByTime(20);
        listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: 118 + i * 6, clientY: 118, movementX: 6, movementY: 0 } as unknown as Event);
      }
      // User pauses 650ms reading confirmation copy without moving the mouse, then clicks (142, 118)
      vi.advanceTimersByTime(650);
      listeners.get('click')?.({ type: 'click', isTrusted: true, target: btn, clientX: 142, clientY: 118, detail: 1 } as unknown as Event);

      // Repeat on a second read-then-click
      vi.advanceTimersByTime(900);
      listeners.get('click')?.({ type: 'click', isTrusted: true, target: btn, clientX: 144, clientY: 119, detail: 1 } as unknown as Event);

      const summary = tracker.getSummary();
      expect(summary.clicks).toBe(2);
      expect(summary.clickWithoutApproachCount).toBe(0);
      expect(summary.teleportCount).toBe(0);

      // Clicking far away after >350ms pause without moving there MUST still count as clickWithoutApproach
      vi.advanceTimersByTime(500);
      listeners.get('click')?.({ type: 'click', isTrusted: true, target: btn, clientX: 600, clientY: 500, detail: 1 } as unknown as Event);
      expect(tracker.getSummary().clickWithoutApproachCount).toBe(1);

      tracker.stop();
    } finally {
      addSpy.mockRestore();
      rmSpy.mockRestore();
    }
    btn.remove();
  });

  it('catches OS Computer-Use single-hop cursor warp (non-zero OS movementX/Y) followed by click', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});

    try {
      const tracker = createBehaviorTracker();
      tracker.start();

      listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: 80, clientY: 80, movementX: 4, movementY: 2 } as unknown as Event);

      // Instantaneous OS cursor warp (+720px in 10ms) with OS-populated movementX/Y
      vi.advanceTimersByTime(10);
      listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: 800, clientY: 500, movementX: 720, movementY: 420 } as unknown as Event);

      vi.advanceTimersByTime(15);
      listeners.get('click')?.({ type: 'click', isTrusted: true, clientX: 800, clientY: 500, detail: 1 } as unknown as Event);

      const summary = tracker.getSummary();
      expect(summary.teleportCount).toBeGreaterThanOrEqual(1);
      tracker.stop();
    } finally {
      addSpy.mockRestore();
      rmSpy.mockRestore();
    }
  });

  it('detects untrusted plain Event("input") form fills, programmatic scroll without wheel/key/touch/pointer, and coalesced/hover-dwell stats while preserving INV-21', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});

    try {
      const tracker = createBehaviorTracker();
      tracker.start();

      // 1. Programmatic React/DOM value injection dispatching plain Event('input') without inputType
      listeners.get('input')?.({ type: 'input' } as unknown as Event);
      listeners.get('input')?.({ type: 'input' } as unknown as Event);
      expect(tracker.getSummary().syntheticInputCount).toBe(2);

      // 2. Programmatic scroll loop with zero wheel/touch/keydown/pointerdown
      for (let i = 0; i < 6; i++) {
        vi.advanceTimersByTime(60);
        listeners.get('scroll')?.({ type: 'scroll' } as unknown as Event);
      }
      expect(tracker.getSummary().programmaticScrollCount).toBe(6);

      // Human wheel-driven scroll MUST NOT increment programmaticScrollCount
      vi.advanceTimersByTime(60);
      listeners.get('wheel')?.({ type: 'wheel' } as unknown as Event);
      vi.advanceTimersByTime(10);
      listeners.get('scroll')?.({ type: 'scroll' } as unknown as Event);
      expect(tracker.getSummary().wheelEvents).toBe(1);
      expect(tracker.getSummary().programmaticScrollCount).toBe(6);

      // 3. Coalesced high-frequency pointermove & instant hover-dwell clicks
      for (let i = 0; i < 3; i++) {
        vi.advanceTimersByTime(100);
        listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: 200 + i * 80, clientY: 150, movementX: 8, movementY: 0, getCoalescedEvents: () => [{}, {}] } as unknown as Event);
        vi.advanceTimersByTime(2);
        listeners.get('click')?.({ type: 'click', isTrusted: true, clientX: 200 + i * 80, clientY: 150, detail: 1 } as unknown as Event);
      }

      const s = tracker.getSummary();
      expect(s.coalescedMoveCount).toBe(3);
      expect(s.hoverDwellSamples).toBe(3);
      expect(s.avgHoverDwellMs).toBeLessThanOrEqual(10);
      // INV-21 conservation strictly intact
      expect(s.totalEvents).toBe(s.pointerMoves + s.clicks + s.keyPresses + s.scrolls + s.visibilityChanges);
      tracker.stop();
    } finally {
      addSpy.mockRestore();
      rmSpy.mockRestore();
    }
  });

  describe('behavior/tracker — ring-stuffing press-shape detection', () => {
    interface Ctx { listeners: Map<string, (ev: Event) => void>; addSpy: ReturnType<typeof vi.spyOn>; rmSpy: ReturnType<typeof vi.spyOn>; }
    const setup = (): Ctx => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      const listeners = new Map<string, (ev: Event) => void>();
      const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
        listeners.set(String(type), fn as (ev: Event) => void);
      });
      const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});
      return { listeners, addSpy, rmSpy };
    };
    const move = (ctx: Ctx, trusted: boolean, dt: number, x: number, y: number) => {
      vi.advanceTimersByTime(dt);
      ctx.listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: trusted, pointerType: 'mouse', clientX: x, clientY: y } as unknown as Event);
    };
    const down = (ctx: Ctx, trusted = true, pointerType = 'mouse') => {
      ctx.listeners.get('pointerdown')?.({ type: 'pointerdown', isTrusted: trusted, pointerType, clientX: 100, clientY: 100 } as unknown as Event);
    };

    afterEach(() => { vi.useRealTimers(); });

    it('counts a stuffing-shaped press: 3 uniform moves straight into the press, no settle (TDD red→green)', () => {
      const ctx = setup();
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        move(ctx, true, 100, 90, 90);
        move(ctx, true, 40, 95, 95);
        move(ctx, true, 40, 105, 105);
        down(ctx, true); // 40ms after the last entry — no settle, uniform cadence
        expect(tracker.getSummary().ringStuffingCount).toBe(1);
        tracker.stop();
      } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
    });

    it('exempts a settled press: same density but >=100ms gap before the press', () => {
      const ctx = setup();
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        move(ctx, true, 100, 90, 90);
        move(ctx, true, 40, 95, 95);
        move(ctx, true, 40, 105, 105);
        vi.advanceTimersByTime(120); // settle gap
        down(ctx, true);
        expect(tracker.getSummary().ringStuffingCount).toBe(0);
        tracker.stop();
      } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
    });

    it('exempts irregular cadence: no settle, human-like jittered intervals (dtCv >= 0.35)', () => {
      const ctx = setup();
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        move(ctx, true, 100, 90, 90);
        move(ctx, true, 15, 95, 95);  // 15ms
        move(ctx, true, 90, 105, 105); // 90ms — dtCv over threshold
        down(ctx, true); // 25ms after last
        expect(tracker.getSummary().ringStuffingCount).toBe(0);
        tracker.stop();
      } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
    });

    it('exempts low density (2 entries, even uniform and settle-free)', () => {
      const ctx = setup();
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        move(ctx, true, 100, 90, 90);
        move(ctx, true, 40, 95, 95);
        down(ctx, true);
        expect(tracker.getSummary().ringStuffingCount).toBe(0);
        tracker.stop();
      } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
    });

    it('exempts touch presses and untrusted presses even with stuffing-shaped trusted ring entries', () => {
      const ctx = setup();
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        move(ctx, true, 100, 90, 90);
        move(ctx, true, 40, 95, 95);
        move(ctx, true, 40, 105, 105);
        down(ctx, true, 'touch');
        expect(tracker.getSummary().ringStuffingCount).toBe(0);
        down(ctx, false); // untrusted mouse press over a stuffing-shaped ring
        expect(tracker.getSummary().ringStuffingCount).toBe(0);
        tracker.stop();
      } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
    });

    it('resets with the tracker (reset() zeroes the count)', () => {
      const ctx = setup();
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        move(ctx, true, 100, 90, 90);
        move(ctx, true, 40, 95, 95);
        move(ctx, true, 40, 105, 105);
        down(ctx, true);
        expect(tracker.getSummary().ringStuffingCount).toBe(1);
        tracker.reset();
        expect(tracker.getSummary().ringStuffingCount).toBe(0);
        tracker.stop();
      } finally { ctx.addSpy.mockRestore(); ctx.rmSpy.mockRestore(); }
    });
  });

  describe('soft-keyboard key-hold semantics (real-device D-family FPR)', () => {
    const setupListeners = () => {
      const listeners = new Map<string, (ev: Event) => void>();
      const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
        listeners.set(String(type), fn as (ev: Event) => void);
      });
      const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});
      return { listeners, addSpy, rmSpy };
    };

    it('exempts key holds after a trusted touch tap from zero-key-hold sampling while keeping keyPresses', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      const ctx = setupListeners();
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        const emit = (type: string, extra: Record<string, unknown> = {}, trusted = true) =>
          ctx.listeners.get(type)?.({ type, isTrusted: trusted, ...extra } as unknown as Event);

        // D-family sequence: tap the input field with a finger, then type on the soft keyboard.
        emit('pointerdown', { pointerType: 'touch', clientX: 310, clientY: 200 });
        vi.advanceTimersByTime(20);
        // Soft keyboards dispatch keydown/keyup back-to-back natively (3-5ms holds) with
        // human-irregular inter-key spacing.
        const gaps = [240, 170, 420, 230, 310, 150, 380, 260, 190];
        for (let i = 0; i < 9; i++) {
          if (i > 0) vi.advanceTimersByTime(gaps[i]);
          emit('keydown', { key: 'a', code: `KeyA${i}`, repeat: false });
          vi.advanceTimersByTime(3 + (i % 3));
          emit('keyup', { key: 'a', code: `KeyA${i}` });
        }

        const s = tracker.getSummary();
        expect(s.keyPresses).toBe(9);
        expect(s.keyHoldSamples).toBe(0);
        expect(s.keyHoldAvgMs).toBe(0);
        expect(evaluateRisk({ behavior: s }).codes).not.toContain('bh.zero_key_hold');
        tracker.stop();
      } finally {
        ctx.addSpy.mockRestore();
        ctx.rmSpy.mockRestore();
      }
    });

    it('re-arms key-hold sampling after a trusted mouse pointerdown on hybrid devices', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      const ctx = setupListeners();
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        const emit = (type: string, extra: Record<string, unknown> = {}) =>
          ctx.listeners.get(type)?.({ type, isTrusted: true, ...extra } as unknown as Event);

        emit('pointerdown', { pointerType: 'touch', clientX: 310, clientY: 200 });
        vi.advanceTimersByTime(200);
        // Hybrid laptop: real mouse press means the keyboard is hardware again.
        emit('pointerdown', { pointerType: 'mouse', clientX: 420, clientY: 260 });
        vi.advanceTimersByTime(100);

        for (let i = 0; i < 9; i++) {
          if (i > 0) vi.advanceTimersByTime(80);
          emit('keydown', { key: 'a', code: `KeyA${i}`, repeat: false });
          vi.advanceTimersByTime(2);
          emit('keyup', { key: 'a', code: `KeyA${i}` });
        }

        const s = tracker.getSummary();
        expect(s.keyHoldSamples).toBe(9);
        expect(s.keyHoldAvgMs).toBeLessThan(8);
        expect(evaluateRisk({ behavior: s }).codes).toContain('bh.zero_key_hold');
        tracker.stop();
      } finally {
        ctx.addSpy.mockRestore();
        ctx.rmSpy.mockRestore();
      }
    });

    it('exempts key holds on coarse-primary touch devices before any pointer event', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      const ctx = setupListeners();
      const maxTouchDesc = Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints');
      const matchMediaDesc = Object.getOwnPropertyDescriptor(window, 'matchMedia');
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 });
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: (query: string) => ({
          matches: query === '(pointer: coarse)', media: query, onchange: null,
          addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
          dispatchEvent() { return false; }
        })
      });
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        const emit = (type: string, extra: Record<string, unknown> = {}) =>
          ctx.listeners.get(type)?.({ type, isTrusted: true, ...extra } as unknown as Event);

        // Mobile autofocus / soft keyboard opened without a fresh pointer tap.
        for (let i = 0; i < 9; i++) {
          if (i > 0) vi.advanceTimersByTime(90 + (i % 4) * 35);
          emit('keydown', { key: 'a', code: `KeyA${i}`, repeat: false });
          vi.advanceTimersByTime(4);
          emit('keyup', { key: 'a', code: `KeyA${i}` });
        }

        const s = tracker.getSummary();
        expect(s.keyPresses).toBe(9);
        expect(s.keyHoldSamples).toBe(0);
        expect(evaluateRisk({ behavior: s }).codes).not.toContain('bh.zero_key_hold');
        tracker.stop();
      } finally {
        if (maxTouchDesc) Object.defineProperty(navigator, 'maxTouchPoints', maxTouchDesc);
        else Reflect.deleteProperty(navigator, 'maxTouchPoints');
        if (matchMediaDesc) Object.defineProperty(window, 'matchMedia', matchMediaDesc);
        else Reflect.deleteProperty(window, 'matchMedia');
        ctx.addSpy.mockRestore();
        ctx.rmSpy.mockRestore();
      }
    });

    it('does not exempt on an untrusted touch-like pointerdown', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      const ctx = setupListeners();
      try {
        const tracker = createBehaviorTracker();
        tracker.start();
        const emit = (type: string, extra: Record<string, unknown> = {}, trusted = true) =>
          ctx.listeners.get(type)?.({ type, isTrusted: trusted, ...extra } as unknown as Event);

        emit('pointerdown', { pointerType: 'touch', clientX: 310, clientY: 200 }, false);
        for (let i = 0; i < 9; i++) {
          if (i > 0) vi.advanceTimersByTime(80);
          emit('keydown', { key: 'a', code: `KeyA${i}`, repeat: false });
          vi.advanceTimersByTime(2);
          emit('keyup', { key: 'a', code: `KeyA${i}` });
        }

        const s = tracker.getSummary();
        expect(s.keyHoldSamples).toBe(9);
        expect(evaluateRisk({ behavior: s }).codes).toContain('bh.zero_key_hold');
        tracker.stop();
      } finally {
        ctx.addSpy.mockRestore();
        ctx.rmSpy.mockRestore();
      }
    });
  });
});
