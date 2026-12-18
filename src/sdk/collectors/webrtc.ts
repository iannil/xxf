import type { CollectorExecutionOutput } from '../core/collector';
import { hash64 } from '../crypto/hash';

export interface WebRTCFingerprint {
  supported: boolean;
  rtpCodecs: string[];
  candidateTypes: string[];
  hasMdns: boolean;
  sdpHash: string;
}

export async function collectWebRTC(
  iceServers: RTCIceServer[] = []
): Promise<CollectorExecutionOutput<WebRTCFingerprint>> {
  if (typeof window === 'undefined' || typeof window.RTCPeerConnection !== 'function') {
    return { status: 'unsupported', value: null, error: 'RTCPeerConnection unavailable' };
  }

  let pc: RTCPeerConnection | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    pc = new window.RTCPeerConnection({ iceServers });
    pc.createDataChannel('xxf-fp');

    const candidateTypes = new Set<string>();
    let hasMdns = false;

    const gatherDone = new Promise<void>((resolve) => {
      fallbackTimer = setTimeout(resolve, 900);
      if (!pc) {
        clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
        resolve();
        return;
      }
      pc.onicecandidate = (ev) => {
        if (!ev.candidate) {
          if (fallbackTimer !== undefined) {
            clearTimeout(fallbackTimer);
            fallbackTimer = undefined;
          }
          resolve();
          return;
        }
        const raw = ev.candidate.candidate || '';
        if (raw.includes('.local')) hasMdns = true;
        const typeMatch = /\btyp\s+(\w+)/.exec(raw);
        if (typeMatch?.[1]) {
          candidateTypes.add(typeMatch[1]);
        } else if (ev.candidate.type) {
          candidateTypes.add(ev.candidate.type);
        }
      };
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await gatherDone;

    const sdp = offer.sdp || '';
    const codecSet = new Set<string>();
    for (const line of sdp.split(/\r?\n/)) {
      const m = /^a=rtpmap:\d+\s+([^\s]+)/.exec(line);
      if (m?.[1]) codecSet.add(m[1]);
    }
    const rtpCodecs = Array.from(codecSet).sort();
    const sortedTypes = Array.from(candidateTypes).sort();
    const sdpHash = hash64(rtpCodecs.join(',') + '|' + sortedTypes.join(','));

    return {
      status: 'ok',
      value: {
        supported: true,
        rtpCodecs,
        candidateTypes: sortedTypes,
        hasMdns,
        sdpHash
      }
    };
  } catch (err) {
    return {
      status: 'error',
      value: null,
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    if (fallbackTimer !== undefined) {
      clearTimeout(fallbackTimer);
      fallbackTimer = undefined;
    }
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}
