import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { readSpeckitInstall, SPECKIT_NOT_SET_UP, type SpeckitInstall } from '@acc/core';
import { closeDatabase, openDatabase, replaceSpeckitIndex } from '@acc/db';
import path from 'node:path';
import { cliDb } from './cli-db.js';
import { accHome, resolveAccRoot } from './engine.js';
import { assertManagedRoot } from './guard.js';

export interface SpeckitStatus {
  specifyVersion: string | null;
  presetPath: string;
  extensionPath: string;
  presetFiles: string[];
  instructions: string;
}

const INSTRUCTIONS = [
  'Install Spec Kit with Python 3.11+ and uv:',
  '  uv tool install specify-cli',
  'Then, from a workspace:',
  '  specify init',
  '  specify preset add --dev <acc>/registry/speckit/preset --priority 10',
  '  specify extension add --dev <acc>/registry/speckit/extensions/security-review',
].join('\n');

// `specify --version` is a Python start-up: 0.3 s on an idle Mac, but 3.3 s median and 5.8 s max under a full parallel
// test run (load 20+). At 5 s a slow start read as "not installed". A missing binary still fails at once (ENOENT).
const SPECIFY_VERSION_TIMEOUT_MS = 15_000;

export function speckitStatus(start: string): SpeckitStatus {
  const root = resolveAccRoot(start);
  let specifyVersion: string | null = null;
  try {
    specifyVersion = execFileSync('specify', ['--version'], { encoding: 'utf8', timeout: SPECIFY_VERSION_TIMEOUT_MS }).trim();
  } catch {
    specifyVersion = null;
  }
  const presetPath = path.join(root, 'registry', 'speckit', 'preset');
  const extensionPath = path.join(root, 'registry', 'speckit', 'extensions', 'security-review');
  const presetFiles = existsSync(presetPath) ? readdirSync(presetPath) : [];
  return { specifyVersion, presetPath, extensionPath, presetFiles, instructions: INSTRUCTIONS };
}

/** Tool-neutral setup: Spec Kit's `generic` integration writes its commands to `.specify/commands/`, not into one tool's folder. */
export const SPECIFY_INIT_ARGS = [
  'init',
  '--here',
  '--force',
  '--non-interactive',
  '--ignore-agent-tools',
  '--integration',
  'generic',
  '--integration-options=--commands-dir .specify/commands/',
];

export function speckitInstall(workspacePath: string, start: string): string {
  const status = speckitStatus(start);
  if (!status.specifyVersion) return status.instructions;
  const workspace = assertManagedRoot(workspacePath);
  const preset = path.resolve(/* turbopackIgnore: true */ status.presetPath);
  const extension = path.resolve(/* turbopackIgnore: true */ status.extensionPath);
  const lines: string[] = [];
  const steps: string[][] = [];
  if (existsSync(path.join(workspace, '.specify', 'integration.json'))) {
    lines.push('Spec Kit is already set up here; its own integrations are left alone. `acc sync` copies the skills to the tools it did not install.');
  } else {
    steps.push(SPECIFY_INIT_ARGS);
  }
  steps.push(['preset', 'add', '--dev', preset, '--priority', '10'], ['extension', 'add', '--dev', extension]);
  for (const args of steps) {
    try {
      lines.push(execFileSync('specify', args, { cwd: workspace, encoding: 'utf8', timeout: 120000 }).trim());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      lines.push(message);
    }
  }
  return lines.filter(Boolean).join('\n') || 'specify finished with no output';
}

export interface SpeckitRepoStatus {
  workspaceId: string;
  path: string;
  install: SpeckitInstall | null;
  message: string;
}

/** Index one repo's Spec Kit skills into acc.db and describe the result. Reads the repo, never writes to it. */
export function speckitRepoStatus(repoPath: string, workspaceId = path.basename(path.resolve(repoPath))): SpeckitRepoStatus {
  const repo = path.resolve(repoPath);
  const install = readSpeckitInstall(repo);
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  try {
    replaceSpeckitIndex(db, workspaceId, install);
  } finally {
    closeDatabase(db);
  }
  return describeSpeckit(repo, workspaceId, install);
}

/** The same status with the index write done by the local server (ACC_CLI_MODE=server), else in this process. */
export async function speckitRepoStatusVia(repoPath: string, workspaceId = path.basename(path.resolve(repoPath))): Promise<SpeckitRepoStatus> {
  const repo = path.resolve(repoPath);
  const install = readSpeckitInstall(repo);
  await cliDb(accHome(), 'speckitIndex', { workspaceId, install });
  return describeSpeckit(repo, workspaceId, install);
}

function describeSpeckit(repo: string, workspaceId: string, install: SpeckitInstall | null): SpeckitRepoStatus {
  if (!install) return { workspaceId, path: repo, install, message: `${workspaceId}: ${SPECKIT_NOT_SET_UP}. Run: acc speckit install ${repo}` };
  const sources = new Map<string, number>();
  for (const skill of install.skills) sources.set(skill.source, (sources.get(skill.source) ?? 0) + 1);
  const bySource = [...sources.entries()].map(([source, count]) => `${source} ${count}`).join(', ');
  return {
    workspaceId,
    path: repo,
    install,
    message: `${workspaceId}: Spec Kit ${install.version ?? '?'}, integrations ${install.integrations.join(', ') || 'none'}, ${install.skills.length} skills (${bySource})`,
  };
}
