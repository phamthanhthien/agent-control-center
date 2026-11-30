import { fileURLToPath } from 'node:url';

/**
 * Absolute path of `packages/cli/bin/acc.js`, the entry that runs wherever `acc` is not on PATH.
 *
 * This is the only place that resolves it. It stays at the root of `src/`, one folder below the folder that holds `bin/`,
 * exactly where the published bundle (`dist/index.js` and its chunks) sits. A file in a subfolder of `src/` would be one
 * level deeper in a clone than in the bundle, so no other module may build this path from its own `import.meta.url`.
 */
export function accBinPath(from: string = import.meta.url): string {
  return fileURLToPath(new URL('../bin/acc.js', from));
}
