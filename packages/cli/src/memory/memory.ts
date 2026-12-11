import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  MEMORY_STATUSES,
  MEMORY_TYPES,
  MemoryError,
  addMemoryChecked,
  pruneStaleConflicts,
  applyImport,
  approveMemory,
  archiveMemory,
  deleteMemory,
  editMemory,
  exportJson,
  exportMarkdown,
  forgetMemory,
  getMemoryDetail,
  dismissPromotion,
  getProjectProfile,
  listPromotionSuggestions,
  listUnassignedFolders,
  memoryDoctor,
  registerUnassignedFolder,
  listMemorySettings,
  listVersions,
  mergeMemories,
  openDatabase,
  pinMemory,
  planImport,
  previewInject,
  refreshMemoryInject,
  profileText,
  purgeForgotten,
  readGraph,
  rejectMemory,
  restoreMemory,
  restoreVersion,
  scanAndStoreGraph,
  agentStatuses,
  backfillMemorySources,
  searchMemoriesHybrid,
  setManualProfile,
  setMemorySetting,
  type AccDatabase,
  type ImportFormat,
  type InjectPreview,
  type MemoryRow,
  type MemoryScope,
  type MemoryType,
} from '@acc/db';
import { flagValues, parseArgs, type ParsedArgs } from '../args.js';
import { cliDb, type CliDbOpName } from '../commands/cli-db.js';
import { accHome } from '../commands/engine.js';
import { selectWorkspaces } from '../hooks/hooks.js';
import { extractCommand } from './memoryExtract.js';
import { reviewCommand } from './memoryReview.js';
import { promoteMemory } from './memoryPromote.js';
import { kickMemoryEmbedding, vectorsCommand } from './memoryVectors.js';

/*
 * `acc memory`. Everything is local: the memories live in ~/.acc/acc.db.
 * Mutating commands print one line; list and search print one memory per line.
 */

const INJECT_BYTES = 4096;

export const MEMORY_USAGE = `Usage:
  acc memory list [--repo <id>] [--scope global|repo] [--type t] [--status s|all] [--pinned] [--limit n] [--json]
  acc memory search <query> [--repo <id>] [--all] [--type t] [--limit n] [--include-pending] [--json]
  acc memory show <id> [--json]
  acc memory add "<text>" [--type decision|fix|convention|lesson|fact] [--scope global|repo] [--repo <id>] [--pending]
  acc memory edit <id> [--text "<text>"] [--type t] [--scope s] [--repo <id>]
  acc memory approve|reject|archive|restore|forget <id>      forget keeps it 30 days; add --now to delete for good
  acc memory pin|unpin <id>
  acc memory merge <keep-id> <fold-id> [--text "<text>"]
  acc memory versions <id>  |  acc memory restore-version <id> <version>
  acc memory import <file> [--format markdown|acc-json|agentmemory] [--scope s] [--type t] [--repo <id>] [--yes]
  acc memory import --from-repo [<id>] [--yes]               AGENTS.md, rules and steering of a repo
  acc memory export [--repo <id>] [--format json|md] [--all] [--output <file>]
  acc memory on|off [--repo <id> | --all]
  acc memory inject on|off [--repo <id> | --all]
  acc memory confirmed-only on|off [--repo <id> | --all]      session-start block and search use confirmed memories only (default on)
  acc memory inject show [--repo <id> | --all] [--branch <name>]      the block a session start prints, with sizes
  acc memory llm kiro|cursor|off [--repo <id> | --all]
  acc memory graph scan [--repo <id>]  |  acc memory graph show [--repo <id>]
  acc memory profile show|set "<text>"|clear [--repo <id>]
  acc memory promote [--repo <id>]                         memories seen in 3+ sessions that could be a rule or a skill
  acc memory promote <id> --rule|--skill [--id <draft-id>]   write a switched-off draft in registry/ and link it to the memory
  acc memory promote <id> --dismiss                          stop suggesting it
  acc memory unassigned [--json]                             folders of imported sessions that belong to no registered repo
  acc memory unassigned register <folder>                    register that repo and give it those sessions (extraction picks them up)
  acc memory doctor [--json]                                 counts, queue, today's LLM calls, last runs
  acc memory pairs prune [--kind review|replace|contradiction] [--dry-run]   close open pairs where one memory is no longer live (archived, superseded, forgotten)
  acc memory status  |  acc memory purge
  acc memory extract [--session <id>] [--no-llm] [--llm-cap kiro=n,cursor=n]    read the sessions that are due now
  acc memory extract --backfill [--days 30] [--no-llm] [--llm-cap cursor=5]      sessions of the last days, newest first
  acc memory runs [--limit n] [--json]  |  acc memory maintain                  extraction log; fading, stale, purge
  acc memory review [--repo <id>] [--dry-run] [--again] [--tool kiro|cursor] [--json]   LLM tags pending memories (keep, merge, rewrite, reject); changes no status
  acc memory review --auto                                     one automatic pass now (what the tick starts): only for repos with auto-review on
  acc memory auto-review off|tag|apply|inherit [--repo <id> | --all] [--limit n]   background review of pending memories; tag = tags only, apply = also approve, archive, rewrite, merge
  acc memory review apply <id>                                apply the rewrite or merge the LLM proposed
  acc memory sources backfill [--dry-run]                      give agent-saved memories the session of the memory_save call that wrote them (same window as the recall attribution)
  acc memory embed [--limit n]  |  acc memory vectors on|off|status          vectors for hybrid search (model downloads on first run)
Import shows a preview and writes nothing until you add --yes.`;

