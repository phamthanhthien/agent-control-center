import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { detectCommands, readRunConfig } from './detect.js';

let dir = '';
const write = (file: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const pkg = (scripts: Record<string, string>, extra: object = {}): string => JSON.stringify({ name: 'x', scripts, ...extra });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-detect-'));
});

describe('detectCommands', () => {
  it('maps package.json scripts by name and picks the package manager from the lock file', () => {
    write('package.json', pkg({ dev: 'next dev', test: 'vitest', lint: 'eslint .', typecheck: 'tsc', build: 'tsc -b', postinstall: 'x' }));
    write('pnpm-lock.yaml', '');
    const found = detectCommands({ cwd: dir });
    expect(found.commands.map((c) => [c.id, c.cmd])).toEqual([
      ['dev', 'pnpm run dev'],
      ['test', 'pnpm run test'],
      ['lint', 'pnpm run lint'],
      ['typecheck', 'pnpm run typecheck'],
      ['build', 'pnpm run build'],
    ]);
    expect(found.commands[0]).toMatchObject({ port: true, source: 'package.json' });
    expect(found.commands[1]).toMatchObject({ port: false });
  });

  it('uses npm test / npm run for npm and yarn/bun for their lock files', () => {
    write('package.json', pkg({ test: 'x', lint: 'y' }));
    expect(detectCommands({ cwd: dir }).commands.map((c) => c.cmd)).toEqual(['npm test', 'npm run lint']);
    write('yarn.lock', '');
    expect(detectCommands({ cwd: dir }).commands.map((c) => c.cmd)).toEqual(['yarn test', 'yarn lint']);
  });

  it('maps alias names (start, serve -> dev; check-types, tsc -> typecheck)', () => {
    write('package.json', pkg({ start: 'node .', 'check-types': 'tsc --noEmit' }));
    const ids = detectCommands({ cwd: dir }).commands.map((c) => c.id);
    expect(ids).toEqual(['dev', 'typecheck']);
  });

  it('adds scripts of turbo workspace packages with a package id', () => {
    write('package.json', pkg({ test: 'turbo run test' }, { workspaces: ['apps/*'] }));
    write('turbo.json', '{}');
    write('apps/web/package.json', JSON.stringify({ name: '@x/web', scripts: { dev: 'next dev', test: 'vitest' } }));
    write('apps/api/package.json', JSON.stringify({ name: '@x/api', scripts: { build: 'tsc' } }));
    const ids = detectCommands({ cwd: dir }).commands.map((c) => c.id);
    expect(ids).toContain('test');
    expect(ids).toContain('web:dev');
    expect(ids).toContain('web:test');
    expect(ids).toContain('api:build');
    const web = detectCommands({ cwd: dir }).commands.find((c) => c.id === 'web:dev')!;
    expect(web.cwd).toBe('apps/web');
  });

  it('reads pnpm-workspace.yaml packages too', () => {
    write('package.json', pkg({}));
    write('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    write('turbo.json', '{}');
    write('packages/a/package.json', JSON.stringify({ name: 'a', scripts: { lint: 'eslint' } }));
    expect(detectCommands({ cwd: dir }).commands.map((c) => c.id)).toEqual(['a:lint']);
  });

  it('does not list workspace package scripts without turbo.json', () => {
    write('package.json', pkg({ test: 'x' }, { workspaces: ['apps/*'] }));
    write('apps/web/package.json', JSON.stringify({ name: 'web', scripts: { dev: 'next dev' } }));
    expect(detectCommands({ cwd: dir }).commands.map((c) => c.id)).toEqual(['test']);
  });

  it('lets .acc/run.json override a detected command and add custom ones', () => {
    write('package.json', pkg({ test: 'vitest' }));
    write(
      '.acc/run.json',
      JSON.stringify({
        commands: [
          { id: 'test', cmd: 'npm test -- --run', cwd: '.', port: false },
          { id: 'serve', cmd: 'python -m http.server $PORT', port: true, label: 'Static server' },
        ],
      })
    );
    const found = detectCommands({ cwd: dir });
    expect(found.commands.find((c) => c.id === 'test')).toMatchObject({ cmd: 'npm test -- --run', source: 'run.json' });
    expect(found.commands.find((c) => c.id === 'serve')).toMatchObject({ port: true, label: 'Static server', source: 'run.json' });
    expect(found.commands.filter((c) => c.id === 'test')).toHaveLength(1);
  });

  it('falls back to the origin repo for .acc/run.json (a worktree has no .acc folder)', () => {
    const origin = mkdtempSync(path.join(tmpdir(), 'acc-origin-'));
    mkdirSync(path.join(origin, '.acc'));
    writeFileSync(path.join(origin, '.acc/run.json'), JSON.stringify({ commands: [{ id: 'smoke', cmd: 'echo hi' }] }));
    write('package.json', pkg({}));
    expect(detectCommands({ cwd: dir, originCwd: origin }).commands.map((c) => c.id)).toEqual(['smoke']);
  });

  it('warns about a broken run.json instead of throwing', () => {
    write('package.json', pkg({ test: 'x' }));
    write('.acc/run.json', '{ nope');
    const found = detectCommands({ cwd: dir });
    expect(found.commands.map((c) => c.id)).toEqual(['test']);
    expect(found.warnings[0]).toMatch(/run\.json/);
  });

  it('drops a command whose cwd leaves the session folder, and an invalid id', () => {
    write('package.json', pkg({}));
    write(
      '.acc/run.json',
      JSON.stringify({
        commands: [
          { id: 'bad', cmd: 'x', cwd: '../elsewhere' },
          { id: 'has space', cmd: 'x' },
          { id: 'ok', cmd: 'x', cwd: 'sub' },
        ],
      })
    );
    const found = detectCommands({ cwd: dir });
    expect(found.commands.map((c) => c.id)).toEqual(['ok']);
    expect(found.warnings).toHaveLength(2);
  });

  it('returns nothing for a folder with no package.json', () => {
    expect(detectCommands({ cwd: dir })).toEqual({ commands: [], warnings: [] });
  });

  it('readRunConfig returns null when the file is missing', () => {
    expect(readRunConfig(dir)).toBeNull();
  });
});
