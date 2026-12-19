import { rmSync } from 'node:fs';
import { machineHomes } from '@acc/core';
import type { HomeAddPreview, HomeOutcome, HomeServices, HomeView, WorkspaceHomeView } from '@acc/server/homes';
import { cliDb, hasDatabase } from './cli-db.js';
import { accHome, readMachine } from './engine.js';
import { addHome, deleteClone, isManagedClone, listHomes, looksLikeRemote, previewHomeAdd, removeHome, type HomePreview } from './home.js';
import { applyPull, cloneHome, previewPull } from './home-clone.js';
import { printable } from './home-git.js';
import { importAfter } from './home-memory.js';
import { homeOverview, homeStatus, resetHome } from './home-workspace.js';

/*
 * The services behind the dashboard's /api/v1/homes routes (Settings > Homes, the Home line of a workspace). Each one
 * runs the code of the matching `acc home` command without its prompts: the dashboard asks the person first, with a
 * preview call before every write. A failure is a message, never a thrown error.
 */

const ADD_CHANGED = 'The remote has a newer commit than the one you reviewed. Review it again.';
const PULL_CHANGED = 'The remote moved since you reviewed the pull. Review it again.';

function failure(error: unknown, fallback: string): { ok: false; message: string } {
  return { ok: false, message: error instanceof Error && error.message ? printable(error.message) : fallback };
}

/** The lines of the text `acc home` prints after an import, as notes. */
const notesOf = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

function previewView(preview: HomePreview, source: 'folder' | 'remote'): HomeAddPreview {
  const config = preview.summary.config;
  return {
    id: preview.entry.id,
    title: config.ok ? (config.config.title ?? null) : null,
    source,
    dir: preview.entry.dir,
    url: preview.entry.url ?? null,
    ref: preview.entry.ref ?? null,
    sha: preview.entry.sha ?? null,
    counts: preview.summary.counts,
    alwaysApply: preview.summary.alwaysApply,
    warnings: preview.issues.map((issue) => `${issue.file}: ${issue.message}`),
  };
}

/** A registered workspace, or null. A folder name that only exists next to the server is not a workspace. */
async function registered(id: string): Promise<boolean> {
  return hasDatabase(accHome()) && (await cliDb(accHome(), 'workspaceResolve', { target: id })) !== null;
}

