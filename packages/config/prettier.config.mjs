import path from 'node:path';
import { fileURLToPath } from 'node:url';

const configDir = path.dirname(fileURLToPath(import.meta.url));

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
  // Tailwind v4 has no JS config. Resolve the app stylesheet from this file so it works from any cwd.
  tailwindStylesheet: path.resolve(configDir, '../../apps/web/src/app/globals.css'),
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
