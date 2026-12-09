import { InstallError } from '@acc/core';
import { flagValues, parseArgs } from '../args.js';
import { syncRepo } from '../commands/engine.js';
import { askYesNo } from '../commands/toolsCommand.js';
import {
  applyUpdate,
  buildPreview,
  checkUpdates,
  installPrepared,
  installWorkspaces,
  listInstalled,
  planUpdate,
  prepareInstall,
  trashList,
  trashPurge,
  trashRestore,
  uninstall,
  type InstallContext,
  type InstallPreview,
  type InstallRequest,
  type InstallResult,
  type InstalledRow2,
  type UpdatePlan,
} from './service.js';
import type { TrashItem } from './ledger.js';

export const INSTALL_USAGE = `Usage:
  acc install <github-url|SKILL.md-link|npx-command|mcp-json|path> [--workspace <id,...>] [--on-demand] [--select <kind:id,...>]
                [--rename <kind:id=new-id>] [--replace <kind:id>] [--dry-run] [--yes] [--json] [--sync]
  acc install list [--json]            what was installed, with its source and whether an update is waiting
  acc install check [--force] [--json] ask the sources if something newer exists (at most once a day per item)
  acc install update <kind:id> [--yes] show the diff, then replace the item (the old copy goes to the trash)
  acc uninstall <kind:id> [--yes]      move an installed item to the trash
  acc trash list [--json]
  acc trash restore <trash-id>
  acc trash purge [--all] [--yes]      delete entries older than 30 days (--all: everything)

Without --workspace the item is global. Rules and skills can be limited to workspaces; prompts and MCP servers are global.
Nothing downloaded is run: an npx command or MCP JSON is only parsed and saved.
`;

const VALUE_FLAGS = ['workspace', 'select', 'rename', 'replace'];

function line(text = ''): string {
  return `${text}\n`;
}

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

export function formatPreview(preview: InstallPreview): string {
  const out: string[] = [`Source: ${preview.source.label}${preview.source.commit ? ` @ ${preview.source.commit.slice(0, 7)}` : ''}`];
  for (const item of preview.items) {
    out.push('', `  ${item.key}  ${item.description || item.title}`);
    if (item.command) out.push(`    runs: ${item.command}`);
    if (item.files.length > 0) out.push(`    files: ${item.files.map((file) => `${file.path} (${kb(file.bytes)})`).join(', ')}`);
    if (item.kind !== 'mcp') out.push(`    tokens: ~${item.tokens}${item.tokensExtra ? ` (+~${item.tokensExtra} read on demand)` : ''}`);
    out.push(`    agents: ${item.adapters.length ? item.adapters.join(', ') : 'none of the enabled agents can carry it'}`);
    if (item.dropped.length) out.push(`    not kept from the front matter: ${item.dropped.join(', ')}`);
    for (const warning of item.warnings) out.push(`    note: ${warning}`);
    if (item.clash)
      out.push(
        `    CLASH: ${item.key} already exists in the ${item.clash.where}. Use --rename ${item.key}=${item.clash.suggestion}${item.clash.where === 'library' && item.clash.installed ? ` or --replace ${item.key}` : ''}`
      );
  }
  const { safety } = preview;
  if (safety.commands.length) out.push('', 'Commands an MCP server would run:', ...safety.commands.map((command) => `  ${command.server}: ${command.line}`));
  if (safety.envNames.length) out.push('', `Environment variables asked for: ${safety.envNames.join(', ')}`);
  if (safety.scripts.length) out.push('', 'Scripts in the package (not run by ACC):', ...safety.scripts.map((script) => `  ${script.item}: ${script.path}`));
  if (safety.urls.length) out.push('', 'Links in the text:', ...safety.urls.map((url) => `  ${url}`));
  for (const note of preview.notes) out.push('', `note: ${note}`);
  return `${out.join('\n')}\n`;
}

function formatInstalled(rows: InstalledRow2[]): string {
  if (rows.length === 0) return line('Nothing installed with `acc install` yet.');
  const out: string[] = [];
  for (const row of rows) {
    const where = row.scope.type === 'global' ? 'global' : row.scope.ids.join(',');
    const flags = [
      row.check?.updateAvailable ? 'UPDATE AVAILABLE' : '',
      row.modified ? 'edited' : '',
      row.missing ? 'missing' : '',
      row.loadMode === 'on-demand' ? 'on demand' : '',
    ]
      .filter(Boolean)
      .join(', ');
    out.push(
      `${row.key.padEnd(28)} ${where.padEnd(14)} ${row.source.label}${row.source.commit ? `@${row.source.commit.slice(0, 7)}` : ''}${flags ? `  [${flags}]` : ''}`
    );
  }
  return line(out.join('\n'));
}

function formatTrash(items: TrashItem[]): string {
  if (items.length === 0) return line('The library trash is empty.');
  return line(items.map((item) => `${item.id}  ${item.key}  ${item.reason}  restorable until ${item.purgeAfter.slice(0, 10)}`).join('\n'));
}

function formatPlan(plan: UpdatePlan): string {
  const out = [`${plan.key}: ${plan.from} -> ${plan.to}`];
  if (plan.modified) out.push('Warning: the installed copy was edited by hand. The update replaces it; the edited copy goes to the trash.');
  if (plan.files.length === 0) out.push('No file changes.');
  for (const file of plan.files) {
    out.push('', `--- ${file.change}: ${file.path}`, file.diff || '(empty)');
    if (file.truncated) out.push('... (diff cut)');
  }
  return `${out.join('\n')}\n`;
}

function formatResult(result: InstallResult): string {
  return line([...result.messages, ...result.installed.map((row) => `  ${row.key}${row.replaced ? ' (replaced, old copy in the trash)' : ''}`)].join('\n'));
}

