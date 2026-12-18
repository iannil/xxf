import type { CollectorExecutionOutput } from '../core/collector';

export interface PluginsFingerprint {
  pdfViewerEnabled: boolean | null; pluginCount: number; plugins: string[]; mimeTypeCount: number; mimeTypes: string[];
}

export function collectPlugins(): CollectorExecutionOutput<PluginsFingerprint> {
  if (typeof navigator === 'undefined') return { status: 'unsupported', value: null, error: 'navigator unavailable' };
  const plugins = Array.from(navigator.plugins ?? []).filter(Boolean).map((p) => `${p.name}::${p.filename}`).sort();
  const mimeTypes = Array.from(navigator.mimeTypes ?? []).filter(Boolean).map((m) => m.type).sort();
  const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
  return {
    status: 'ok',
    value: {
      pdfViewerEnabled: typeof nav.pdfViewerEnabled === 'boolean' ? nav.pdfViewerEnabled : null,
      pluginCount: plugins.length, plugins, mimeTypeCount: mimeTypes.length, mimeTypes
    }
  };
}
