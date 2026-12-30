import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const PARTS = ['nostr-tools', '@scure/base', '@noble/ciphers', '@noble/curves', 'nostr-tools/node_modules/@noble/hashes'];
const BANNER = '/*! Crypto Manager SDK, https://github.com/ManuelB/crypto-manager. Contains nostr-tools (Unlicense) and noble and scure cryptography (MIT, Paul Miller), see LICENSES.txt */';

/** Builds the SDK for games: tracker.js for <script>, tracker.mjs for bundlers. */
export default defineConfig({
  publicDir: false,
  plugins: [{
    name: 'licenses',
    generateBundle(options) {
      if (options.format !== 'es') return;
      const source = PARTS.map((part) => {
        const folder = `node_modules/${part}`;
        const { name, version, license } = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'));
        return `${name} ${version} (${license})\n\n${readFileSync(`${folder}/LICENSE`, 'utf8').trim()}\n`;
      }).join(`\n${'='.repeat(78)}\n\n`);
      this.emitFile({ type: 'asset', fileName: 'LICENSES.txt', source });
    },
  }],
  build: {
    outDir: 'dist/sdk',
    target: 'es2020',
    lib: {
      entry: 'src/sdk/index.ts',
      name: 'CryptoManager',
      formats: ['iife', 'es'],
      fileName: (format) => (format === 'iife' ? 'tracker.js' : 'tracker.mjs'),
    },
    rolldownOptions: { output: { postBanner: BANNER } },
  },
});
