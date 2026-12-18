import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBehaviorTracker } from '../src/sdk/behavior/tracker';
import { createSliderSession } from '../src/sdk/behavior/slider';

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

    const tracker = createBehaviorTracker();
    tracker.start();

    // 1. Click exact button center (160, 120) with zero prior pointermove -> clickWithoutApproach + centerClick
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 160, clientY: 120, detail: 1 }));

    // 2. Move cursor across screen with movementX=0, movementY=0 (CDP-style)
    for (let i = 0; i < 8; i++) {
      vi.advanceTimersByTime(20);
      const ev = new MouseEvent('pointermove', { bubbles: true, clientX: 10 + i * 12, clientY: 10 + i * 5 });
      Object.defineProperty(ev, 'movementX', { value: 0 });
      Object.defineProperty(ev, 'movementY', { value: 0 });
      window.dispatchEvent(ev);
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
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 400, clientY: 300, detail: 1 }));

    const summary = tracker.getSummary();
    expect(summary.clickWithoutApproachCount).toBe(1);
    expect(summary.teleportCount).toBeGreaterThanOrEqual(1);
    expect(summary.centerClickCount).toBe(2);
    expect(summary.centerClickRatio).toBe(1);
    expect(summary.rawPointerMoves).toBeGreaterThanOrEqual(7);
    expect(summary.zeroMovementRatio).toBeGreaterThanOrEqual(0.8);

    tracker.stop();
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

    const tracker = createBehaviorTracker();
    tracker.start();

    let prevX = 110;
    let prevY = 105;
    for (let i = 1; i <= 8; i++) {
      vi.advanceTimersByTime(16 + (i % 3) * 4);
      const nextX = prevX + 4;
      const nextY = prevY + 2;
      const ev = new MouseEvent('pointermove', { bubbles: true, clientX: nextX, clientY: nextY });
      Object.defineProperty(ev, 'movementX', { value: nextX - prevX });
      Object.defineProperty(ev, 'movementY', { value: nextY - prevY });
      window.dispatchEvent(ev);
      prevX = nextX;
      prevY = nextY;
    }

    vi.advanceTimersByTime(25);
    // Click off-center (center is 160,120; click at 142,121)
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 142, clientY: 121, detail: 1 }));

    const summary = tracker.getSummary();
    expect(summary.clickWithoutApproachCount).toBe(0);
    expect(summary.teleportCount).toBe(0);
    expect(summary.centerClickCount).toBe(0);
    expect(summary.zeroMovementRatio).toBe(0);

    tracker.stop();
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
});
