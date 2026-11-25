import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, hostname, platform } from 'node:os';
import path from 'node:path';
import {
  classifyDisk,
  contentHash,
  loadConfig,
  loadHooks,
  loadMcpServers,
  loadRegistry,
  materialize,
  parseRule,
  rulesForMode,
  skillsForMode,
  updateExcludeBlock,
  type CanonicalRule,
  type OutputFile,
} from '@acc/core';
import { driftEvents, managedFiles, openDatabase, syncRuns, workspaces } from '@acc/db';
import { hookCommand } from '@acc/hooks-runtime';
import { renderAgentsMd } from '@acc/adapters-agents-md';
import { renderClaudeCode, renderClaudeHooks, renderClaudeMcp, renderClaudeSkills } from '@acc/adapters-claude-code';
import { renderCodex, renderCodexHooks, renderCodexMcp, renderCodexSkills } from '@acc/adapters-codex';
import { renderCursor, renderCursorHooks, renderCursorMcp, renderCursorSkills } from '@acc/adapters-cursor';
import { renderKiro, renderKiroHooks, renderKiroMcp, renderKiroSkills } from '@acc/adapters-kiro';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { eq, type InferSelectModel } from 'drizzle-orm';

export interface MachineInfo {
  machineId: string;
  memberId: string;
  platform: string;
  hostname: string;
  accPath: string;
}

const BUILTIN: Record<string, (rules: ReturnType<typeof rulesForMode>, version: string) => OutputFile[]> = {
  cursor: (rules) => renderCursor(rules),
  kiro: (rules) => renderKiro(rules),
  'agents-md': (rules, version) => renderAgentsMd(rules, version),
  'claude-code': (rules) => renderClaudeCode(rules),
  codex: (rules, version) => renderCodex(rules, version),
};

export function accHome(): string {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

export function detectMachine(accPath: string, existingId?: string): MachineInfo {
  const host = hostname();
  const os = platform();
  const machineId = existingId ?? createHash('sha256').update(`${host}\n${os}\n${homedir()}`).digest('hex').slice(0, 12);
  return { machineId, memberId: 'me', platform: os, hostname: host, accPath };
}

export function readMachine(): MachineInfo | null {
  const file = path.join(accHome(), 'machine.yaml');
  if (!existsSync(file)) return null;
  const raw = parseYaml(readFileSync(file, 'utf8')) as Partial<MachineInfo>;
  if (!raw.machineId || !raw.accPath) return null;
  return {
    machineId: raw.machineId,
    memberId: raw.memberId ?? 'me',
    platform: raw.platform ?? platform(),
    hostname: raw.hostname ?? hostname(),
    accPath: raw.accPath,
  };
}

export function writeMachine(info: MachineInfo): void {
  const dir = accHome();
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'machine.yaml'), stringifyYaml(info));
}

export function initAcc(start: string): MachineInfo {
  const root = findAccRoot(start);
  const current = readMachine();
  const info = detectMachine(root, current?.machineId);
  writeMachine(info);
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  db.$sqlite.close();
  return info;
}

export function findAccRoot(start: string): string {
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, 'acc.config.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`acc.config.yaml not found from ${start}`);
    dir = parent;
  }
}

function isTracked(repo: string, relativePath: string): boolean {
  try {
    const output = execFileSync('git', ['ls-files', '--', relativePath], { cwd: repo, encoding: 'utf8' });
    return output.trim().length > 0;
  } catch {
    return false;
  }
}

function writeAtomic(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.acc-tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, file);
}

export interface SyncResult {
  workspaceId: string;
  dryRun: boolean;
  files: { path: string; status: string; hash: string; targetId: string }[];
}

function withBootstrap(root: string, rules: CanonicalRule[], mode: string): CanonicalRule[] {
  if (mode === 'files') return rules;
  const file = path.join(root, 'registry', 'bootstrap', 'acc-bootstrap.md');
  if (!existsSync(file)) return rules;
  const bootstrap = parseRule(readFileSync(file, 'utf8'), 'registry/bootstrap/acc-bootstrap.md');
  return [bootstrap, ...rules.filter((rule) => rule.id !== bootstrap.id)];
}

