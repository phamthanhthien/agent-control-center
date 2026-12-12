import 'server-only';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ruleAppliesTo, type CanonicalAgent, type CanonicalPrompt, type CanonicalRule, type CanonicalSkill, type OutputFile } from '@acc/core';
import { lintAll } from '@acc/cli';
import { readCatalog } from '@/lib/server/catalog';
import { readDashboard } from '@/lib/server/dashboard';
import { readViaServer } from '@/lib/server/read-mode';
import { renderMarkdown } from '@/lib/markdown';

/* Server-only read helpers for the registry pages (library, rule, skill, prompts, agents, versions). */

export type TargetKey = 'cursor' | 'kiro' | 'agents-md' | 'claude-code' | 'codex';
export const TARGET_ORDER: TargetKey[] = ['cursor', 'kiro', 'agents-md', 'claude-code', 'codex'];

/* ---------- adapter rendering (dist builds of the workspace adapters; not dependencies of apps/web) ---------- */

type Rendered = OutputFile[];
type AdapterFns = {
  cursor?: { rule: (r: CanonicalRule[]) => Rendered; skill: (s: CanonicalSkill[]) => Rendered };
  kiro?: { rule: (r: CanonicalRule[]) => Rendered; skill: (s: CanonicalSkill[]) => Rendered };
  'agents-md'?: { rule: (r: CanonicalRule[], v: string) => Rendered };
  'claude-code'?: { rule: (r: CanonicalRule[]) => Rendered; skill: (s: CanonicalSkill[]) => Rendered };
  codex?: { rule: (r: CanonicalRule[], v: string) => Rendered; skill: (s: CanonicalSkill[]) => Rendered };
};

async function loadAdapter(root: string, dir: string): Promise<Record<string, unknown> | null> {
  const file = path.join(root, 'packages', 'adapters', dir, 'dist', 'index.js');
  if (!existsSync(file)) return null;
  try {
    return (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(file).href)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function loadAdapters(root: string): Promise<AdapterFns> {
  const [cursor, kiro, agents, claude, codex] = await Promise.all(['cursor', 'kiro', 'agents-md', 'claude-code', 'codex'].map((d) => loadAdapter(root, d)));
  const fns: AdapterFns = {};
  if (cursor) fns.cursor = { rule: cursor.renderCursor as never, skill: cursor.renderCursorSkills as never };
  if (kiro) fns.kiro = { rule: kiro.renderKiro as never, skill: kiro.renderKiroSkills as never };
  if (agents)
    fns['agents-md'] = { rule: ((r: CanonicalRule[], v: string) => (agents.renderAgentsMd as (a: CanonicalRule[], b: string) => Rendered)(r, v)) as never };
  if (claude) fns['claude-code'] = { rule: claude.renderClaudeCode as never, skill: claude.renderClaudeSkills as never };
  if (codex) fns.codex = { rule: codex.renderCodex as never, skill: codex.renderCodexSkills as never };
  return fns;
}

/* ---------- formatting helpers ---------- */

export function ago(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '—';
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} days ago`;
  const w = Math.round(d / 7);
  if (d < 60) return `${w} weeks ago`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo} months ago`;
  return `${Math.round(d / 365)} years ago`;
}

function git(root: string, args: string[]): string {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
  } catch {
    return '';
  }
}

function rel(root: string, file: string): string {
  return (path.isAbsolute(file) ? path.relative(root, file) : file).split(path.sep).join('/');
}

function rawFrontmatter(file: string): string {
  try {
    const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    return /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  } catch {
    return '';
  }
}

/* ---------- types ---------- */

export type OutputPreview = { path: string; note: string; content: string };
export type TargetRow = { id: TargetKey; enabled: boolean; renderedAs: string; renderedMono: string; output: string; outputMono: boolean };

export type RuleItem = {
  id: string;
  title: string;
  description: string | null;
  activation: 'always' | 'glob' | 'auto' | 'manual';
  globs: string[];
  tags: string[];
  scope: string;
  critical: boolean;
  locked: boolean;
  priority: number;
  owner: string | null;
  since: string | null;
  path: string;
  editorUrl: string;
  group: string;
  bodyHtml: string;
  frontmatter: string;
  applied: TargetKey[];
  outputs: Record<'cursor' | 'kiro' | 'claude' | 'codex' | 'agents', OutputPreview>;
  targetRows: TargetRow[];
};

export type SkillItem = {
  name: string;
  description: string;
  invocation: 'auto' | 'manual';
  tags: string[];
  scope: string;
  path: string;
  group: string;
};

