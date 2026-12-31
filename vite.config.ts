import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * The app holds keys to data and money. Scripts may therefore only come from its own address, and
 * nothing may run text as code. Connections are open, because relays and chain endpoints can be chosen.
 */
const csp = (dev: boolean) => [
  "default-src 'none'",
  `script-src 'self'${dev ? " 'unsafe-inline'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  // Recordings of players, put together from their packets
  "media-src blob:",
  `connect-src 'self' https: wss:${dev ? ' ws: http:' : ''}`,
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const LOCAL = Boolean(process.env.VITE_RELAYS);

export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'csp',
      transformIndexHtml: { order: 'post', handler: (_html, ctx) => [{
        tag: 'meta', injectTo: 'head-prepend',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: ctx.server ? csp(true) : csp(false).replace('https: wss:', LOCAL ? 'https: wss: ws: http:' : 'https: wss:') },
      }] },
    },
  ],
  server: { port: 5180, strictPort: true },
  preview: { port: 5181, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200, rollupOptions: { input: { main: 'index.html', demo: 'demo.html', donate: 'donate.html' } } },
  test: { include: ['tests/**/*.test.ts'] },
});
