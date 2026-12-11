import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs without type declarations
import { dashboardFileNamesConfig, fileNamesConfig, isAllowedDashboardFileName, isAllowedFileName, LEGACY_FILE_NAMES } from '../eslint-file-names.mjs';

const lint = (filename: string): string[] => {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify('export const x = 1;\n', [fileNamesConfig], { filename }).map((m) => m.message);
};

describe('kebab-case file names', () => {
  it.each([
    'foo.ts',
    'foo-bar.tsx',
    'use-foo.ts',
    'foo.test.ts',
    'next.config.ts',
    'types.d.ts',
    'page.tsx',
    'route.ts',
    '[id].ts',
    '[...slug].ts',
    '(group).ts',
    '@slot.ts',
    '_private.ts',
    'v2-api.ts',
  ])('allows %s', (name) => expect(isAllowedFileName(name)).toBe(true));

  it.each(['fooBar.ts', 'FooBar.tsx', 'foo_bar.ts', 'Foo.test.ts', 'foo--bar.ts', '-foo.ts', 'foo-.ts'])('rejects %s', (name) =>
    expect(isAllowedFileName(name)).toBe(false)
  );

  it('reports a new camelCase file and accepts a kebab-case one', () => {
    expect(lint('packages/cli/src/newModule.ts')).toHaveLength(1);
    expect(lint('packages/cli/src/new-module.ts')).toEqual([]);
  });

  it('skips listed legacy files only at their own path', () => {
    expect(LEGACY_FILE_NAMES).toContain('packages/cli/src/accBin.ts');
    expect(lint('packages/cli/src/accBin.ts')).toEqual([]);
    // The same name in another folder is not exempt.
    expect(lint('packages/core/src/accBin.ts')).toHaveLength(1);
  });

  it('keeps the legacy list free of names that are already fine and of missing files', async () => {
    const { existsSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const root = resolve(import.meta.dirname, '../../..');
    for (const path of LEGACY_FILE_NAMES as string[]) {
      expect(existsSync(resolve(root, path)), `${path} no longer exists, remove it from the list`).toBe(true);
      expect(isAllowedFileName(path.slice(path.lastIndexOf('/') + 1)), `${path} is kebab-case now`).toBe(false);
    }
  });
});

describe('apps/dashboard file names', () => {
  it.each([
    'src/features/sessions/pages/SessionsPage.tsx',
    'src/components/common/StatCard.tsx',
    'src/components/ui/data-table.tsx',
    'src/services/queries/sessions/useSessionsQuery.ts',
    'src/services/queries/sessions/query-keys.ts',
    'src/services/mutations/ingest/useIngestOnceMutation.ts',
    'src/hooks/useI18n.tsx',
    'src/features/sessions/hooks/useSessionsNav.ts',
    'src/configs/query-client.ts',
    'src/routes/__root.tsx',
    'src/routes/$.tsx',
    'src/routes/sessions.tsx',
    'src/lib/format.test.ts',
    'src/vite-env.d.ts',
    'vite.config.ts',
  ])('allows %s', (rel) => expect(isAllowedDashboardFileName(rel)).toBe(true));

  it.each([
    'src/components/ui/DataTable.tsx',
    'src/components/common/statCard.tsx',
    'src/lib/formatHelpers.ts',
    'src/lib/useThing.ts',
    'src/configs/QueryClient.ts',
    'src/routes/Sessions.tsx',
    'src/components/common/StatCard.Test.tsx',
  ])('rejects %s', (rel) => expect(isAllowedDashboardFileName(rel)).toBe(false));

  it('replaces the kebab-case rule inside apps/dashboard', () => {
    const linter = new Linter({ configType: 'flat' });
    const run = (filename: string) => linter.verify('export const x = 1;\n', [fileNamesConfig, dashboardFileNamesConfig], { filename }).map((m) => m.ruleId);
    expect(run('apps/dashboard/src/components/common/StatCard.tsx')).toEqual([]);
    expect(run('apps/dashboard/src/components/ui/StatCard.tsx')).toEqual(['acc-files/dashboard-case']);
  });
});