export type PromptItem = { id: string; title: string; description: string; path: string; body: string; args: string[] };
export type AgentItem = { name: string; description: string; tools: string[]; model: string | null; path: string; body: string };

export type LibraryData = {
  rules: RuleItem[];
  skills: SkillItem[];
  promptCount: number;
  rulesVersion: string;
  enabled: TargetKey[];
};

const ACT_NOTE: Record<RuleItem['activation'], string> = { always: 'always', glob: 'fileMatch', auto: 'auto', manual: 'manual' };

function preview(files: Rendered, enabled: boolean, note: string, fallbackPath: string, missing: string): OutputPreview {
  const file = files[0];
  if (!file) return { path: fallbackPath, note: missing, content: '' };
  return { path: file.path, note: enabled ? note : `adapter disabled (preview only)`, content: file.content };
}

function buildRule(rule: CanonicalRule, root: string, enabled: Set<string>, fns: AdapterFns, version: string): RuleItem {
  const one = [rule];
  const cursor = fns.cursor?.rule(one) ?? [];
  const kiro = fns.kiro?.rule(one) ?? [];
  const claude = fns['claude-code']?.rule(one).filter((f) => f.path !== 'CLAUDE.local.md') ?? [];
  const codex = fns.codex?.rule(one, version) ?? [];
  const agents = fns['agents-md']?.rule(one, version) ?? [];
  const on = (id: TargetKey) => enabled.has(id);
  const outputs: RuleItem['outputs'] = {
    cursor: preview(
      cursor,
      on('cursor'),
      rule.activation === 'glob' ? 'globs → Cursor frontmatter' : `alwaysApply: ${rule.activation === 'always'}`,
      `.cursor/rules/acc/${rule.id}.mdc`,
      'not rendered: rule excludes this adapter'
    ),
    kiro: preview(kiro, on('kiro'), `inclusion: ${ACT_NOTE[rule.activation]}`, `.kiro/steering/acc-${rule.id}.md`, 'not rendered: rule excludes this adapter'),
    claude: preview(
      claude,
      on('claude-code'),
      rule.activation === 'glob' ? 'paths → Claude frontmatter' : rule.activation === 'always' ? 'plain rules file' : 'rendered as a skill',
      `.claude/rules/acc/${rule.id}.md`,
      'not rendered: rule excludes this adapter'
    ),
    codex: preview(
      codex,
      on('codex'),
      rule.activation === 'glob' ? 'glob mode not supported, listed with its globs' : 'section in AGENTS.override.md',
      'AGENTS.override.md',
      'not rendered: Codex only receives always and glob rules'
    ),
    agents: preview(agents, on('agents-md'), 'overview mode, one line per rule', 'AGENTS.md', 'not rendered: rule excludes this adapter'),
  };
  const applied = TARGET_ORDER.filter((id) => enabled.has(id) && ruleAppliesTo(rule, id));
  const row = (id: TargetKey, files: Rendered, renderedAs: string, renderedMono: string, absent: string): TargetRow => ({
    id,
    enabled: enabled.has(id),
    renderedAs: files.length ? renderedAs : '—',
    renderedMono: files.length ? renderedMono : '',
    output: files[0]?.path ?? absent,
    outputMono: Boolean(files[0]),
  });
  const targetRows: TargetRow[] = [
    row('cursor', cursor, '.mdc', rule.activation === 'glob' ? 'globs: "…"' : `alwaysApply: ${rule.activation === 'always'}`, 'not rendered for this adapter'),
    row('kiro', kiro, 'steering', `inclusion: ${ACT_NOTE[rule.activation]}`, 'not rendered for this adapter'),
    row('agents-md', agents, 'overview line', '', 'not rendered for this adapter'),
    row(
      'claude-code',
      claude,
      rule.activation === 'auto' || rule.activation === 'manual' ? 'skill' : '.md',
      rule.activation === 'glob' ? 'paths: [..]' : '',
      'not rendered for this adapter'
    ),
    row('codex', codex, 'section', rule.activation === 'glob' ? 'no glob filtering' : '', 'only always and glob rules'),
  ];
  const file = path.join(root, rule.sourcePath);
  return {
    id: rule.id,
    title: rule.title,
    description: rule.description ?? null,
    activation: rule.activation,
    globs: rule.globs ?? [],
    tags: rule.tags,
    scope: rule.scope,
    critical: rule.critical,
    locked: rule.locked,
    priority: rule.priority,
    owner: rule.owner ?? null,
    since: rule.since ?? null,
    path: rel(root, rule.sourcePath),
    editorUrl: `vscode://file/${file}`,
    group: path.posix.basename(path.posix.dirname(rel(root, rule.sourcePath))),
    bodyHtml: renderMarkdown(rule.body),
    frontmatter: rawFrontmatter(file),
    applied,
    outputs,
    targetRows,
  };
}