export function destinationFor(file: OutputFile, repo: string, home = homedir()): string {
  const parts = file.path.split('/');
  if (file.scope === 'workspace') return path.join(repo, ...parts);
  if (file.targetId === 'cursor' && file.path.includes('/rules/')) {
    const id = path.posix.basename(file.path).replace(/\.mdc$/, '');
    return path.join(home, '.cursor', 'skills', `acc-${id}`, 'SKILL.md');
  }
  if (file.targetId === 'codex' && file.path === 'AGENTS.override.md') return path.join(home, '.codex', 'AGENTS.md');
  if (file.targetId === 'claude-code' && file.path === '.mcp.json') return path.join(home, '.claude.json');
  const relocated = file.path
    .replace(/^\.cursor\//, `${path.join(home, '.cursor')}/`)
    .replace(/^\.kiro\//, `${path.join(home, '.kiro')}/`)
    .replace(/^\.claude\//, `${path.join(home, '.claude')}/`)
    .replace(/^\.codex\//, `${path.join(home, '.codex')}/`)
    .replace(/^\.agents\//, `${path.join(home, '.agents')}/`);
  return relocated.startsWith(home) ? relocated : path.join(home, file.path);
}

export async function syncRepo(repoInput: string, options: { dryRun?: boolean; accRoot?: string; delivery?: 'local' | 'commit' } = {}): Promise<SyncResult> {
  const repo = path.resolve(repoInput);
  const accRoot = options.accRoot ?? findAccRoot(repo);
  const config = loadConfig(path.join(accRoot, 'acc.config.yaml'));
  const registry = loadRegistry(accRoot);
  const mode = config.defaults.contentMode;
  const selected = withBootstrap(accRoot, rulesForMode(registry.rules, mode), mode);
  const skills = skillsForMode(registry.skills, mode);
  const servers = loadMcpServers(accRoot);
  const hooks = loadHooks(accRoot);
  const enabled = config.targets.filter((target) => target.enabled);
  const files: OutputFile[] = [];
  for (const target of enabled) {
    const builtin = target.use.startsWith('builtin:') ? target.use.slice('builtin:'.length) : target.id;
    const targetHooks = hooks.map((hook) => (hook.event === 'sessionStart' ? { ...hook, command: hookCommand(builtin) } : hook));
    const render = BUILTIN[builtin];
    if (!render) continue;
    const rendered = [
      ...render(selected, config.rulesVersion),
      ...(builtin === 'cursor' ? [...renderCursorSkills(skills), ...renderCursorMcp(servers), ...renderCursorHooks(targetHooks)] : []),
      ...(builtin === 'kiro' ? [...renderKiroSkills(skills), ...renderKiroMcp(servers), ...renderKiroHooks(targetHooks)] : []),
      ...(builtin === 'claude-code'
        ? [...renderClaudeSkills(skills), ...renderClaudeMcp(servers), ...renderClaudeHooks(targetHooks, config.defaults.delivery)]
        : []),
      ...(builtin === 'codex' ? [...renderCodexSkills(skills), ...renderCodexMcp(servers), ...renderCodexHooks(targetHooks)] : []),
    ];
    files.push(...rendered);
  }
  const delivery = options.delivery ?? config.defaults.delivery;
  const machine = readMachine() ?? detectMachine(accRoot);
  const workspaceId = config.workspaces.find((item) => item.id === path.basename(repo))?.id ?? path.basename(repo);
  const planned = files.map((file) => {
    const tracked = isTracked(repo, file.path);
    const full = destinationFor(file, repo);
    const existing = existsSync(/* turbopackIgnore: true */ full) ? readFileSync(/* turbopackIgnore: true */ full, 'utf8') : '';
    const content = materialize(existing, file);
    const hash = contentHash(content);
    const actual = existing ? contentHash(existing) : null;
    const drifted = actual !== null && actual !== hash;
    return { file: { ...file, content }, hash, actual, drifted, status: tracked ? 'tracked-skipped' : 'managed' };
  });

  if (!options.dryRun) {
    const writable = planned.filter((item) => item.status === 'managed');
    for (const item of writable) writeAtomic(destinationFor(item.file, repo), item.file.content);
    const gitDir = path.join(repo, '.git');
    if (existsSync(gitDir) && delivery === 'local') {
      const excludePath = path.join(gitDir, 'info', 'exclude');
      const current = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : '';
      mkdirSync(path.dirname(excludePath), { recursive: true });
      writeAtomic(
        excludePath,
        updateExcludeBlock(
          current,
          writable.filter((item) => item.file.scope === 'workspace').map((item) => item.file.path)
        )
      );
    }
    const db = openDatabase(path.join(accHome(), 'acc.db'));
    const now = new Date().toISOString();
    const runId = randomUUID();
    await db
      .insert(workspaces)
      .values({
        id: workspaceId,
        path: repo,
        profileId: config.workspaces.find((item) => item.id === workspaceId)?.profile ?? null,
        delivery,
        contentMode: mode,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: workspaces.id,
        set: { path: repo, contentMode: mode, updatedAt: now },
      });
    await db.insert(syncRuns).values({
      id: runId,
      workspaceId,
      machineId: machine.machineId,
      rulesVersion: config.rulesVersion,
      contentMode: mode,
      result: 'ok',
      startedAt: now,
      finishedAt: now,
    });
    for (const item of planned.filter((entry) => entry.drifted)) {
      await db.insert(driftEvents).values({
        id: randomUUID(),
        workspaceId,
        machineId: machine.machineId,
        path: item.file.path,
        expectedHash: item.hash,
        actualHash: item.actual,
        detectedBy: 'detected',
        resolvedAt: null,
      });
      if (item.status === 'managed') {
        await db.insert(driftEvents).values({
          id: randomUUID(),
          workspaceId,
          machineId: machine.machineId,
          path: item.file.path,
          expectedHash: item.hash,
          actualHash: item.actual,
          detectedBy: 'restored',
          resolvedAt: now,
        });
      }
    }
    for (const item of planned) {
      await db
        .insert(managedFiles)
        .values({
          workspaceId,
          path: item.file.path,
          targetId: item.file.targetId,
          syncRunId: runId,
          scope: item.file.scope,
          hash: item.hash,
          status: item.status,
        })
        .onConflictDoUpdate({
          target: [managedFiles.workspaceId, managedFiles.path],
          set: { hash: item.hash, status: item.status, syncRunId: runId, targetId: item.file.targetId },
        });
    }
    db.$sqlite.close();
  }

  return {
    workspaceId,
    dryRun: Boolean(options.dryRun),
    files: planned.map((item) => ({ path: item.file.path, status: item.status, hash: item.hash, targetId: item.file.targetId })),
  };
}

export async function statusRepo(repoInput: string): Promise<{ path: string; status: string; hash: string }[]> {
  const repo = path.resolve(repoInput);
  const workspaceId = path.basename(repo);
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  const rows = await db.select().from(managedFiles).where(eq(managedFiles.workspaceId, workspaceId));
  db.$sqlite.close();
  return rows.map((row: InferSelectModel<typeof managedFiles>) => {
    const full = path.join(repo, row.path);
    const actual = existsSync(full) ? readFileSync(full, 'utf8') : null;
    const status = row.status === 'tracked-skipped' ? row.status : classifyDisk(row.hash, actual);
    return { path: row.path, status, hash: row.hash };
  });
}

export async function restoreRepo(repoInput: string): Promise<SyncResult> {
  return syncRepo(repoInput, { dryRun: false });
}

export function doctor(start: string): string[] {
  const lines: string[] = [];
  const major = Number(process.versions.node.split('.')[0]);
  const minor = Number(process.versions.node.split('.')[1]);
  lines.push(major > 22 || (major === 22 && minor >= 13) ? `ok node ${process.versions.node}` : `fail node ${process.versions.node} needs >=22.13`);
  try {
    const root = findAccRoot(start);
    const config = loadConfig(path.join(root, 'acc.config.yaml'));
    const registry = loadRegistry(root);
    lines.push(`ok config rules@${config.rulesVersion}`);
    lines.push(`ok registry ${registry.rules.length} rules, ${registry.skills.length} skills`);
  } catch (error) {
    lines.push(`fail ${error instanceof Error ? error.message : String(error)}`);
  }
  lines.push(readMachine() ? `ok machine ${readMachine()?.machineId}` : 'warn machine not initialized (acc init)');
  return lines;
}
