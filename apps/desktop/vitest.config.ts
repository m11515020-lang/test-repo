import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@shared': path.resolve(__dirname, '../../packages/shared/src') },
  },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.tsx'],
    testTimeout: 30_000,
    globals: false,
  },
});