/** `onChange` runs after an add, pull, remove or reset that worked: the server drops its cached Library reads there. */
export function createHomeServices(options: { onChange?: () => void } = {}): HomeServices {
  const services: HomeServices = {
    async list() {
      const rows = listHomes();
      const overview = rows.length > 0 && hasDatabase(accHome()) ? await homeOverview().catch(() => []) : [];
      const homes = rows.map((row): HomeView => ({
        id: row.id,
        title: row.title ?? null,
        dir: row.dir,
        url: row.url ?? null,
        ref: row.ref ?? null,
        sha: row.sha ?? null,
        status: row.status,
        message: row.message ?? null,
        counts: row.counts,
        managed: isManagedClone({ id: row.id, dir: row.dir, ...(row.url ? { url: row.url } : {}) }),
        workspaces: overview
          .filter((item) => item.home === row.id)
          .map((item) => ({ id: item.workspace, manifest: item.manifest ?? '', matchedBy: item.matchedBy ?? '', differences: item.differences })),
      }));
      return { homes };
    },

    async previewAdd({ source, ref }) {
      try {
        if (!readMachine()) return { ok: false, message: 'Run `acc init` first.' };
        if (looksLikeRemote(source)) {
          const pending = cloneHome(source, ref, machineHomes());
          try {
            return { ok: true, preview: previewView(pending.preview, 'remote') };
          } finally {
            pending.discard();
          }
        }
        if (ref) return { ok: false, message: 'A branch or tag applies to a git remote. A local folder is read as it is on disk.' };
        return { ok: true, preview: previewView(previewHomeAdd(source, machineHomes()), 'folder') };
      } catch (error) {
        return failure(error, 'The home could not be checked');
      }
    },

    async add({ source, ref, sha }) {
      try {
        if (!readMachine()) return { ok: false, message: 'Run `acc init` first.' };
        if (looksLikeRemote(source)) {
          const pending = cloneHome(source, ref, machineHomes());
          try {
            if (sha && !pending.preview.entry.sha?.startsWith(sha)) return { ok: false, message: ADD_CHANGED };
            const entry = pending.keep();
            try {
              addHome(entry);
            } catch (error) {
              rmSync(entry.dir, { recursive: true, force: true });
              throw error;
            }
            return { ok: true, id: entry.id, notes: notesOf(await importAfter(entry)) };
          } finally {
            pending.discard();
          }
        }
        if (ref) return { ok: false, message: 'A branch or tag applies to a git remote. A local folder is read as it is on disk.' };
        const preview = previewHomeAdd(source, machineHomes());
        addHome(preview.entry);
        return { ok: true, id: preview.entry.id, notes: notesOf(await importAfter(preview.entry)) };
      } catch (error) {
        return failure(error, 'The home could not be added');
      }
    },

    async previewPull(id) {
      try {
        const entry = machineHomes().find((item) => item.id === id);
        if (!entry) return { ok: false, message: `Unknown home: ${id}.` };
        const pull = previewPull(entry);
        return {
          ok: true,
          pull: { id: pull.id, state: pull.state, from: pull.from, to: pull.to, commits: pull.commits, stat: pull.stat, reason: pull.reason ?? null },
        };
      } catch (error) {
        return failure(error, 'The remote could not be checked');
      }
    },

    async pull({ id, to }) {
      try {
        const entry = machineHomes().find((item) => item.id === id);
        if (!entry) return { ok: false, message: `Unknown home: ${id}.` };
        // Fetch again: the answer to this call must describe the commit it applies.
        const preview = previewPull(entry);
        if (preview.state === 'blocked') return { ok: false, message: preview.reason ?? 'The pull is blocked.' };
        if (preview.state === 'current') return { ok: true, sha: preview.from, warnings: [], notes: [] };
        if (to && !preview.to.startsWith(to)) return { ok: false, message: PULL_CHANGED };
        const applied = applyPull(entry);
        return {
          ok: true,
          sha: applied.sha,
          warnings: applied.issues.map((issue) => `${issue.file}: ${issue.message}`),
          notes: notesOf(await importAfter({ ...entry, sha: applied.sha })),
        };
      } catch (error) {
        return failure(error, 'The pull failed');
      }
    },

    async remove({ id, deleteClone: wipe }) {
      try {
        if (!wipe) return { ok: true, id: removeHome(id).id, deleted: false };
        const entry = machineHomes().find((item) => item.id === id);
        if (!entry) return { ok: false, message: `Unknown home: ${id}.` };
        if (!entry.url) return { ok: false, message: 'A local folder is never deleted. Delete it yourself if you want it gone.' };
        if (!isManagedClone(entry)) return { ok: false, message: `${entry.dir} is not a clone made by acc home add, so it is not deleted.` };
        const removed = removeHome(id);
        deleteClone(removed);
        return { ok: true, id: removed.id, deleted: true };
      } catch (error) {
        return failure(error, 'The home could not be removed');
      }
    },

    async workspace(id): Promise<HomeOutcome<{ home: WorkspaceHomeView }>> {
      try {
        if (!(await registered(id))) return { ok: false, message: `Unknown workspace: ${id}.` };
        const status = await homeStatus(id);
        return {
          ok: true,
          home: {
            workspace: status.workspace.id,
            home: status.home,
            team: status.team ?? null,
            group: status.group ?? null,
            differences: status.differences,
            warnings: status.warnings,
          },
        };
      } catch (error) {
        return failure(error, 'The home of the workspace could not be read');
      }
    },

    async reset(workspace) {
      try {
        if (!(await registered(workspace))) return { ok: false, message: `Unknown workspace: ${workspace}.` };
        return { ok: true, message: (await resetHome(workspace)).trim() };
      } catch (error) {
        return failure(error, 'The manifest values could not be applied');
      }
    },
  };
  const notify =
    <A extends unknown[], R extends { ok: boolean }>(run: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const result = await run(...args);
      if (result.ok) options.onChange?.();
      return result;
    };
  return { ...services, add: notify(services.add), pull: notify(services.pull), remove: notify(services.remove), reset: notify(services.reset) };
}