function skillItem(skill: CanonicalSkill, root: string): SkillItem {
  return {
    name: skill.name,
    description: skill.description,
    invocation: skill.invocation,
    tags: skill.tags,
    scope: skill.scope,
    path: rel(root, skill.sourcePath),
    group: skill.tags[0] ?? 'other',
  };
}

function enabledTargets(targets: { id: string; enabled: boolean }[]): Set<string> {
  return new Set(targets.filter((t) => t.enabled).map((t) => t.id));
}

export async function readLibrary(): Promise<LibraryData> {
  const { root, registry, config, targets } = readCatalog();
  const enabled = enabledTargets(targets);
  const fns = await loadAdapters(root);
  const rules = registry.rules.map((rule) => buildRule(rule, root, enabled, fns, config.rulesVersion));
  rules.sort((a, b) => a.group.localeCompare(b.group) || a.title.localeCompare(b.title));
  const skills = registry.skills.map((s) => skillItem(s, root)).sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  return { rules, skills, promptCount: registry.prompts.length, rulesVersion: config.rulesVersion, enabled: TARGET_ORDER.filter((id) => enabled.has(id)) };
}

/* ---------- rule detail ---------- */

export type RuleWorkspace = { id: string; via: 'file' | 'mcp' | null; status: 'drift' | 'synced' | 'error' | 'none'; drift: number };
export type RuleCheck = { ok: boolean; text: string; mono?: string; after?: string };
export type RuleHistory = { hash: string; ago: string; subject: string; added: number | null; removed: number | null };
export type RuleDetail = { rule: RuleItem; rulesVersion: string; workspaces: RuleWorkspace[]; receiving: number; checks: RuleCheck[]; history: RuleHistory[] };

function globToRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          out += '(?:.*/)?';
        } else out += '.*';
      } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else if (c === '{') out += '(?:';
    else if (c === '}') out += ')';
    else if (c === ',' && /\{[^}]*$/.test(glob.slice(0, i))) out += '|';
    else out += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

function globCount(repoPath: string, globs: string[]): number | null {
  if (!existsSync(repoPath)) return null;
  const list = git(repoPath, ['ls-files']).split('\n').filter(Boolean);
  if (!list.length) return null;
  const res = globs.map(globToRegExp);
  return list.filter((f) => res.some((r) => r.test(f))).length;
}

