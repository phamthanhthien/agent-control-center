import { ICONS } from '@/components/common/icon-paths';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDoc } from './markdown';

/*
 * Keeps docs/features in step with the code. It reads source files as text, so it needs no build:
 * Every check runs for both languages: docs/features/vi (Vietnamese) and docs/features/en (English).
 * - every `acc <command> <sub>` of the CLI help and usage strings is written in cli.md,
 * - every MCP tool registered in packages/mcp/src/server.ts has its own section in mcp.md,
 * - every static dashboard route (the TanStack Router tree of apps/dashboard) is mentioned somewhere in the docs,
 * - every link in the docs points to a file or a route that exists.
 */

const ROOT = path.resolve(import.meta.dirname, '../../../../../..');
const ROUTE_TREE = path.join(ROOT, 'apps', 'dashboard', 'src', 'routeTree.gen.ts');

type Lang = { name: string; dir: string; closing: string; labels: string[] };
const LANGS: Lang[] = [
  {
    name: 'vi',
    dir: path.join(ROOT, 'docs', 'features', 'vi'),
    closing: 'Chưa có',
    labels: ['**Mở ở đâu:**', '**CLI / MCP:**', '**Cài đặt:**', '**Giới hạn:**'],
  },
  {
    name: 'en',
    dir: path.join(ROOT, 'docs', 'features', 'en'),
    closing: 'Not yet available',
    labels: ['**Where to open:**', '**CLI / MCP:**', '**Settings:**', '**Limits:**'],
  },
];
const read = (file: string): string => fs.readFileSync(file, 'utf8');
const doc = (lang: Lang, name: string): string => read(path.join(lang.dir, name));
const docFiles = (lang: Lang): string[] => fs.readdirSync(lang.dir).filter((file) => file.endsWith('.md'));

/** The text of `export const NAME = ...;` (up to the semicolon that ends the line). */
function constant(file: string, name: string): string {
  const source = read(path.join(ROOT, file)).replace(/\r\n/g, '\n');
  const match = new RegExp(`export const ${name} =([\\s\\S]*?);\\n`).exec(source);
  if (!match) throw new Error(`${name} not found in ${file}; update docs-coverage.test.ts`);
  // The source holds the two characters \n inside template literals; read them as line breaks.
  return (match[1] ?? '').replace(/\\n/g, '\n');
}

const USAGE_SOURCES: [file: string, name: string][] = [
  ['packages/cli/src/index.ts', 'CLI_HELP'],
  ['packages/cli/src/memory/memory.ts', 'MEMORY_USAGE'],
  ['packages/cli/src/hooks/handoff.ts', 'HANDOFF_USAGE'],
  ['packages/cli/src/commands/toolsCommand.ts', 'TOOLS_USAGE'],
  ['packages/cli/src/budget/command.ts', 'BUDGET_USAGE'],
  ['packages/cli/src/install/command.ts', 'INSTALL_USAGE'],
  ['packages/cli/src/commands/workspaceCommand.ts', 'WORKSPACE_USAGE'],
  ['packages/cli/src/commands/home-command.ts', 'HOME_USAGE'],
  ['packages/cli/src/archify/command.ts', 'ARCHIFY_USAGE'],
  ['packages/cli/src/commands/dashboard.ts', 'DASHBOARD_HELP'],
];

/** Every `acc <command>` and `acc <command> <sub>` (each alternative of `a|b|c`) found in the CLI's own help texts. */
function cliForms(): string[] {
  const forms = new Set<string>();
  for (const [file, name] of USAGE_SOURCES) {
    for (const match of constant(file, name).matchAll(/\bacc ([a-z][a-z-]*)(?: ([a-z][a-z-]*(?:\|[a-z][a-z-]*)*))?/g)) {
      forms.add(`acc ${match[1]}`);
      for (const sub of (match[2] ?? '').split('|').filter(Boolean)) forms.add(`acc ${match[1]} ${sub}`);
    }
  }
  return [...forms].sort();
}

function mcpTools(): string[] {
  const source = read(path.join(ROOT, 'packages/mcp/src/server.ts'));
  return [...source.matchAll(/\btool\(\s*'([a-z_]+)'/g)].map((m) => m[1] ?? '').filter(Boolean);
}

/**
 * The URL paths of the dashboard, read from the generated route tree (`FileRoutesByFullPath`), written in the `[id]`
 * style the docs use: `/library/rules/$id` becomes `/library/rules/[id]`. The index twin of a layout (`/docs/`) is dropped.
 */
function appRoutes(): string[] {
  const source = read(ROUTE_TREE);
  const block = /export interface FileRoutesByFullPath \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? '';
  const routes = new Set<string>();
  for (const match of block.matchAll(/^\s*'([^']+)':/gm)) {
    const route = (match[1] ?? '').replace(/\/$/, '').replace(/\$([A-Za-z]+)/g, '[$1]');
    routes.add(route || '/');
  }
  // Guards the extraction itself: a changed generator output must not make the route checks pass on an empty list.
  if (routes.size < 20) throw new Error(`Found ${routes.size} routes in routeTree.gen.ts; update docs-coverage.test.ts`);
  return [...routes].sort();
}

