import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRiskSDK, verifyRiskHeaders } from '../src/sdk';
import { FORGE_KEY, makeForgedHeaders } from './forge';

afterEach(() => { localStorage.clear(); });

// ---- 共享轨迹(与 verify-headers 的 dtCv 套件同形状)----
// 32 点(降采样形态):均匀 10ms 节奏,31 步 × 6px = 186px,平 y
const uniformTrail = Array.from({ length: 32 }, (_, i) => (i === 0 ? [0, 0, 0] : [6, 0, 10]) as [number, number, number]);
// 同几何,dt 10/11ms 微抖 → 重建 dtCv ≈ 0.043 < 0.08
const jitteryTrail = Array.from({ length: 32 }, (_, i) => (i === 0 ? [0, 0, 0] : [6, 0, i % 4 === 3 ? 11 : 10]) as [number, number, number]);

describe('laundering matrix — approach evidence (sl.no_approach)', () => {
  it('CAUGHT: ring present but failing the predicate overrides a true claim', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 45, dtCv: 0.25, approachedBeforeDrag: true, approachRing: []
    }, '1'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).toContain('no-approach-before-drag');
    expect(res.verdict?.codes).toContain('sl.no_approach');
  });

  it('CAUGHT (pin): ring passing the predicate keeps the true claim penalty-free', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 55, dtCv: 0.25, approachedBeforeDrag: true, approachRing: [[15, 8, 300], [40, 20, 80]]
    }, '2'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).not.toContain('no-approach-before-drag');
    expect(res.verdict?.codes).not.toContain('sl.no_approach');
  });

  it('CAUGHT (pin): approachRing null falls back to the client claim (touch/legacy semantics)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: uniformTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 35, dtCv: 0.25, approachedBeforeDrag: true, approachRing: null
    }, '3'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.verdict?.codes).not.toContain('sl.no_approach');
  });

  it('CAUGHT (e2e): a real jsdom approach fills the ring and the report carries evidence', async () => {
    const listeners = new Map<string, (ev: Event) => void>();
    const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn) => {
      listeners.set(String(type), fn as (ev: Event) => void);
    });
    const rmSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(() => {});
    try {
      const sdk = createRiskSDK({
        appKey: 'ring-e2e', profile: 'production', secretKey: FORGE_KEY,
        autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50
      }).init(); // init() 内部 tracker.reset(); tracker.start()(engine.ts),无需手动启停
      for (const [x, y] of [[180, 290], [195, 298], [205, 302]]) {
        listeners.get('pointermove')?.({ type: 'pointermove', isTrusted: true, pointerType: 'mouse', clientX: x, clientY: y } as unknown as Event);
      }
      const s = sdk.createSliderSession(200);
      s.start(205, 302, 1000, 'mouse');
      s.move(210, 303, 1020, 5, 1);
      s.move(230, 305, 1044, 20, 2);
      const report = s.end(230, 305, 1100);
      await sdk.destroy();
      expect(Array.isArray(report.approachRing)).toBe(true);
      expect(report.approachRing!.length).toBeGreaterThanOrEqual(2);
    } finally {
      addSpy.mockRestore();
      rmSpy.mockRestore();
    }
  });
});

describe('laundering matrix — zero-movement evidence (sl.zero_movement)', () => {
  it('CAUGHT: position moved but all hardware-movement flags zero fires zero-movement-delta', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: uniformTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 20, dtCv: 0.02, zeroMvFlags: Array.from({ length: 32 }, () => 1)
    }, '5'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).toContain('zero-movement-delta');
    expect(res.verdict?.codes).toContain('sl.zero_movement');
  });

  it('CAUGHT (pin): consistent non-zero movement flags stay penalty-free', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 55, dtCv: 0.25, zeroMvFlags: Array.from({ length: 32 }, (_, i) => (i % 2))
    }, '6'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.verdict?.codes).not.toContain('sl.zero_movement');
  });
});

