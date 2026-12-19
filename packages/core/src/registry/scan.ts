import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { markdownHeadings, readConstitution, type ConstitutionHeading } from './constitution.js';
import { splitFrontmatter } from '../config/frontmatter.js';

/**
 * Deterministic facts about one repo (`acc rules scan`). No LLM, no secrets: only names, script names and
 * commands with env assignments redacted, config keys, tsconfig aliases and directory names.
 */
export interface RepoFacts {
  schema: 1;
  workspaceId: string;
  packageManager: string | null;
  monorepo: { tool: string | null; globs: string[] } | null;
  root: PackageFacts | null;
  packages: (PackageFacts & { path: string })[];
  tsconfigs: TsconfigFacts[];
  prettier: ToolConfigFacts;
  eslint: ToolConfigFacts;
  /** Non-comment lines of the root .gitattributes (* text=auto eol=lf). Empty when there is none. */
  gitattributes: string[];
  layout: { dir: string; children: string[] }[];
  existingGuidance: GuidanceFacts[];
  specKit: { present: boolean; constitutionHeadings: ConstitutionHeading[] };
}

export interface PackageFacts {
  name: string | null;
  frameworks: string[];
  tooling: string[];
  scripts: Record<string, string>;
}

export interface TsconfigFacts {
  file: string;
  extends: string | null;
  baseUrl: string | null;
  strict: boolean | null;
  jsx: string | null;
  paths: Record<string, string[]>;
}

export interface ToolConfigFacts {
  files: string[];
  /** Option names and plain values for JSON/YAML configs. JS configs are listed by file name only. */
  options: Record<string, unknown>;
}

export interface GuidanceFacts {
  path: string;
  kind: 'kiro-steering' | 'cursor-rule' | 'agents-md' | 'claude-md';
  title: string | null;
  /** Frontmatter keys that decide when it applies (`inclusion`, `alwaysApply`, `globs`). */
  applies: Record<string, unknown>;
  bytes: number;
}

const FRAMEWORKS: [string, string][] = [
  ['next', 'next'],
  ['react', 'react'],
  ['vue', 'vue'],
  ['nuxt', 'nuxt'],
  ['svelte', 'svelte'],
  ['@angular/core', 'angular'],
  ['astro', 'astro'],
  ['remix', 'remix'],
  ['@remix-run/react', 'remix'],
  ['express', 'express'],
  ['@nestjs/core', 'nestjs'],
  ['vite', 'vite'],
];
const TOOLING: [string, string][] = [
  ['typescript', 'typescript'],
  ['tailwindcss', 'tailwind'],
  ['@apollo/client', 'apollo-client'],
  ['graphql', 'graphql'],
  ['@graphql-codegen/cli', 'graphql-codegen'],
  ['@tanstack/react-query', 'tanstack-query'],
  ['vitest', 'vitest'],
  ['jest', 'jest'],
  ['@playwright/test', 'playwright'],
  ['cypress', 'cypress'],
  ['eslint', 'eslint'],
  ['@commitlint/cli', 'commitlint'],
  ['commitlint', 'commitlint'],
  ['prettier', 'prettier'],
  ['turbo', 'turborepo'],
  ['storybook', 'storybook'],
  ['zod', 'zod'],
  ['@radix-ui/react-slot', 'radix'],
  ['zustand', 'zustand'],
  ['redux', 'redux'],
  ['@reduxjs/toolkit', 'redux-toolkit'],
];

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** JSON with comments and trailing commas, as used by tsconfig. Strings are left alone. */
export function parseJsonc(text: string): unknown {
  let out = '';
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? '';
    const next = text[index + 1] ?? '';
    if (inString) {
      out += char;
      if (char === '\\') {
        out += next;
        index += 1;
      } else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
    } else if (char === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
      out += '\n';
    } else if (char === '/' && next === '*') {
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) index += 1;
      index += 1;
    } else out += char;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

