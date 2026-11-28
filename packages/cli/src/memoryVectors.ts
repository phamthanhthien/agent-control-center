import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  countPendingEmbeddings,
  embedPending,
  embedRunning,
  localEmbedder,
  modelPresent,
  openDatabase,
  refreshMemoryInject,
  rescanFresh,
  resetEmbedderCache,
  setMemorySetting,
  setVectorMeta,
  vecReady,
  vectorStatus,
  vectorsEnabled,
  withEmbedLock,
  type AccDatabase,
  type VectorStatus,
} from '@acc/db';
import { flagValues, type ParsedArgs } from './args.js';
import { accHome } from './engine.js';

/*
 * Vectors for hybrid search (docs/spec-memory.md §14 Q12). Embedding runs in a detached `acc memory embed --auto` that the tick,
 * extraction and the memory commands start; a hook never embeds. The model downloads the first time, with the system
 * certificate store switched on for networks that inspect TLS.
 */

function entry(): string {
  return fileURLToPath(new URL('../bin/acc.js', import.meta.url));
}

function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

/** Start `acc memory embed --auto` when memories wait for a vector and none is running. Never throws, never waits. */
export function kickMemoryEmbedding(db: AccDatabase): boolean {
  try {
    if (process.env.VITEST || process.env.ACC_NO_MEMORY_EMBED) return false;
    if (!vectorsEnabled(db) || !vecReady(db)) return false;
    const home = accHome();
    if (embedRunning(home)) return false;
    if (countPendingEmbeddings(db) === 0) return false;
    const child = spawn(process.execPath, [entry(), 'memory', 'embed', '--auto'], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ACC_HOME: home, NODE_USE_SYSTEM_CA: '1' },
      windowsHide: true,
    });
    child.on('error', () => undefined);
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function formatStatus(status: VectorStatus): string {
  const mb = (bytes: number): string => `${(bytes / 1e6).toFixed(0)} MB`;
  return [
    `vector search: ${status.active ? 'active' : 'off'}${status.reason ? ` (${status.reason})` : ''}`,
    `switch: ${status.enabled ? 'on' : 'off'}; sqlite-vec: ${status.extension ? status.extensionVersion : `not loaded${status.extensionError ? ` (${status.extensionError})` : ''}`}`,
    `model: ${status.model} ${status.modelPresent ? `on disk (${mb(status.modelBytes)})` : 'not on disk'}`,
    `vectors: ${status.vectors} stored, ${status.pending} waiting${status.lastRunAt ? `; last run ${status.lastRunAt.slice(0, 19).replace('T', ' ')}` : ''}${status.lastError ? `; last error: ${status.lastError}` : ''}`,
  ].join('\n');
}

/** `acc memory embed [--auto] [--limit n] [--json]` and `acc memory vectors on|off|status`. */
export async function vectorsCommand(parsed: ParsedArgs, sub: 'embed' | 'vectors'): Promise<string> {
  const json = parsed.flags.json === true;
  const auto = parsed.flags.auto === true;
  const home = accHome();
  if (!existsSync(dbFile())) throw new Error('No ACC database yet. Run `acc init`.');

  if (sub === 'vectors') {
    const action = parsed.positional[1] ?? 'status';
    const db = openDatabase(dbFile());
    try {
      if (action === 'on' || action === 'off') {
        setMemorySetting(db, '*', 'vectors', action);
        return `vector search ${action}`;
      }
      if (action !== 'status') return 'Usage: acc memory vectors on|off|status  |  acc memory embed [--limit n]';
      const status = vectorStatus(db, home);
      return json ? JSON.stringify(status, null, 2) : formatStatus(status);
    } finally {
      db.$sqlite.close();
    }
  }

  // The first download needs the system certificate store on networks with TLS inspection. The variable is read when Node
  // starts, so a process that finds the model missing runs itself again with it set (after the cheap checks below).
  const respawn = (): string | null => {
    if (modelPresent(home) || process.env.NODE_USE_SYSTEM_CA === '1') return null;
    const flags = [...(auto ? ['--auto'] : []), ...(json ? ['--json'] : []), ...flagValues(parsed, 'limit').flatMap((value) => ['--limit', value])];
    const again = spawnSync(process.execPath, [entry(), 'memory', 'embed', ...flags], {
      env: { ...process.env, NODE_USE_SYSTEM_CA: '1' },
      encoding: 'utf8',
      windowsHide: true,
    });
    return `${again.stdout ?? ''}${again.stderr ?? ''}`.trim();
  };

  const db = openDatabase(dbFile());
  try {
    if (!vectorsEnabled(db)) return auto ? '' : 'vector search is off (acc memory vectors on)';
    if (!vecReady(db)) return auto ? '' : `sqlite-vec is not available: ${vectorStatus(db, home).extensionError ?? 'unknown error'}`;
    const again = respawn();
    if (again !== null) return again;
    const limit = Number(flagValues(parsed, 'limit')[0]) || 2000;
    const outcome = await withEmbedLock(home, async () => {
      try {
        resetEmbedderCache();
        const embedder = await localEmbedder({ accHome: home, download: true });
        const result = await embedPending(db, embedder, { limit });
        const rescan = rescanFresh(db, result.fresh);
        setVectorMeta(db, 'last_run_at', new Date().toISOString());
        setVectorMeta(db, 'last_error', null);
        if (result.embedded > 0) refreshMemoryInject(db, home);
        return { ...result, rescan };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setVectorMeta(db, 'last_run_at', new Date().toISOString());
        setVectorMeta(db, 'last_error', message.slice(0, 300));
        throw error;
      }
    });
    if (!outcome) return auto ? '' : 'another embedding job is already running';
    if (auto) return '';
    if (json) return JSON.stringify(outcome, null, 2);
    return `embedded ${outcome.embedded} memories in ${outcome.ms} ms; ${outcome.rescan.scanned} new ones compared with their neighbours (${outcome.rescan.review} pairs for review)`;
  } catch (error) {
    if (auto) return '';
    throw error;
  } finally {
    db.$sqlite.close();
  }
}