const VALUE_FLAGS = ['id', 'repo', 'scope', 'type', 'status', 'limit', 'text', 'format', 'output', 'workspace', 'session', 'days', 'llm-cap', 'tool', 'kind'];

function withDb<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  try {
    return fn(db);
  } finally {
    db.$sqlite.close();
  }
}

/** One named database operation, through the local server with ACC_CLI_MODE=server, else in this process. */
async function via<K extends CliDbOpName>(op: K, args: Record<string, unknown> = {}) {
  try {
    return await cliDb(accHome(), op, args);
  } catch (error) {
    if (error instanceof MemoryError) throw new Error(error.message);
    throw error;
  }
}

function one(parsed: ParsedArgs, name: string): string | undefined {
  return flagValues(parsed, name)[0];
}

function short(id: string): string {
  return id.slice(0, 12);
}

function clip(text: string, max = 110): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function line(memory: MemoryRow): string {
  const flags = [memory.pinned ? 'pinned' : '', memory.status !== 'active' ? memory.status : '', memory.conflict ? 'conflict' : '', memory.stale ? 'stale' : '']
    .filter(Boolean)
    .join(',');
  const where = memory.scope === 'global' ? 'global' : (memory.originWorkspace ?? 'repo');
  return `${short(memory.id)}  ${memory.type.padEnd(10)} ${where.padEnd(18)} ${memory.confidence.toFixed(2)}  ${clip(memory.text)}${flags ? `  [${flags}]` : ''}`;
}

function typeOf(value: string | undefined): MemoryType | undefined {
  if (value === undefined) return undefined;
  if (!(MEMORY_TYPES as readonly string[]).includes(value)) throw new Error(`Unknown type ${value}. Use ${MEMORY_TYPES.join(', ')}.`);
  return value as MemoryType;
}

function scopeOf(value: string | undefined): MemoryScope | undefined {
  if (value === undefined) return undefined;
  if (value !== 'global' && value !== 'repo') throw new Error(`Unknown scope ${value}. Use global or repo.`);
  return value;
}

/** Repo id from `--repo`, else the registered repo around `cwd`, else null. `--repo` must name a known repo. */
async function repoOf(parsed: ParsedArgs, cwd: string, required = false): Promise<string | null> {
  const named = one(parsed, 'repo') ?? one(parsed, 'workspace');
  try {
    return (await selectWorkspaces(named ? [named] : [], false, cwd))[0]?.id ?? null;
  } catch (error) {
    if (named || required) throw error;
    return null;
  }
}

function render(rows: MemoryRow[]): string {
  return rows.length ? rows.map(line).join('\n') : 'no memories';
}

