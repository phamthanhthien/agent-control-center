import path from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';

const WEB_SRC = path.resolve(import.meta.dirname, 'apps/web/src');
const DASHBOARD_SRC = path.resolve(import.meta.dirname, 'apps/dashboard/src');

/** `@/` is each app's own `src`: apps/dashboard files resolve it to apps/dashboard/src, everything else to apps/web/src. */
const appAlias: Plugin = {
  name: 'acc-app-alias',
  enforce: 'pre',
  resolveId(source, importer, options) {
    if (!source.startsWith('@/')) return null;
    const root = importer && path.resolve(importer).startsWith(DASHBOARD_SRC) ? DASHBOARD_SRC : WEB_SRC;
    return this.resolve(path.join(root, source.slice(2)), importer, { ...options, skipSelf: true });
  },
};

export default defineConfig({
  plugins: [appAlias],
  resolve: {
    alias: {
      // The dashboard's API modules import the typed browser client; tests read its source, not a build.
      '@acc/server-client/browser': path.resolve(import.meta.dirname, 'packages/server-client/src/browser.ts'),
      'server-only': path.resolve(import.meta.dirname, 'vitest.server-only-stub.ts'),
    },
  },
  test: {
    include: ['packages/**/*.test.ts', 'apps/web/src/**/*.test.ts', 'apps/dashboard/src/**/*.test.ts', 'apps/dashboard/vite-plugins/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    // syncRepo and the CLI memory tests do real file and SQLite I/O and pass 5 s under a full parallel run.
    // Windows CI runners are many times slower again.
    testTimeout: process.platform === 'win32' ? 60_000 : 20_000,
    hookTimeout: process.platform === 'win32' ? 60_000 : 20_000,
  },
});
