import { ALL_COLLECTOR_IDS, type CollectorId, type FingerprintComparison } from '../types';
import { round } from './utils';

export const DEFAULT_FINGERPRINT_WEIGHTS: Readonly<Record<CollectorId, number>> = {
  webgl: 2.0,
  audio: 2.0,
  canvas: 1.8,
  fonts: 1.5,
  navigator: 1.2,
  mediaCodecs: 1.0,
  screen: 0.8,
  plugins: 0.4,
  webrtc: 0.4,
  mediaDevices: 0.4,
  automation: 0.2
};

export function compareFingerprints(
  fpA: Partial<Record<CollectorId, string>>,
  fpB: Partial<Record<CollectorId, string>>,
  weights: Partial<Record<CollectorId, number>> = {}
): FingerprintComparison {
  const matched: CollectorId[] = [];
  const changed: CollectorId[] = [];
  const missing: CollectorId[] = [];
  let matchedWeight = 0;
  let totalWeight = 0;

  for (const id of ALL_COLLECTOR_IDS) {
    const a = typeof fpA[id] === 'string' ? fpA[id]!.trim() : '';
    const b = typeof fpB[id] === 'string' ? fpB[id]!.trim() : '';
    if (!a || !b) {
      missing.push(id);
      continue;
    }
    const rawW = weights[id];
    const w = typeof rawW === 'number' && Number.isFinite(rawW) && rawW >= 0 ? rawW : DEFAULT_FINGERPRINT_WEIGHTS[id];
    totalWeight += w;
    if (a === b) {
      matched.push(id);
      matchedWeight += w;
    } else {
      changed.push(id);
    }
  }

  const comparableCount = matched.length + changed.length;
  const similarity = totalWeight > 0 ? round(matchedWeight / totalWeight, 4) : 0;
  const sameDeviceLikelihood: FingerprintComparison['sameDeviceLikelihood'] =
    comparableCount >= 3 && similarity >= 0.8 ? 'high' : comparableCount >= 2 && similarity >= 0.55 ? 'medium' : 'low';

  return { similarity, comparableCount, matched, changed, missing, sameDeviceLikelihood };
}
