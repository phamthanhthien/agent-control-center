import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
  ROLE_TYPES,
  ROLE_TYPE_DEFAULTS,
  loadRegistry,
  loadActiveTeam,
  loadRoleOverrides,
  resolveRoles,
  lintHomes,
  lintRegistry,
  loadProfiles,
  machineHomes,
  packagedAccRoot,
  unknownProfileWarnings,
  parseAgent,
  parseRule,
  parseSkill,
  type LintIssue,
  type RoleType,
} from '@acc/core';
import { openDatabase } from '@acc/db';
import { accHome, resolveAccRoot } from './engine.js';
import { speckitInstall, speckitStatus } from './speckit.js';
import { storedWorkspaces } from './switches.js';
import { listTargets, setTargetEnabled } from './targets.js';

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function confirm(message: string, yes: boolean): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) {
    process.stderr.write(`${message}\nRe-run with --yes to confirm.\n`);
    return false;
  }
  const prompts = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((resolve) => {
    prompts.question(`${message} Type yes: `, resolve);
  });
  prompts.close();
  return answer.trim() === 'yes';
}

export function databasePath(): string {
  return path.join(accHome(), 'acc.db');
}

export function databaseMigrate(): string {
  const file = databasePath();
  const db = openDatabase(file);
  db.$sqlite.close();
  return file;
}

export function databaseBackup(): string {
  const file = databasePath();
  if (!existsSync(file)) throw new Error(`No database at ${file}. Run acc init.`);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const destination = `${file}.${stamp}.bak`;
  copyFileSync(file, destination);
  // A copy of the database holds the same data as the database: owner only.
  chmodSync(destination, 0o600);
  return destination;
}

export async function databaseReset(yes: boolean): Promise<boolean> {
  const file = databasePath();
  const allowed = await confirm(`Delete ${file}? This also deletes your rule and skill switches and their history.`, yes);
  if (!allowed) return false;
  rmSync(file, { force: true });
  rmSync(`${file}-wal`, { force: true });
  rmSync(`${file}-shm`, { force: true });
  return true;
}

function assertId(id: string | undefined, label: string): string {
  if (!id || !KEBAB.test(id)) throw new Error(`${label} must be lowercase kebab-case`);
  return id;
}