async function describeDetail(id: string): Promise<string> {
  const detail = await via('memoryDetail', { id });
  if (!detail) throw new Error(`No memory ${id}.`);
  const { memory } = detail;
  const out = [
    `${memory.id}  v${memory.version}  ${memory.status}${memory.pinned ? '  pinned' : ''}`,
    memory.text,
    `type ${memory.type} · scope ${memory.scope}${memory.originWorkspace ? ` · repo ${memory.originWorkspace}` : ''} · confidence ${memory.confidence.toFixed(2)} · strength ${memory.strength.toFixed(2)} · seen ${memory.count}x · source ${memory.originMethod}`,
  ];
  if (detail.entities.length) out.push(`entities: ${detail.entities.map((entity) => entity.name).join(', ')}`);
  if (detail.sources.length) {
    out.push('sources:');
    for (const source of detail.sources)
      out.push(
        `  ${source.createdAt}  ${source.method}${source.session ? `  ${source.session.targetId} session ${source.sessionId?.slice(0, 12)}${source.turnIndex === null ? '' : ` turn ${source.turnIndex}`}` : source.expired ? '  (session no longer kept)' : ''}`
      );
  }
  out.push(`versions: ${detail.versions.map((version) => `v${version.version} ${version.changedBy}`).join(', ')}`);
  out.push(`recalled ${detail.recallCount} time${detail.recallCount === 1 ? '' : 's'}`);
  if (detail.related.length) out.push('related:', ...detail.related.map((item) => `  ${line(item)}`));
  return out.join('\n');
}

async function importCommand(parsed: ParsedArgs, cwd: string): Promise<string> {
  const yes = parsed.flags.yes === true;
  const fromRepo = parsed.flags['from-repo'] === true;
  const scope = scopeOf(one(parsed, 'scope'));
  const type = typeOf(one(parsed, 'type'));
  let content = '';
  let fileName: string | undefined;
  let format = one(parsed, 'format') as ImportFormat | undefined;
  let repoPath: string | undefined;
  let workspace: string | undefined;
  if (fromRepo) {
    const named = parsed.positional[1] ?? one(parsed, 'repo');
    const found = (await selectWorkspaces(named ? [named] : [], false, cwd))[0];
    if (!found) throw new Error('Pass a repo id, or run this inside a registered repo.');
    workspace = found.id;
    repoPath = found.path;
    format = 'repo';
  } else {
    const file = parsed.positional[1];
    if (!file) return MEMORY_USAGE;
    const full = path.resolve(cwd, file);
    if (!existsSync(full)) throw new Error(`File not found: ${file}`);
    content = readFileSync(full, 'utf8');
    fileName = path.basename(full);
    workspace = (await repoOf(parsed, cwd)) ?? undefined;
  }
  if (format && !['markdown', 'acc-json', 'agentmemory', 'repo'].includes(format))
    throw new Error(`Unknown format ${format}. Use markdown, acc-json or agentmemory.`);
  return withDb((db) => {
    const plan = planImport(db, content, { format, fileName, workspace, scope, type, repoPath });
    const out = [`${plan.format}: ${plan.counts.create} to add, ${plan.counts.merge} already known, ${plan.counts.skip} skipped`];
    for (const item of plan.items.slice(0, 40)) {
      const mark = item.action === 'create' ? '+' : item.action === 'merge' ? '=' : '-';
      out.push(`  ${mark} ${item.type.padEnd(10)} ${clip(item.text, 90)}${item.reason ? `  (${item.reason})` : ''}`);
    }
    if (plan.items.length > 40) out.push(`  … ${plan.items.length - 40} more`);
    for (const warning of plan.warnings) out.push(`note: ${warning}`);
    if (!yes) {
      out.push(plan.counts.create + plan.counts.merge > 0 ? 'Nothing written. Add --yes to import.' : 'Nothing to import.');
      return out.join('\n');
    }
    const result = applyImport(db, plan, { label: fileName });
    out.push(`imported: ${result.created} added, ${result.merged} merged into existing, ${result.skipped} skipped`);
    return out.join('\n');
  });
}

/** Subcommands that change what the session-start block would print: the block is rewritten after them. */
const CHANGES_BLOCK = new Set([
  'add',
  'edit',
  'approve',
  'reject',
  'archive',
  'restore',
  'pin',
  'unpin',
  'forget',
  'merge',
  'restore-version',
  'import',
  'on',
  'off',
  'inject',
  'graph',
  'profile',
  'purge',
  'maintain',
  'extract',
  'review',
  'promote',
  'unassigned',
]);

