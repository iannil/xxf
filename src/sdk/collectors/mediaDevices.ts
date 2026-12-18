import type { CollectorExecutionOutput } from '../core/collector';
import { hash64 } from '../crypto/hash';

export interface MediaDevicesFingerprint {
  counts: {
    audioinput: number;
    audiooutput: number;
    videoinput: number;
  };
  total: number;
  hasLabels: boolean;
  structureHash: string;
}

export async function collectMediaDevices(): Promise<CollectorExecutionOutput<MediaDevicesFingerprint>> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== 'function'
  ) {
    return { status: 'unsupported', value: null, error: 'navigator.mediaDevices.enumerateDevices unavailable' };
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const counts = { audioinput: 0, audiooutput: 0, videoinput: 0 };
    let hasLabels = false;
    const structure: string[] = [];

    for (const dev of devices) {
      if (dev.kind === 'audioinput' || dev.kind === 'audiooutput' || dev.kind === 'videoinput') {
        counts[dev.kind] += 1;
      }
      if (dev.label && dev.label.length > 0) hasLabels = true;
      structure.push(`${dev.kind}:${dev.groupId ? hash64(dev.groupId).slice(0, 6) : 'none'}`);
    }

    structure.sort();
    return {
      status: 'ok',
      value: {
        counts,
        total: devices.length,
        hasLabels,
        structureHash: hash64(structure.join('|'))
      }
    };
  } catch (err) {
    return {
      status: 'error',
      value: null,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
