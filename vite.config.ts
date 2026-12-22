import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/client',
  publicDir: false,
  build: { outDir: '../../dist/public', emptyOutDir: true, chunkSizeWarningLimit: 1000,
    rollupOptions: { input: { gioco: 'src/client/index.html', editor: 'src/client/editor/index.html' } } },
  server: { proxy: { '/content': 'http://localhost:8080', '/api': 'http://localhost:8080' } },
});
