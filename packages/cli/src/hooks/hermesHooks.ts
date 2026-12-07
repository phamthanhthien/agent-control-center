import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseDocument } from 'yaml';
import { YamlRegionConflict, hermesHome, mergeYamlRegion, removeYamlRegion, yamlEntryNames } from '@acc/core';
import { HERMES_HOOKS_REGION_LABEL, HERMES_HOOK_EVENTS, installShim, isHermesAccCommand, renderHermesHooksBody, shimPath } from '@acc/hooks-runtime';
import { accHome, writeAtomic, writeCliPointer } from '../commands/engine.js';
import { hookNode, setTelemetry } from './telemetry.js';

/**
 * Hermes Agent hooks, opt-in only. Nothing here runs unless the owner passes `--target hermes`: not `acc hooks install
 * --all`, not `acc init`, not onboarding, not switching the `hermes` target on.
 *
 * Hermes keeps its shell hooks in the `hooks:` block of `<hermes home>/config.yaml`. ACC adds one marked region to that
 * block (same approach as the MCP region under `mcp_servers:`) and never touches anything else in the file. It also never
 * writes Hermes' consent allowlist: Hermes asks the owner to approve every `(event, command)` pair on first use.
 */

const STATE_FILE = 'hermes-hooks.json';
const REGION = HERMES_HOOKS_REGION_LABEL;
const EVENT_NAMES = HERMES_HOOK_EVENTS.map((event) => event.native);

export interface HermesHooksOptions {
  /** Treat this folder as the user's home (`<home>/.hermes`), for tests. Otherwise `HERMES_HOME`, then the platform default. */
  home?: string;
  /** The Hermes home folder itself (a profile folder, `--hermes-home`). Wins over `home` and the environment. */
  hermesHome?: string;
  node?: string;
  dryRun?: boolean;
  /** For the backup file name. */
  now?: Date;
}

export type HermesHooksStatusKind = 'written' | 'unchanged' | 'manual' | 'removed' | 'not-installed' | 'missing';

export interface HermesHooksResult {
  status: HermesHooksStatusKind;
  configPath: string;
  dryRun: boolean;
  /** Timestamped copy of config.yaml taken before it was changed. */
  backup?: string;
  /** Why nothing was written (status `manual`), or what to know after a write. */
  note?: string;
  /** The exact YAML to paste by hand when ACC did not write the file. */
  snippet?: string;
  events: string[];
}

interface HermesState {
  version: 1;
  configPath: string;
  /** ACC added the `hooks:` key itself, so uninstall removes it again. */
  createdKey: boolean;
  node: string;
  backup?: string;
  installedAt: string;
}

function stateFile(): string {
  return path.join(accHome(), STATE_FILE);
}