function parseRenames(values: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const value of values) {
    const at = value.indexOf('=');
    if (at < 1) throw new InstallError('invalid', `--rename expects kind:id=new-id, got "${value}".`);
    out[value.slice(0, at)] = value.slice(at + 1);
  }
  return out;
}

async function syncScope(result: InstallResult, ctx: InstallContext): Promise<string> {
  const all = installWorkspaces(ctx);
  const wanted = result.scope.type === 'global' ? all : all.filter((item) => result.scope.type === 'workspaces' && result.scope.ids.includes(item.id));
  const lines: string[] = [];
  for (const workspace of wanted) {
    await syncRepo(workspace.path);
    lines.push(`synced ${workspace.id}`);
  }
  return lines.length ? line(lines.join('\n')) : '';
}

export async function installCommand(args: string[], options: { yes?: boolean; ctx?: InstallContext } = {}): Promise<string> {
  const ctx = options.ctx ?? { fetch: { allowPath: true } };
  const parsed = parseArgs(args, VALUE_FLAGS);
  const json = parsed.flags.json === true;
  const yes = options.yes === true || parsed.flags.yes === true;
  const [first, ...rest] = parsed.positional;
  if (!first || first === 'help') return INSTALL_USAGE;

  if (first === 'list') {
    const rows = listInstalled(ctx);
    return json ? line(JSON.stringify(rows, null, 2)) : formatInstalled(rows);
  }
  if (first === 'check') {
    await checkUpdates({ force: parsed.flags.force === true }, ctx);
    const rows = listInstalled(ctx);
    return json ? line(JSON.stringify(rows, null, 2)) : formatInstalled(rows);
  }
  if (first === 'update') {
    const key = rest[0];
    if (!key) return INSTALL_USAGE;
    const plan = await planUpdate(key, ctx);
    if (json) return line(JSON.stringify({ key: plan.key, from: plan.from, to: plan.to, modified: plan.modified, files: plan.files }, null, 2));
    const shown = formatPlan(plan);
    if (!yes && !(await askYesNo(`${shown}\nUpdate ${key}?`))) return `${shown}${line('Nothing changed. Pass --yes to update without asking.')}`;
    await applyUpdate(plan, ctx);
    return `${shown}${line(`Updated ${key}. Run \`acc sync\` to deliver it.`)}`;
  }

  // `acc install <input>`: the input may contain spaces (an npx command), so the positionals are joined.
  const input = parsed.positional.join(' ');
  const prepared = await prepareInstall({ text: input }, ctx);
  const preview = buildPreview(prepared, ctx);
  const workspaces = flagValues(parsed, 'workspace');
  const request: InstallRequest = {
    select: flagValues(parsed, 'select'),
    scope: workspaces.length > 0 ? workspaces : 'global',
    loadMode: parsed.flags['on-demand'] === true ? 'on-demand' : 'always',
    renames: parseRenames(flagValues(parsed, 'rename')),
    replace: flagValues(parsed, 'replace'),
    confirmReplace: yes,
    dryRun: parsed.flags['dry-run'] === true,
  };
  if (request.dryRun) {
    const result = await installPrepared(prepared, request, ctx);
    return json ? line(JSON.stringify({ preview, result }, null, 2)) : `${formatPreview(preview)}\n${formatResult(result)}`;
  }
  if (!yes) {
    if (json) throw new InstallError('invalid', '--json needs --yes (or --dry-run): there is nobody to confirm.');
    const shown = formatPreview(preview);
    if (!(await askYesNo(`${shown}\nInstall ${request.select?.length ? request.select.join(', ') : 'everything listed'}?`))) {
      return `${shown}${line('Nothing installed. Pass --yes to install without asking, or --dry-run to only preview.')}`;
    }
  }
  const result = await installPrepared(prepared, request, ctx);
  const synced = parsed.flags.sync === true ? await syncScope(result, ctx) : '';
  return json ? line(JSON.stringify({ preview, result }, null, 2)) : `${formatResult(result)}${synced}`;
}

export async function uninstallCommand(args: string[], options: { yes?: boolean; ctx?: InstallContext } = {}): Promise<string> {
  const ctx = options.ctx ?? {};
  const key = args.find((arg) => !arg.startsWith('--'));
  if (!key) return INSTALL_USAGE;
  const yes = options.yes === true || args.includes('--yes');
  if (!yes && !(await askYesNo(`Move ${key} to the trash? You can restore it for 30 days.`)))
    return line('Nothing changed. Pass --yes to remove without asking.');
  const { trashId } = uninstall(key, ctx);
  return line(`Moved ${key} to the trash (id ${trashId}). Restore it with: acc trash restore ${trashId}`);
}

export async function trashCommand(args: string[], options: { yes?: boolean; ctx?: InstallContext } = {}): Promise<string> {
  const ctx = options.ctx ?? {};
  const [sub, id] = args.filter((arg) => !arg.startsWith('--'));
  const json = args.includes('--json');
  if (!sub || sub === 'list') {
    const items = trashList(ctx);
    return json ? line(JSON.stringify(items, null, 2)) : formatTrash(items);
  }
  if (sub === 'restore') {
    if (!id) return INSTALL_USAGE;
    const entry = trashRestore(id, ctx);
    return line(`Restored ${entry.key}.`);
  }
  if (sub === 'purge') {
    const all = args.includes('--all');
    const yes = options.yes === true || args.includes('--yes');
    if (all && !yes && !(await askYesNo('Delete everything in the library trash for good?'))) return line('Nothing changed.');
    const gone = trashPurge(ctx, all);
    return line(gone.length ? `Deleted ${gone.length} trash entr${gone.length === 1 ? 'y' : 'ies'}.` : 'Nothing to delete.');
  }
  return INSTALL_USAGE;
}
