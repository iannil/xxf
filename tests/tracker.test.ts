import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBehaviorTracker } from '../src/sdk/behavior/tracker';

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
});
