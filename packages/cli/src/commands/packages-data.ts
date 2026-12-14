import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { loadConfig, loadRegistry } from '@acc/core';
import { readDashboardSnapshotFile, type DashboardSnapshot } from '@acc/db';
import type { InstalledRow, MatrixState, PackageResult, PackageServices, TrashRow, UpdateView, VersionsData } from '@acc/server/dashboard';
import { applyUpdate, checkUpdates, listInstalled, planUpdate, trashList, trashPurge, trashRestore, uninstall, type UpdatePlan } from '../install/service.js';
import { accHome, resolveAccRoot } from './engine.js';

/*
 * Library > Packages for the dashboard server: what quick install put in the library, its updates and trash, and the
 * Versions page (rules@x.y.z releases and where each version is deployed). Mirrors apps/web features/library
 * (install-actions.ts, server/registry.ts readVersions).
 */

/* ---------- updates staged between the preview and the confirm ---------- */

const STAGE_TTL_MS = 15 * 60_000;
const STAGE_MAX = 20;

/** Holds what the update preview read, so the confirm applies exactly what the owner saw. Entries expire after 15 minutes. */
export function createUpdateStaging(now: () => number = Date.now) {
  const store = new Map<string, { at: number; plan: UpdatePlan }>();
  const sweep = (): void => {
    for (const [token, entry] of store) if (now() - entry.at > STAGE_TTL_MS) store.delete(token);
    while (store.size > STAGE_MAX) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) break;
      store.delete(oldest);
    }
  };
  return {
    put(token: string, plan: UpdatePlan): void {
      sweep();
      store.set(token, { at: now(), plan });
    },
    take(token: string): UpdatePlan | null {
      sweep();
      return store.get(token)?.plan ?? null;
    },
    drop(token: string): void {
      store.delete(token);
    },
  };
}

function failure(error: unknown, fallback: string): { ok: false; error: string } {
  return { ok: false, error: error instanceof Error && error.message ? error.message : fallback };
}

/* ---------- versions ---------- */

export type ReleaseItemKind = 'added' | 'changed' | 'removed';

/** Added, removed or changed, from a commit subject (same rules as apps/web). */
export function kindOfSubject(subject: string): ReleaseItemKind {
  if (/^(feat|add)/i.test(subject)) return 'added';
  if (/^(remove|revert|drop)/i.test(subject) || /\bremove/i.test(subject)) return 'removed';
  return 'changed';
}

/** A commit subject without its conventional-commit prefix (`feat(x)!: `). */
export function stripSubject(subject: string): string {
  return subject.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '');
}

function runGit(root: string, args: string[]): string {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
  } catch {
    return '';
  }
}

/** Reads git output for a registry root: one function so tests can fake it. */
export type GitReader = (args: string[]) => string;

