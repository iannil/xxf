import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig({
  plugins: [
    dts({
      include: ['src/sdk/**/*.ts'],
      exclude: ['src/sdk/dist-entry.ts'],
      outDir: 'dist/sdk',
      rollupTypes: false
    })
  ],
  build: {
    outDir: 'dist/sdk',
    emptyOutDir: true,
    lib: {
      entry: 'src/sdk/index.ts',
      name: 'XXF',
      formats: ['es', 'iife'],
      fileName: (format) => (format === 'es' ? 'xxf.es.js' : 'xxf.iife.js')
    }
  }
});
