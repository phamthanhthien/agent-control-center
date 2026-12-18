import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  machineHomes,
  manifestDefaults,
  matchManifest,
  readHomeConfig,
  readHomeManifests,
  repoIdentity,
  type ManifestCandidate,
  type HomeConfig,
  type HomeEntry,
  type HomeManifestFile,
  type HomeWorkspace,
  type ManifestDefaults,
  type RepoIdentity,
} from '@acc/core';
import type { HomeMatchKind, WorkspaceHomeRow } from '@acc/db';

/*
 * Matching a repo to a workspace manifest of a home (docs/design/home-repo.md §4.1). Reads files of the added homes and
 * the remotes of the repo; never writes, and never runs git on a home. `acc sync` records the result in `workspace_homes`.
 */

/** One added home that can be read: its folder exists and `acc.home.yaml` is valid and has the registered id. */
export interface HomeSource {
  entry: HomeEntry;
  config: HomeConfig;
  manifests: HomeManifestFile[];
}

/** Reads the added homes. A home that is gone or invalid is left out here; `acc lint` and `acc home list` report it. */
export function readHomeSources(entries: HomeEntry[] = machineHomes()): HomeSource[] {
  const sources: HomeSource[] = [];
  for (const entry of entries) {
    const config = readHomeConfig(entry.dir);
    if (!config.ok || config.config.id !== entry.id) continue;
    sources.push({ entry, config: config.config, manifests: readHomeManifests(entry.dir).manifests });
  }
  return sources;
}

/** The URLs of every remote of a clone, as git reports them (`git remote -v`: one call). Empty for a folder that is not a clone. */
export function gitRemotes(repo: string): string[] {
  try {
    const output = execFileSync('git', ['remote', '-v'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    const urls = new Set<string>();
    for (const line of output.split(/\r?\n/)) {
      const found = /^\S+\s+(.+?)\s+\((?:fetch|push)\)$/.exec(line.trim());
      if (found?.[1]) urls.add(found[1]);
    }
    return [...urls];
  } catch {
    return [];
  }
}

export interface HomeMatch {
  entry: HomeEntry;
  config: HomeConfig;
  manifest: HomeWorkspace;
  /** Path of the manifest inside the home. */
  file: string;
  matchedBy: HomeMatchKind;
}

export interface HomeResolution {
  match: HomeMatch | null;
  /**
   * What `acc sync` stores in `workspace_homes`: the match, `null` to forget an automatic match that no longer holds,
   * `undefined` to leave a match picked by hand alone when its home is not available.
   */
  record: HomeMatch | null | undefined;
  warnings: string[];
  /** Why no home applies, when a repo has one in mind: several matches, or a home picked by hand that is gone. */
  problem?: 'ambiguous' | 'unavailable';
}

const label = (candidate: ManifestCandidate<unknown>): string => `${candidate.homeId}/${candidate.manifest.id}`;

function candidatesOf(sources: HomeSource[]): ManifestCandidate<{ source: HomeSource; file: string }>[] {
  return sources.flatMap((source) => source.manifests.map(({ file, manifest }) => ({ homeId: source.entry.id, manifest, data: { source, file } })));
}

/** True when some manifest can match by git remote, so reading the remotes of the repo is worth the call. */
const needsRemotes = (sources: HomeSource[]): boolean => sources.some((source) => source.manifests.some((item) => item.manifest.match.remotes.length > 0));

/** The remotes and folder name of a repo as the matcher sees them. */
export function identityOf(repo: string, sources: HomeSource[]): RepoIdentity {
  return repoIdentity(needsRemotes(sources) ? gitRemotes(repo) : [], path.basename(path.resolve(repo)));
}

/**
 * The manifest that describes a repo. A match picked with `acc home attach` (`stored.matchedBy === 'manual'`) is used
 * while its home and manifest exist. Otherwise the repo is matched by remote across all homes, then by folder name; two
 * matches at one step apply nothing and say why.
 */
export function resolveHome(repo: string, stored: WorkspaceHomeRow | null, sources: HomeSource[] = readHomeSources()): HomeResolution {
  if (stored?.matchedBy === 'manual') {
    const source = sources.find((item) => item.entry.id === stored.homeId);
    const found = source?.manifests.find((item) => item.manifest.id === stored.manifestId);
    if (source && found)
      return {
        match: { entry: source.entry, config: source.config, manifest: found.manifest, file: found.file, matchedBy: 'manual' },
        record: undefined,
        warnings: [],
      };
    return {
      match: null,
      record: undefined,
      problem: 'unavailable',
      warnings: [
        `workspace ${stored.workspaceId} is attached to ${stored.homeId}/${stored.manifestId}, which is not available: no home applies. Fix the home or run acc home detach ${stored.workspaceId}`,
      ],
    };
  }
  if (sources.length === 0) return { match: null, record: null, warnings: [] };
  const outcome = matchManifest(candidatesOf(sources), identityOf(repo, sources));
  if (outcome.kind === 'matched') {
    const { source, file } = outcome.candidate.data;
    const match: HomeMatch = { entry: source.entry, config: source.config, manifest: outcome.candidate.manifest, file, matchedBy: outcome.by };
    return { match, record: match, warnings: [] };
  }
  if (outcome.kind === 'ambiguous')
    return {
      match: null,
      record: null,
      problem: 'ambiguous',
      warnings: [
        `home: ${path.basename(path.resolve(repo))} matches ${outcome.candidates.map(label).join(' and ')} by ${outcome.by}, so none is applied. Pick one with acc home attach <workspace> <home>`,
      ],
    };
  return { match: null, record: null, warnings: [] };
}

/** The values a matched manifest hands to the workspace. */
export function defaultsOf(match: HomeMatch): ManifestDefaults {
  return manifestDefaults(match.manifest, match.config);
}

/** Tools the matching manifest lists for a repo, when there is one. `acc sync` then has no need to ask which tools to enable. */
export function manifestToolsFor(repo: string): string[] | undefined {
  const match = resolveHome(repo, null).match;
  return match ? defaultsOf(match).tools : undefined;
}
