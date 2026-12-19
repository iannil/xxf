import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    outDir: 'dist/demo',
    emptyOutDir: true
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.mjs']
  }
});