function isoMs(iso: string): number | null {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** The `rules@x.y.z` tags, newest first, each with the registry commits since the previous tag. */
export function readReleases(git: GitReader, latest: string): VersionsData['releases'] {
  const tags = git(['tag', '--list', 'rules@*', '--sort=-creatordate']).split('\n').filter(Boolean);
  return tags.map((tag, i) => {
    const prev = tags[i + 1];
    const range = prev ? `${prev}..${tag}` : tag;
    const [info = ''] = git(['log', '-1', '--format=%h|%cI', tag]).trim().split('\n');
    const [hash = '', iso = ''] = info.split('|');
    const items = git(['log', '--format=%s', range, '--', 'registry'])
      .split('\n')
      .filter(Boolean)
      .map((subject) => ({ kind: kindOfSubject(subject), text: stripSubject(subject) }));
    return { tag, at: isoMs(iso), hash, latest: tag === `rules@${latest}`, items };
  });
}

export interface VersionsInput {
  snapshot: DashboardSnapshot;
  latest: string;
  counts: VersionsData['counts'];
  git: GitReader;
}

/** The Versions page data from the sync history and the registry's git tags. */
export function buildVersions({ snapshot, latest, counts, git }: VersionsInput): VersionsData {
  const lastRegistryCommit = git(['log', '-1', '--format=%cI', '--', 'registry', 'acc.config.yaml']).trim();
  const machines = [...new Set(snapshot.runs.map((run) => run.machineId))].sort();
  const workspaces = snapshot.repos.map((repo) => ({ id: repo.id, version: repo.rulesVersion }));
  const newestRun = (machine: string) => snapshot.runs.filter((run) => run.machineId === machine).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  const matrix = snapshot.repos.map((repo) => ({
    id: repo.id,
    cells: machines.map((machine) => {
      const last = snapshot.runs
        .filter((run) => run.workspaceId === repo.id && run.machineId === machine)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
      if (!last) return { version: null, state: 'none' as MatrixState, drift: 0 };
      const drift = repo.lastMachine === machine ? repo.drift : 0;
      const state: MatrixState = last.result !== 'ok' ? 'error' : drift > 0 ? 'drift' : 'synced';
      return { version: last.rulesVersion, state, drift };
    }),
  }));
  const versions = [...new Set(workspaces.map((w) => w.version).filter((v): v is string => Boolean(v)))].sort().reverse();
  return {
    latest,
    releasedAt: lastRegistryCommit ? isoMs(lastRegistryCommit) : null,
    workspaces,
    machines,
    matrix,
    counts,
    distribution: versions.map((version) => ({
      version,
      workspaces: workspaces.filter((w) => w.version === version).length,
      machines: machines.filter((machine) => newestRun(machine)?.rulesVersion === version).length,
    })),
    releases: readReleases(git, latest),
  };
}

async function readVersionsCore(start: string = process.cwd()): Promise<VersionsData | null> {
  try {
    const root = resolveAccRoot(start);
    const registry = loadRegistry(root);
    const config = loadConfig(path.join(root, 'acc.config.yaml'));
    const snapshot = await readDashboardSnapshotFile(path.join(accHome(), 'acc.db'));
    return buildVersions({
      snapshot,
      latest: config.rulesVersion,
      counts: { rules: registry.rules.length, skills: registry.skills.length, prompts: registry.prompts.length },
      git: (args) => runGit(root, args),
    });
  } catch {
    return null;
  }
}

/* ---------- the service ---------- */

/** The PackageServices of the local server, backed by the quick-install ledger in ACC_HOME. */
export function createPackageServices(): PackageServices {
  const staging = createUpdateStaging();
  return {
    installed: async () => {
      try {
        return listInstalled() as InstalledRow[];
      } catch {
        return null;
      }
    },
    checkUpdates: async (force): Promise<PackageResult<{ updates: number }>> => {
      try {
        const rows = await checkUpdates({ force });
        return { ok: true, updates: rows.filter((row) => row.check?.updateAvailable).length };
      } catch (error) {
        return failure(error, 'Could not check for updates');
      }
    },
    planUpdate: async (key): Promise<PackageResult<{ update: UpdateView }>> => {
      try {
        const plan = await planUpdate(key);
        const token = plan.prepared.token;
        staging.put(token, plan);
        return { ok: true, update: { token, key: plan.key, from: plan.from, to: plan.to, modified: plan.modified, files: plan.files } };
      } catch (error) {
        return failure(error, 'Could not plan the update');
      }
    },
    applyUpdate: async (token): Promise<PackageResult<{ key: string }>> => {
      try {
        const plan = staging.take(token);
        if (!plan) return { ok: false, error: 'The update preview expired. Open it again.' };
        await applyUpdate(plan);
        staging.drop(token);
        return { ok: true, key: plan.key };
      } catch (error) {
        return failure(error, 'Could not update');
      }
    },
    uninstall: async (key): Promise<PackageResult<{ key: string }>> => {
      try {
        uninstall(key);
        return { ok: true, key };
      } catch (error) {
        return failure(error, 'Could not remove');
      }
    },
    trash: async () => {
      try {
        return trashList() as TrashRow[];
      } catch {
        return null;
      }
    },
    restore: async (id): Promise<PackageResult<{ key: string }>> => {
      try {
        return { ok: true, key: trashRestore(id).key };
      } catch (error) {
        return failure(error, 'Could not restore');
      }
    },
    purgeTrash: async (): Promise<PackageResult> => {
      try {
        trashPurge({}, true);
        return { ok: true };
      } catch (error) {
        return failure(error, 'Could not empty the trash');
      }
    },
    versions: () => readVersionsCore(),
  };
}
