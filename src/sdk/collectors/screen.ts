import type { CollectorExecutionOutput } from '../core/collector';
import { safe } from '../core/utils';

export interface ScreenFingerprint {
  width: number; height: number; availWidth: number; availHeight: number;
  colorDepth: number; pixelDepth: number; devicePixelRatio: number; orientation: string;
  prefersDark: boolean | null; pointerCoarse: boolean | null; hoverCapable: boolean | null;
}

const match = (q: string): boolean | null =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? safe(() => window.matchMedia(q).matches, null) : null;

export function collectScreen(): CollectorExecutionOutput<ScreenFingerprint> {
  if (typeof window === 'undefined' || typeof screen === 'undefined') {
    return { status: 'unsupported', value: null, error: 'screen unavailable' };
  }
  const width = screen.width ?? 0, height = screen.height ?? 0;
  const colorDepth = screen.colorDepth ?? 0, pixelDepth = screen.pixelDepth ?? 0;
  const devicePixelRatio = typeof window.devicePixelRatio === 'number' ? window.devicePixelRatio : 1;
  const pointerCoarse = match('(pointer: coarse)'), hoverCapable = match('(hover: hover)');
  const value: ScreenFingerprint = {
    width, height, availWidth: screen.availWidth ?? 0, availHeight: screen.availHeight ?? 0,
    colorDepth, pixelDepth, devicePixelRatio, orientation: screen.orientation?.type ?? 'unknown',
    prefersDark: match('(prefers-color-scheme: dark)'), pointerCoarse, hoverCapable
  };

  // Stable panel kernel for UID: invariant to dark/light switch, phone rotation, and Dock/taskbar resize
  const minDim = Math.min(width, height), maxDim = Math.max(width, height);
  const hashInput = `${minDim}x${maxDim}|${colorDepth}|${pixelDepth}|${devicePixelRatio}|${pointerCoarse}|${hoverCapable}`;
  return { status: 'ok', hashInput, value };
}
