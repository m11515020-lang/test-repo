import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

/**
 * Renderer build.
 *
 * In the packaged app the renderer is loaded from disk and talks to the main
 * process through the preload bridge. In development (`npm run dev:desktop`) it is
 * served by Vite, which proxies /api and /ws to the local service so the same UI
 * can also be reviewed in a browser without Electron.
 */
/**
 * Development-only CSP.
 *
 * The packaged app ships a strict CSP in index.html (script-src 'self', no inline,
 * only loopback connections). The Vite dev server needs two relaxations that must
 * NEVER reach production: inline scripts (React Fast Refresh preamble) and a
 * WebSocket to the preview host. We therefore strip the production meta tag in dev
 * and send a dev policy as a response header instead.
 */
const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self' ws: wss: http://127.0.0.1:*",
  "font-src 'self' data:",
].join('; ');

const stripProductionCspInDev = {
  name: 'strip-production-csp-in-dev',
  apply: 'serve' as const,
  transformIndexHtml(html: string): string {
    return html.replace(
      /<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>\s*/i,
      '<!-- CSP is sent as a response header in dev (see vite.config.ts) -->\n    ',
    );
  },
};

export default defineConfig({
  base: './',
  plugins: [react(), stripProductionCspInDev],
  resolve: {
    alias: { '@shared': path.resolve(__dirname, '../../packages/shared/src') },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    allowedHosts: true,
    headers: { 'Content-Security-Policy': DEV_CSP },
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
    },
  },
});
