import path from 'node:path';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const version = JSON.parse(readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')).version as string;

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(`v${version}`) },
  build: {
    // The server's CSP is font-src 'self': never inline fonts or images as data: URLs.
    assetsInlineLimit: 0,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': process.env.NBW_API_PROXY_TARGET ?? 'http://127.0.0.1:8791' },
  },
  resolve: { alias: { '@nbw/shared': path.resolve(__dirname, '../shared/src/index.ts') } },
  test: { environment: 'jsdom', globals: true, setupFiles: './src/test-setup.ts' },
});
