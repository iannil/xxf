import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist/obfuscated',
    emptyOutDir: true,
    minify: 'esbuild',
    lib: {
      entry: 'src/sdk/dist-entry.ts',
      name: '__XXF_BUNDLE__',
      formats: ['iife'],
      fileName: () => 'fireye-clone.raw.js'
    }
  }
});
