# Home repo (multi-repo agent setup)

Version 0.1 (2026-12-18). Status: proposed, not implemented. Target release: 0.3.0. Scope: `@acc/core`, `@acc/db`,
`@acc/cli`, `@acc/mcp`, `@acc/server` and the dashboard (`apps/dashboard`).

Every path and function named here was checked against `origin/develop` at `87bca39`. Names marked **new** do not exist
yet.

---

## 1. Problem and goal

### 1.1 Problem

ACC keeps one person's agents consistent across that person's repos on one machine. It has no good way to share a setup
across a group of related repos on several machines, or with the other people working on them:

- **One root.** `describeAccRoot` (`packages/core/src/config/root.ts`) picks exactly one ACC root: `ACC_REGISTRY` /
  `ACC_ROOT`, then `accPath` in `machine.yaml`, then the packaged `pack/`, then the current folder, then the clone. To
  use shared rules a person points `accPath` at a clone of a whole ACC root. That clone then replaces the packaged
  registry, including `registry/bootstrap/` and `session-handoff`, and stops getting their updates.
- **Project rules are machine-private.** `projectRulesDir` (`packages/core/src/config/load.ts`) reads
  `<ACC_HOME>/project/<workspace-id>/`. That is right for personal notes, but a team's rules for a repo cannot live
  there.
- **Workspace ids are folder names.** `syncRepo` uses `path.basename(repo)` (`packages/cli/src/commands/engine.ts`).
  The same repo cloned as `web` on one machine and `shop-web` on another is two workspaces, and
  `acc workspace merge` exists to repair that after the fact.
- **Memory stays in one `acc.db`.** `acc memory export` and `acc memory import` (`packages/db/src/memory/export.ts`,
  `import.ts`, format `acc-memory`) move memories by hand. A fix one person's agent learned in `seller-portal` does
  not reach a colleague's agent in the same repo.
- **Related repos are a hint only.** The session-start profile prints `related: …` (`relatedRepos` in
  `packages/core/src/memory/graph/profile.ts`), but nothing records that three repos form one product and should share a
  setup.
- `source.type: center` in `accConfigSchema` (`packages/core/src/config/schema.ts`) is reserved and unused.

### 1.2 Goal

A **home repo** is a git repository with a fixed layout that holds, for a group of repos:

1. shared rules, skills, prompts, role presets and team files;
2. one **workspace manifest** per member repo: which repo it is (by git remote), its profile, tools, targets and rule
   switches;
3. shared project rules per member repo;
4. shared memories that a person chose to publish.

ACC reads a home repo as a **layer** on top of the packaged registry. Member repos get no new committed files: what
they receive is still written by `acc sync` with `delivery: local`, as today.

### 1.3 Targets

| Measure | Target |
| --- | --- |
| Steps for a second machine to get the full setup of a 3-repo group | `acc home add <url>` plus `acc sync` per repo, nothing else |
| Duplicated config files in the member repos | zero committed files added by ACC |
| Packaged registry updates (bootstrap, `session-handoff`) with a home repo in use | still applied, because the home is a layer (§3) |
| Time added to `acc sync` by a home layer | under 50 ms warm (no git call during sync, §4.3) |

### 1.4 Non-goals

- A server. The home repo is plain git; ACC never pushes to it and needs no account.
- Writing to member repos beyond what `acc sync` writes today.
- Merging two people's `acc.db` files. Only published memories travel (§6).

---

## 2. Layout

```
<home>/
  acc.home.yaml                 # required, §2.1
  registry/
    rules/**/*.md               # same format as registry/rules
    skills/<name>/SKILL.md
    prompts/*.md
    agents/*.md                 # role presets
  teams/<id>.yaml               # team files, see team-mode.md §4
  workspaces/<id>.yaml          # workspace manifests, §2.2
  project/<id>/*.md             # shared project rules for workspace manifest <id>
  memory/
    global.jsonl                # published global memories, §6
    <id>.jsonl                  # published memories of workspace manifest <id>
```

Every folder is optional. Files are Markdown, YAML and JSON Lines only. A home repo holds no hooks, no MCP server
definitions and no tool definitions in this version (§7.2).

### 2.1 `acc.home.yaml`

