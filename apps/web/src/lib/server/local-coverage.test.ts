import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Automock the packages the actions write through, so a regression that skips the check cannot touch a file or the database.
vi.mock('@acc/cli');
vi.mock('@acc/db');
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: () => 'evil.example.com' }) }));

const calls = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/server/local', () => ({
  assertLocalRequest: async () => {
    calls.count += 1;
    throw new Error('ACC only accepts requests from 127.0.0.1');
  },
  rejectNonLocal: async () => {
    calls.count += 1;
    return new Response('ACC only accepts requests from 127.0.0.1', { status: 403 });
  },
}));

const src = path.resolve(import.meta.dirname, '../..');

function filesUnder(dir: string, pick: (name: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && pick(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

const sources = filesUnder(src, (name) => /\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts'));
const actionFiles = sources.filter((file) => /^(['"])use server\1/.test(readFileSync(file, 'utf8')));
const handlerFiles = sources.filter((file) => /[\\/]app[\\/]api[\\/].*route\.ts$/.test(file));

beforeEach(() => {
  calls.count = 0;
});

describe('every server action checks the local origin first', () => {
  it('finds the action files', () => {
    // POSIX separators so the list matches on Windows too.
    expect(actionFiles.map((file) => path.relative(src, file).split(path.sep).join('/')).sort()).toEqual([
      'features/budget/server/actions.ts',
      'features/console/server/actions.ts',
      'features/console/server/archive-actions.ts',
      'features/console/server/changes-actions.ts',
      'features/console/server/runs-actions.ts',
      'features/console/server/side-actions.ts',
      'features/library/server/actions.ts',
      'features/library/server/install-actions.ts',
      'features/memory/server/actions.ts',
      'features/workspaces/server/actions.ts',
      'features/workspaces/server/merge-actions.ts',
      'lib/server/actions.ts',
    ]);
  });

  for (const file of actionFiles) {
    describe(path.relative(src, file), () => {
      it('calls the helper before anything else, for each exported action', async () => {
        const mod = (await import(/* @vite-ignore */ file)) as Record<string, unknown>;
        const actions = Object.entries(mod).filter(([, value]) => typeof value === 'function') as [string, (...args: unknown[]) => Promise<unknown>][];
        expect(actions.length).toBeGreaterThanOrEqual(3);
        const skipped: string[] = [];
        for (const [name, action] of actions) {
          const before = calls.count;
          let result: unknown;
          try {
            result = await action();
          } catch (error) {
            result = error;
          }
          // A rejected request returns ok:false with the 127.0.0.1 message, or throws it (saveSettings returns void).
          const text = result instanceof Error ? result.message : JSON.stringify(result ?? '');
          if (calls.count !== before + 1 || !text.includes('127.0.0.1')) skipped.push(name);
        }
        expect(skipped).toEqual([]);
      });
    });
  }
});

describe('every route handler checks the local origin first', () => {
  it('finds the handlers', () => {
    expect(handlerFiles.length).toBeGreaterThanOrEqual(3);
  });

  for (const file of handlerFiles) {
    it(`${path.relative(src, file)} answers 403 to a non-local host`, async () => {
      const mod = (await import(/* @vite-ignore */ file)) as Record<string, unknown>;
      const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((method) => typeof mod[method] === 'function');
      expect(methods.length).toBeGreaterThan(0);
      for (const method of methods) {
        const before = calls.count;
        const response = (await (mod[method] as (request: Request) => Promise<Response> | Response)(
          new Request('http://evil.example.com/x', { method, headers: { host: 'evil.example.com' } })
        )) as Response;
        expect(response.status, `${method} ${file}`).toBe(403);
        expect(calls.count).toBe(before + 1);
      }
    });
  }
});
