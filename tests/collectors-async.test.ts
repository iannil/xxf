import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCollector } from '../src/sdk/core/collector';
import { collectWebRTC } from '../src/sdk/collectors/webrtc';
import { collectMediaDevices } from '../src/sdk/collectors/mediaDevices';
import { collectAutomation } from '../src/sdk/collectors/automation';
import { STABLE_UID_COLLECTORS } from '../src/sdk/collectors';

const originalMediaDevicesDescriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
const originalWebdriverDescriptor = Object.getOwnPropertyDescriptor(navigator, 'webdriver');
const originalUserAgentDescriptor = Object.getOwnPropertyDescriptor(navigator, 'userAgent');

afterEach(() => {
  vi.restoreAllMocks();
  // @ts-expect-error cleanup mock
  delete window.RTCPeerConnection;
  // @ts-expect-error cleanup mock
  delete (window as Record<string, unknown>).__playwright;
  // @ts-expect-error cleanup mock
  delete (window as Record<string, unknown>).cdc_adoQpoasnfa76pfcZLmcfl_Array;

  if (originalMediaDevicesDescriptor) {
    Object.defineProperty(navigator, 'mediaDevices', originalMediaDevicesDescriptor);
  } else {
    delete (navigator as unknown as Record<string, unknown>).mediaDevices;
  }

  if (originalWebdriverDescriptor) {
    Object.defineProperty(navigator, 'webdriver', originalWebdriverDescriptor);
  } else {
    delete (navigator as unknown as Record<string, unknown>).webdriver;
  }

  if (originalUserAgentDescriptor) {
    Object.defineProperty(navigator, 'userAgent', originalUserAgentDescriptor);
  }
});

describe('async & automation collectors', () => {
  it('collects WebRTC SDP codecs & candidate types and always closes peer connection', async () => {
    let closed = false;
    class MockPeerConnection {
      onicecandidate: ((e: { candidate: { candidate: string; type?: string } | null }) => void) | null = null;
      createDataChannel() {
        return {};
      }
      async createOffer() {
        return {
          type: 'offer' as RTCSdpType,
          sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=rtpmap:96 VP8/90000\r\n'
        };
      }
      async setLocalDescription() {
        queueMicrotask(() => {
          this.onicecandidate?.({
            candidate: { candidate: 'candidate:1 1 udp 2113937151 abc.local 54321 typ host', type: 'host' }
          });
          this.onicecandidate?.({ candidate: null });
        });
      }
      close() {
        closed = true;
      }
    }

    Object.defineProperty(window, 'RTCPeerConnection', {
      configurable: true,
      writable: true,
      value: MockPeerConnection
    });

    const res = await runCollector('webrtc', () => collectWebRTC([]));
    expect(res.status).toBe('ok');
    expect(res.value?.rtpCodecs).toContain('opus/48000/2');
    expect(res.value?.rtpCodecs).toContain('VP8/90000');
    expect(res.value?.candidateTypes).toContain('host');
    expect(res.value?.hasMdns).toBe(true);
    expect(res.value?.sdpHash).toMatch(/^[0-9a-f]{16}$/);
    expect(closed).toBe(true);
  });

  it('degrades WebRTC cleanly when unsupported and closes on error', async () => {
    const unsupported = await runCollector('webrtc', () => collectWebRTC());
    expect(unsupported.status).toBe('unsupported');

    let closedOnErr = false;
    class FailingPeerConnection {
      onicecandidate = null;
      createDataChannel() {
        return {};
      }
      async createOffer() {
        throw new Error('offer failed');
      }
      close() {
        closedOnErr = true;
      }
    }
    Object.defineProperty(window, 'RTCPeerConnection', {
      configurable: true,
      writable: true,
      value: FailingPeerConnection
    });

    const errored = await runCollector('webrtc', () => collectWebRTC());
    expect(errored.status).toBe('error');
    expect(errored.error).toContain('offer failed');
    expect(closedOnErr).toBe(true);
  });

  it('collects mediaDevices counts without requesting permissions', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: '', groupId: 'g1', label: '' },
          { kind: 'audiooutput', deviceId: '', groupId: 'g1', label: '' },
          { kind: 'videoinput', deviceId: '', groupId: 'g2', label: '' }
        ]
      }
    });

    const res = await runCollector('mediaDevices', collectMediaDevices);
    expect(res.status).toBe('ok');
    expect(res.value?.counts).toEqual({ audioinput: 1, audiooutput: 1, videoinput: 1 });
    expect(res.value?.total).toBe(3);
    expect(res.value?.hasLabels).toBe(false);
    expect(res.value?.structureHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('degrades mediaDevices when enumerateDevices is unavailable', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined
    });
    const res = await runCollector('mediaDevices', collectMediaDevices);
    expect(res.status).toBe('unsupported');
  });

  it('detects automation artifacts in riskMask', async () => {
    (window as unknown as Record<string, unknown>).__playwright = {};
    (window as unknown as Record<string, unknown>).cdc_adoQpoasnfa76pfcZLmcfl_Array = [];
    Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => true });
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 HeadlessChrome/120.0.0.0'
    });

    const res = await runCollector('automation', collectAutomation);
    expect(res.status).toBe('ok');
    expect(res.value?.flags.webdriver).toBe(true);
    expect(res.value?.flags.headlessUa).toBe(true);
    expect(res.value?.flags.automationGlobals).toEqual([
      '__playwright',
      'cdc_adoQpoasnfa76pfcZLmcfl_Array'
    ]);
    expect((res.value?.riskMask ?? 0) & ((1 << 0) | (1 << 1) | (1 << 3))).toBe(
      (1 << 0) | (1 << 1) | (1 << 3)
    );
  });

  it('detects CDP Runtime.enable side-channel via console.debug stack getter', async () => {
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation((arg: unknown) => {
      if (arg instanceof Error) {
        // Simulate Chromium DevTools / CDP Runtime.enable reading Error.stack during serialization
        void arg.stack;
      }
    });

    const detected = await runCollector('automation', collectAutomation);
    expect(detected.status).toBe('ok');
    expect(detected.value?.flags.cdpRuntimeDetected).toBe(true);
    expect((detected.value?.riskMask ?? 0) & (1 << 6)).toBe(1 << 6);

    debugSpy.mockImplementation(() => {
      // Normal browser with DevTools closed does not read Error.stack
    });
    const clean = await runCollector('automation', collectAutomation);
    expect(clean.status).toBe('ok');
    expect(clean.value?.flags.cdpRuntimeDetected).toBe(false);
    expect((clean.value?.riskMask ?? 0) & (1 << 6)).toBe(0);
  });

  it('exports STABLE_UID_COLLECTORS from collector registry', () => {
    expect(STABLE_UID_COLLECTORS).toEqual([
      'navigator',
      'screen',
      'canvas',
      'webgl',
      'fonts',
      'mediaCodecs',
      'audio'
    ]);
  });
});