```yaml
schemaVersion: 1
id: acme-web                    # kebab-case, unique on this machine
title: Acme web products
groups:                        # optional: names for sets of member repos
  eshop: [shop-web, shop-global, seller-portal]
defaults:                      # optional: fills unset manifest fields
  targets: [cursor, kiro, claude-code]
  tools: [codegraph]
memory:
  publish: confirmed           # off | confirmed: which local memories `acc home memory propose` offers (§6.2)
```

Schema: `homeConfigSchema` (**new**, `packages/core/src/config/home-schema.ts`), `.strict()`.

### 2.2 Workspace manifest

```yaml
# workspaces/shop-web.yaml
id: shop-web
match:
  remotes: [github.com/acme/shop-web]   # normalized: host/path, no scheme, no .git, no user
  folder: shop-web                     # fallback when the clone has no remote
group: eshop
profile: web-ts                             # a profile id, see README "Personal profiles"
targets: [cursor, kiro]                     # overrides defaults.targets
tools: [codegraph, archify]
contentMode: hybrid                         # files | hybrid | mcp-only
rules:
  on: [nextjs-app-router]                   # artifact switches, same meaning as artifact_switches
  off: [code-comments-english]
skills: { on: [], off: [] }
team: web-squad                             # optional, team-mode.md
```

Schema: `homeWorkspaceSchema` (**new**, same file), `.strict()`. Every field except `id` and `match` is optional and
means "leave this machine's choice as it is".

---

## 3. Layers

### 3.1 Registry

`loadRegistry(root)` builds rules, skills, prompts and agents from `registry/`, then project rules, then the library,
and the registry wins on an id clash with the library. With a home repo the order becomes:

```
base registry (resolveAccRoot: packaged, clone or env)
  < home registry (new)
  < project rules: home project/<manifest id>/ (new), then <ACC_HOME>/project/<workspace id>/
library items are added only for ids no layer above already has (today's rule)
```

- A home item with the same id as a base item replaces it, **except** a base rule with `locked: true` (the bootstrap
  rule and anything else locked). That clash is a lint error and the base rule stays. This keeps the guarantee of
  `tool-gateway.md` §4.1 that locked rules are always the packaged ones.
- A personal project rule file with the same name as a home project rule wins, so a person can try a change locally.
- `sourcePath` of a home item is `home:<home id>/<relative path>`, which `acc lint`, the dashboard and `get_rules`
  show, so an agent and a person can tell where a rule came from.

```ts
// packages/core/src/config/load.ts
export interface RegistryLayers {
  base: string;                    // the ACC root, as today
  home?: { id: string; dir: string; manifestId?: string };
}
export function loadRegistry(root: string | RegistryLayers): Registry; // a string keeps today's behavior
```

`syncRepo` (`engine.ts`), `scopedRegistry` (`packages/mcp/src/tools.ts`) and the budget planner pass the layers of the
workspace they work on.

### 3.2 Workspace settings

When `acc sync <repo>` matches a manifest (§4.1), manifest fields are applied as **defaults** for that workspace:
`targets`, `tools`, `contentMode`, `profile` and switches are written into `acc.db` only where the workspace has no
explicit choice of its own. A choice the person makes later on this machine (dashboard switch, `acc tools disable`)
wins and is kept across `acc home pull`. `acc home status <workspace>` lists fields where the machine differs from the
manifest, and `acc home reset <workspace>` takes the manifest values again.

This keeps one rule from the rest of ACC: the person's latest explicit choice on this machine wins over shared
defaults.

### 3.3 Role presets and teams

`registry/agents/` of the home joins the registry layer of `resolveRoles` (`packages/core/src/config/roles.ts`).
`teams/` is where `acc team use <id>` looks first (`team-mode.md` §4.3).

---

## 4. Machine setup

### 4.1 Matching a repo to a manifest

On `acc sync <repo>`:

1. Read `git remote get-url` for every remote of the repo (one `git` call, already used by `isTracked` and friends in
   `engine.ts`) and normalize each to `host/path`.
2. Find the manifest whose `match.remotes` holds one of them, across all added homes. No remote match: try
   `match.folder` against `path.basename(repo)`.
3. Record the match in `workspace_homes` (§5). The ACC workspace id stays the folder name, so nothing else in
   `acc.db` changes; the manifest id is the shared name across machines.

Two homes matching the same repo is an error in `acc doctor` and `acc sync` uses neither until the person picks one
with `acc home attach <workspace> <home>`.

