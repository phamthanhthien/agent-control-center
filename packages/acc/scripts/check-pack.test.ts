import { describe, expect, it } from 'vitest';
// @ts-expect-error The rules file is plain ESM JavaScript shared with the check-pack script.
import { findProblems } from './check-pack-rules.mjs';

const base = ['bin/acc.js', 'dist/bin.js', 'pack/acc.config.yaml', 'package.json'];
const problems = (...extra: string[]): string[] => findProblems([...base, ...extra]);

describe('check-pack rules', () => {
  it('accepts the compiled in-app Docs pages under the dashboard build output', () => {
    expect(problems('dashboard/apps/web/.next/server/app/docs.html', 'dashboard/apps/web/.next/server/app/docs/agents.rsc')).toEqual([]);
  });

  it('accepts the docs of the vendored Archify skill', () => {
    expect(problems('pack/registry/tools/vendor/archify/docs/code-analysis.md')).toEqual([]);
  });

  it('refuses a docs/ folder at the package root or directly under pack/', () => {
    expect(problems('docs/notes.md')).toEqual(['docs/notes.md: docs/ at the package root']);
    expect(problems('pack/docs/notes.md')).toEqual(['pack/docs/notes.md: docs/ at the package root']);
  });

  it('keeps the other rules', () => {
    expect(problems('dashboard/x/.env.local')).toHaveLength(1);
    expect(problems('dashboard/x/acc.db')).toHaveLength(1);
    expect(problems('dashboard/node_modules/sharp/lib.js')).not.toHaveLength(0);
    expect(problems('dashboard/x/native.node')).toHaveLength(1);
    expect(problems('dashboard/apps/web/.next/cache/x')).toHaveLength(1);
    expect(problems('dashboard/apps/web/src/a.ts')).not.toHaveLength(0);
    expect(problems('src/a.ts')).toEqual(['src/a.ts: not in the allow-list']);
  });
});
