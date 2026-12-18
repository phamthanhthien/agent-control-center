/*
 * File-name convention for .ts/.tsx files in packages/*: kebab-case.
 *
 * The owner decided to keep kebab-case names and not to rename files (component identifiers stay
 * PascalCase). This is a small local rule instead of eslint-plugin-unicorn `filename-case`, so no
 * dependency or lockfile change is needed and the legacy list below can be matched by repo path.
 *
 * What passes: every dot-separated part of the name is kebab-case (`use-foo.ts`, `foo.test.ts`,
 * `next.config.ts`, `foo.d.ts`), or the name is one of these special forms:
 *   - Next.js special segments written as a file name: `[id].ts`, `[...slug].ts`, `(group).ts`,
 *     `@slot.ts` (their folders are never checked; `page.tsx`, `layout.tsx`, `route.ts` are
 *     lowercase already).
 *   - `_private.ts`: a leading underscore marks a Next.js private file; the rest must be kebab-case.
 *
 * Only the file name is checked. Folder names (`__fixtures__`, `[id]`, `(group)`, `@slot`, `_private`)
 * are not.
 */

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SPECIAL = /^(?:\[[^\]]+\]|\([^)]+\)|@[a-z0-9-]+)$/;

/** True when `name` (a base name such as `use-foo.test.ts`) follows the convention. */
export function isAllowedFileName(name) {
  const stem = name.replace(/\.(?:d\.)?(?:ts|tsx|mts|cts)$/, '');
  if (SPECIAL.test(stem)) return true;
  const parts = stem.replace(/^_/, '').split('.');
  return parts.every((part) => KEBAB.test(part));
}

