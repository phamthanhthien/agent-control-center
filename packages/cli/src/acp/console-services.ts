import { existsSync } from 'node:fs';
import path from 'node:path';
import { descendantsOf } from '@acc/db';
import type { ChildrenPayload, ConsoleRead, ConsoleServices, RunsPayload } from '@acc/server/console';
import { accHome } from '../commands/engine.js';
import { commitChanges, revertChange, suggestCommit } from './console-changes-actions.js';
import { readChanges, readFileDiffOf, readHistory } from './console-changes.js';
import { readChildren, readParent, withDb } from './console-children.js';
import { readCommands, readRunList, readRunOutput } from './console-runs.js';
import { restartRun, runFailureBlock, startRun, stopRun } from './console-runs-actions.js';
import { askSideChat, closeSideChat, deleteSideChat } from './console-side-actions.js';
import { readSideChat, readSideChats } from './console-side.js';
import {
  discardOrphanWorktree,
  discardSessionWorktree,
  keepSessionWorktree,
  listMentionFiles,
  mergeSessionWorktree,
  readWorktreeInfo,
} from './console-worktree.js';

/*
 * The Console services of the local ACC server: the Changes panel, the Run dock, Children, Side chat and the worktree actions of
 * apps/dashboard. A port of apps/web's console server modules. Every route has checked the token, the host and the request body
 * before a method here runs.
 */

export function createConsoleServices(): ConsoleServices {
  return {
    async changes(sessionId) {
      return readChanges(sessionId);
    },
    async diff(sessionId, file, force) {
      const result = await readFileDiffOf(sessionId, file, force);
      return result.ok ? { ok: true, data: result.diff } : result;
    },
    async history(sessionId) {
      const result = await readHistory(sessionId);
      return result.ok ? { ok: true, data: result.commits } : result;
    },
    revert: revertChange,
    commit: commitChanges,
    suggestCommit,

    async runs(sessionId, query): Promise<ConsoleRead<RunsPayload>> {
      const body: RunsPayload = { runs: readRunList(sessionId) };
      if (query.commands) {
        const found = await readCommands(sessionId);
        if (!found) return { ok: false, message: 'This session has no folder on disk' };
        body.commands = found.commands;
        body.warnings = found.warnings;
      }
      if (query.run) {
        const output = readRunOutput(sessionId, query.run, query.after ?? 0);
        if (output.ok) body.output = output.page;
      }
      return { ok: true, data: body };
    },
    startRun,
    stopRun,
    restartRun,
    runFailure: runFailureBlock,

    children(sessionId): ChildrenPayload {
      return withDb((db) => ({ children: readChildren(db, sessionId), parent: readParent(db, sessionId) }), { children: [], parent: null });
    },
    countChildren(ids) {
      if (!existsSync(path.join(accHome(), 'acc.db'))) return 0;
      return withDb((db) => descendantsOf(db, ids).length, 0);
    },

    sideChats: readSideChats,
    sideChat: readSideChat,
    askSide: askSideChat,
    closeSide: closeSideChat,
    deleteSide: deleteSideChat,

    worktree: readWorktreeInfo,
    keepWorktree: keepSessionWorktree,
    mergeWorktree: mergeSessionWorktree,
    discardWorktree: discardSessionWorktree,
    discardOrphanWorktree,
    mentionFiles: listMentionFiles,
  };
}
