import eslint from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';
import { fileNamesConfig } from './eslint-file-names.mjs';

export default tseslint.config(
  {
    // registry/tools/vendor holds third-party code copied as it is (see registry/tools/*.yaml for the pinned versions).
    ignores: ['dist/**', '.next/**', 'node_modules/**', '.turbo/**', 'registry/tools/vendor/**'],
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [eslint.configs.recommended],
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [eslint.configs.recommended, tseslint.configs.recommended],
  },
  fileNamesConfig,
  eslintConfigPrettier
);
