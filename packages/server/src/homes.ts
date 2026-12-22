/*
 * Home repos for the dashboard (docs/design/home-repo.md 8): the Settings > Homes page, the Home line of a workspace and
 * their writes. The server only routes and validates; `acc home` and this service run the same code in @acc/cli.
 */

/** What a home folder holds, by kind. */
export interface HomeCountsView {
  rules: number;
  skills: number;
  prompts: number;
  agents: number;
  teams: number;
  workspaces: number;
  project: number;
  memory: number;
}

/** A workspace that uses a home, with how it matched and how many fields differ from the manifest. */
export interface HomeWorkspaceView {
  id: string;
  manifest: string;
  matchedBy: string;
  differences: number;
}

/** One added home. `status` is `missing` when the folder is gone and `invalid` when `acc.home.yaml` does not pass. */
export interface HomeView {
  id: string;
  title: string | null;
  dir: string;
  /** Git remote, ref and the commit last applied. All null for a local folder. */
  url: string | null;
  ref: string | null;
  sha: string | null;
  status: 'ok' | 'missing' | 'invalid';
  message: string | null;
  counts: HomeCountsView;
  /** A clone made by `acc home add`: removing the home may delete the checkout. */
  managed: boolean;
  workspaces: HomeWorkspaceView[];
}

export interface HomesReport {
  homes: HomeView[];
}

/** What adding a home would do: the answer of `acc home add` before it asks. */
export interface HomeAddPreview {
  id: string;
  title: string | null;
  /** `folder` is read as it is on disk; `remote` is cloned (depth 1) into `<ACC_HOME>/home/<id>/`. */
  source: 'folder' | 'remote';
  dir: string;
  url: string | null;
  ref: string | null;
  /** Commit of the clone the preview looked at. The add must see the same one. */
  sha: string | null;
  counts: HomeCountsView;
  /** Ids of the home rules that apply on every prompt. */
  alwaysApply: string[];
  warnings: string[];
}

export interface HomeAddInput {
  /** A folder on this machine or a git remote. */
  source: string;
  ref?: string;
}

/** What a pull would change. `blocked` is left alone and says why. */
export interface HomePullPreview {
  id: string;
  state: 'current' | 'ready' | 'blocked';
  from: string;
  to: string;
  commits: string[];
  stat: string[];
  reason: string | null;
}

/** A field where this machine differs from the manifest of a workspace. */
export interface HomeDifferenceView {
  field: string;
  manifest: string;
  here: string;
}

/** The home of one workspace, as `acc home status` reports it. */
export interface WorkspaceHomeView {
  workspace: string;
  home: { homeId: string; manifestId: string; matchedBy: string; file: string; recorded: boolean } | null;
  team: string | null;
  group: string | null;
  differences: HomeDifferenceView[];
  warnings: string[];
}

/** A service answer: its payload, or why it did not happen. */
export type HomeOutcome<T extends object> = ({ ok: true } & T) | { ok: false; message: string };

export interface HomeServices {
  /** The added homes with what each holds and the workspaces that use it. Reads files only: no git, no network. */
  list(): Promise<HomesReport>;
  /** What adding the home would do. A remote is cloned into a staging folder and the clone is thrown away. Registers nothing. */
  previewAdd(input: HomeAddInput): Promise<HomeOutcome<{ preview: HomeAddPreview }>>;
  /** Register the home (clone a remote first) and import its memory files. `sha` is the commit the preview showed. */
  add(input: HomeAddInput & { sha?: string }): Promise<HomeOutcome<{ id: string; notes: string[] }>>;
  /** Fetch a cloned home and say what a pull would change. The checkout is not touched. */
  previewPull(id: string): Promise<HomeOutcome<{ pull: HomePullPreview }>>;
  /** Fast-forward a cloned home. `to` is the commit the preview showed: a remote that moved since then is refused. */
  pull(input: { id: string; to?: string }): Promise<HomeOutcome<{ sha: string; warnings: string[]; notes: string[] }>>;
  /** Forget a home. `deleteClone` also deletes a checkout that `acc home add` made. A local folder is never deleted. */
  remove(input: { id: string; deleteClone: boolean }): Promise<HomeOutcome<{ id: string; deleted: boolean }>>;
  /** The home a workspace matched and where this machine differs from its manifest. */
  workspace(id: string): Promise<HomeOutcome<{ home: WorkspaceHomeView }>>;
  /** Take the manifest values again, like `acc home reset`. */
  reset(workspace: string): Promise<HomeOutcome<{ message: string }>>;
}