function readJson(file: string): Record<string, unknown> | null {
  const text = readText(file);
  if (text === null) return null;
  try {
    const parsed = parseJsonc(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** `FOO=bar cmd` becomes `FOO=<redacted> cmd`, and `--token xyz`-style values are left to the owner to avoid. */
export function redactCommand(command: string): string {
  return command.replace(/(^|[\s;&|])([A-Z][A-Z0-9_]*)=("[^"]*"|'[^']*'|[^\s;&|]+)/g, '$1$2=<redacted>');
}

function dependencyNames(pkg: Record<string, unknown>): Set<string> {
  const names = new Set<string>();
  for (const key of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const section = pkg[key];
    if (section && typeof section === 'object') for (const name of Object.keys(section)) names.add(name);
  }
  return names;
}

function packageFacts(pkg: Record<string, unknown>): PackageFacts {
  const deps = dependencyNames(pkg);
  const frameworks = [...new Set(FRAMEWORKS.filter(([dep]) => deps.has(dep)).map(([, label]) => label))];
  const tooling = [...new Set(TOOLING.filter(([dep]) => deps.has(dep)).map(([, label]) => label))];
  const scripts: Record<string, string> = {};
  const raw = pkg.scripts;
  if (raw && typeof raw === 'object') {
    for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string') scripts[name] = redactCommand(value);
    }
  }
  return { name: typeof pkg.name === 'string' ? pkg.name : null, frameworks, tooling, scripts };
}

/** Build output and dependency folders say nothing about how the code is organised. */
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'target', '__fixtures__']);

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => !name.startsWith('.') && !IGNORED_DIRS.has(name))
      .filter((name) => statSync(path.join(dir, name)).isDirectory())
      .sort();
  } catch {
    return [];
  }
}

function expandGlobs(repo: string, globs: string[]): string[] {
  const found = new Set<string>();
  for (const glob of globs) {
    const clean = glob.replace(/^\.\//, '').replace(/\/$/, '');
    if (clean.endsWith('/*') || clean.endsWith('/**')) {
      const base = clean.replace(/\/\*+$/, '');
      for (const name of listDirs(path.join(repo, base))) found.add(`${base}/${name}`);
    } else if (existsSync(path.join(repo, clean, 'package.json'))) found.add(clean);
  }
  return [...found].sort();
}

function workspaceGlobs(repo: string, pkg: Record<string, unknown> | null): { tool: string | null; globs: string[] } | null {
  const fromPackage = pkg?.workspaces;
  const globs: string[] = [];
  let tool: string | null = null;
  if (Array.isArray(fromPackage)) globs.push(...fromPackage.filter((item): item is string => typeof item === 'string'));
  else if (fromPackage && typeof fromPackage === 'object') {
    const packages = (fromPackage as { packages?: unknown }).packages;
    if (Array.isArray(packages)) globs.push(...packages.filter((item): item is string => typeof item === 'string'));
  }
  const pnpm = readText(path.join(repo, 'pnpm-workspace.yaml'));
  if (pnpm !== null) {
    tool = 'pnpm';
    let inPackages = false;
    for (const line of pnpm.split('\n')) {
      if (/^packages:\s*$/.test(line)) inPackages = true;
      else if (/^\S/.test(line)) inPackages = false;
      else if (inPackages) {
        const match = /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/.exec(line);
        if (match?.[1]) globs.push(match[1]);
      }
    }
  }
  if (existsSync(path.join(repo, 'turbo.json'))) tool = tool ? `${tool}+turborepo` : 'turborepo';
  if (globs.length === 0 && !tool) return null;
  return { tool: tool ?? (globs.length > 0 ? 'workspaces' : null), globs };
}

function detectPackageManager(repo: string, pkg: Record<string, unknown> | null): string | null {
  if (typeof pkg?.packageManager === 'string') return pkg.packageManager;
  for (const [file, name] of [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['package-lock.json', 'npm'],
    ['bun.lockb', 'bun'],
    ['bun.lock', 'bun'],
  ] as const) {
    if (existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ repo, file))) return name;
  }
  return null;
}

