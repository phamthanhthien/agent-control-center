import pluginQuery from '@tanstack/eslint-plugin-query';
import reactHooks from 'eslint-plugin-react-hooks';
import shared from '@acc/config/eslint';
import { dashboardFileNamesConfig } from '@acc/config/eslint-file-names';

export default [
  // routeTree.gen.ts is written by @tanstack/router-plugin.
  { ignores: ['dist/**', 'src/routeTree.gen.ts'] },
  ...shared,
  ...pluginQuery.configs['flat/recommended'],
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  // PascalCase components, use* hooks, kebab-case shadcn/ui primitives (packages/config/eslint-file-names.mjs).
  dashboardFileNamesConfig,
];
