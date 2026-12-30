import { defineConfig } from 'vite';

/** Builds the tracking SDK: tracker.js for <script>, tracker.mjs for bundlers. */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist/sdk',
    target: 'es2020',
    lib: {
      entry: 'src/sdk/tracker.ts',
      name: 'CryptoManager',
      formats: ['iife', 'es'],
      fileName: (format) => (format === 'iife' ? 'tracker.js' : 'tracker.mjs'),
    },
  },
});
