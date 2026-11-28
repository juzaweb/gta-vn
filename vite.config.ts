import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      '/ws': {
        target: 'ws://localhost:3001',
        ws: true,
      },
      '/health': 'http://localhost:3001',
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
