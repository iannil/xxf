import type { CollectorExecutionOutput } from '../core/collector';

export interface MediaCodecsFingerprint {
  video: Record<string, string>;
  audio: Record<string, string>;
  mediaSourceSupported: boolean;
  mediaSource: Record<string, boolean>;
}

const VIDEO_PROBES: Record<string, string> = {
  h264: 'video/mp4; codecs="avc1.42E01E"',
  hevc: 'video/mp4; codecs="hvc1.1.6.L93.B0"',
  vp8: 'video/webm; codecs="vp8"',
  vp9: 'video/webm; codecs="vp9"',
  av1: 'video/mp4; codecs="av01.0.04M.08"'
};

const AUDIO_PROBES: Record<string, string> = {
  aac: 'audio/mp4; codecs="mp4a.40.2"',
  mp3: 'audio/mpeg',
  opus: 'audio/webm; codecs="opus"',
  vorbis: 'audio/ogg; codecs="vorbis"',
  flac: 'audio/flac',
  wav: 'audio/wav; codecs="1"'
};

export function collectMediaCodecs(): CollectorExecutionOutput<MediaCodecsFingerprint> {
  if (typeof document === 'undefined') {
    return { status: 'unsupported', value: null, error: 'document unavailable' };
  }

  const videoEl = document.createElement('video');
  const audioEl = document.createElement('audio');

  const video: Record<string, string> = {};
  for (const [label, mime] of Object.entries(VIDEO_PROBES)) {
    video[label] = typeof videoEl.canPlayType === 'function' ? videoEl.canPlayType(mime) : '';
  }

  const audio: Record<string, string> = {};
  for (const [label, mime] of Object.entries(AUDIO_PROBES)) {
    audio[label] = typeof audioEl.canPlayType === 'function' ? audioEl.canPlayType(mime) : '';
  }

  const ms = typeof window !== 'undefined' ? window.MediaSource : undefined;
  const mediaSourceSupported = Boolean(ms && typeof ms.isTypeSupported === 'function');
  const mediaSource: Record<string, boolean> = {};
  if (mediaSourceSupported && ms) {
    for (const [label, mime] of Object.entries(VIDEO_PROBES)) {
      mediaSource[`video_${label}`] = ms.isTypeSupported(mime);
    }
    for (const [label, mime] of Object.entries(AUDIO_PROBES)) {
      mediaSource[`audio_${label}`] = ms.isTypeSupported(mime);
    }
  }

  return {
    status: 'ok',
    value: {
      video,
      audio,
      mediaSourceSupported,
      mediaSource
    }
  };
}
