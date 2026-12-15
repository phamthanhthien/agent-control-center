import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';
import { accServerProxy } from './vite-plugins/acc-server-proxy.ts';

const port = Number(process.env.ACC_DASHBOARD_PORT ?? 3456);

export default defineConfig({
  plugins: [
    // Must run before the React plugin: it writes src/routeTree.gen.ts and splits each route's component.
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      semicolons: true,
      quoteStyle: 'single',
      routesDirectory: './src/routes',
      generatedRouteTree: './src/routeTree.gen.ts',
    }),
    react(),
    tailwindcss(),
    accServerProxy(),
  ],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
    // Workspace packages expose their TypeScript sources under the `source` condition; no prior build needed.
    conditions: ['source', ...defaultClientConditions],
    dedupe: ['react', 'react-dom'],
  },
  server: { host: '127.0.0.1', port, strictPort: false },
  preview: { host: '127.0.0.1', port: port + 1 },
  build: {
    target: 'es2022',
    sourcemap: false,
    reportCompressedSize: true,
    chunkSizeWarningLimit: 600,
  },
});