/** `acc memory …`. Throws on bad input; the caller prints the message. */
export async function memoryCommand(args: string[], cwd: string = process.cwd()): Promise<string> {
  const out = await runMemoryCommand(args, cwd);
  const sub = parseArgs(args, VALUE_FLAGS).positional[0] ?? 'list';
  if (CHANGES_BLOCK.has(sub) && existsSync(path.join(accHome(), 'acc.db'))) {
    try {
      withDb((db) => {
        refreshMemoryInject(db, accHome());
        // New and edited memories get their vector in the background; a search ignores a stale one meanwhile.
        kickMemoryEmbedding(db);
      });
    } catch {
      // The block is refreshed again by the next tick.
    }
  }
  return out;
}

function formatPreview(preview: InjectPreview): string {
  const budget = (label: string, size: number, max: number): string => `${label} ${size}/${max} B`;
  return [
    `# ${preview.workspaceId}${preview.branch ? ` · ${preview.branch}` : ''}  (${budget('total', preview.totalBytes, INJECT_BYTES)}; ${budget('handoff', preview.handoffBytes, 2048)}, ${budget('profile', preview.profileBytes, 512)}, ${budget('memory', preview.memoryBytes, 1536)}, ${preview.ids.length} items)`,
    preview.text || '(nothing to print)',
  ].join('\n');
}

