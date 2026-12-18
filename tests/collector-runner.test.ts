import { describe, expect, it } from 'vitest';
import { runCollector } from '../src/sdk/core/collector';

describe('core/collector runner', () => {
  it('wraps successful sync collector and computes hash and duration', async () => {
    const res = await runCollector('navigator', () => ({
      status: 'ok',
      value: { ua: 'test-agent' }
    }));
    expect(res.id).toBe('navigator');
    expect(res.status).toBe('ok');
    expect(res.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(res.value).toEqual({ ua: 'test-agent' });
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('isolates thrown errors into error status without rejecting', async () => {
    const res = await runCollector('webgl', () => {
      throw new Error('GL context lost');
    });
    expect(res.status).toBe('error');
    expect(res.value).toBeNull();
    expect(res.error).toContain('GL context lost');
  });

  it('enforces timeout on hung async collectors', async () => {
    const res = await runCollector(
      'webrtc',
      () => new Promise<never>(() => { /* never resolves */ }),
      30
    );
    expect(res.status).toBe('timeout');
    expect(res.value).toBeNull();
    expect(res.error).toMatch(/timeout/i);
  });

  it('catches async rejections before timeout and ignores late rejections after timeout', async () => {
    const earlyErr = await runCollector(
      'webrtc',
      () => Promise.reject(new Error('early async failure')),
      50
    );
    expect(earlyErr.status).toBe('error');
    expect(earlyErr.error).toContain('early async failure');

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const timedOut = await runCollector(
        'webrtc',
        () =>
          new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error('late rejection after timeout')), 25);
          }),
        10
      );
      expect(timedOut.status).toBe('timeout');
      await new Promise((r) => setTimeout(r, 50));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
