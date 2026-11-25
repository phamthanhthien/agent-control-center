import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { findAccRoot } from './engine.js';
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

export function speckitStatus(start: string): SpeckitStatus {
  const root = findAccRoot(start);
  let specifyVersion: string | null = null;
  try {
    specifyVersion = execFileSync('specify', ['--version'], { encoding: 'utf8', timeout: 5000 }).trim();
  } catch {
    specifyVersion = null;
  }
  const presetPath = path.join(root, 'registry', 'speckit', 'preset');
  const extensionPath = path.join(root, 'registry', 'speckit', 'extensions', 'security-review');
  const presetFiles = existsSync(presetPath) ? readdirSync(presetPath) : [];
  return { specifyVersion, presetPath, extensionPath, presetFiles, instructions: INSTRUCTIONS };
}

export function speckitInstall(workspacePath: string, start: string): string {
  const status = speckitStatus(start);
  if (!status.specifyVersion) return status.instructions;
  const workspace = assertManagedRoot(workspacePath);
  const preset = path.resolve(/* turbopackIgnore: true */ status.presetPath);
  const extension = path.resolve(/* turbopackIgnore: true */ status.extensionPath);
  const lines: string[] = [];
  for (const args of [
    ['preset', 'add', '--dev', preset, '--priority', '10'],
    ['extension', 'add', '--dev', extension],
  ]) {
    try {
      lines.push(execFileSync('specify', args, { cwd: workspace, encoding: 'utf8', timeout: 20000 }).trim());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      lines.push(message);
    }
  }
  return lines.filter(Boolean).join('\n') || 'specify finished with no output';
}
