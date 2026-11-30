// Regenerates src/components/common/icon-paths.ts and src/lib/i18n/shell-dict.ts from docs/design/mockups/shell.js (I, T, GL, CONFIRM).
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const src = readFileSync(`${root}/docs/design/mockups/shell.js`, 'utf8');

function literal(name) {
  const start = src.indexOf(`var ${name} = {`);
  if (start < 0) throw new Error(`missing ${name}`);
  let i = src.indexOf('{', start);
  const open = i;
  let depth = 0;
  let quote = '';
  for (; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) break;
  }
  return vm.runInNewContext(`(${src.slice(open, i + 1)})`);
}

const out = (p, text) => writeFileSync(`${root}/apps/web/src/${p}`, text);
out(
  'components/common/icon-paths.ts',
  `/* Generated from docs/design/mockups/shell.js (I map). Do not edit by hand. */\nexport const ICONS = ${JSON.stringify(literal('I'), null, 2)} as const;\n\nexport type IconName = keyof typeof ICONS;\n`
);
out(
  'lib/i18n/shell-dict.ts',
  `/* Generated from docs/design/mockups/shell.js (T, GL, CONFIRM). Do not edit by hand. */\nexport const T = ${JSON.stringify(literal('T'), null, 2)} as const;\n\nexport type ShellKey = keyof (typeof T)['en'];\n\nexport const GL: Record<string, { en: string; vi: string }> = ${JSON.stringify(literal('GL'), null, 2)};\n\nexport const CONFIRM = ${JSON.stringify(literal('CONFIRM'), null, 2)} as const;\n\nexport type ConfirmKey = keyof typeof CONFIRM;\n`
);
