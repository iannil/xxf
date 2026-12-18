import type { CollectorExecutionOutput } from '../core/collector';

export interface MediaCodecsFingerprint {
  video: Record<string, string>; audio: Record<string, string>;
  mediaSourceSupported: boolean; mediaSource: Record<string, boolean>;
}

const VIDEO_PROBES: Record<string, string> = {
  h264: 'video/mp4; codecs="avc1.42E01E"', hevc: 'video/mp4; codecs="hvc1.1.6.L93.B0"',
  vp8: 'video/webm; codecs="vp8"', vp9: 'video/webm; codecs="vp9"', av1: 'video/mp4; codecs="av01.0.04M.08"'
};
const AUDIO_PROBES: Record<string, string> = {
  aac: 'audio/mp4; codecs="mp4a.40.2"', mp3: 'audio/mpeg', opus: 'audio/webm; codecs="opus"',
  vorbis: 'audio/ogg; codecs="vorbis"', flac: 'audio/flac', wav: 'audio/wav; codecs="1"'
};

export function collectMediaCodecs(): CollectorExecutionOutput<MediaCodecsFingerprint> {
  if (typeof document === 'undefined') return { status: 'unsupported', value: null, error: 'document unavailable' };
  const probe = (tag: 'video' | 'audio', map: Record<string, string>) => {
    const el = document.createElement(tag);
    return Object.fromEntries(Object.entries(map).map(([k, m]) => [k, typeof el.canPlayType === 'function' ? el.canPlayType(m) : '']));
  };
  const ms = typeof window !== 'undefined' ? window.MediaSource : undefined;
  const mediaSourceSupported = Boolean(ms && typeof ms.isTypeSupported === 'function');
  const mediaSource: Record<string, boolean> = {};
  if (mediaSourceSupported && ms) {
    for (const [k, m] of Object.entries(VIDEO_PROBES)) mediaSource[`video_${k}`] = ms.isTypeSupported(m);
    for (const [k, m] of Object.entries(AUDIO_PROBES)) mediaSource[`audio_${k}`] = ms.isTypeSupported(m);
  }
  return { status: 'ok', value: { video: probe('video', VIDEO_PROBES), audio: probe('audio', AUDIO_PROBES), mediaSourceSupported, mediaSource } };
}
