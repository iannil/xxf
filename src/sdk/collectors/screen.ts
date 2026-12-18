import type { CollectorExecutionOutput } from '../core/collector';

export interface ScreenFingerprint {
  width: number;
  height: number;
  availWidth: number;
  availHeight: number;
  colorDepth: number;
  pixelDepth: number;
  devicePixelRatio: number;
  orientation: string;
  prefersDark: boolean | null;
  pointerCoarse: boolean | null;
  hoverCapable: boolean | null;
}

function queryMatch(query: string): boolean | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  try {
    return window.matchMedia(query).matches;
  } catch {
    return null;
  }
}

export function collectScreen(): CollectorExecutionOutput<ScreenFingerprint> {
  if (typeof window === 'undefined' || typeof screen === 'undefined') {
    return { status: 'unsupported', value: null, error: 'screen unavailable' };
  }

  const value: ScreenFingerprint = {
    width: screen.width ?? 0,
    height: screen.height ?? 0,
    availWidth: screen.availWidth ?? 0,
    availHeight: screen.availHeight ?? 0,
    colorDepth: screen.colorDepth ?? 0,
    pixelDepth: screen.pixelDepth ?? 0,
    devicePixelRatio: typeof window.devicePixelRatio === 'number' ? window.devicePixelRatio : 1,
    orientation: screen.orientation?.type ?? 'unknown',
    prefersDark: queryMatch('(prefers-color-scheme: dark)'),
    pointerCoarse: queryMatch('(pointer: coarse)'),
    hoverCapable: queryMatch('(hover: hover)')
  };

  return { status: 'ok', value };
}
