import eslintConfigPrettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import { fileNamesConfig } from '@acc/config/eslint-file-names';

/*
 * Structure rules for apps/web/src (see registry/project/agent-control-center/web-conventions.md).
 *
 *   app/                  routes; may import any feature
 *   features/<name>/      one URL area: components/, server/, lib/, dict.ts; never imports another feature
 *   components/, lib/     shared code; never imports features/ or app/
 *
 * Everything uses the built-in no-restricted-imports and no-restricted-syntax, so no plugin is added.
 * ESLint replaces (does not merge) the options of a rule when two config blocks match a file, so each
 * block below repeats the common patterns through `with()`.
 */

/** Every folder under src/features. The test in src/structure-rules.test.ts fails if a folder is missing here. */
export const FEATURES = ['budget', 'console', 'docs', 'insights', 'library', 'memory', 'overview', 'search', 'sessions', 'settings', 'states', 'workspaces'];

const PARENT_IMPORT = {
  group: ['../*', './../*', '..'],
  message: "No relative parent imports. Use '@/...' for anything outside the current folder; './' only for the same folder.",
};

const with_ = (...patterns) => ({ patterns: [PARENT_IMPORT, ...patterns] });

// Client components ('use client') may only `import type` from a server/ file. A 'use server' file named
// actions.ts is the exception: a client component calls it as a value.
// esquery regexes cannot contain '/', so the path match is [^a-z]server[^a-z] and the actions file is excluded apart.
const CLIENT_VALUE_IMPORT_FROM_SERVER =
  "Program:has(> ExpressionStatement[directive='use client']) > ImportDeclaration[importKind!='type'][source.value=/[^a-z]server[^a-z]/]:not([source.value=/actions$/]):has(ImportSpecifier[importKind!='type'], ImportDefaultSpecifier, ImportNamespaceSpecifier)";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
  ]),
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', with_()],
      'no-restricted-syntax': [
        'error',
        {
          selector: CLIENT_VALUE_IMPORT_FROM_SERVER,
          message:
            "A 'use client' file may only `import type` from a server/ file. Move the value to components/ or lib/, or call a server action (server/actions.ts).",
        },
      ],
    },
  },
  {
    // app/ may import any feature.
    files: ['src/app/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', with_()] },
  },
  {
    // Shared code never imports a feature or a route.
    files: ['src/components/**/*.{ts,tsx}', 'src/lib/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        with_({
          group: ['@/features', '@/features/**', '@/app', '@/app/**'],
          message: 'components/ and lib/ are shared: they never import @/features/* or @/app/*. Move the shared code here instead.',
        }),
      ],
    },
  },
  // A feature never imports another feature or a route.
  ...FEATURES.map((name) => ({
    files: [`src/features/${name}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': [
        'error',
        with_(
          {
            group: FEATURES.filter((other) => other !== name).flatMap((other) => [`@/features/${other}`, `@/features/${other}/**`]),
            message: `A feature never imports another feature (this is '${name}'). Code two features need moves to @/components or @/lib.`,
          },
          { group: ['@/app', '@/app/**'], message: 'A feature never imports @/app/*.' }
        ),
      ],
    },
  })),
  // React components are PascalCase in JSX (`<my-thing />` and `<Foo_bar />` are flagged).
  { files: ['src/**/*.tsx'], rules: { 'react/jsx-pascal-case': ['error', { allowAllCaps: false }] } },
  // kebab-case file names (packages/config/eslint-file-names.mjs).
  fileNamesConfig,
  eslintConfigPrettier,
]);

export default eslintConfig;
