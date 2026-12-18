import { readFileSync } from 'node:fs';
import { parse as parseYaml, YAMLParseError } from 'yaml';
import { scanHome, toRelative } from './home-files.js';
import { homeWorkspaceSchema, type HomeConfig, type HomeWorkspace } from './home-schema.js';
import { normalizeRemote, sameFolderName } from './remote.js';

/** Folder of a home repo that holds the workspace manifests. */
export const HOME_MANIFEST_DIR = 'workspaces';

export interface HomeManifestFile {
  /** Path inside the home, with `/`: `workspaces/shop-web.yaml`. */
  file: string;
  manifest: HomeWorkspace;
}

export interface HomeManifestError {
  file: string;
  message: string;
}

export interface HomeManifests {
  manifests: HomeManifestFile[];
  /** Files that do not parse or do not pass the schema. They match nothing. */
  errors: HomeManifestError[];
}

/**
 * Reads every `workspaces/*.yaml` of a home folder. Files are read through `scanHome`, so a link that leads outside the
 * folder is never followed. A damaged file is reported in `errors` and left out of `manifests`; `acc lint` shows it.
 */
export function readHomeManifests(dir: string): HomeManifests {
  const result: HomeManifests = { manifests: [], errors: [] };
  for (const file of scanHome(dir, HOME_MANIFEST_DIR, (name) => name.endsWith('.yaml')).files) {
    const relative = toRelative(dir, file);
    let raw: unknown;
    try {
      raw = parseYaml(readFileSync(file, 'utf8'));
    } catch (error) {
      result.errors.push({ file: relative, message: error instanceof YAMLParseError ? error.message : String(error) });
      continue;
    }
    const parsed = homeWorkspaceSchema.safeParse(raw);
    if (!parsed.success) {
      result.errors.push({ file: relative, message: parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ') });
      continue;
    }
    result.manifests.push({ file: relative, manifest: parsed.data });
  }
  return result;
}

/** What the repo looks like to the matcher: the normalized remotes of its clone and its folder name. */
export interface RepoIdentity {
  remotes: string[];
  folder: string;
}

/** Normalizes raw remote URLs of a clone, dropping empty and repeated ones. */
export function repoIdentity(rawRemotes: string[], folder: string): RepoIdentity {
  const remotes = new Set<string>();
  for (const raw of rawRemotes) {
    const normalized = normalizeRemote(raw);
    if (normalized) remotes.add(normalized);
  }
  return { remotes: [...remotes].sort(), folder };
}

/** True when one of the manifest's remotes is one of the repo's. */
export function manifestMatchesRemote(manifest: HomeWorkspace, identity: RepoIdentity): boolean {
  const wanted = new Set(manifest.match.remotes.map((remote) => normalizeRemote(remote)).filter((remote): remote is string => remote !== null));
  return identity.remotes.some((remote) => wanted.has(remote));
}

/** True when the manifest names the repo's folder. */
export function manifestMatchesFolder(manifest: HomeWorkspace, identity: RepoIdentity): boolean {
  return manifest.match.folder !== undefined && sameFolderName(manifest.match.folder, identity.folder);
}

/** A manifest paired with the home it lives in, for matching across homes. */
export interface ManifestCandidate<T> {
  homeId: string;
  manifest: HomeWorkspace;
  /** Whatever the caller needs to carry along (the home entry, the file). */
  data: T;
}

export type MatchOutcome<T> =
  | { kind: 'none' }
  | { kind: 'matched'; by: 'remote' | 'folder'; candidate: ManifestCandidate<T> }
  | { kind: 'ambiguous'; by: 'remote' | 'folder'; candidates: ManifestCandidate<T>[] };

/**
 * The manifest that describes a repo (docs/design/home-repo.md §4.1): first by remote across every candidate, and only
 * when no remote matches, by folder name. Two matches at the same step are `ambiguous`: nothing is applied until the
 * person picks one with `acc home attach`.
 */
export function matchManifest<T>(candidates: ManifestCandidate<T>[], identity: RepoIdentity): MatchOutcome<T> {
  const byRemote = candidates.filter((candidate) => manifestMatchesRemote(candidate.manifest, identity));
  if (byRemote.length === 1) return { kind: 'matched', by: 'remote', candidate: byRemote[0] as ManifestCandidate<T> };
  if (byRemote.length > 1) return { kind: 'ambiguous', by: 'remote', candidates: byRemote };
  const byFolder = candidates.filter((candidate) => manifestMatchesFolder(candidate.manifest, identity));
  if (byFolder.length === 1) return { kind: 'matched', by: 'folder', candidate: byFolder[0] as ManifestCandidate<T> };
  if (byFolder.length > 1) return { kind: 'ambiguous', by: 'folder', candidates: byFolder };
  return { kind: 'none' };
}

/** The values a manifest hands to a workspace once the home's `defaults` fill what the manifest leaves out. */
export interface ManifestDefaults {
  profile?: string;
  targets?: string[];
  tools?: string[];
  contentMode?: HomeWorkspace['contentMode'];
  rules: { on: string[]; off: string[] };
  skills: { on: string[]; off: string[] };
  team?: string;
  group?: string;
}

export function manifestDefaults(manifest: HomeWorkspace, home: Pick<HomeConfig, 'defaults'>): ManifestDefaults {
  const targets = manifest.targets ?? home.defaults?.targets;
  const tools = manifest.tools ?? home.defaults?.tools;
  return {
    ...(manifest.profile ? { profile: manifest.profile } : {}),
    ...(targets ? { targets } : {}),
    ...(tools ? { tools } : {}),
    ...(manifest.contentMode ? { contentMode: manifest.contentMode } : {}),
    rules: { on: manifest.rules?.on ?? [], off: manifest.rules?.off ?? [] },
    skills: { on: manifest.skills?.on ?? [], off: manifest.skills?.off ?? [] },
    ...(manifest.team ? { team: manifest.team } : {}),
    ...(manifest.group ? { group: manifest.group } : {}),
  };
}

/** The artifact switches a manifest asks for, as `{ kind, id, state }`. */
export function manifestSwitches(defaults: ManifestDefaults): { kind: 'rule' | 'skill'; id: string; state: 'on' | 'off' }[] {
  return [
    ...defaults.rules.on.map((id) => ({ kind: 'rule' as const, id, state: 'on' as const })),
    ...defaults.rules.off.map((id) => ({ kind: 'rule' as const, id, state: 'off' as const })),
    ...defaults.skills.on.map((id) => ({ kind: 'skill' as const, id, state: 'on' as const })),
    ...defaults.skills.off.map((id) => ({ kind: 'skill' as const, id, state: 'off' as const })),
  ];
}