function writeNew(file: string, contents: string): void {
  if (existsSync(file)) throw new Error(`${file} already exists`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

export function scaffoldRule(start: string, id: string): string {
  const name = assertId(id, 'rule id');
  const root = resolveAccRoot(start);
  const relative = `registry/rules/base/${name}.md`;
  const body = `---
id: ${name}
title: ${name}
description: Scaffolded rule.
activation: manual
tags: []
scope: workspace
priority: 50
---
Describe ${name}.
`;
  parseRule(body, relative);
  writeNew(path.join(root, relative), body);
  return relative;
}

export function scaffoldSkill(start: string, id: string): string {
  const name = assertId(id, 'skill name');
  const root = resolveAccRoot(start);
  const relative = `registry/skills/${name}/SKILL.md`;
  const body = `---
name: ${name}
description: Scaffolded skill.
invocation: manual
---
Describe ${name}.
`;
  parseSkill(body, relative);
  writeNew(path.join(root, relative), body);
  return relative;
}

export function scaffoldAgent(start: string, id: string, role?: string): string {
  const name = assertId(id, 'agent name');
  const root = resolveAccRoot(start);
  const relative = `registry/agents/${name}.md`;
  let body = `---
name: ${name}
description: Scaffolded agent.
tools: [read]
---
Describe ${name}.
`;
  if (role !== undefined) {
    if (!(ROLE_TYPES as readonly string[]).includes(role)) throw new Error(`Unknown role type ${role}. Use one of: ${ROLE_TYPES.join(', ')}`);
    const defaults = ROLE_TYPE_DEFAULTS[role as RoleType];
    const lines = [
      '---',
      `name: ${name}`,
      'description: Scaffolded agent.',
      `roleType: ${role}`,
      `model: ${defaults.model}`,
      `effort: ${defaults.effort}`,
      `readOnly: ${defaults.readOnly}`,
      `tools: [${defaults.tools.join(', ')}]`,
      ...(defaults.advisorModel === 'none' ? [] : [`advisorModel: ${defaults.advisorModel}`]),
      '---',
      `Describe ${name}. ${defaults.readOnly ? 'Do not edit files.' : 'Make the change and run the tests.'}`,
      '',
    ];
    body = lines.join('\n');
  }
  parseAgent(body, relative);
  writeNew(path.join(root, relative), body);
  return relative;
}

/** Role presets: registry agent files, `roles.yaml`, and the roles they resolve to. */
export function lintRoles(root: string): LintIssue[] {
  const issues: LintIssue[] = [];
  const load = loadRoleOverrides();
  if (load.error) issues.push({ file: 'roles.yaml', message: load.error });
  try {
    const team = loadActiveTeam(load.data, undefined);
    if (team.error) issues.push({ file: 'roles.yaml', message: `team ${team.id ?? ''} is not applied: ${team.error}`, severity: 'warn' });
    issues.push(...resolveRoles(loadRegistry(root).agents, load.data, undefined, team.team).issues);
  } catch (error) {
    issues.push({ file: 'registry/agents', message: error instanceof Error ? error.message : String(error) });
  }
  return issues;
}

/** Registry lint with each repo's constitution available for the overlap warning. */
export function lintAll(start: string): LintIssue[] {
  const workspacePaths: Record<string, string> = {};
  const stored = storedWorkspaces();
  for (const item of stored) workspacePaths[item.id] = item.path;
  const root = resolveAccRoot(start);
  const issues = lintRegistry(root, { workspacePaths });
  for (const message of unknownProfileWarnings(stored, loadProfiles(root))) issues.push({ file: 'machine.yaml', message, severity: 'warn' });
  issues.push(...lintRoles(root));
  issues.push(...lintHomes(root, machineHomes()));
  return issues;
}

export function lintAfterScaffold(start: string): LintIssue[] {
  return lintAll(start).filter((issue) => issue.severity !== 'warn');
}

function bumpVersion(current: string, level: 'patch' | 'minor' | 'major'): string {
  const parts = current.split('.').map((part) => Number(part));
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  const patch = parts[2] ?? 0;
  if ([major, minor, patch].some((part) => Number.isNaN(part))) throw new Error(`Cannot bump ${current}`);
  if (level === 'major') return `${major + 1}.0.0`;
  if (level === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function releaseRegistry(start: string, level: 'patch' | 'minor' | 'major'): { version: string; tagged: boolean } {
  const root = resolveAccRoot(start);
  // The registry inside an installed package is read-only: releasing there would edit node_modules and could tag an unrelated repo.
  if (root.split(path.sep).includes('node_modules') || root === packagedAccRoot()) {
    throw new Error(
      'acc release only works in a clone of the repository. The registry packaged with an install is read-only; use --registry <clone> or run it from the clone.'
    );
  }
  const configPath = path.join(root, 'acc.config.yaml');
  const text = readFileSync(configPath, 'utf8');
  const current = /^rulesVersion:\s*(\S+)/m.exec(text)?.[1];
  if (!current) throw new Error('rulesVersion was not found');
  const version = bumpVersion(current.replace(/['"]/g, ''), level);
  writeFileSync(configPath, text.replace(/^rulesVersion:\s*\S+/m, `rulesVersion: ${version}`));
  const changelogPath = path.join(root, 'CHANGELOG.md');
  const entry = `## rules@${version}\n\n- Release rules@${version}.\n\n`;
  const existing = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : '# Changelog\n\n';
  const next = existing.includes('# Changelog') ? existing.replace('# Changelog\n', `# Changelog\n\n${entry}`) : `${entry}${existing}`;
  writeFileSync(changelogPath, next);
  let tagged = false;
  if (existsSync(path.join(root, '.git'))) {
    execFileSync('git', ['add', '--', 'acc.config.yaml', 'CHANGELOG.md'], { cwd: root });
    execFileSync('git', ['commit', '-m', `chore: Release rules@${version}`], { cwd: root });
    execFileSync('git', ['tag', `rules@${version}`], { cwd: root });
    tagged = true;
  }
  return { version, tagged };
}

export function printTargets(start: string): void {
  for (const target of listTargets(start)) process.stdout.write(`${target.enabled ? 'enabled' : 'disabled'} ${target.id} ${target.use}\n`);
}

export function printSpeckit(start: string): void {
  const status = speckitStatus(start);
  process.stdout.write(status.specifyVersion ? `specify ${status.specifyVersion}\n` : `specify not installed\n${status.instructions}\n`);
  process.stdout.write(`preset ${status.presetPath} (${status.presetFiles.join(', ') || 'empty'})\n`);
}

export { confirm, setTargetEnabled, speckitInstall };
