/*
 * Syntax highlighting for the timeline's code blocks. Shiki is loaded on first use (the core, the JavaScript regex
 * engine, two themes and only the grammar a block needs), so the page bundle does not grow until a step is opened.
 */
import type { HighlighterCore, LanguageRegistration, ThemedToken } from 'shiki/core';

/** Grammars a block may ask for. Each one is its own chunk. */
const LANGS: Record<string, () => Promise<{ default: LanguageRegistration[] }>> = {
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
};

export type CodeLang = keyof typeof LANGS;

const EXT: Record<string, CodeLang> = {
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  json: 'json',
  jsonc: 'json',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  md: 'markdown',
  mdx: 'markdown',
  yaml: 'yaml',
  yml: 'yaml',
  css: 'css',
  html: 'html',
  py: 'python',
  sql: 'sql',
  toml: 'toml',
  diff: 'diff',
  patch: 'diff',
};

/** Above this size a block stays plain text: tokenizing it would stall the page for little gain. */
export const MAX_HIGHLIGHT_CHARS = 40_000;

export function langForPath(path: string | null | undefined): CodeLang | null {
  const ext = path?.split(/[\\/]/).pop()?.split('.').pop()?.toLowerCase();
  return ext ? (EXT[ext] ?? null) : null;
}

/** JSON when the whole text parses as an object or array, so tool input and MCP output get colors. */
export function looksLikeJson(text: string): boolean {
  const t = text.trimStart();
  if (t[0] !== '{' && t[0] !== '[') return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

let core: Promise<HighlighterCore> | null = null;
const loaded = new Map<CodeLang, Promise<void>>();

function highlighter(): Promise<HighlighterCore> {
  core ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, light, dark] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
      import('shiki/themes/github-light.mjs'),
      import('shiki/themes/github-dark.mjs'),
    ]);
    return createHighlighterCore({ themes: [light.default, dark.default], langs: [], engine: createJavaScriptRegexEngine() });
  })();
  return core;
}

/** Lines of tokens with `--shiki-light` and `--shiki-dark` colors, or null when the text is too big to color. */
export async function tokenize(code: string, lang: CodeLang): Promise<ThemedToken[][] | null> {
  if (code.length > MAX_HIGHLIGHT_CHARS) return null;
  const h = await highlighter();
  let ready = loaded.get(lang);
  if (!ready) {
    ready = LANGS[lang]!().then((m) => h.loadLanguage(...m.default));
    loaded.set(lang, ready);
  }
  await ready;
  return h.codeToTokens(code, { lang, themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: false }).tokens;
}