async function runMemoryCommand(args: string[], cwd: string): Promise<string> {
  const parsed = parseArgs(args, VALUE_FLAGS);
  const sub = parsed.positional[0] ?? 'list';
  const json = parsed.flags.json === true;
  const id = parsed.positional[1];
  const run = <T>(fn: (db: AccDatabase) => T): T => {
    try {
      return withDb(fn);
    } catch (error) {
      if (error instanceof MemoryError) throw new Error(error.message);
      throw error;
    }
  };

  if (sub === 'help' || sub === '--help') return MEMORY_USAGE;

  if (sub === 'list') {
    const status = one(parsed, 'status');
    if (status && status !== 'all' && !(MEMORY_STATUSES as readonly string[]).includes(status))
      throw new Error(`Unknown status ${status}. Use ${MEMORY_STATUSES.join(', ')} or all.`);
    const workspace = one(parsed, 'repo') ?? one(parsed, 'workspace');
    const result = await via('memoryList', {
      workspace,
      scope: scopeOf(one(parsed, 'scope')),
      type: typeOf(one(parsed, 'type')),
      status: status === 'all' ? [...MEMORY_STATUSES] : status,
      pinned: parsed.flags.pinned === true,
      limit: Number(one(parsed, 'limit')) || 100,
    });
    return json
      ? JSON.stringify(result, null, 2)
      : `${render(result.rows)}${result.total > result.rows.length ? `\n… ${result.total - result.rows.length} more (use --limit)` : ''}`;
  }

  if (sub === 'search') {
    const query = parsed.positional.slice(1).join(' ').trim();
    if (!query) return MEMORY_USAGE;
    const workspace = parsed.flags.all === true ? undefined : ((await repoOf(parsed, cwd)) ?? undefined);
    // Hybrid: the query is embedded when the model is on disk; otherwise this is the BM25 ranking.
    const db = openDatabase(path.join(accHome(), 'acc.db'));
    try {
      const hits = await searchMemoriesHybrid(
        db,
        {
          query,
          workspace,
          type: typeOf(one(parsed, 'type')),
          status: agentStatuses(db, workspace, parsed.flags['include-pending'] === true),
          limit: Number(one(parsed, 'limit')) || 8,
        },
        { accHome: accHome() }
      );
      if (json) return JSON.stringify(hits, null, 2);
      return hits.length ? hits.map((hit) => `${hit.score.toFixed(2)}  ${line(hit.memory)}`).join('\n') : 'no matches';
    } catch (error) {
      if (error instanceof MemoryError) throw new Error(error.message);
      throw error;
    } finally {
      db.$sqlite.close();
    }
  }

  if (sub === 'show') {
    if (!id) return MEMORY_USAGE;
    return json ? JSON.stringify(await via('memoryDetail', { id }), null, 2) : describeDetail(id);
  }

  if (sub === 'add') {
    const text = parsed.positional.slice(1).join(' ').trim();
    if (!text) return MEMORY_USAGE;
    const repo = await repoOf(parsed, cwd);
    const scope = scopeOf(one(parsed, 'scope')) ?? (repo ? 'repo' : 'global');
    if (scope === 'repo' && !repo) throw new Error('Scope repo needs a repo. Pass --repo <id> or run this inside a registered repo.');
    return run((db) => {
      const result = addMemoryChecked(db, {
        text,
        type: typeOf(one(parsed, 'type')) ?? 'fact',
        scope,
        workspace: repo,
        method: 'user',
        status: parsed.flags.pending === true ? 'pending' : 'active',
      });
      const note = result.contradictions
        ? ' (it contradicts an active memory, so it waits for review)'
        : result.review
          ? ' (a similar memory exists; see the review queue)'
          : '';
      return `${result.action === 'created' ? 'added' : 'already known, merged into'} ${short(result.memory.id)}: ${clip(result.memory.text)}${note}`;
    });
  }

  if (sub === 'edit') {
    if (!id) return MEMORY_USAGE;
    const text = one(parsed, 'text');
    const repo = one(parsed, 'repo');
    return run((db) => {
      const memory = editMemory(db, id, { text, type: typeOf(one(parsed, 'type')), scope: scopeOf(one(parsed, 'scope')), workspace: repo });
      return `${short(memory.id)} is now version ${memory.version}: ${clip(memory.text)}`;
    });
  }

  const simple: Record<string, (db: AccDatabase, target: string) => MemoryRow> = {
    approve: (db, target) => approveMemory(db, target),
    reject: (db, target) => rejectMemory(db, target),
    archive: (db, target) => archiveMemory(db, target),
    restore: (db, target) => restoreMemory(db, target),
    pin: (db, target) => pinMemory(db, target, true),
    unpin: (db, target) => pinMemory(db, target, false),
  };
  if (simple[sub]) {
    if (!id) return MEMORY_USAGE;
    return run((db) => {
      const memory = simple[sub]!(db, id);
      return `${short(memory.id)} ${memory.status}${memory.pinned ? ', pinned' : ''}: ${clip(memory.text, 80)}`;
    });
  }

  if (sub === 'forget') {
    if (!id) return MEMORY_USAGE;
    return run((db) => {
      if (parsed.flags.now === true) {
        deleteMemory(db, id);
        return `deleted ${id} for good`;
      }
      const memory = forgetMemory(db, id);
      return `forgot ${short(memory.id)}. It is purged in 30 days; \`acc memory restore ${short(memory.id)}\` brings it back.`;
    });
  }

  if (sub === 'merge') {
    const fold = parsed.positional[2];
    if (!id || !fold) return MEMORY_USAGE;
    return run((db) => `merged ${short(fold)} into ${short(mergeMemories(db, id, fold, { text: one(parsed, 'text') }).id)}`);
  }

  if (sub === 'versions') {
    if (!id) return MEMORY_USAGE;
    return run((db) => {
      const memory = getMemoryDetail(db, id);
      if (!memory) throw new Error(`No memory ${id}.`);
      return listVersions(db, memory.memory.id)
        .map((version) => `v${version.version}  ${version.createdAt}  ${version.changedBy}${version.reason ? ` (${version.reason})` : ''}\n    ${version.text}`)
        .join('\n');
    });
  }

  if (sub === 'restore-version') {
    const version = Number(parsed.positional[2]);
    if (!id || !Number.isInteger(version)) return MEMORY_USAGE;
    return run((db) => {
      const memory = restoreVersion(db, id, version);
      return `${short(memory.id)} is now version ${memory.version} (text of version ${version})`;
    });
  }

  if (sub === 'import') return importCommand(parsed, cwd);

  if (sub === 'export') {
    const workspace = one(parsed, 'repo') ?? one(parsed, 'workspace');
    const format = one(parsed, 'format') ?? 'json';
    if (format !== 'json' && format !== 'md' && format !== 'markdown') throw new Error('Use --format json or --format md.');
    const body = run((db) => {
      const filter = { workspace, includeInactive: parsed.flags.all === true };
      return format === 'json' ? `${JSON.stringify(exportJson(db, filter), null, 2)}\n` : exportMarkdown(db, filter);
    });
    const output = one(parsed, 'output');
    if (!output) return body.trimEnd();
    writeFileSync(path.resolve(cwd, output), body, { mode: 0o600 });
    return `exported to ${output}`;
  }

  if (sub === 'inject' && parsed.positional[1] === 'show') {
    const branch = one(parsed, 'branch');
    return run((db) => {
      const ids =
        parsed.flags.all === true
          ? listMemorySettings(db)
              .filter((row) => row.inject)
              .map((row) => row.workspaceId)
          : [one(parsed, 'repo') ?? one(parsed, 'workspace')].filter((value): value is string => Boolean(value));
      return ids.length ? ids.map((workspace) => formatPreview(previewInject(db, workspace, { branch }))).join('\n\n') : 'Pass --repo <id> or --all.';
    });
  }

  if (sub === 'on' || sub === 'off' || sub === 'inject') {
    const value = sub === 'inject' ? parsed.positional[1] : sub;
    if (value !== 'on' && value !== 'off') return MEMORY_USAGE;
    const key = sub === 'inject' ? 'inject' : 'enabled';
    const target = parsed.flags.all === true ? '*' : await repoOf(parsed, cwd, true);
    if (!target) throw new Error('Pass --repo <id>, or run this inside a registered repo.');
    run((db) => setMemorySetting(db, target, key, value));
    return `memory ${key === 'inject' ? 'inject ' : ''}${value} for ${target === '*' ? 'every repo' : target}`;
  }

  if (sub === 'confirmed-only') {
    const value = parsed.positional[1];
    if (value !== 'on' && value !== 'off') return MEMORY_USAGE;
    const target = parsed.flags.all === true ? '*' : await repoOf(parsed, cwd, true);
    if (!target) throw new Error('Pass --repo <id>, or run this inside a registered repo.');
    run((db) => {
      setMemorySetting(db, target, 'confirmed_only', value);
      refreshMemoryInject(db, accHome());
    });
    return `confirmed-only ${value} for ${target === '*' ? 'every repo' : target}`;
  }

  if (sub === 'llm') {
    const value = parsed.positional[1];
    if (value !== 'kiro' && value !== 'cursor' && value !== 'off' && value !== 'auto') return MEMORY_USAGE;
    const target = parsed.flags.all === true ? '*' : await repoOf(parsed, cwd, true);
    if (!target) throw new Error('Pass --repo <id>, or run this inside a registered repo.');
    run((db) => setMemorySetting(db, target, 'llm_provider', value === 'auto' ? null : value));
    return `memory extraction by ${value === 'off' ? 'LLM is off' : value === 'auto' ? 'the tool of each session' : value} for ${target === '*' ? 'every repo' : target}`;
  }

  if (sub === 'auto-review') {
    const value = parsed.positional[1];
    const target = parsed.flags.all === true ? '*' : await repoOf(parsed, cwd, true);
    if (!target) throw new Error('Pass --repo <id>, --all, or run this inside a registered repo.');
    const limit = one(parsed, 'limit');
    if (limit !== undefined && (!/^\d+$/.test(limit) || Number(limit) > 1000)) throw new Error('--limit must be a whole number from 0 to 1000.');
    if (value === 'inherit' || value === 'auto') {
      run((db) => setMemorySetting(db, target, 'auto_review', null));
    } else if (value === 'off' || value === 'tag' || value === 'apply') {
      run((db) => setMemorySetting(db, target, 'auto_review', value));
    } else if (limit === undefined) {
      return MEMORY_USAGE;
    }
    if (limit !== undefined) run((db) => setMemorySetting(db, target, 'review_daily_limit', Number(limit)));
    const where = target === '*' ? 'every repo' : target;
    return [
      value && value !== 'inherit' && value !== 'auto'
        ? `automatic review ${value} for ${where}`
        : value
          ? `automatic review follows the global setting for ${where}`
          : '',
      limit !== undefined ? `review limit ${limit} calls per tool per day for ${where}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (sub === 'graph') {
    const action = parsed.positional[1] ?? 'show';
    const repo = one(parsed, 'repo') ?? one(parsed, 'workspace');
    if (action === 'scan') {
      const result = run((db) => scanAndStoreGraph(db, { workspaces: repo ? [repo] : undefined }));
      const skipped = result.skipped.map((item) => `\n  skipped ${item.workspace}: ${item.reason}`).join('');
      return `scanned ${result.workspaces.length} repos: ${result.entities} entities, ${result.edges} edges, ${result.links} new memory links, ${result.profiles} profiles${skipped}`;
    }
    if (action === 'show') {
      const view = run((db) => readGraph(db, repo));
      if (json) return JSON.stringify(view, null, 2);
      const byKind = new Map<string, number>();
      for (const entity of view.entities) byKind.set(`${entity.workspace}/${entity.kind}`, (byKind.get(`${entity.workspace}/${entity.kind}`) ?? 0) + 1);
      return (
        [...byKind]
          .map(([key, count]) => `${key}: ${count}`)
          .concat(`${view.edges.length} edges`)
          .join('\n') || 'no graph yet. Run `acc memory graph scan`.'
      );
    }
    return MEMORY_USAGE;
  }

  if (sub === 'profile') {
    const action = parsed.positional[1] ?? 'show';
    const repo = await repoOf(parsed, cwd, true);
    if (!repo) throw new Error('Pass --repo <id>, or run this inside a registered repo.');
    if (action === 'show') return run((db) => profileText(getProjectProfile(db, repo))) || 'no profile yet. Run `acc memory graph scan`.';
    if (action === 'clear') {
      run((db) => setManualProfile(db, repo, null));
      return `hand-written profile of ${repo} removed`;
    }
    if (action === 'set') {
      const text = parsed.positional.slice(2).join(' ').trim();
      if (!text) return MEMORY_USAGE;
      run((db) => setManualProfile(db, repo, text));
      return `profile of ${repo} set by hand (kept across scans)`;
    }
    return MEMORY_USAGE;
  }

  if (sub === 'status') {
    const { counts, settings, openConflicts } = await via('memoryStatus');
    const rows = settings.map(
      (row) =>
        `${row.workspaceId}: memory ${row.enabled ? 'on' : 'off'}, inject ${row.inject ? 'on' : 'off'}, confirmed-only ${row.confirmedOnly ? 'on' : 'off'}, llm ${row.llmProvider ?? 'auto'}, auto-review ${row.autoReview} (${row.reviewDailyLimit}/day)`
    );
    return [
      `${counts.active} active, ${counts.pending} pending, ${counts.archived} archived, ${counts.forgotten} forgotten, ${counts.review} to review, ${openConflicts} pairs to compare`,
      ...rows,
    ].join('\n');
  }

  if (sub === 'promote') {
    if (!id) {
      const workspace = await repoOf(parsed, cwd);
      return run((db) => {
        const found = listPromotionSuggestions(db, { workspace: workspace ?? undefined });
        if (json) return JSON.stringify(found, null, 2);
        if (!found.length) return 'nothing to promote: no convention, decision or lesson was seen in 3 sessions yet';
        return found.map((item) => `${line(item.memory)}\n    seen in ${item.sessions} sessions · suggest: ${item.suggested}`).join('\n');
      });
    }
    if (parsed.flags.dismiss === true) {
      run((db) => dismissPromotion(db, id));
      return `${short(id)} will not be suggested again`;
    }
    const kind = parsed.flags.skill === true ? 'skill' : parsed.flags.rule === true ? 'rule' : null;
    if (!kind) throw new Error('Choose --rule or --skill (or --dismiss).');
    const result = run((db) => promoteMemory(db, id, kind, { start: cwd, id: one(parsed, 'id') }));
    return `wrote ${result.path} (switched off, review it, then turn it on). The memory stays active and is linked to it until the draft is turned on.`;
  }

  if (sub === 'unassigned') {
    if (id === 'register') {
      const folder = parsed.positional[2];
      if (!folder) return MEMORY_USAGE;
      const result = run((db) => registerUnassignedFolder(db, path.resolve(cwd, folder), { accHome: accHome() }));
      return `${result.created ? 'registered' : 'already registered'} ${result.workspace} (${result.path}): ${result.assigned} sessions assigned; the rules read ${result.extracted?.sessions ?? 0} of them now (${result.extracted?.created ?? 0} new memories), the LLM pass is queued for \`acc memory extract\` and the daily limits.`;
    }
    return run((db) => {
      const folders = listUnassignedFolders(db);
      if (json) return JSON.stringify(folders, null, 2);
      if (!folders.length) return 'no unassigned sessions';
      return folders
        .map(
          (item) =>
            `${String(item.sessions).padStart(4)}  ${item.folder ?? '(no folder)'}${item.exists ? (item.root && item.root !== item.folder ? `  [repo root ${item.root}]` : '') : '  [folder not on this machine]'}`
        )
        .join('\n');
    });
  }

  if (sub === 'doctor') {
    return run((db) => {
      const report = memoryDoctor(db, { accHome: accHome() });
      if (json) return JSON.stringify(report, null, 2);
      const c = report.counts;
      const q = report.queue;
      const lines = [
        `memories: ${c.active} active, ${c.pending} unconfirmed, ${c.archived} archived, ${c.superseded} superseded, ${c.forgotten} forgotten`,
        `repos: ${report.repos.memoryOn}/${report.repos.total} with memory on, ${report.repos.injectOn} with inject on`,
        `queue: ${q.due} sessions due for extraction (${q.dueLlm} with an LLM pass), ${q.review} to review, ${q.pairs} pairs to compare, ${q.promotions} to promote, ${q.proposedDeletes} deletes proposed`,
        `unassigned: ${q.unassignedSessions} sessions in ${q.unassignedFolders} folders (acc memory unassigned)`,
        `LLM today: ${report.llm.map((item) => `${item.provider} ${item.used}/${item.limit}`).join(', ')}`,
        `graph: ${report.graph.entities} entities, ${report.graph.edges} edges, ${report.graph.profiles} profiles, ${report.graph.links} memory links`,
        ...(report.vectors
          ? [
              `vectors: ${report.vectors.active ? 'on' : 'off'}${report.vectors.reason ? ` (${report.vectors.reason})` : ''}; ${report.vectors.vectors} stored, ${report.vectors.pending} waiting, model ${report.vectors.modelPresent ? 'present' : 'missing'}`,
            ]
          : []),
        `runs: ${report.runs.total} logged, last ok ${report.runs.lastOkAt ?? 'never'}, ${report.runs.errors24h} errors in 24 h`,
      ];
      for (const item of report.runs.last)
        lines.push(
          `  ${item.createdAt.slice(0, 19)}  ${item.method.padEnd(5)} ${item.status.padEnd(7)} ${item.workspaceId ?? '-'}${item.items === null ? '' : `  ${item.items} items`}${item.error ? `  ${clip(item.error, 60)}` : ''}`
        );
      return lines.join('\n');
    });
  }

  if (sub === 'pairs') {
    if (id !== 'prune') return MEMORY_USAGE;
    const kind = parsed.flags.kind === undefined ? undefined : (flagValues(parsed, 'kind')[0] ?? '');
    if (kind !== undefined && !['review', 'replace', 'contradiction'].includes(kind)) throw new Error('--kind must be review, replace or contradiction');
    const dryRun = parsed.flags['dry-run'] === true;
    const result = run((db) => pruneStaleConflicts(db, { dryRun, ...(kind ? { kinds: [kind as 'review' | 'replace' | 'contradiction'] } : {}) }));
    if (json) return JSON.stringify(result, null, 2);
    const parts = Object.entries(result.closed)
      .filter(([, n]) => n > 0)
      .map(([name, n]) => `${n} ${name}`);
    const what = parts.length > 0 ? ` (${parts.join(', ')})` : '';
    return dryRun
      ? `would close ${result.total} stale pairs${what}; ${result.kept} pairs with both memories live stay open. Nothing was changed.`
      : `closed ${result.total} stale pairs${what}; ${result.unflagged} memories lost their conflict flag; ${result.kept} pairs with both memories live stay open`;
  }

  if (sub === 'purge') {
    const result = run((db) => purgeForgotten(db));
    return `purged ${result.memories} forgotten memories and ${result.recalls} old recall rows`;
  }

  if (sub === 'extract' || sub === 'runs' || sub === 'maintain') return extractCommand(parsed, sub);
  if (sub === 'sources') {
    if (parsed.positional[1] !== 'backfill') return MEMORY_USAGE;
    const dryRun = parsed.flags['dry-run'] === true;
    const result = run((db) => backfillMemorySources(db, { dryRun }));
    return [
      `${dryRun ? 'dry run: ' : ''}${result.candidates} agent sources without a session, ${result.matched} matched, ${result.skipped} skipped, ${result.updated} updated`,
      ...result.plan.map((item) => `  source ${item.sourceId}  memory ${short(item.memoryId)}  → session ${item.sessionId}`),
    ].join('\n');
  }
  if (sub === 'review') return reviewCommand(parsed);
  if (sub === 'embed' || sub === 'vectors') return vectorsCommand(parsed, sub);

  return MEMORY_USAGE;
}
