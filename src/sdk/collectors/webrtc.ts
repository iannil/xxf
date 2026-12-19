import type { CollectorExecutionOutput } from '../core/collector';
import { errMsg, safe } from '../core/utils';
import { hash64 } from '../crypto/hash';

export interface WebRTCFingerprint {
  supported: boolean; rtpCodecs: string[]; candidateTypes: string[]; hasMdns: boolean; sdpHash: string;
}

export async function collectWebRTC(iceServers: RTCIceServer[] = [], timeoutMs = 600): Promise<CollectorExecutionOutput<WebRTCFingerprint>> {
  if (typeof window === 'undefined' || typeof window.RTCPeerConnection !== 'function') {
    return { status: 'unsupported', value: null, error: 'RTCPeerConnection unavailable' };
  }
  let pc: RTCPeerConnection | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    pc = new window.RTCPeerConnection({ iceServers });
    pc.createDataChannel('xxf-fp');
    const types = new Set<string>();
    let hasMdns = false;

    const gatherDone = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      pc!.onicecandidate = (ev) => {
        if (!ev.candidate) { if (timer !== undefined) { clearTimeout(timer); timer = undefined; } resolve(); return; }
        const raw = ev.candidate.candidate || '';
        if (raw.includes('.local')) hasMdns = true;
        const m = /\btyp\s+(\w+)/.exec(raw);
        if (m?.[1]) types.add(m[1]);
        else if (ev.candidate.type) types.add(ev.candidate.type);
      };
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await gatherDone;

    const codecSet = new Set<string>();
    for (const line of (offer.sdp || '').split(/\r?\n/)) {
      const m = /^a=rtpmap:\d+\s+([^\s]+)/.exec(line);
      if (m?.[1]) codecSet.add(m[1]);
    }
    const rtpCodecs = Array.from(codecSet).sort();
    const candidateTypes = Array.from(types).sort();
    return { status: 'ok', value: { supported: true, rtpCodecs, candidateTypes, hasMdns, sdpHash: hash64(`${rtpCodecs.join(',')}|${candidateTypes.join(',')}`) } };
  } catch (err) {
    return { status: 'error', value: null, error: errMsg(err) };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (pc) safe(() => { pc!.onicecandidate = null; pc!.close(); });
  }
}
