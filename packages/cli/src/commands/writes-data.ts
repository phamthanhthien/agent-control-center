import { workspaceGateway } from './gateway.js';
import path from 'node:path';
import { sharedAcpManager } from '@acc/acp';
import { THRESHOLD_KEYS } from '@acc/core';
import {
  MemoryError,
  ReviewError,
  applyImport,
  applyMemoryBulk,
  archiveSessions,
  closeDatabase,
  deleteSessions,
  descendantsOf,
  llmUsage,
  openDatabase,
  planImport,
  refreshMemoryInject,
  registerUnassignedFolder,
  resetBudgetThresholds,
  reviewBatch,
  reviewCandidates,
  runMemoryItemOp,
  runMemoryMaintenanceOp,
  setBudgetThreshold,
  setHandoffSetting,
  setHandoffSummarizeTool,
  setMemorySetting,
  setWorkspaceDisabled,
  unarchiveSessions,
  type AccDatabase,
} from '@acc/db';
import type { WriteServices } from '@acc/server';
import { promoteMemory } from '../memory/memoryPromote.js';
import { applyProjectOnly, keepOptions, previewProjectOnly, readWorkspaceProjectOnly } from '../project-only/service.js';
import { ingestNow } from '../sessions/sessions.js';
import { addWorkspace, readAddOptions, readRegistered } from '../workspace-add/add.js';
import { listFolder } from '../workspace-add/browse.js';
import { resolveAccRoot, restoreRepo, syncRepo } from './engine.js';
import { assertManagedRoot } from './guard.js';
import { applyWorkspaceTools, workspaceToolRows } from './toolsCommand.js';
import { deleteWorkspace, readWorkspace } from './workspace.js';
import { applyMerge, listMergeTargets, mergeBackupFolder, readMergePlan } from './workspace-merge.js';

/** Import plan rows the preview sends back; the whole plan stays on the server. */
const IMPORT_SHOWN = 100;

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * The mutations behind the server's write routes (apps/dashboard sends them), plus the few reads their dialogs need.
 * Each call opens its own connection to `<home>/acc.db` and closes it, like the CLI commands they share code with.
 */