describe.each(LANGS)('docs/features coverage ($name)', (lang) => {
  const where = path.relative(ROOT, lang.dir);

  it('has the index and the areas the owner asked for', () => {
    const files = docFiles(lang);
    for (const name of [
      'index',
      'install',
      'workspaces',
      'sessions',
      'agents',
      'handoff',
      'memory',
      'library',
      'speckit',
      'settings',
      'cli',
      'mcp',
      'packaging',
      'privacy',
      'troubleshooting',
    ]) {
      expect(files, `${where}/${name}.md`).toContain(`${name}.md`);
    }
  });

  it('has the same files as the Vietnamese docs', () => {
    expect(docFiles(lang)).toEqual(docFiles(LANGS[0] as Lang));
  });

  it('documents every CLI command and subcommand in cli.md', () => {
    const text = doc(lang, 'cli.md');
    const forms = cliForms();
    // Guards the extraction itself: if the help texts change shape and nothing is found, the test must not pass.
    expect(forms.length).toBeGreaterThan(100);
    expect(forms).toEqual(expect.arrayContaining(['acc sync', 'acc memory approve', 'acc handoff tick', 'acc tools enable', 'acc workspace undelete']));
    const missing = forms.filter((form) => !text.includes(`\`${form}`) && !text.includes(`${form} `) && !text.includes(`${form}|`));
    expect(missing, `add these to ${where}/cli.md:\n${missing.join('\n')}`).toEqual([]);
  });

  it('documents every MCP tool in mcp.md', () => {
    const tools = mcpTools();
    expect(tools.length).toBeGreaterThan(10);
    const text = doc(lang, 'mcp.md');
    const missing = tools.filter((tool) => !text.includes(`## \`${tool}\``));
    expect(missing, `add a "## \`tool\`" section to ${where}/mcp.md for:\n${missing.join('\n')}`).toEqual([]);
  });

  it('mentions every static dashboard route', () => {
    const all = docFiles(lang)
      .map((file) => doc(lang, file))
      .join('\n');
    // /library and /library/speckit only redirect to their first page (/library/rules, /library/speckit/preset).
    const skip = new Set(['/states', '/docs', '/library', '/library/speckit']);
    const missing = appRoutes()
      .filter((route) => !route.includes('[') && !skip.has(route))
      .filter((route) => !all.includes(`](${route})`) && !all.includes(`\`${route}\``) && !all.includes(`](${route}?`) && !all.includes(`](${route}#`));
    expect(missing, `mention these routes in ${where}:\n${missing.join('\n')}`).toEqual([]);
  });

  it('only links to docs and routes that exist', () => {
    const routes = appRoutes().map((route) => new RegExp(`^${route.replace(/\[[^\]]+\]/g, '[^/]+')}$`));
    const files = new Set(docFiles(lang));
    const broken: string[] = [];
    for (const file of docFiles(lang)) {
      for (const match of doc(lang, file).matchAll(/\]\(([^)\s]+)\)/g)) {
        const href = match[1] ?? '';
        if (/^https?:\/\//.test(href)) continue;
        const local = /^\.\/([\w-]+\.md)(#.*)?$/.exec(href);
        if (local) {
          if (!files.has(local[1] ?? '')) broken.push(`${file}: ${href}`);
          continue;
        }
        if (href.startsWith('/')) {
          const route = href.replace(/[?#].*$/, '');
          if (!routes.some((pattern) => pattern.test(route))) broken.push(`${file}: ${href}`);
          continue;
        }
        broken.push(`${file}: ${href}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('gives every page front matter and every feature section its four fields', () => {
    const vi = LANGS[0] as Lang;
    const orders = new Set<number>();
    const problems: string[] = [];
    for (const file of docFiles(lang)) {
      const parsed = parseDoc(doc(lang, file));
      const { title, order, summary, icon } = parsed.meta;
      if (icon !== undefined && !(icon in ICONS)) problems.push(`${file}: icon "${icon}" is not a dashboard icon`);
      if (lang !== vi && icon !== parseDoc(doc(vi, file)).meta.icon) problems.push(`${file}: icon differs from the Vietnamese file`);
      if (!title || order === undefined || Number.isNaN(order) || !summary) problems.push(`${file}: front matter needs title, order and summary`);
      if (order !== undefined) {
        if (orders.has(order)) problems.push(`${file}: order ${order} is used twice`);
        orders.add(order);
        if (lang !== vi && parseDoc(doc(vi, file)).meta.order !== order) problems.push(`${file}: order differs from the Vietnamese file`);
      }
      if (parsed.headings.filter((h) => h.level === 1).length !== 1) problems.push(`${file}: needs exactly one H1`);
      if (file === 'index.md') continue;
      // Split the raw text at each `## ` heading and check the four labels in every feature section.
      const sections = doc(lang, file).split(/^## /m).slice(1);
      for (const section of sections) {
        const heading = section.split('\n')[0] ?? '';
        if (heading.trim() === lang.closing) continue;
        for (const label of lang.labels) {
          if (!section.includes(label)) problems.push(`${file}: "${heading.trim()}" lacks ${label}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
