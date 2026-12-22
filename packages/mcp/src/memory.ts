import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  MEMORY_TYPES,
  MemoryError,
  addMemoryChecked,
  agentStatuses,
  closeDatabase,
  forgetMemory,
  getMemory,
  latestActiveSession,
  listSources,
  memorySettings,
  openDatabase,
  proposeDeletion,
  readProjectOnly,
  recordRecalls,
  refreshMemoryInject,
  resolveMemoryId,
  searchMemoriesHybrid,
  type MemoryType,
} from '@acc/db';
import { accHomeDir, freshen, toolOf, type HandoffToolOptions, type Scope } from './tools.js';

/*
 * MCP tools of the memory layer. They answer from ~/.acc/acc.db and never throw: a missing
 * database or a switched-off repo is an empty answer, not an error the agent has to handle.
 */

function accDbFile(): string {
  return path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
}

function parseType(value: unknown): MemoryType | undefined {
  return typeof value === 'string' && (MEMORY_TYPES as readonly string[]).includes(value) ? (value as MemoryType) : undefined;
}

/** Reason memory is unavailable for this request, or null when it is available. */
function unavailable(scope: Scope): string | null {
  if (scope.off) return 'ACC is off for this repo.';
  if (!existsSync(accDbFile())) return 'ACC database not found. Run acc init.';
  return null;
}

export interface MemorySearchArgs {
  query?: string;
  repo?: string;
  type?: string;
  limit?: number;
  /** Also return memories nobody confirmed yet (labelled). Default: confirmed only, unless the repo turned that off. */
  includePending?: boolean;
}

/** `memory_search`: what ACC remembers about a topic, for the repo the agent works in plus everything global. */
export async function memorySearchTool(scope: Scope, args: MemorySearchArgs, client?: string, options: HandoffToolOptions = {}) {
  const reason = unavailable(scope);
  if (reason) return { memories: [], reason };
  const query = String(args.query ?? '').trim();
  if (!query) return { memories: [], reason: 'Pass a query.' };
  const db = openDatabase(accDbFile());
  try {
    const workspace = args.repo || scope.workspaceId;
    if (workspace && !memorySettings(db, workspace).enabled) return { memories: [], reason: 'Memory is off for this repo.' };
    // Hybrid: BM25 plus vector similarity when the model is on disk and the vectors exist; plain BM25 otherwise.
    const hits = await searchMemoriesHybrid(
      db,
      {
        query,
        workspace,
        type: parseType(args.type),
        status: agentStatuses(db, workspace, args.includePending === true),
        limit: Math.min(Math.max(Number(args.limit) || 5, 1), 20),
      },
      { accHome: path.dirname(accDbFile()) }
    );
    // The server does not know which session it serves: the log names the latest running session of this client's tool in the repo.
    let sessionId: string | null = null;
    if (workspace) {
      await (options.freshen ?? freshen)(db);
      sessionId = latestActiveSession(db, workspace, toolOf(client).tool)?.sessionId ?? null;
    }
    recordRecalls(
      db,
      hits.map((hit) => ({ memoryId: hit.memory.id, sessionId, path: 'mcp-search' as const, rank: hit.rank, score: hit.score }))
    );
    return {
      memories: hits.map((hit) => ({
        id: hit.memory.id,
        type: hit.memory.type,
        scope: hit.memory.scope,
        ...(hit.memory.originWorkspace ? { repo: hit.memory.originWorkspace } : {}),
        text: hit.memory.text,
        status: hit.memory.status,
        confidence: hit.memory.confidence,
        ...(hit.unconfirmed ? { unconfirmed: true, label: 'chưa xác nhận' } : {}),
        ...(hit.memory.pinned ? { pinned: true } : {}),
        score: hit.score,
        seenIn: hit.memory.count,
        source: hit.memory.originMethod,
        sources: listSources(db, hit.memory.id)
          .slice(0, 3)
          .map((source) => ({ method: source.method, ...(source.session ? { tool: source.session.targetId } : {}), at: source.createdAt })),
      })),
    };
  } finally {
    closeDatabase(db);
  }
}