export async function readRuleDetail(id: string): Promise<RuleDetail | null> {
  const { root, registry, config, targets } = readCatalog();
  const source = registry.rules.find((r) => r.id === id);
  if (!source) return null;
  const enabled = enabledTargets(targets);
  const fns = await loadAdapters(root);
  const rule = buildRule(source, root, enabled, fns, config.rulesVersion);
  const data = await readDashboard();
  const workspaces: RuleWorkspace[] = data.repos.map((repo) => {
    const receives = rule.applied.length > 0;
    const via: 'file' | 'mcp' = repo.contentMode === 'files' || rule.critical || rule.activation === 'always' ? 'file' : 'mcp';
    const latest = data.runs.filter((run) => run.workspaceId === repo.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    const status: RuleWorkspace['status'] = !latest ? 'none' : latest.result !== 'ok' ? 'error' : repo.drift > 0 ? 'drift' : 'synced';
    return { id: repo.id, via: receives ? via : null, status, drift: repo.drift };
  });
  const issues = lintAll(root).filter((issue) => issue.file === rule.path);
  const checks: RuleCheck[] = [{ ok: true, text: 'Frontmatter matches schema' }];
  if (rule.activation === 'glob') {
    const repo = data.repos.find((r) => globCount(r.path, rule.globs) !== null);
    const count = repo ? globCount(repo.path, rule.globs) : null;
    if (repo && count !== null) checks.push({ ok: true, text: `Globs match ${count} files in `, mono: repo.id });
  }
  for (const issue of issues) checks.push({ ok: false, text: issue.message });
  if (!issues.length) checks.push({ ok: true, text: 'No override conflicts with locked rules' });
  if (rule.activation !== 'always' && rule.activation !== 'glob')
    checks.push({ ok: false, text: `Codex: ${rule.activation} mode not supported, not delivered` });
  else if (rule.activation === 'glob') checks.push({ ok: false, text: 'Codex: glob mode not supported, delivered as overview' });
  const history = readHistory(root, rule.path);
  return { rule, rulesVersion: config.rulesVersion, workspaces, receiving: workspaces.filter((w) => w.via).length, checks, history };
}

function readHistory(root: string, file: string): RuleHistory[] {
  const out = git(root, ['log', '--format=@@%h|%cI|%s', '--numstat', '--', file]);
  const entries: RuleHistory[] = [];
  for (const chunk of out.split('@@').filter(Boolean)) {
    const [head = '', ...rest] = chunk.split('\n');
    const [hash = '', iso = '', ...subject] = head.split('|');
    const stat = rest.find((l) => /^\d+\t\d+\t/.test(l))?.split('\t');
    entries.push({ hash, ago: ago(iso), subject: subject.join('|'), added: stat ? Number(stat[0]) : null, removed: stat ? Number(stat[1]) : null });
  }
  return entries.slice(0, 8);
}

/* ---------- skill detail ---------- */

export type SkillFile = { path: string; role: string; bytes: number; script: boolean; always: boolean };
export type SkillDelivery = { id: TargetKey; enabled: boolean; kind: 'file' | 'mcp'; where: string };
export type SkillDetail = {
  skill: SkillItem;
  bodyHtml: string;
  files: SkillFile[];
  totalBytes: number;
  delivery: SkillDelivery[];
  rulesVersion: string;
  folder: string;
  usage: { calls: number; lastUsed: string | null };
};

function walkFiles(dir: string, base = ''): { path: string; bytes: number }[] {
  const found: { path: string; bytes: number }[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const relative = base ? `${base}/${entry}` : entry;
    const stat = statSync(full);
    if (stat.isDirectory()) found.push(...walkFiles(full, relative));
    else found.push({ path: relative, bytes: stat.size });
  }
  return found;
}

function roleOf(file: string): string {
  if (file === 'SKILL.md') return 'Instructions and frontmatter';
  if (file.startsWith('templates/')) return 'Template';
  if (file.startsWith('scripts/')) return 'Script (run by the agent)';
  if (file.startsWith('references/')) return 'Reference';
  return 'Asset';
}

export async function readSkillDetail(name: string): Promise<SkillDetail | null> {
  const { root, registry, config, targets } = readCatalog();
  const source = registry.skills.find((s) => s.name === name);
  if (!source) return null;
  const enabled = enabledTargets(targets);
  const fns = await loadAdapters(root);
  const dir = path.dirname(path.join(root, source.sourcePath));
  const files = walkFiles(dir)
    .sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path)))
    .map((f) => ({ path: f.path, role: roleOf(f.path), bytes: f.bytes, script: f.path.startsWith('scripts/'), always: f.path === 'SKILL.md' }));
  const delivery: SkillDelivery[] = TARGET_ORDER.map((id) => {
    const skillFns = id === 'agents-md' ? undefined : (fns[id] as { skill: (s: CanonicalSkill[]) => Rendered } | undefined);
    const out = skillFns?.skill([source]) ?? [];
    const first = out[0];
    return first
      ? { id, enabled: enabled.has(id), kind: 'file' as const, where: first.path }
      : { id, enabled: enabled.has(id), kind: 'mcp' as const, where: 'MCP tool acc.get_skill' };
  });
  return {
    skill: skillItem(source, root),
    bodyHtml: renderMarkdown(source.body),
    files,
    totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    delivery,
    rulesVersion: config.rulesVersion,
    folder: dir,
    usage: { calls: 0, lastUsed: null },
  };
}

/* ---------- prompts ---------- */

export type PromptsData = { prompts: PromptItem[]; enabled: TargetKey[] };

function promptItem(p: CanonicalPrompt, root: string): PromptItem {
  const args = [...new Set([...p.body.matchAll(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g)].map((m) => m[1] as string))];
  return { id: p.id, title: p.title, description: p.description, path: rel(root, p.sourcePath), body: p.body.trimEnd(), args };
}

export async function readPrompts(): Promise<PromptsData> {
  const served = await readViaServer<PromptsData>((client) => client.api.v1.library.prompts.$get());
  if (served && Array.isArray(served.prompts)) return { prompts: served.prompts, enabled: served.enabled };
  const { root, registry, targets } = readCatalog();
  const enabled = enabledTargets(targets);
  return {
    prompts: registry.prompts.map((p) => promptItem(p, root)).sort((a, b) => a.id.localeCompare(b.id)),
    enabled: TARGET_ORDER.filter((id) => enabled.has(id)),
  };
}