const rule = {
  meta: {
    type: 'suggestion',
    schema: [
      {
        type: 'object',
        properties: { legacy: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      kebab:
        "File name '{{name}}' is not kebab-case. Use e.g. 'my-module.ts'. Do not rename an existing file only for this; a legacy file is listed in packages/config/eslint-file-names.mjs.",
    },
  },
  create(context) {
    const legacy = context.options[0]?.legacy ?? [];
    return {
      Program(node) {
        const file = context.filename.replaceAll('\\', '/');
        const name = file.slice(file.lastIndexOf('/') + 1);
        if (isAllowedFileName(name)) return;
        if (legacy.some((path) => file === path || file.endsWith(`/${path}`))) return;
        context.report({ node, loc: { line: 1, column: 0 }, messageId: 'kebab', data: { name } });
      },
    };
  },
};

export const fileNamesPlugin = { rules: { 'kebab-case': rule } };

/*
 * Existing files that are not kebab-case. They keep their names (no renames), so each is listed here
 * with the reason. New files must be kebab-case; do not add to this list.
 */
export const LEGACY_FILE_NAMES = [
  // Legacy camelCase module names in packages/*. Renaming them breaks imports in many files and was
  // ruled out by the owner; the rule only stops new ones.
  'packages/acp/src/pathGuard.ts',
  'packages/cli/src/accBin.test.ts',
  'packages/cli/src/accBin.ts',
  'packages/cli/src/commands/accFiles.ts',
  'packages/cli/src/commands/disabledTargets.test.ts',
  'packages/cli/src/commands/mcpCommand.test.ts',
  'packages/cli/src/commands/presetManifest.test.ts',
  'packages/cli/src/commands/projectAndSpeckit.test.ts',
  'packages/cli/src/commands/rulesScan.ts',
  'packages/cli/src/commands/speckitSync.ts',
  'packages/cli/src/commands/toolsCommand.test.ts',
  'packages/cli/src/commands/toolsCommand.ts',
  'packages/cli/src/commands/toolsHub.test.ts',
  'packages/cli/src/commands/toolsSync.ts',
  'packages/cli/src/commands/trackedPaths.test.ts',
  'packages/cli/src/commands/userInstall.test.ts',
  'packages/cli/src/commands/userInstall.ts',
  'packages/cli/src/commands/workspaceCommand.ts',
  'packages/cli/src/doctor/doctorChecks.ts',
  'packages/cli/src/doctor/doctorRoot.test.ts',
  'packages/cli/src/hooks/hermesHooks.test.ts',
  'packages/cli/src/hooks/hermesHooks.ts',
  'packages/cli/src/memory/memoryExtract.ts',
  'packages/cli/src/memory/memoryPromote.ts',
  'packages/cli/src/memory/memoryReview.ts',
  'packages/cli/src/memory/memoryVectors.ts',
  'packages/cli/src/sessions/sessionsBackfill.test.ts',
  'packages/cli/src/sessions/sessionsBackfill.ts',
  'packages/cli/src/sessions/sessionsImport.ts',
  'packages/cli/src/sessions/sessionsView.test.ts',
  'packages/cli/src/sessions/sessionsView.ts',
  'packages/core/src/config/yamlRegion.test.ts',
  'packages/core/src/ownerNames.test.ts',
  'packages/core/src/registry/projectRules.test.ts',
  'packages/db/src/import/claudeCode.ts',
  'packages/db/src/import/claudeCodex.test.ts',
  'packages/db/src/import/cursorCli.ts',
  'packages/db/src/import/cursorIde.ts',
  'packages/db/src/import/importExtras.test.ts',
  'packages/db/src/import/kiroCli.ts',
  'packages/db/src/import/kiroIde.ts',
  'packages/db/src/import/nativeMeta.ts',
  'packages/db/src/memory/extract/autoReview.test.ts',
  'packages/db/src/memory/extract/autoReview.ts',
  'packages/db/src/memory/extract/pruneConflicts.test.ts',
  'packages/db/src/memory/recallLog.ts',
  'packages/db/src/memory/sourcesBackfill.test.ts',
  'packages/db/src/memory/sourcesBackfill.ts',
  'packages/db/src/sessions/backfillFiles.test.ts',
  'packages/db/src/sessions/backfillFiles.ts',
  'packages/db/src/sessions/gitFiles.test.ts',
  'packages/db/src/sessions/gitFiles.ts',
  'packages/db/src/sessions/handoffSummarize.test.ts',
  'packages/db/src/sessions/handoffSummarize.ts',
  'packages/db/src/sessions/sessionsLive.test.ts',
  'packages/db/src/sessions/workspaceAuto.test.ts',
  'packages/db/src/sessions/workspaceAuto.ts',
  'packages/db/src/worktreeColumns.test.ts',
  'packages/hooks-runtime/src/hermesHooks.test.ts',
  'packages/hooks-runtime/src/hermesHooks.ts',
  'packages/hooks-runtime/src/hot/mcpRepair.test.ts',
  'packages/hooks-runtime/src/hot/mcpRepair.ts',
  // Named by docs/design/safe-config-writes.md §3.3 (the hot-path copy of write-safe.ts).
  'packages/hooks-runtime/src/hot/writeSafe.test.ts',
  'packages/hooks-runtime/src/hot/writeSafe.ts',
  'packages/mcp/src/repoCatalog.test.ts',
  'packages/mcp/src/repoCatalog.ts',
  // Test fixtures: sample source trees for the code-graph tests. Their names are part of the test
  // input (a React component file is PascalCase there on purpose).
  'packages/core/src/memory/graph/__fixtures__/nextjs-app/src/components/Hero.tsx',
  'packages/core/src/memory/graph/__fixtures__/windows-style/packages/app/src/features/Checkout.tsx',
];

/** ESLint flat-config block that enforces the convention on .ts/.tsx files. */
export const fileNamesConfig = {
  files: ['**/*.{ts,tsx}'],
  plugins: { 'acc-files': fileNamesPlugin },
  rules: { 'acc-files/kebab-case': ['error', { legacy: LEGACY_FILE_NAMES }] },
};

/*
 * apps/dashboard (Vite SPA) follows a React app naming convention instead:
 *   - React component files are PascalCase (`OverviewPage.tsx`, `StatCard.tsx`);
 *   - hooks are camelCase starting with `use` (`useSessionsQuery.ts`) under `hooks/`, `services/queries/` and
 *     `services/mutations/`;
 *   - shadcn/ui primitives in `src/components/ui/` stay kebab-case so `shadcn add` writes them as it expects;
 *   - TanStack Router file routes in `src/routes/` use the router's names (`__root.tsx`, `$.tsx`, `$id.tsx`);
 *   - everything else (config, API, utils, `index.ts`) stays kebab-case.
 * Dot-separated suffixes (`.test`, `.gen`, `.d`) are kebab-case as everywhere else.
 */
const PASCAL = /^[A-Z][A-Za-z0-9]*$/;
const HOOK = /^use[A-Z][A-Za-z0-9]*$/;
const ROUTE = /^(?:__root|\$[A-Za-z0-9]*|_[a-z0-9-]+|[a-z0-9-]+)$/;
const HOOK_DIRS = /(?:^|\/)(?:hooks|services\/queries|services\/mutations)\//;

/** True when `relPath` (relative to apps/dashboard, forward slashes) follows the dashboard convention. */
export function isAllowedDashboardFileName(relPath) {
  const rel = relPath.replaceAll('\\', '/');
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  if (rel.startsWith('src/components/ui/')) return isAllowedFileName(name);
  const tsx = /\.tsx$/.test(name);
  const [head = '', ...rest] = name.replace(/\.(?:d\.)?(?:ts|tsx|mts|cts)$/, '').split('.');
  if (!rest.every((part) => KEBAB.test(part))) return false;
  if (rel.startsWith('src/routes/')) return ROUTE.test(head);
  if (KEBAB.test(head)) return true;
  if (tsx && PASCAL.test(head)) return true;
  return HOOK.test(head) && HOOK_DIRS.test(rel);
}

function dashboardRelative(filename, cwd) {
  const file = filename.replaceAll('\\', '/');
  const match = /(?:^|\/)apps\/dashboard\/(.*)$/.exec(file);
  if (match) return match[1];
  const base = cwd.replaceAll('\\', '/').replace(/\/$/, '');
  return file.startsWith(`${base}/`) ? file.slice(base.length + 1) : file;
}

const dashboardRule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      name: "File name '{{name}}' does not follow the apps/dashboard convention: PascalCase for React components, use* camelCase for hooks, kebab-case for src/components/ui and everything else (packages/config/eslint-file-names.mjs).",
    },
  },
  create(context) {
    return {
      Program(node) {
        const rel = dashboardRelative(context.filename, context.cwd);
        if (isAllowedDashboardFileName(rel)) return;
        context.report({ node, loc: { line: 1, column: 0 }, messageId: 'name', data: { name: rel.slice(rel.lastIndexOf('/') + 1) } });
      },
    };
  },
};

fileNamesPlugin.rules['dashboard-case'] = dashboardRule;

/** Flat-config block for apps/dashboard: replaces the kebab-case rule with the dashboard convention. */
export const dashboardFileNamesConfig = {
  files: ['**/*.{ts,tsx}'],
  plugins: { 'acc-files': fileNamesPlugin },
  rules: { 'acc-files/kebab-case': 'off', 'acc-files/dashboard-case': 'error' },
};