function readState(): HermesState | null {
  try {
    const parsed = JSON.parse(readFileSync(stateFile(), 'utf8')) as HermesState;
    return parsed.version === 1 && typeof parsed.configPath === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/** True while the Hermes hooks are installed, so turning telemetry off waits for them. */
export function hermesHooksInstalled(): boolean {
  return readState() !== null;
}

function otherHooksInstalled(): boolean {
  try {
    const parsed = JSON.parse(readFileSync(path.join(accHome(), 'hooks-state.json'), 'utf8')) as { files?: Record<string, unknown> };
    return Object.keys(parsed.files ?? {}).length > 0;
  } catch {
    return false;
  }
}

export function hermesConfigPath(options: HermesHooksOptions = {}): string {
  const folder = options.hermesHome ?? hermesHome({ home: options.home });
  return path.join(folder, 'config.yaml');
}

/** `hooks:` followed by the region body, as it would be pasted into config.yaml by hand. */
export function hermesHooksSnippet(node: string, shim: string): string {
  return `hooks:\n${renderHermesHooksBody(node, shim)
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n')}\n`;
}

function stamp(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/** `config.yaml.acc-backup-<timestamp>` next to the file. Never overwrites an earlier backup. */
function backupNextTo(file: string, now: Date): string {
  const base = `${file}.acc-backup-${stamp(now)}`;
  let candidate = base;
  for (let index = 2; existsSync(candidate); index += 1) candidate = `${base}-${index}`;
  copyFileSync(file, candidate);
  return candidate;
}

/** Same permission bits as before: config.yaml may be private to the user, and a rename would reset them. */
function writeKeepingMode(file: string, content: string): void {
  let mode: number | undefined;
  try {
    mode = statSync(file).mode & 0o777;
  } catch {
    mode = undefined;
  }
  writeAtomic(file, content);
  if (mode !== undefined && process.platform !== 'win32') {
    try {
      chmodSync(file, mode);
    } catch {
      // Not every file system supports modes.
    }
  }
}

function parse(text: string): { value: unknown; error: string | null } {
  const doc = parseDocument(text, { prettyErrors: false });
  if (doc.errors.length > 0) return { value: null, error: doc.errors[0]!.message.split('\n')[0] ?? 'invalid YAML' };
  return { value: doc.toJS() as unknown, error: null };
}

function asMap(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Commands ACC wrote, per event, read from the parsed file. */
function accEntries(value: unknown): Map<string, string> {
  const found = new Map<string, string>();
  const hooks = asMap(asMap(value)?.hooks);
  if (!hooks) return found;
  for (const event of EVENT_NAMES) {
    const list = hooks[event];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const command = asMap(item)?.command;
      if (typeof command === 'string' && isHermesAccCommand(command)) found.set(event, command);
    }
  }
  return found;
}

/** What `config.yaml` looks like when the ACC entries are set aside. Used to prove the merge changed nothing else. */
function withoutAcc(value: unknown): unknown {
  const root = asMap(value) ?? {};
  const copy: Record<string, unknown> = { ...root };
  const hooks = asMap(root.hooks);
  if (root.hooks === null) delete copy.hooks;
  if (hooks) {
    const rest: Record<string, unknown> = { ...hooks };
    for (const event of EVENT_NAMES) {
      const list = rest[event];
      if (Array.isArray(list)) {
        const kept = list.filter((item) => {
          const command = asMap(item)?.command;
          return !(typeof command === 'string' && isHermesAccCommand(command));
        });
        if (kept.length > 0) rest[event] = kept;
        else delete rest[event];
      }
    }
    if (Object.keys(rest).length > 0) copy.hooks = rest;
    else delete copy.hooks;
  }
  return copy;
}

const APPROVAL_NOTE =
  "Hermes asks you to approve each of these hooks the first time it runs them (a `hermes chat` prompt; `hermes hooks list` shows which are approved). ACC never writes Hermes' allowlist. `hermes acp`, the gateway and cron never ask: approve once in `hermes chat`, or start Hermes with --accept-hooks / HERMES_ACCEPT_HOOKS=1.";
const UNTESTED_NOTE =
  'Untested with a real Hermes: the hook format follows the Hermes docs and source, but ACC has not run it against an installed Hermes yet.';
export const HERMES_HOOKS_NOTES = { approval: APPROVAL_NOTE, untested: UNTESTED_NOTE };

function manual(configPath: string, reason: string, node: string, shim: string, dryRun: boolean): HermesHooksResult {
  return { status: 'manual', configPath, dryRun, note: reason, snippet: hermesHooksSnippet(node, shim), events: [...EVENT_NAMES] };
}

/**
 * Add the ACC hooks to Hermes' `config.yaml`. Writes only when the merge is safe: the file exists and parses, `hooks:` is a
 * plain block (or absent), and none of the event names is already used there. In every other case nothing is written and
 * the exact snippet to paste is returned.
 */
export function installHermesHooks(options: HermesHooksOptions = {}): HermesHooksResult {
  const configPath = hermesConfigPath(options);
  const node = hookNode(options.node);
  const shim = shimPath(accHome());
  const dryRun = options.dryRun === true;
  const fail = (reason: string): HermesHooksResult => manual(configPath, reason, node, shim, dryRun);

  if (!existsSync(configPath))
    return fail("Hermes has no config.yaml here yet: run `hermes setup` first (ACC does not create Hermes' config), then run this again");
  let before: string;
  try {
    before = readFileSync(configPath, 'utf8');
  } catch (error) {
    return fail(`config.yaml cannot be read (${error instanceof Error ? error.message : String(error)})`);
  }
  const beforeParsed = parse(before);
  if (beforeParsed.error) return fail(`config.yaml is not valid YAML (${beforeParsed.error}), so ACC does not edit it`);
  if (beforeParsed.value !== null && beforeParsed.value !== undefined && !asMap(beforeParsed.value))
    return fail('config.yaml is not a YAML mapping, so ACC does not edit it');
  const hooksValue = asMap(beforeParsed.value)?.hooks;
  if (hooksValue !== undefined && hooksValue !== null && !asMap(hooksValue)) return fail('`hooks:` in config.yaml is not a mapping, so ACC does not edit it');

  const body = renderHermesHooksBody(node, shim);
  let after: string;
  try {
    after = mergeYamlRegion(before, 'hooks', body, yamlEntryNames(body), REGION);
  } catch (error) {
    if (!(error instanceof YamlRegionConflict)) throw error;
    return fail(`${error.message}. Add the entries to your own \`hooks:\` block by hand`);
  }

  // Prove the result before it is written: valid YAML, every ACC hook present, nothing else changed.
  const afterParsed = parse(after);
  const entries = accEntries(afterParsed.value);
  if (afterParsed.error || entries.size !== EVENT_NAMES.length || !isDeepStrictEqual(withoutAcc(afterParsed.value), withoutAcc(beforeParsed.value)))
    return fail('The merged config.yaml did not check out (it would not parse the same apart from the ACC hooks), so ACC left it alone');

  const previous = readState();
  const regionExists = before.includes(`# >>> ${REGION}`);
  if (after === before) {
    return { status: 'unchanged', configPath, dryRun, events: [...EVENT_NAMES], note: APPROVAL_NOTE };
  }
  if (dryRun) return { status: 'written', configPath, dryRun, events: [...EVENT_NAMES], note: APPROVAL_NOTE };

  const backup = backupNextTo(configPath, options.now ?? new Date());
  installShim(accHome());
  writeCliPointer();
  writeKeepingMode(configPath, after);
  mkdirSync(accHome(), { recursive: true });
  const createdKey = regionExists && previous && previous.configPath === configPath ? previous.createdKey : !/^hooks:/m.test(before);
  const state: HermesState = { version: 1, configPath, createdKey, node, backup, installedAt: (options.now ?? new Date()).toISOString() };
  writeAtomic(stateFile(), `${JSON.stringify(state, null, 2)}\n`);
  setTelemetry(true);
  return { status: 'written', configPath, dryRun, backup, events: [...EVENT_NAMES], note: APPROVAL_NOTE };
}

/** Take the ACC region out of config.yaml again. Anything else in the file stays byte for byte. */
export function uninstallHermesHooks(options: HermesHooksOptions = {}): HermesHooksResult {
  const state = readState();
  const explicit = options.hermesHome !== undefined || options.home !== undefined;
  const configPath = explicit || !state ? hermesConfigPath(options) : state.configPath;
  const dryRun = options.dryRun === true;
  const result = (status: HermesHooksStatusKind, extra: Partial<HermesHooksResult> = {}): HermesHooksResult => ({
    status,
    configPath,
    dryRun,
    events: [...EVENT_NAMES],
    ...extra,
  });
  if (!existsSync(configPath)) {
    if (!dryRun && state) rmSync(stateFile(), { force: true });
    return result('missing');
  }
  const before = readFileSync(configPath, 'utf8');
  const after = removeYamlRegion(before, 'hooks', REGION, state?.createdKey === true && state.configPath === configPath);
  if (after === null) {
    if (!dryRun && state && state.configPath === configPath) rmSync(stateFile(), { force: true });
    return result('not-installed');
  }
  const check = parse(after);
  if (check.error)
    return result('manual', {
      note: `Removing the ACC hooks would leave config.yaml invalid (${check.error}), so it was left alone. Delete the lines between \`# >>> ${REGION}\` and \`# <<< ${REGION}\` by hand`,
    });
  if (dryRun) return result('removed');
  const backup = backupNextTo(configPath, options.now ?? new Date());
  writeKeepingMode(configPath, after);
  if (state && state.configPath === configPath) rmSync(stateFile(), { force: true });
  if (!otherHooksInstalled()) setTelemetry(false);
  return result('removed', { backup });
}

export interface HermesHooksStatus {
  configPath: string;
  installed: boolean;
  entries: number;
  expected: number;
  /** `config.yaml` exists, so Hermes is set up on this machine. */
  hermesPresent: boolean;
  problems: string[];
}

/** Read-only look at config.yaml: is the region there, and how many of the ACC hooks does it carry. */
export function readHermesHooksStatus(options: HermesHooksOptions = {}): HermesHooksStatus {
  const state = readState();
  const explicit = options.hermesHome !== undefined || options.home !== undefined;
  const configPath = explicit || !state ? hermesConfigPath(options) : state.configPath;
  const status: HermesHooksStatus = {
    configPath,
    installed: false,
    entries: 0,
    expected: EVENT_NAMES.length,
    hermesPresent: existsSync(configPath),
    problems: [],
  };
  if (!status.hermesPresent) return status;
  try {
    const text = readFileSync(configPath, 'utf8');
    status.installed = text.includes(`# >>> ${REGION}`);
    const parsed = parse(text);
    if (parsed.error) status.problems.push(`config.yaml is not valid YAML (${parsed.error})`);
    else status.entries = accEntries(parsed.value).size;
  } catch (error) {
    status.problems.push(`config.yaml cannot be read (${error instanceof Error ? error.message : String(error)})`);
  }
  return status;
}

/** Human text of an install, uninstall or dry run result. */
export function describeHermesHooks(result: HermesHooksResult, action: 'install' | 'uninstall'): string {
  const lines: string[] = [];
  if (result.dryRun) lines.push('dry-run: nothing written');
  const where = result.configPath;
  if (action === 'install') {
    if (result.status === 'written')
      lines.push(`${result.dryRun ? 'would update' : 'update'} hermes user ${where} (${result.events.length} hooks: ${result.events.join(', ')})`);
    else if (result.status === 'unchanged') lines.push(`unchanged hermes user ${where}`);
    else {
      lines.push(`manual hermes user ${where}`);
      lines.push(`  note: ${result.note ?? ''}`);
      lines.push('  Paste this into config.yaml, then run `hermes hooks list` to approve each hook:', '');
      lines.push(
        ...(result.snippet ?? '')
          .trimEnd()
          .split('\n')
          .map((line) => `    ${line}`)
      );
    }
    if (result.backup) lines.push(`  backup: ${result.backup}`);
    if (result.status !== 'manual') lines.push(`  note: ${APPROVAL_NOTE}`);
    lines.push(`  note: ${UNTESTED_NOTE}`);
    lines.push('  note: Hermes waits for each hook, so every Hermes event costs one short node start.');
  } else {
    lines.push(`${result.status} hermes ${where}`);
    if (result.note) lines.push(`  note: ${result.note}`);
    if (result.backup) lines.push(`  backup: ${result.backup}`);
  }
  return lines.join('\n');
}
