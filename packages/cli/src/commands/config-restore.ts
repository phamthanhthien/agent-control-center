import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { listConfigBackups, readConfigBackup, writeFileSafe } from '@acc/core';
import { createTwoFilesPatch } from 'diff';
import { parseArgs } from '../args.js';
import { accHome } from './engine.js';
import { syncUser } from './userInstall.js';
import { configWritePath, recordConfigWrite, withConfigDatabase } from './config-writes.js';

const USAGE = `Usage:
  acc config backups [<path>] [--json] [--rescan]
  acc config restore <path> [--id <id>] [--yes]
  acc config diff <path> [--id <id>]
`;

function configPath(input: string): string {
  return /^~[/\\]/.test(input) ? path.resolve(homedir(), input.slice(2)) : path.resolve(input);
}

function currentBytes(file: string): Buffer | null {
  try {
    if (!statSync(file).isFile()) throw new Error(`${file} is not a regular file`);
    return readFileSync(file);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
}

async function confirmRestore(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) throw new Error('Restore needs an interactive terminal or --yes.');
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return /^y(?:es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
  } finally {
    rl.close();
  }
}

function canonicalIfPresent(file: string): string {
  return statSync(file, { throwIfNoEntry: false }) ? realpathSync(file) : file;
}

function restorePreview(target: string): string {
  try {
    const actions = syncUser({ dryRun: true });
    const matching = actions.filter((action) => path.relative(target, canonicalIfPresent(action.path)) === '');
    if (matching.some((action) => action.status === 'written' || action.status === 'removed-old-key'))
      return 'acc sync --user --dry-run would change this file again.\n';
    const manual = matching.find((action) => action.status === 'manual');
    if (manual) return `acc sync --user --dry-run requires manual work: ${manual.note ?? target}\n`;
    return 'acc sync --user --dry-run would leave this file as restored.\n';
  } catch (error) {
    return `acc sync --user --dry-run failed: ${error instanceof Error ? error.message : String(error)}\n`;
  }
}

export async function configCommand(args: string[], confirm = confirmRestore): Promise<string> {
  const {
    positional: [sub, input, ...extra],
    flags,
  } = parseArgs(args, ['id']);
  if ((!sub && !Object.keys(flags).length) || (args.length === 1 && args[0] === '--help')) return USAGE;
  const allowed: Record<string, readonly string[]> = { backups: ['json', 'rescan'], diff: ['id'], restore: ['id', 'yes'] };
  const validFlags =
    sub &&
    Object.hasOwn(allowed, sub) &&
    Object.entries(flags).every(
      ([name, value]) =>
        allowed[sub]?.includes(name) &&
        (name === 'id' ? Array.isArray(value) && value.length === 1 && !!value[0] && !value[0].startsWith('--') : value === true)
    );
  if (!validFlags || extra.length || (sub !== 'backups' && !input)) throw new Error(USAGE.trimEnd());
  const home = accHome();
  const file = input === undefined ? undefined : configPath(input);
  const rows = listConfigBackups(home, file, sub !== 'backups' || flags.rescan === true);
  if (sub === 'backups') {
    if (flags.json) return `${JSON.stringify(rows, null, 2)}\n`;
    if (!rows.length) return 'No config backups.\n';
    return rows.map((row) => `${row.id}  ${row.at}  ${row.path ?? '(original path unknown)'}  ${row.generation === 0 ? 'generation 0' : row.by}\n`).join('');
  }

  if (file === undefined) throw new Error(USAGE.trimEnd());
  const id = Array.isArray(flags.id) ? flags.id[0] : undefined;
  const backup = id === undefined ? rows[0] : rows.find((row) => row.id === id);
  if (!backup) throw new Error(id ? `No backup ${id} for ${file}` : `No config backups for ${file}`);
  const target = backup.path ?? file;
  const saved = readConfigBackup(home, backup);
  const current = currentBytes(target);
  if (sub === 'diff') {
    if (current?.equals(saved)) return 'No differences.\n';
    const latest = current?.toString('utf8') ?? '';
    const earlier = saved.toString('utf8');
    if (latest === earlier && current !== null) return 'The files differ in bytes that cannot be displayed as UTF-8.\n';
    return createTwoFilesPatch(`${target} (${backup.id})`, current === null ? '/dev/null' : target, earlier, latest);
  }

  if (!flags.yes && !(await confirm(`Restore ${target} from backup ${backup.id}?`))) return 'Restore cancelled.\n';
  // Restore the exact snapshot, even when it uses comments, a different encoding, or old config syntax.
  const result = writeFileSafe(target, saved, {
    format: 'text',
    expected: current,
    createMode: 0o600,
    linkRoots: [path.dirname(target)],
    backup: { accHome: home, by: 'acc config restore', reason: 'restore' },
  });
  withConfigDatabase(home, false, (db) =>
    recordConfigWrite(db, configWritePath(target), 'acc config restore', result, result.status === 'written' ? {} : undefined)
  );
  if (result.status === 'refused') throw new Error(`Could not restore ${target}: ${result.detail}`);
  const message = result.status === 'unchanged' ? `Already matches backup ${backup.id}` : `Restored ${target} from ${backup.id}`;
  return `${message}\n${restorePreview(target)}`;
}