/* ---------- agents ---------- */

export type AgentsData = { agents: AgentItem[]; enabled: TargetKey[] };

function agentItem(a: CanonicalAgent, root: string): AgentItem {
  return { name: a.name, description: a.description, tools: a.tools, model: a.model ?? null, path: rel(root, a.sourcePath), body: a.body.trimEnd() };
}

export async function readAgents(): Promise<AgentsData> {
  const served = await readViaServer<AgentsData>((client) => client.api.v1.library.agents.$get());
  if (served && Array.isArray(served.agents)) return { agents: served.agents, enabled: served.enabled };
  const { root, registry, targets } = readCatalog();
  const enabled = enabledTargets(targets);
  return {
    agents: registry.agents.map((a) => agentItem(a, root)).sort((a, b) => a.name.localeCompare(b.name)),
    enabled: TARGET_ORDER.filter((id) => enabled.has(id)),
  };
}

/* ---------- versions ---------- */

export type ChangeItem = { kind: 'added' | 'changed' | 'removed'; text: string };
export type Release = { tag: string; ago: string; hash: string; latest: boolean; items: ChangeItem[] };
export type MatrixCell = { version: string | null; state: 'drift' | 'synced' | 'error' | 'none'; drift: number };
export type VersionsData = {
  latest: string;
  releasedAgo: string | null;
  workspaces: { id: string; version: string | null }[];
  machines: string[];
  matrix: { id: string; cells: MatrixCell[] }[];
  counts: { rules: number; skills: number; prompts: number };
  distribution: { version: string; workspaces: number; machines: number }[];
  releases: Release[];
};

function kindOf(subject: string): ChangeItem['kind'] {
  if (/^(feat|add)/i.test(subject)) return 'added';
  if (/^(remove|revert|drop)/i.test(subject) || /\bremove/i.test(subject)) return 'removed';
  return 'changed';
}

function readReleases(root: string, latest: string): Release[] {
  const tags = git(root, ['tag', '--list', 'rules@*', '--sort=-creatordate']).split('\n').filter(Boolean);
  return tags.map((tag, i) => {
    const prev = tags[i + 1];
    const range = prev ? `${prev}..${tag}` : tag;
    const [info = ''] = git(root, ['log', '-1', '--format=%h|%cI', tag]).trim().split('\n');
    const [hash = '', iso = ''] = info.split('|');
    const items = git(root, ['log', '--format=%s', range, '--', 'registry'])
      .split('\n')
      .filter(Boolean)
      .map((subject) => ({ kind: kindOf(subject), text: subject.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '') }));
    return { tag, ago: ago(iso), hash, latest: tag === `rules@${latest}`, items };
  });
}

export async function readVersions(): Promise<VersionsData> {
  const { root, registry, config } = readCatalog();
  const data = await readDashboard();
  const latest = config.rulesVersion;
  const lastRegistryCommit = git(root, ['log', '-1', '--format=%cI', '--', 'registry', 'acc.config.yaml']).trim();
  const machines = [...new Set(data.runs.map((r) => r.machineId))].sort();
  const workspaces = data.repos.map((r) => ({ id: r.id, version: r.rulesVersion }));
  const matrix = data.repos.map((repo) => ({
    id: repo.id,
    cells: machines.map((m): MatrixCell => {
      const last = data.runs.filter((r) => r.workspaceId === repo.id && r.machineId === m).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
      if (!last) return { version: null, state: 'none', drift: 0 };
      const drift = repo.lastMachine === m ? repo.drift : 0;
      return { version: last.rulesVersion, state: last.result !== 'ok' ? 'error' : drift > 0 ? 'drift' : 'synced', drift };
    }),
  }));
  const versions = [...new Set(workspaces.map((w) => w.version).filter((v): v is string => Boolean(v)))].sort().reverse();
  const distribution = versions.map((version) => ({
    version,
    workspaces: workspaces.filter((w) => w.version === version).length,
    machines: machines.filter((m) => {
      const mine = data.runs.filter((r) => r.machineId === m).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
      return mine?.rulesVersion === version;
    }).length,
  }));
  return {
    latest,
    releasedAgo: lastRegistryCommit ? ago(lastRegistryCommit) : null,
    workspaces,
    machines,
    matrix,
    counts: { rules: registry.rules.length, skills: registry.skills.length, prompts: registry.prompts.length },
    distribution,
    releases: readReleases(root, latest),
  };
}