### 4.2 Commands

```sh
acc home add <git-url|path> [--ref <branch|tag>]   # clone into <ACC_HOME>/home/<id>/, or register a local folder
acc home list
acc home pull [<id>] [--yes]                        # fetch, show what changes, fast-forward on yes
acc home status [<workspace>]
acc home attach <workspace> <home> | acc home detach <workspace>
acc home reset <workspace>                          # take the manifest values again (§3.2)
acc home remove <id>                                # forget the home; the clone is deleted only with --delete
acc home init <dir>                                 # write a starter layout with acc.home.yaml and one manifest per registered workspace
acc home memory propose [<id>] [--workspace <ws>]   # write publishable memories into the checkout (§6.2)
```

`machine.yaml` (`<ACC_HOME>/machine.yaml`, next to `profiles:`) gains:

```yaml
homes:
  - id: acme-web
    dir: /Users/me/.acc/home/acme-web    # or the local folder given to acc home add
    url: git@github.com:acme/acc-home.git
    ref: main
    sha: 4f1c2e9…                        # the commit ACC last applied
```

### 4.3 Git use

ACC runs `git` only in `acc home add`, `acc home pull` and `acc home init`: `clone --depth 1 --branch <ref>`,
`fetch`, `log --oneline <sha>..FETCH_HEAD`, `diff --stat` and `merge --ff-only`. `acc home memory propose` runs
`diff --stat` on the checkout to show what it wrote. It never commits or pushes. A pull
that cannot fast-forward (the person edited the clone) is reported and left alone. `acc sync` and the MCP server read
files from the checkout and never call git on it, so sync stays fast and works offline.

A home registered from a local folder (`acc home add ~/work/acc-home`) is read as it is on disk, including uncommitted
edits: that is the editing workflow. `sha` is then informational.

---

## 5. Data model

```sql
CREATE TABLE IF NOT EXISTS workspace_homes (
  workspace_id text PRIMARY KEY NOT NULL,
  home_id text NOT NULL,
  manifest_id text NOT NULL,
  matched_by text NOT NULL CHECK (matched_by IN ('remote', 'folder', 'manual')),
  applied_sha text,                 -- home commit whose manifest values were last applied
  updated_at text NOT NULL
);
```

`MIGRATION` in `packages/db/src/client.ts`, `CREATE TABLE IF NOT EXISTS`. `acc workspace merge` and
`acc workspace delete` move or drop the row like the other per-workspace tables. Memories imported from a home
(§6.1) use the existing `memories` table with `origin_method = 'home'`.

---

## 6. Shared memory

### 6.1 Reading

`memory/<id>.jsonl` and `memory/global.jsonl` hold one exported memory per line, in the record shape of
`acc memory export --format json` (`EXPORT_FORMAT = 'acc-memory'`). On `acc home add` and each `acc home pull`, ACC
imports them through the existing `acc-json` path of `packages/db/src/memory/import.ts`, with:

- `origin_method = 'home'` and `status = 'active'`, since publishing (§6.2) is a review step;
- `origin_workspace` set to the local workspace that matched the manifest id;
- the existing duplicate check on `text_norm` and `type`, so a re-import adds nothing;
- removal of `home` memories whose line disappeared from the file.

`memory_forget` on a `home` memory only flags it locally (as for any memory not saved in the current chat). Fixing it
for everyone is an edit to the home repo.

### 6.2 Publishing

`acc home memory propose` writes the person's `active` memories of the member workspaces (and, with `--global`, global
ones) that are not yet in the home files into `memory/*.jsonl` of the checkout, after the redaction memories already
get at store time, and prints the `git diff --stat`. The person reviews, commits and opens a pull request in their own
tool. Repo memories of a workspace that matches no manifest are never offered, and nor are `pending` ones.

---

## 7. Security and trust

### 7.1 What a home can change

Everything in a home repo becomes instructions to agents or settings of the person's sync, so a home is as trusted as
the person who controls its git remote. ACC makes that explicit:

- `acc home add` shows the remote, the files per folder and the rules marked `alwaysApply`, and asks before it applies
  anything.
- `acc home pull` shows the commit list and the changed files, and asks unless `--yes`.
- The dashboard marks home items with their home id, so a person can see where an agent instruction came from.

### 7.2 What a home cannot contain