function tsconfigFacts(repo: string, relative: string): TsconfigFacts | null {
  const json = readJson(path.join(repo, relative));
  if (!json) return null;
  const options = (json.compilerOptions && typeof json.compilerOptions === 'object' ? json.compilerOptions : {}) as Record<string, unknown>;
  const paths: Record<string, string[]> = {};
  if (options.paths && typeof options.paths === 'object') {
    for (const [alias, targets] of Object.entries(options.paths as Record<string, unknown>)) {
      if (Array.isArray(targets)) paths[alias] = targets.filter((item): item is string => typeof item === 'string');
    }
  }
  return {
    file: relative,
    extends: typeof json.extends === 'string' ? json.extends : null,
    baseUrl: typeof options.baseUrl === 'string' ? options.baseUrl : null,
    strict: typeof options.strict === 'boolean' ? options.strict : null,
    jsx: typeof options.jsx === 'string' ? options.jsx : null,
    paths,
  };
}

function findFiles(dir: string, match: (name: string) => boolean): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => match(name) && statSync(path.join(dir, name)).isFile())
      .sort();
  } catch {
    return [];
  }
}

const PLAIN = new Set(['string', 'number', 'boolean']);

function plainOptions(source: Record<string, unknown>, keys?: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (keys && !keys.includes(key)) continue;
    if (PLAIN.has(typeof value)) out[key] = value;
    else if (Array.isArray(value) && value.every((item) => typeof item === 'string')) out[key] = value;
    else if (value && typeof value === 'object') out[key] = Object.keys(value as object).sort();
  }
  return out;
}

function prettierFacts(repo: string, pkg: Record<string, unknown> | null): ToolConfigFacts {
  const files = findFiles(repo, (name) => /^(\.prettierrc(\..+)?|prettier\.config\.(c|m)?[jt]s)$/.test(name));
  let options: Record<string, unknown> = {};
  const rc = files.find((name) => name === '.prettierrc' || name === '.prettierrc.json');
  if (rc) {
    const json = readJson(path.join(repo, rc));
    if (json) options = plainOptions(json);
  } else if (pkg?.prettier && typeof pkg.prettier === 'object') {
    options = plainOptions(pkg.prettier as Record<string, unknown>);
    files.push('package.json#prettier');
  }
  return { files, options };
}

/** Names of the ESLint rules a JSON config turns on (severity other than `off` or `0`), sorted. */
export function enabledEslintRules(config: Record<string, unknown>): string[] {
  const rules = config.rules;
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return [];
  const names: string[] = [];
  for (const [name, setting] of Object.entries(rules as Record<string, unknown>)) {
    const level = Array.isArray(setting) ? setting[0] : setting;
    if (level === 'off' || level === 0 || level === '0') continue;
    names.push(name);
  }
  return names.sort();
}

function eslintFacts(repo: string, pkg: Record<string, unknown> | null): ToolConfigFacts {
  const files = findFiles(repo, (name) => /^(\.eslintrc(\..+)?|eslint\.config\.(c|m)?[jt]s)$/.test(name));
  let options: Record<string, unknown> = {};
  const rc = files.find((name) => name === '.eslintrc' || name === '.eslintrc.json');
  if (rc) {
    const json = readJson(path.join(repo, rc));
    if (json) options = { ...plainOptions(json, ['extends', 'plugins', 'root', 'parser']), rules: enabledEslintRules(json) };
  } else if (pkg?.eslintConfig && typeof pkg.eslintConfig === 'object') {
    const config = pkg.eslintConfig as Record<string, unknown>;
    options = { ...plainOptions(config, ['extends', 'plugins', 'root', 'parser']), rules: enabledEslintRules(config) };
    files.push('package.json#eslintConfig');
  }
  return { files, options };
}

