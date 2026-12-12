import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { renderAgentsMd } from '@acc/adapters-agents-md';
import { renderClaudeCode, renderClaudeSkills } from '@acc/adapters-claude-code';
import { renderCodex, renderCodexSkills } from '@acc/adapters-codex';
import { renderCursor, renderCursorSkills } from '@acc/adapters-cursor';
import { renderKiro, renderKiroSkills } from '@acc/adapters-kiro';
import { ruleAppliesTo, type CanonicalRule, type CanonicalSkill, type OutputFile } from '@acc/core';
import { closeDatabase, openDatabase, readWorkspacesCore, type WorkspacesCore } from '@acc/db';
import type { RuleDetailReport, SkillDetailReport } from '@acc/server/dashboard';
import { accHome } from './engine.js';
import { lintAll } from './commands.js';

/*
 * The parts of the rule and skill pages that need more than the registry files: what each adapter renders, how each
 * workspace receives the rule, the lint checks and the git history. Mirrors apps/web features/library/server/registry.ts.
 */

const TARGET_ORDER = ['cursor', 'kiro', 'agents-md', 'claude-code', 'codex'] as const;
type TargetKey = (typeof TARGET_ORDER)[number];
type Extras = Pick<RuleDetailReport, 'group' | 'rulesVersion' | 'outputs' | 'targetRows' | 'workspaces' | 'receiving' | 'checks' | 'history' | 'applied'>;
type Output = RuleDetailReport['outputs']['cursor'];

const ACT_NOTE: Record<CanonicalRule['activation'], string> = { always: 'always', glob: 'fileMatch', auto: 'auto', manual: 'manual' };

/** "5 min ago", as the Next.js page words it. */
export function ago(iso: string | null | undefined, nowMs: number = Date.now()): string {
  if (!iso) return '—';
  const ms = nowMs - new Date(iso).getTime();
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

function preview(files: OutputFile[], enabled: boolean, note: string, fallbackPath: string, missing: string): Output {
  const file = files[0];
  if (!file) return { path: fallbackPath, note: missing, content: '' };
  return { path: file.path, note: enabled ? note : 'adapter disabled (preview only)', content: file.content };
}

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
  const patterns = globs.map(globToRegExp);
  return list.filter((file) => patterns.some((pattern) => pattern.test(file))).length;
}

function readHistory(root: string, file: string): RuleDetailReport['history'] {
  const out = git(root, ['log', '--format=@@%h|%cI|%s', '--numstat', '--', file]);
  const entries: RuleDetailReport['history'] = [];
  for (const chunk of out.split('@@').filter(Boolean)) {
    const [head = '', ...rest] = chunk.split('\n');
    const [hash = '', iso = '', ...subject] = head.split('|');
    const stat = rest.find((line) => /^\d+\t\d+\t/.test(line))?.split('\t');
    entries.push({ hash, ago: ago(iso), subject: subject.join('|'), added: stat ? Number(stat[0]) : null, removed: stat ? Number(stat[1]) : null });
  }
  return entries.slice(0, 8);
}

function readCore(): WorkspacesCore | null {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return null;
  const db = openDatabase(file);
  try {
    return readWorkspacesCore(db);
  } catch {
    return null;
  } finally {
    closeDatabase(db);
  }
}

export function ruleExtras(rule: CanonicalRule, root: string, enabledIds: string[], rulesVersion: string): Extras {
  const enabled = new Set(enabledIds);
  const one = [rule];
  const cursor = renderCursor(one);
  const kiro = renderKiro(one);
  const claude = renderClaudeCode(one).filter((file) => file.path !== 'CLAUDE.local.md');
  const codex = renderCodex(one, rulesVersion);
  const agents = renderAgentsMd(one, rulesVersion);
  const on = (id: TargetKey) => enabled.has(id);
  const rulePath = (path.isAbsolute(rule.sourcePath) ? path.relative(root, rule.sourcePath) : rule.sourcePath).split(path.sep).join('/');
  const outputs: Extras['outputs'] = {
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
  const row = (id: TargetKey, files: OutputFile[], renderedAs: string, renderedMono: string, absent: string): Extras['targetRows'][number] => ({
    id,
    enabled: enabled.has(id),
    renderedAs: files.length ? renderedAs : '—',
    renderedMono: files.length ? renderedMono : '',
    output: files[0]?.path ?? absent,
    outputMono: Boolean(files[0]),
  });
  const targetRows = [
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
  const core = readCore();
  const workspaces: Extras['workspaces'] = (core?.workspaces ?? []).map((repo) => {
    const receives = applied.length > 0;
    const via: 'file' | 'mcp' = repo.contentMode === 'files' || rule.critical || rule.activation === 'always' ? 'file' : 'mcp';
    const latest = (core?.runs ?? []).filter((run) => run.workspaceId === repo.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    const status: 'drift' | 'synced' | 'error' | 'none' = !latest ? 'none' : latest.result !== 'ok' ? 'error' : repo.drift > 0 ? 'drift' : 'synced';
    return { id: repo.id, via: receives ? via : null, status, drift: repo.drift };
  });
  const issues = lintIssues(root).filter((issue) => issue.file === rulePath);
  const checks: Extras['checks'] = [{ ok: true, text: 'Frontmatter matches schema' }];
  if (rule.activation === 'glob') {
    const repo = (core?.workspaces ?? []).find((item) => globCount(item.path, rule.globs ?? []) !== null);
    const count = repo ? globCount(repo.path, rule.globs ?? []) : null;
    if (repo && count !== null) checks.push({ ok: true, text: `Globs match ${count} files in `, mono: repo.id });
  }
  for (const issue of issues) checks.push({ ok: false, text: issue.message });
  if (!issues.length) checks.push({ ok: true, text: 'No override conflicts with locked rules' });
  if (rule.activation !== 'always' && rule.activation !== 'glob')
    checks.push({ ok: false, text: `Codex: ${rule.activation} mode not supported, not delivered` });
  else if (rule.activation === 'glob') checks.push({ ok: false, text: 'Codex: glob mode not supported, delivered as overview' });
  return {
    group: path.posix.basename(path.posix.dirname(rulePath)),
    rulesVersion,
    outputs,
    targetRows,
    workspaces,
    receiving: workspaces.filter((item) => item.via).length,
    checks,
    history: readHistory(root, rulePath),
    applied,
  };
}

function lintIssues(root: string): { file: string; message: string }[] {
  try {
    return lintAll(root);
  } catch {
    return [];
  }
}

export function skillExtras(
  skill: CanonicalSkill,
  enabledIds: string[],
  rulesVersion: string,
  folder: string
): Pick<SkillDetailReport, 'group' | 'rulesVersion' | 'folder' | 'delivery' | 'usage'> {
  const enabled = new Set(enabledIds);
  const render = (id: TargetKey): OutputFile[] => {
    const one = [skill];
    if (id === 'cursor') return renderCursorSkills(one);
    if (id === 'kiro') return renderKiroSkills(one);
    if (id === 'claude-code') return renderClaudeSkills(one);
    if (id === 'codex') return renderCodexSkills(one);
    return [];
  };
  const delivery = TARGET_ORDER.map((id) => {
    const first = render(id)[0];
    return first
      ? { id, enabled: enabled.has(id), kind: 'file' as const, where: first.path }
      : { id, enabled: enabled.has(id), kind: 'mcp' as const, where: 'MCP tool acc.get_skill' };
  });
  return { group: skill.tags[0] ?? 'other', rulesVersion, folder, delivery, usage: { calls: 0, lastUsed: null } };
}