No hooks, MCP servers, `registry/tools/` definitions or scripts. A home with `registry/hooks/`, `registry/mcp/` or
`registry/tools/` gets a lint error and those folders are ignored. These are the parts of ACC that run code on the
machine; adding them from a shared repo needs its own trust design (§10). A home cannot unlock a locked base rule
(§3.1).

### 7.3 Paths

All reads use `joinInside` and `resolveInside` (exported from `@acc/core` as `joinInside` and `resolvePathInside`,
`packages/core/src/fs/safe-path.ts`), so a symlink or `..` in a home cannot make ACC read outside the checkout.

---

## 8. Dashboard

- **Settings → Homes** (**new** page): added homes, their remote, ref, applied sha and whether a pull is waiting, with
  Add, Pull and Remove behind the confirm dialog (`design-system.md` §15).
- **Workspaces → a workspace**: a "Home" line with the manifest id, how it matched, and the fields where this machine
  differs from the manifest, with "Use manifest values".
- **Library**: a source filter `home:<id>` next to registry and library.

Routes: `GET /api/v1/homes`, `GET /api/v1/homes/workspaces/:id`, `POST /api/v1/homes/add`, `POST /api/v1/homes/pull`,
`POST /api/v1/homes/remove` and `POST /api/v1/homes/reset` (**new**). `add` and `pull` take `mode: preview` (show what
would happen, write nothing) or `mode: commit`; a commit names the commit the preview showed (`sha`, `to`) and is refused
when the remote moved since. The write routes use the existing origin checks of `packages/server/src/security.ts`. The
Library source filter covers Rules, Skills and Prompts; Agents is left out because the team preview resolves roles from
the base registry.

---

## 9. Test plan

- **Layers** (`packages/core/src/config/home.test.ts`, **new**): home rule replaces a base rule; a locked base rule
  cannot be replaced; local project rule wins over home project rule; library item hidden by a home item with the same
  id.
- **Matching**: SSH, HTTPS and `git@` remotes normalize to the same `host/path`; folder fallback; two matching homes
  give a doctor error.
- **Settings**: manifest values fill only unset choices; a later machine choice survives `acc home pull`;
  `acc home reset` restores them.
- **Memory**: import is idempotent; a removed line removes the `home` memory; `propose` never writes a redacted secret.
- **Security**: a home with `registry/hooks/` is refused; a symlink to `/etc` inside a home is not followed.
- **Performance**: `acc sync` on a fixture with a 200-file home stays within 50 ms of the run without it.

All tests use the temp `ACC_HOME` of `vitest.setup.ts` and local bare repos as remotes; no network.

---

## 10. Rollout

| Phase | PR | Contents |
| --- | --- | --- |
| 1 | `feat(core): Read a home repo as a registry layer` | `acc.home.yaml` schema, `RegistryLayers`, locked-rule protection, `home:` source paths, `acc home add|list|remove` for local folders. |
| 2 | `feat(cli): Match repos to home workspace manifests` | Manifest schema, remote matching, `workspace_homes`, manifest defaults in sync, `acc home status|attach|detach|reset|init`. |
| 3 | `feat(cli): Clone and pull home repos` | Git clone, pull with preview, `sha` tracking, offline sync. |
| 4 | `feat(db): Share memories through a home repo` | Import, removal, `acc home memory propose`. |
| 5 | `feat(dashboard): Show homes and their workspaces` | Settings → Homes, workspace Home line, Library source filter. |

`docs/features/en/workspaces.md`, `library.md`, `memory.md`, `settings.md` and their `vi/` copies are updated with each
phase. `source.type: center` in `accConfigSchema` stays reserved; homes do not use it.

---

## 11. Open questions

1. **Hooks and MCP servers from a home.** Teams will want to share an MCP server list. That needs a per-machine
   approval of each command and its secrets (`tool-gateway.md` §9). Left for after 0.3.0.
2. **Several homes per workspace.** A personal home plus a team home for the same repo would need an order between
   them. This version allows one home per workspace; the personal layer is the existing machine-level
   `<ACC_HOME>/library` and `<ACC_HOME>/project`.
3. **Workspace id from the manifest.** Using the manifest id as the ACC workspace id would remove the folder-name
   problem for good, but changes ids in `acc.db`. Decided after phase 2, with `acc workspace merge` as the migration.