/** The lines of the root `.gitattributes` that say something: no blanks, no comments. */
function gitattributesFacts(repo: string): string[] {
  const text = readText(path.join(repo, '.gitattributes'));
  if (text === null) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

function layoutOf(repo: string, relative: string): { dir: string; children: string[] } | null {
  const base = path.join(repo, relative);
  if (!existsSync(base)) return null;
  return { dir: relative, children: listDirs(base).flatMap((name) => [`${name}`, ...listDirs(path.join(base, name)).map((child) => `${name}/${child}`)]) };
}

function titleOf(markdown: string): { title: string | null; applies: Record<string, unknown> } {
  let applies: Record<string, unknown> = {};
  let body = markdown;
  try {
    const document = splitFrontmatter(markdown);
    body = document.body;
    applies = plainOptions(document.data, ['inclusion', 'alwaysApply', 'globs', 'fileMatchPattern', 'activation']);
  } catch {
    // Unreadable frontmatter: still report the file.
  }
  const heading = markdownHeadings(body).find((item) => item.level <= 2);
  return { title: heading?.text ?? null, applies };
}

function guidanceFacts(repo: string): GuidanceFacts[] {
  const out: GuidanceFacts[] = [];
  const add = (relative: string, kind: GuidanceFacts['kind']) => {
    const full = path.join(repo, relative);
    const text = readText(full);
    if (text === null) return;
    out.push({ path: relative, kind, bytes: Buffer.byteLength(text), ...titleOf(text) });
  };
  // Files ACC itself rendered (`acc-*.md`) are not the repo's own guidance.
  for (const name of findFiles(path.join(repo, '.kiro', 'steering'), (item) => item.endsWith('.md') && !item.startsWith('acc-')))
    add(`.kiro/steering/${name}`, 'kiro-steering');
  for (const name of findFiles(path.join(repo, '.cursor', 'rules'), (item) => /\.(md|mdc)$/.test(item))) add(`.cursor/rules/${name}`, 'cursor-rule');
  add('AGENTS.md', 'agents-md');
  add('CLAUDE.md', 'claude-md');
  return out;
}

export function scanWorkspace(repo: string, workspaceId: string): RepoFacts {
  const pkg = readJson(path.join(repo, 'package.json'));
  const monorepo = workspaceGlobs(repo, pkg);
  const packageDirs = monorepo ? expandGlobs(repo, monorepo.globs) : [];
  const packages = packageDirs.flatMap((dir) => {
    const json = readJson(path.join(repo, dir, 'package.json'));
    return json ? [{ path: dir, ...packageFacts(json) }] : [];
  });
  const tsconfigNames = [
    ...findFiles(repo, (name) => /^tsconfig(\..+)?\.json$/.test(name)),
    ...packageDirs.flatMap((dir) => findFiles(path.join(repo, dir), (name) => /^tsconfig(\..+)?\.json$/.test(name)).map((name) => `${dir}/${name}`)),
  ];
  const tsconfigs = tsconfigNames.flatMap((name) => {
    const facts = tsconfigFacts(repo, name);
    return facts ? [facts] : [];
  });
  const layout = [
    ...(monorepo ? [] : ['src', 'app', 'pages'].flatMap((dir) => layoutOf(repo, dir) ?? [])),
    ...packageDirs.flatMap((dir) => layoutOf(repo, `${dir}/src`) ?? layoutOf(repo, dir) ?? []),
  ];
  const constitution = readConstitution(repo);
  return {
    schema: 1,
    workspaceId,
    packageManager: detectPackageManager(repo, pkg),
    monorepo,
    root: pkg ? packageFacts(pkg) : null,
    packages,
    tsconfigs,
    prettier: prettierFacts(repo, pkg),
    eslint: eslintFacts(repo, pkg),
    gitattributes: gitattributesFacts(repo),
    layout,
    existingGuidance: guidanceFacts(repo),
    specKit: {
      present: existsSync(path.join(repo, '.specify')),
      constitutionHeadings: constitution ? markdownHeadings(constitution) : [],
    },
  };
}
