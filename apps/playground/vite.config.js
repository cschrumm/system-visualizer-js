import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, open: false },
  optimizeDeps: { exclude: ['systemviz', '@systemviz/layout-dagre', '@systemviz/layout-elk', '@systemviz/adapter-otel'] },
  build: { rollupOptions: { input: { main: 'index.html', primitives: 'primitives.html' } } },
});
