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
export default defineConfig({
  base: './',
  plugins: [react()],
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
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
    },
  },
});
