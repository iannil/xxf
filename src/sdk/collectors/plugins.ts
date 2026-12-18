import type { CollectorExecutionOutput } from '../core/collector';

export interface PluginsFingerprint {
  pdfViewerEnabled: boolean | null;
  pluginCount: number;
  plugins: string[];
  mimeTypeCount: number;
  mimeTypes: string[];
}

export function collectPlugins(): CollectorExecutionOutput<PluginsFingerprint> {
  if (typeof navigator === 'undefined') {
    return { status: 'unsupported', value: null, error: 'navigator unavailable' };
  }

  const plugins: string[] = [];
  if (navigator.plugins) {
    for (let i = 0; i < navigator.plugins.length; i++) {
      const p = navigator.plugins[i];
      if (p) plugins.push(`${p.name}::${p.filename}`);
    }
  }

  const mimeTypes: string[] = [];
  if (navigator.mimeTypes) {
    for (let i = 0; i < navigator.mimeTypes.length; i++) {
      const m = navigator.mimeTypes[i];
      if (m) mimeTypes.push(m.type);
    }
  }

  const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
  return {
    status: 'ok',
    value: {
      pdfViewerEnabled: typeof nav.pdfViewerEnabled === 'boolean' ? nav.pdfViewerEnabled : null,
      pluginCount: plugins.length,
      plugins: plugins.sort(),
      mimeTypeCount: mimeTypes.length,
      mimeTypes: mimeTypes.sort()
    }
  };
}
