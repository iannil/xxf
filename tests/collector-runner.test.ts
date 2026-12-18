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
});
