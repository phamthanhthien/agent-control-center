/*
 * Library > Packages (Installed, Versions, Trash) of the dashboard. The shapes mirror what quick install keeps on disk
 * (`listInstalled`, `trashList` of @acc/cli) and the Versions page of apps/web, so the server does not import the CLI:
 * the host injects `PackageServices` and the routes only validate, call and answer.
 */

export type InstallKind = 'skill' | 'rule' | 'prompt' | 'mcp';

export interface PackageSource {
  type: 'github' | 'raw' | 'npx' | 'mcp-json' | 'path' | 'upload';
  /** Short text for the list: `acme/skills`, a host, `npx ...`. */
  label: string;
  url?: string;
  owner?: string;
  repo?: string;
  ref?: string;
  subpath?: string;
  /** Upstream commit the content came from (GitHub). */
  commit?: string;
}

export interface InstalledCheck {
  at: string;
  updateAvailable: boolean;
  error?: string;
}

/** One item quick install put in the library. */
export interface InstalledRow {
  key: string;
  kind: InstallKind;
  id: string;
  title: string;
  description: string;
  scope: { type: 'global' } | { type: 'workspaces'; ids: string[] };
  loadMode: 'always' | 'on-demand';
  source: PackageSource;
  installedAt: string;
  /** The result of the last check for a newer version, when one ran. */
  check?: InstalledCheck;
  /** The installed text no longer matches what the installer wrote. */
  modified: boolean;
  /** The folder or file is gone from the library. */
  missing: boolean;
}

export interface TrashRow {
  id: string;
  key: string;
  kind: InstallKind;
  itemId: string;
  title: string;
  deletedAt: string;
  purgeAfter: string;
  reason: 'removed' | 'replaced' | 'updated';
  source: PackageSource;
}

/** The diff of an update. Nothing is written until the token is applied. */
export interface UpdateView {
  token: string;
  key: string;
  from: string;
  to: string;
  modified: boolean;
  files: { path: string; change: 'changed' | 'added' | 'removed'; diff: string; truncated: boolean }[];
}

export type MatrixState = 'drift' | 'synced' | 'error' | 'none';
export interface VersionsData {
  latest: string;
  /** Epoch ms of the last registry commit, or null when git has none. The page words it ("3 days ago"). */
  releasedAt: number | null;
  workspaces: { id: string; version: string | null }[];
  machines: string[];
  matrix: { id: string; cells: { version: string | null; state: MatrixState; drift: number }[] }[];
  counts: { rules: number; skills: number; prompts: number };
  distribution: { version: string; workspaces: number; machines: number }[];
  releases: {
    tag: string;
    /** Epoch ms of the tagged commit, or null. */
    at: number | null;
    hash: string;
    latest: boolean;
    items: { kind: 'added' | 'changed' | 'removed'; text: string }[];
  }[];
}

export type PackageResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Quick-install readers and writers the host injects. A reader resolves null when it cannot answer (the route says 503). */
export interface PackageServices {
  installed(): Promise<InstalledRow[] | null>;
  /** Asks the sources for newer versions. Without `force` an item is asked at most once a day. */
  checkUpdates(force: boolean): Promise<PackageResult<{ updates: number }>>;
  planUpdate(key: string): Promise<PackageResult<{ update: UpdateView }>>;
  applyUpdate(token: string): Promise<PackageResult<{ key: string }>>;
  /** Moves an installed item to the trash. */
  uninstall(key: string): Promise<PackageResult<{ key: string }>>;
  trash(): Promise<TrashRow[] | null>;
  restore(id: string): Promise<PackageResult<{ key: string }>>;
  /** Deletes the whole library trash for good. */
  purgeTrash(): Promise<PackageResult>;
  versions(): Promise<VersionsData | null>;
}

/** `kind:id` of an installed item (kebab-case id). */
export const ITEM_KEY = /^(skill|rule|prompt|mcp):[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Token of a staged update preview. */
export const UPDATE_TOKEN = /^[0-9a-f]{16}$/;
/** Id of a trash entry. */
export const TRASH_ID = /^[0-9a-z-]{1,200}$/;
