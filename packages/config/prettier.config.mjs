import { URL, fileURLToPath } from 'node:url';

/** @type {import("prettier").Config} */
const config = {
  endOfLine: 'lf',
  singleQuote: true,
  arrowParens: 'always',
  trailingComma: 'es5',
  semi: true,
  printWidth: 160,
  tabWidth: 2,
  useTabs: false,
  bracketSpacing: true,
  plugins: ['prettier-plugin-tailwindcss'],
  // Resolved from this file at runtime so the path is not tied to one machine.
  tailwindStylesheet: fileURLToPath(new URL('../../apps/dashboard/src/styles/globals.css', import.meta.url)),
  tailwindFunctions: ['clsx', 'cn', 'tw', 'twMerge'],
  overrides: [
    {
      files: ['*.scss', '*.css'],
      options: { printWidth: 300, tabWidth: 2 },
    },
    {
      files: '*.{json,md,yml,yaml}',
      options: { tabWidth: 2 },
    },
  ],
};

export default config;
