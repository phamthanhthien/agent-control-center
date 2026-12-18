import { describe, expect, it } from 'vitest';
// @ts-expect-error The rules file is plain ESM JavaScript shared with the check-pack script.
import { findProblems } from './check-pack-rules.mjs';

const base = ['bin/acc.js', 'dist/bin.js', 'pack/acc.config.yaml', 'package.json', 'docs/features/vi/index.md', 'docs/features/en/index.md'];
const problems = (...extra: string[]): string[] => findProblems([...base, ...extra]);

describe('check-pack rules', () => {
  it('accepts the built SPA under dashboard/', () => {
    expect(problems('dashboard/index.html', 'dashboard/assets/index-abc.js', 'dashboard/assets/geist-wght.woff2')).toEqual([]);
  });

  it('refuses apps/web and its Next build output', () => {
    expect(problems('dashboard/apps/web/server.js')).toEqual(['dashboard/apps/web/server.js: apps/web']);
    expect(problems('dashboard/.next/server/app/a.html')).toHaveLength(1);
  });

  it('accepts the docs of the vendored Archify skill', () => {
    expect(problems('pack/registry/tools/vendor/archify/docs/code-analysis.md')).toEqual([]);
  });

  it('refuses a docs/ folder at the package root or directly under pack/', () => {
    expect(problems('docs/notes.md')).toEqual(['docs/notes.md: docs/ at the package root']);
    expect(problems('pack/docs/notes.md')).toEqual(['pack/docs/notes.md: docs/ at the package root']);
  });

  it('accepts the Docs pages and requires both languages', () => {
    expect(problems('docs/features/vi/cli.md')).toEqual([]);
    expect(findProblems(['bin/acc.js', 'dist/bin.js', 'pack/acc.config.yaml', 'package.json'])).toEqual([
      'docs/features/vi/*.md is missing (the dashboard Docs page would be empty)',
      'docs/features/en/*.md is missing (the dashboard Docs page would be empty)',
    ]);
    expect(problems('docs/features/vi/x.png')).toEqual(['docs/features/vi/x.png: docs/ at the package root']);
    expect(problems('docs/features/vi/sub/x.md')).toEqual(['docs/features/vi/sub/x.md: docs/ at the package root']);
  });

  it('keeps the other rules', () => {
    expect(problems('dashboard/x/.env.local')).toHaveLength(1);
    expect(problems('dashboard/x/acc.db')).toHaveLength(1);
    expect(problems('dashboard/node_modules/sharp/lib.js')).not.toHaveLength(0);
    expect(problems('dashboard/x/native.node')).toHaveLength(1);
    expect(problems('dashboard/assets/app.js.map')).toHaveLength(1);
    expect(problems('dashboard/apps/web/src/a.ts')).not.toHaveLength(0);
    expect(problems('src/a.ts')).toEqual(['src/a.ts: not in the allow-list']);
  });
});