describe('laundering matrix — bounded & accepted trust boundaries (pinned current behavior)', () => {
  it('BOUNDED: humanScore inflation within the +28 band stays valid', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 85, dtCv: 0.25
    }, '7'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true); // server ~60, diff 25 <= 28: deliberate slack, pinned
  });

  it('CAUGHT: humanScore inflation beyond the band fails structurally', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 89, dtCv: 0.25
    }, '8'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/inflated/i);
  });

  it('ACCEPTED: cleared BehaviorSummary is trusted (raw events exceed the token budget)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 55, dtCv: 0.25
    }, '9'.repeat(32), { bh: {} }); // 篡改客户端清空行为摘要 → 服务端照收
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.verdict?.codes).not.toContain('bh.cursor_teleport');
    // ACCEPTED rationale: 原始事件流远超 token 预算;客户端 tracker + 服务端 slider 重导
    // 的分层已覆盖主要画像。洗白行为摘要需主动篡改客户端,属不可约信任(见 spec §3)。
  });

  it('CAUGHT (existing): distance mismatch still fails', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: uniformTrail, distanceX: 260, targetDistance: 186, completed: false,
      humanScore: 35, dtCv: 0.25
    }, 'a'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/distance mismatch/i);
  });

  it('CAUGHT (existing): nonce replay still fails', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: jitteryTrail, distanceX: 186, targetDistance: 186, completed: false,
      humanScore: 55, dtCv: 0.25
    }, 'b'.repeat(32));
    const seen = new Set<string>();
    const consume = async (nc: string) => (seen.has(nc) ? false : (seen.add(nc), true));
    const first = await verifyRiskHeaders(headers, FORGE_KEY, { consumeNonce: consume });
    expect(first.valid).toBe(true);
    const replay = await verifyRiskHeaders(headers, FORGE_KEY, { consumeNonce: consume });
    expect(replay.valid).toBe(false);
    expect(replay.error).toMatch(/Replayed/i);
  });
});

describe('laundering matrix — isTouch claim semantics (v1.5.0)', () => {
  // 20-pt (NOT downsampled) uniform-dt touch-form trail, so the server-side uniform-dt
  // check runs whenever it is not gated off. Payload humanScore is 45 (not 80): the
  // server-reconstructed score for this trail is 26 armed / 32 gated, so a claim of 80
  // would fail the independent humanScore-inflation gate (diff > 28, claim >= 50 vs
  // server < 45) before the isTouch semantics under test could be observed.
  const touchFormTrail = Array.from({ length: 20 }, (_, i) =>
    (i === 0 ? [0, 0, 0] : [10, 0, 17]) as [number, number, number]);

  it('CAUGHT: forging isTouch:false on a uniform-dt touch trail keeps the uniform-dt re-check armed', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: touchFormTrail, distanceX: 190, targetDistance: 190, completed: false,
      humanScore: 45, dtCv: 0.02, isTouch: false
    }, 'c'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).toContain('uniform-dt-cadence');
    expect(res.verdict?.codes).toContain('sl.uniform_dt');
  });

  it('CAUGHT (pin): absent isTouch = legacy client = check as today (zero-regression)', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: touchFormTrail, distanceX: 190, targetDistance: 190, completed: false,
      humanScore: 45, dtCv: 0.02
    }, 'd'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.verdict?.codes).toContain('sl.uniform_dt');
  });

  it('honest isTouch:true skips the uniform-dt re-derivation; geometry layers unaffected', async () => {
    const headers = await makeForgedHeaders({
      compactTrail: touchFormTrail, distanceX: 190, targetDistance: 190, completed: false,
      humanScore: 45, dtCv: 0.02, isTouch: true
    }, 'e'.repeat(32));
    const res = await verifyRiskHeaders(headers, FORGE_KEY);
    expect(res.valid).toBe(true);
    expect(res.serverSliderReport?.anomalies).not.toContain('uniform-dt-cadence');
  });
});
