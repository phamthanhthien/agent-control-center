import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // `@/` is apps/dashboard/src (its tsconfig and Vite config say the same).
      '@': path.resolve(import.meta.dirname, 'apps/dashboard/src'),
      // The dashboard's API modules import the typed browser client; tests read its source, not a build.
      '@acc/server-client/browser': path.resolve(import.meta.dirname, 'packages/server-client/src/browser.ts'),
    },
  },
  test: {
    include: ['packages/**/*.test.ts', 'apps/dashboard/src/**/*.test.ts', 'apps/dashboard/vite-plugins/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    // syncRepo and the CLI memory tests do real file and SQLite I/O and pass 5 s under a full parallel run.
    // Windows CI runners are many times slower again.
    testTimeout: process.platform === 'win32' ? 60_000 : 20_000,
    hookTimeout: process.platform === 'win32' ? 60_000 : 20_000,
  },
});