export interface MemorySaveArgs {
  text?: string;
  type?: string;
  scope?: string;
  entities?: string[];
}

/**
 * `memory_save`: the agent records a decision, a fix or a convention. It is stored active with source `agent`. A repeat of
 * something already known is folded into it. `created` collects the ids this connection made, so `memory_forget` knows
 * which ones the agent may remove itself.
 */
export async function memorySaveTool(scope: Scope, args: MemorySaveArgs, created: Set<string>, client?: string, options: HandoffToolOptions = {}) {
  const reason = unavailable(scope);
  if (reason) return { saved: false, reason };
  const db = openDatabase(accDbFile());
  try {
    const workspace = scope.workspaceId;
    if (workspace && !memorySettings(db, workspace).enabled) return { saved: false, reason: 'Memory is off for this repo.' };
    const wanted = args.scope === 'global' || args.scope === 'repo' ? args.scope : undefined;
    // Project-only mode: what an agent learns here stays here, whatever scope it asked for.
    const memoryScope =
      workspace && readProjectOnly(db, workspace).on ? 'repo' : wanted === 'repo' && !workspace ? 'global' : (wanted ?? (workspace ? 'repo' : 'global'));
    // The server does not know which session it serves: the source is the latest running session of this client's tool in the repo.
    if (workspace) await (options.freshen ?? freshen)(db);
    const session = workspace ? latestActiveSession(db, workspace, toolOf(client).tool) : null;
    const result = addMemoryChecked(db, {
      text: String(args.text ?? ''),
      type: parseType(args.type) ?? 'fact',
      scope: memoryScope,
      workspace: workspace ?? null,
      method: 'agent',
      source: session ? { sessionId: session.sessionId, turnIndex: session.turn, eventId: session.eventId, method: 'agent' } : undefined,
      entities: Array.isArray(args.entities) ? args.entities.filter((item): item is string => typeof item === 'string').slice(0, 10) : undefined,
    });
    created.add(result.memory.id);
    refreshMemoryInject(db, accHomeDir());
    return {
      saved: true,
      id: result.memory.id,
      action: result.action,
      type: result.memory.type,
      scope: result.memory.scope,
      status: result.memory.status,
      ...(result.memory.conflict ? { conflict: true, note: 'This contradicts an active memory, so it waits for a person to confirm it.' } : {}),
    };
  } catch (error) {
    if (error instanceof MemoryError) return { saved: false, reason: error.message };
    throw error;
  } finally {
    closeDatabase(db);
  }
}

/**
 * `memory_forget`: a memory this connection saved is forgotten at once (soft, purged after 30 days). Any other memory is
 * only marked as proposed for deletion; a person decides in the dashboard.
 */
export function memoryForgetTool(scope: Scope, args: { id?: string }, created: Set<string>) {
  const reason = unavailable(scope);
  if (reason) return { forgotten: false, reason };
  const id = String(args.id ?? '').trim();
  if (!id) return { forgotten: false, reason: 'Pass the memory id.' };
  const db = openDatabase(accDbFile());
  try {
    // The block printed at session start names a memory by its first 12 characters; a full id works too.
    let memory = getMemory(db, id);
    if (!memory) {
      try {
        memory = getMemory(db, resolveMemoryId(db, id.replace(/^mem:/, '')));
      } catch {
        memory = null;
      }
    }
    if (!memory) return { forgotten: false, reason: `No memory ${id}.` };
    if (created.has(memory.id)) {
      forgetMemory(db, memory.id, { by: 'agent' });
      refreshMemoryInject(db, accHomeDir());
      return { forgotten: true, id: memory.id };
    }
    proposeDeletion(db, memory.id);
    return { forgotten: false, proposed: true, id: memory.id, reason: 'You did not save this memory in this session, so it is marked for a person to review.' };
  } catch (error) {
    if (error instanceof MemoryError) return { forgotten: false, reason: error.message };
    throw error;
  } finally {
    closeDatabase(db);
  }
}