export function createWriteServices(home: string): WriteServices {
  const file = path.join(home, 'acc.db');
  function withDb<T>(fn: (db: AccDatabase) => T): T {
    const db = openDatabase(file);
    try {
      return fn(db);
    } finally {
      closeDatabase(db);
    }
  }
  // The block a session start prints follows every memory change. A failure here is fixed by the next tick.
  function refreshInject(): void {
    try {
      withDb((db) => refreshMemoryInject(db, home));
    } catch {
      // Non-fatal.
    }
  }
  function memoryFailure(error: unknown, fallback: string): { ok: false; message: string } {
    if (error instanceof MemoryError || error instanceof ReviewError) return { ok: false, message: error.message };
    return { ok: false, message: message(error, fallback) };
  }
  function repoPathOf(db: AccDatabase, workspace: string): string {
    const row = db.$sqlite.prepare('SELECT path FROM workspaces WHERE id = ?').get(workspace) as { path: string } | undefined;
    if (!row) throw new Error(`Unknown repo ${workspace}`);
    return row.path;
  }

  return {
    saveBudgetLimits: async (limits) => withDb((db) => THRESHOLD_KEYS.forEach((key) => setBudgetThreshold(db, key, limits[key]))),
    resetBudgetLimits: async () => withDb((db) => resetBudgetThresholds(db)),
    setMemorySwitch: async (workspace, key, on) => {
      withDb((db) => setMemorySetting(db, workspace, key, on ? 'on' : 'off'));
      refreshInject();
    },
    setMemorySetting: async (workspace, key, value) => withDb((db) => setMemorySetting(db, workspace, key, value)),
    memoryBulk: async (op, ids) => {
      try {
        const count = withDb((db) => applyMemoryBulk(db, op, ids));
        refreshInject();
        return { ok: true, count };
      } catch (error) {
        if (error instanceof MemoryError) return { ok: false, message: error.message };
        throw error;
      }
    },
    memoryItem: async (change) => {
      const done = withDb((db) => runMemoryItemOp(db, change));
      if (done.ok) refreshInject();
      return done;
    },
    memoryMaintenance: async (change) => {
      const done = withDb((db) => runMemoryMaintenanceOp(db, change));
      if (done.ok) refreshInject();
      return done;
    },
    memoryImport: async (input) => {
      try {
        const outcome = withDb((db) => {
          const plan = planImport(db, input.content, {
            fileName: input.fileName,
            format: input.format,
            scope: input.scope,
            type: input.type,
            workspace: input.workspace,
            repoPath: input.format === 'repo' && input.workspace ? repoPathOf(db, input.workspace) : undefined,
          });
          if (input.mode === 'commit') return { mode: 'commit' as const, result: applyImport(db, plan, { label: input.fileName }) };
          return {
            mode: 'preview' as const,
            preview: {
              format: plan.format,
              counts: plan.counts,
              warnings: plan.warnings,
              items: plan.items.slice(0, IMPORT_SHOWN).map((item) => ({
                text: item.text,
                type: item.type,
                scope: item.scope,
                workspace: item.workspace,
                from: item.from,
                truncated: item.truncated,
                action: item.action,
                reason: item.reason,
                existingId: item.existingId,
                existingText: item.existingText,
              })),
              shown: Math.min(IMPORT_SHOWN, plan.items.length),
            },
          };
        });
        if (outcome.mode === 'commit') refreshInject();
        return { ok: true, ...outcome };
      } catch (error) {
        return memoryFailure(error, 'Could not read the file');
      }
    },
    memoryPromote: async (id, kind) => {
      try {
        const result = withDb((db) => promoteMemory(db, id, kind, { root: resolveAccRoot(process.cwd()) }));
        refreshInject();
        return { ok: true, path: result.path };
      } catch (error) {
        return memoryFailure(error, 'Could not write the draft');
      }
    },
    memoryRegisterFolder: async (folder) => {
      try {
        const result = withDb((db) => registerUnassignedFolder(db, folder, { accHome: home }));
        refreshInject();
        return {
          ok: true,
          created: result.created,
          workspace: result.workspace,
          assigned: result.assigned,
          extracted: { sessions: result.extracted?.sessions ?? 0, created: result.extracted?.created ?? 0 },
        };
      } catch (error) {
        return memoryFailure(error, 'Could not register the folder');
      }
    },
    memoryReviewStep: async (input) => {
      try {
        const startedAt = input.startedAt ?? new Date().toISOString();
        return withDb((db) => {
          const total = reviewCandidates(db, { workspace: input.workspace, again: input.again, startedAt }).length;
          const step = reviewBatch(db, { accHome: home, workspace: input.workspace, again: input.again, startedAt });
          return { ok: true as const, total, step: step as unknown as Record<string, unknown>, usage: llmUsage(db) };
        });
      } catch (error) {
        return memoryFailure(error, 'Review failed');
      }
    },
    saveSetting: async (change) => {
      withDb((db) =>
        change.op === 'handoff-switch' ? setHandoffSetting(db, change.workspaceId, change.key, change.value) : setHandoffSummarizeTool(db, '*', change.value)
      );
      // A handoff switch removes or brings back stored handoffs: one locked pass applies it now, as the CLI does.
      if (change.op === 'handoff-switch') ingestNow({ autoPrune: false, handoff: 'always' });
    },
    archiveSessions: async (op, ids) => withDb((db) => (op === 'archive' ? archiveSessions(db, ids) : unarchiveSessions(db, ids))),
    deleteSessions: async (ids, options) =>
      withDb((db) => {
        // A session this server hosts is refused before the database is asked: the person stops it first.
        const manager = sharedAcpManager();
        const wanted = options?.withChildren ? [...new Set([...ids, ...descendantsOf(db, ids)])] : ids;
        const running = wanted.filter((id) => manager.get(id));
        const done = deleteSessions(
          db,
          home,
          wanted.filter((id) => !running.includes(id))
        );
        return { deleted: done.deleted, refused: [...running.map((id) => ({ id, reason: 'live' as const })), ...done.refused] };
      }),
    syncWorkspace: async (id, restore) => {
      try {
        const row = readWorkspace(id);
        if (!row) return { ok: false, message: `Unknown workspace: ${id}` };
        const root = assertManagedRoot(row.path);
        const result = restore ? await restoreRepo(root) : await syncRepo(root);
        return {
          ok: true,
          workspaceId: result.workspaceId,
          files: result.files.length,
          drifted: result.files.filter((item) => item.status === 'drift').length,
        };
      } catch (error) {
        return { ok: false, message: message(error, restore ? 'Restore failed' : 'Sync failed') };
      }
    },
    mergeWorkspace: async (input) => {
      try {
        const outcome = applyMerge(input);
        return {
          ok: true,
          summary: {
            moved: outcome.result.moved,
            folded: outcome.result.folded.memories,
            rewritten: outcome.result.rewritten.paths,
            backup: outcome.result.backup,
            disabledSource: outcome.result.disabledSource,
            removed: outcome.removed !== null,
            purgeAfter: outcome.removed?.trash.purgeAfter ?? null,
          },
        };
      } catch (error) {
        return { ok: false, message: message(error, 'Could not merge the workspaces') };
      }
    },
    mergeTargets: async (from) => {
      try {
        return { ok: true, targets: listMergeTargets(from) };
      } catch (error) {
        return { ok: false, message: message(error, 'Could not read the workspaces') };
      }
    },
    mergePlan: async (from, to) => {
      try {
        return { ok: true, plan: readMergePlan(from, to), backupFolder: mergeBackupFolder() };
      } catch (error) {
        return { ok: false, message: message(error, 'Could not read the plan') };
      }
    },
    deleteWorkspace: async (id) => {
      try {
        const result = deleteWorkspace(id);
        return {
          ok: true,
          removed: result.files.filter((item) => item.result === 'deleted' || item.result === 'cleaned').length,
          kept: result.files.filter((item) => item.result === 'kept-modified').length,
          purgeAfter: result.trash.purgeAfter,
        };
      } catch (error) {
        return { ok: false, message: message(error, 'Could not delete the workspace') };
      }
    },
    workspaceGateway: async (id, args, apply) => {
      try {
        return { ok: true, view: await workspaceGateway(id, args, apply) };
      } catch (error) {
        return { ok: false, message: message(error, 'Gateway unavailable') };
      }
    },
    workspaceTools: async (id) => {
      try {
        return { ok: true, tools: workspaceToolRows(id) };
      } catch (error) {
        return { ok: false, message: message(error, 'Could not read the tools') };
      }
    },
    saveWorkspaceTools: async (id, tools, purge) => {
      try {
        const result = await applyWorkspaceTools(id, tools, purge);
        return {
          ok: true,
          messages: (result.tools ?? []).flatMap((tool) =>
            tool.install && tool.install.status !== 'present' ? [tool.install.message] : tool.setup ? [tool.setup] : []
          ),
        };
      } catch (error) {
        return { ok: false, message: message(error, 'Could not change the tools') };
      }
    },
    addOptions: async () => {
      try {
        return { ok: true, options: readAddOptions() };
      } catch (error) {
        return { ok: false, message: message(error, 'Could not read the options') };
      }
    },
    browseFolders: async (folder, showHidden) => {
      try {
        return { ...listFolder(folder, { showHidden, registered: readRegistered() }) };
      } catch (error) {
        return { ok: false, code: 'invalid', message: message(error, 'Could not list the folder') };
      }
    },
    addWorkspace: async (input) => {
      try {
        return await addWorkspace(input);
      } catch (error) {
        return { ok: false, code: 'sync-failed', message: message(error, 'Could not add the workspace') };
      }
    },
    projectOnlyView: async (id) => {
      const setting = readWorkspaceProjectOnly(id);
      try {
        return { setting, options: keepOptions(id) };
      } catch {
        // A workspace whose registry cannot be read gets an empty picker.
        return { setting, options: [] };
      }
    },
    previewProjectOnly: async (id, next) => {
      try {
        return { ok: true, preview: await previewProjectOnly(id, next) };
      } catch (error) {
        return { ok: false, message: message(error, 'Could not preview the change') };
      }
    },
    applyProjectOnly: async (id, next) => {
      try {
        const applied = await applyProjectOnly(id, next);
        return { ok: true, message: applied.message };
      } catch (error) {
        return { ok: false, message: message(error, 'Could not change the mode') };
      }
    },
    setWorkspaceEnabled: async (id, enabled) => {
      try {
        withDb((db) => setWorkspaceDisabled(db, id, !enabled));
        return true;
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('Unknown workspace')) return false;
        throw error;
      }
    },
  };
}
