import { defineConfig } from 'vite';
// No dependency pre-bundling and no HMR: many agents edit files at once, pages must stay stable during a test run.
export default defineConfig({
  base: './',
  publicDir: 'public',
  server: { host: '127.0.0.1', port: 5180, strictPort: true, hmr: false, watch: { ignored: ['**/assets-src/**', '**/shots/**', '**/docs/**', '**/tools/**', '**/.lock/**', '**/dist/**'] } },
  preview: { host: '127.0.0.1', port: 5181, strictPort: true },
  optimizeDeps: { noDiscovery: true, include: [] },
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 4000, reportCompressedSize: false },
});
