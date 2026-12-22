---
title: Workspaces and repo catalog
order: 3
icon: folder
summary: Register repos, see sync and drift status, set per-repo rules, skills and tools, and disable or delete repos.
---

# Workspaces and repo catalog

A workspace is a git repo registered with ACC. ACC stores workspaces in the `workspaces` table of `~/.acc/acc.db`, writes rules into the repo with `acc sync`, and tracks the hash of every file it wrote.

## Workspace list

Description: A table of every registered repo. Each row has a status (`Drift`, `Error`, `Syncing`, `Synced`, `Disabled`), the id and path of the repo, icons for the enabled adapters (Cursor, Kiro, AGENTS.md, Claude Code, Codex), content mode, delivery, rules version, last sync and the machine that synced. Click a row to open the workspace page. There is a search box (by id, path or machine), status filter chips (`All`, `Drifted`, `Synced`, `Disabled`), an adapter filter and sorting (`Drifted first`, `Name`, `Last sync`). Each row has a **Sync** button, a disable button and a delete button.

- **Where to open:** [Workspaces](/workspaces), the **Workspaces** menu. The **All repos** tab is the list, and the **Drift** tab is the list of drifted files.
- **CLI / MCP:** `acc status [repo]` lists the status of each file ACC manages. `acc sync [repo]` syncs one repo. There is no CLI command that lists workspaces with their status. MCP has `find_repo` (see the section Repo catalog for agents).
- **Settings:** The list of adapters enabled for the whole machine: [AI tools](/settings/ai-tools) (or `acc target list|enable <id>|disable <id>`). Adapters are not set per repo.
- **Limits:** If a registered path no longer exists on disk, the row shows `path not found` in red. The **Sync** button becomes **Retry** when the previous sync failed, and it is locked while the repo is syncing.

## Add a workspace

Description: The **Add workspace** dialog browses folders on the machine, picks a git repo, then registers it and syncs it right away (same as `acc sync <repo>`). If you pick a subfolder inside a repo, ACC uses the repo root. The workspace id is the repo folder name. The dialog has these options: **Adapters** (view only, set in AI tools), **Tools** (tools in `registry/tools`, installed at the pinned version into `~/.acc/tools` the first time they are enabled), **Delivery** (`local`: files stay out of git, `commit`: files are meant to be committed) and **Profile**. Click **Add and sync**. The result reports the number of files written, the number skipped because git tracks them and the number of errors.

- **Where to open:** The **Add workspace** button in [Workspaces](/workspaces). The link `/workspaces#add` opens the dialog directly (used in onboarding).
- **CLI / MCP:** `acc sync <repo> [--tools codegraph,archify] [--skip-tools] [--dry-run]`. For a new repo in the terminal, ACC asks you to choose tools, with the registry defaults preselected.
- **Settings:** `delivery` (`local` is the default, `commit` puts files in git), `profile` (set in `~/.acc/machine.yaml`, display only), default tools in `registry/tools/<id>.yaml`.
- **Limits:** You can browse and add only repos inside the home folder. A folder that is not inside a git repo is rejected. Each folder lists at most 500 children. To go further, type the path. The dialog rejects an invalid id (only letters, digits, `.`, `-`, `_`), a repo that is already a workspace, and an id already used by another repo.

## Workspace page

Description: The page of one repo. The top has a quick selector to switch to another repo (the tab stays the same), the status, path, branch, delivery, content mode, last sync time, a **Sync repo** button and the repo's latest handoff card (see [Handoff](./handoff.md)). Below are seven tabs: **Rules**, **AI tools**, **Drift**, **Sessions**, **Memory**, **Context budget**, **Spec Kit**. The open tab is kept in `?tab=`, and the default is `rules`.

- **Where to open:** The path `/workspaces/<id>`. Click a row in [Workspaces](/workspaces).
- **CLI / MCP:** `acc sync [repo]`, `acc status [repo]`, `acc restore [repo]`.
- **Settings:** None.
- **Limits:** An id that does not exist returns a 404 page. The **Drift**, **Sessions** and **Memory** tabs show a count next to the tab name when it is greater than 0.

## Rules and skills per repo

Description: The **Rules** tab lists the rules and skills that apply to the repo. Each row has a **Global** column (the global switch in Library), a **This repo** column with three choices `Inherit`, `On`, `Off`, a **Result** column (whether it is really on or off) and a **Decided by** column. The top of the tab shows the total number of rules on, off and the number of entries set by this repo, plus the repo's Spec Kit status. Filters: `All`, `On here`, `Set by this repo`. A locked rule (`Locked`) cannot be turned off. A repo's own rule (label `repo rule`) appears only in that repo. Changes are collected in a pending bar. Click **Apply & sync** to save them to `acc.db` and sync, or **Discard** to drop them.

- **Where to open:** [Workspaces](/workspaces) → choose a repo → **Rules** tab (`?tab=rules`).
- **CLI / MCP:** `acc rule list [--workspace <id>]`, `acc rule on|off|inherit <id> [--workspace <id>]`, `acc skill list|on|off|inherit <id> [--workspace <id>]`. These commands save the choice, then run `acc sync <repo>` to apply it. Repo-specific rules: `acc rules scan <workspace>` and `acc rules brief <workspace>`.
- **Settings:** Global switches in [Rules](/library/rules) and [Skills](/library/skills). `defaults.inject` in `acc.config.yaml` is not related to this section.
- **Limits:** The Spec Kit skill switch hides only ACC's copy and the MCP copy. It does not delete the skill from the repo. A repo's own rules are stored in `~/.acc/project/<workspace-id>/`, not in the registry.

## Project-only mode

Description: A switch in the header of the workspace page. When it is on, agents in this repo get only the repo's own rules, skills and memory, without your global ones. Use it for a repo that has its own standards, for example a company repo. Global means the registry rules, skills and prompts, and the memories with scope `global`. Not affected: the repo's own rules (`~/.acc/project/<id>/`), Spec Kit skills and tools chosen for the repo, locked rules such as the bootstrap rule, and the ACC MCP server itself. The picker **Keep these global items** lists the global rules, skills, prompts and pinned global memories you may keep, for example your commit rules. Turning the mode on or off, or changing the kept items, opens a dialog that first shows a dry run of the sync: the estimated tokens per agent before and after, and the files each agent would lose or get back. Nothing is written until you click the confirm button, which stores the setting and runs the sync. The sync only removes files ACC wrote and nobody edited; an edited file stays and is reported as kept. Turning the mode off writes the same files back. While the mode is on, the workspace row and the header show a **project-only** tag, the **Rules** tab marks global rows as hidden or kept, and the **Context budget** tab counts without the global items. The MCP tools `get_rules`, `get_skill`, `search`, `list_prompts`, `get_prompt` and the resources answer with project items and the kept ones only. Memory in the session-start block, `memory_search` and `resume_context` is limited to this repo's memories plus the kept global ones, and `memory_save` stores a memory as repo scope even when the agent asks for global.

- **Where to open:** [Workspaces](/workspaces) → choose a repo → the **Project-only mode** switch under the path (any tab).
- **CLI / MCP:** `acc workspace set <id> --project-only on|off [--keep <item,...>] [--yes]`. Without flags it prints the setting. `--keep` takes `rule:<id>`, `skill:<id>`, `prompt:<id>`, `memory:<id>` or a bare name that matches a rule, a skill or a prompt. The command prints the same preview as the dialog and asks before it syncs (`--yes` skips the question).
- **Settings:** Stored in `acc.db`: the columns `project_only` and `project_keep` of the `workspaces` table. Off for every workspace until you turn it on.
- **Limits:** The mode does not change the tools you enabled for the repo, the MCP servers in the MCP files, or files you wrote yourself. The MCP server lists its resources and prompts once when it starts, so restart the agent to refresh that list; the tools answer with the new setting at once. With `delivery: commit` the files are removed from the repo like any other managed file, so check what git tracks first.

## AI tools tab

Description: A table of the five adapters (Cursor, Kiro, AGENTS.md, Claude Code, Codex): whether the adapter is on or off, the files the adapter writes, and the repo's hook state (`Reporting` when the hook is sending data, `Silent` when the hook is installed but sends no reports, `Not installed`). Turn adapters on or off for all repos in Settings → AI tools.

- **Where to open:** [Workspaces](/workspaces) → choose a repo → **AI tools** tab (`?tab=tools`).
- **CLI / MCP:** `acc target list|enable <id>|disable <id>`, `acc hooks status [--json]` (see [Hooks and ingest](./hooks.md)).
- **Settings:** [AI tools](/settings/ai-tools).
- **Limits:** This page is view only. To change an adapter, go to Settings. The change applies to the whole machine.

## Context budget

Description: The **Context budget** tab shows how many tokens ACC puts into each enabled agent's context in this repo. It measures what a sync would write (a dry run of the same planner), per adapter. Each agent has one bar split into five parts: always-on rules, skill and rule descriptions (an agent loads only the name and description until it uses the item), MCP tool descriptions (the real tool list of the ACC server plus a fixed estimate for every other server in the MCP file), the memory block of the session start and the handoff block. A bar that reaches 80% of a limit turns to a warning, and above it to red; the state is also written as text. A warning row appears when a part or the total is over, or when one bundle (the registry, one Spec Kit source or one tool) gives an agent more than 10 skills. **Heaviest items** lists the top 10 items of the agent you pick: name, kind, tokens and last use. The **Never used** filter keeps rules and skills that were loaded for 14 days or more with no recorded use. **Load on demand** stops ACC writing the file of a rule or skill in this repo; the agent then gets its text from `get_rules` or `get_skill` over MCP. **Disable for this workspace** switches it off for the repo. Both actions open a dialog with the preview first: tokens per agent before and after, and the files the sync removes. Nothing is written until you click **Apply and sync**. Items loaded on demand are listed under the table with a button to write the file again. The result is cached per workspace and recomputed after a sync, a switch, a limit, a memory or a registry change (or with **Recompute**). One total per workspace per agent is stored each day for the trend line.

- **Where to open:** [Workspaces](/workspaces) → choose a repo → **Context budget** tab (`?tab=budget`). The [Overview](/) table has a **Context** column with the heaviest agent's total, read from the cache.
- **CLI / MCP:** `acc budget [workspace]`, `acc budget on-demand|restore|disable <rule|skill> <id>`, `acc budget thresholds` (see [CLI](./cli.md)). MCP `get_rules` returns the full text of a rule loaded on demand.
- **Settings:** The limits are in [Insights › Budget](/insights/budget). The estimator is a heuristic with an error of about 25%, not a real tokenizer.
- **Limits:** The numbers compare items, they are not a bill. A locked rule (the bootstrap rule) cannot be moved or disabled. Skills only count in the `files` content mode (in `hybrid` they are served over MCP). **Never used** needs telemetry on: a `get_rules` call counts as use of every rule it lists, so it is exact for skills only. The Overview total appears after the budget was computed once (the dashboard computes it in the background, one workspace at a time).

## Workspace tools

Description: The **Workspace tools** card is at the bottom of the **AI tools** tab. It lists the tools in `registry/tools` (for example CodeGraph, Archify, Spec Kit, Figma MCP) with the pinned version, the installed version and whether each is enabled for the repo. Tick or untick, then click **Save and sync**. Turning a tool off removes its MCP entry, skills and links from the repo. When you turn off a tool that has data in the repo, an extra checkbox lets you delete that data too (for CodeGraph it is `.acc/codegraph`).

- **Where to open:** [Workspaces](/workspaces) → choose a repo → **AI tools** tab → **Workspace tools** card.
- **CLI / MCP:** `acc tools list [--workspace <id>]`, `acc tools install <id>`, `acc tools enable <id...> --workspace <id>`, `acc tools disable <id...> --workspace <id> [--delete-data] [--yes]`, `acc sync [repo] --tools a,b`, `acc sync [repo] --skip-tools`. Tools marked `gateway: true` go through the MCP tools `acc_search_tool` and `acc_call_tool`.
- **Settings:** `registry/tools/<id>.yaml` (pinned version, install method, telemetry). Tools are installed into `<ACC_HOME>/tools/<id>/` (default `~/.acc/tools`).
- **Limits:** ACC never runs an install script: Spec Kit needs `uv`, which you install yourself. `acc doctor` reports a tool that is missing or differs from the pinned version.

## Drift

Description: Drift is a file that ACC wrote but whose current content differs from the stored hash (usually because of a hand edit). A repo's **Drift** tab lists each file with its `expected` and `actual` hash (first 7 characters) and a **Restore all** button. The [Workspaces](/workspaces) page has a **Drift** tab that combines all repos: select a file to see details, with a **Restore from source** button for that repo and **Restore all N** for everything. ACC stores only the hash, not the file content, so there is no line-by-line diff. Critical files such as the bootstrap rule are restored when a session starts. A file that git already tracks is skipped by ACC (`tracked-skipped`) and is not counted as drift.

- **Where to open:** [Workspaces](/workspaces) **Drift** tab (`#drift`), or `/workspaces/<id>?tab=drift`. The number of open drifts also appears on [Overview](/).
- **CLI / MCP:** `acc status [repo]`, `acc restore [repo]` (runs sync again to overwrite), `acc sync [repo] --dry-run`, `acc doctor`.
- **Settings:** `defaults.link: copy` forces writing copies instead of symlinks. The `line-endings` rule: the hash is computed after converting CRLF to LF.
- **Limits:** The **Copy diff**, **Open file** and **Contribute as PR** buttons are `soon` buttons and cannot be used yet. Sync and restore on the web accept only requests to `127.0.0.1`. For linked files, a file is replaced by a link only when it has not been edited by hand. A hand-edited file is reported as `kept-modified` and left as is.

## Repo Sessions tab

Description: A table of the repo's latest 20 sessions at most: tool and title, start time, rule source, number of calls, number of files and status. It has a link to each session's detail page and an **All sessions for this repo** link.

- **Where to open:** [Workspaces](/workspaces) → choose a repo → **Sessions** tab (`?tab=sessions`). The link to see all opens `/sessions?repo=<id>`.
- **CLI / MCP:** `acc sessions --ws <id>` (see [Sessions](./sessions.md)).
- **Settings:** None.
- **Limits:** Only 20 sessions are shown.

## Repo Memory tab

Description: Groups the repo's memory settings: the repo profile (`profile`, edited by hand, at most 500 bytes), two switches (memory on and `inject`), a table of the repo's recent memories with the number of memories that need review, the relationship graph and a link to open everything on the Memory page. Details are in the Memory doc.

- **Where to open:** [Workspaces](/workspaces) → choose a repo → **Memory** tab (`?tab=memory`). The full page is at [Memory](/memory).
- **CLI / MCP:** `acc memory help` lists the commands, for example `acc memory profile`, `acc memory on|off`. MCP: `memory_search`, `memory_save`, `memory_forget`.
- **Settings:** `acc handoff inject on|off --workspace <id>` and the per-repo memory switch win over `defaults.inject` in `acc.config.yaml`.
- **Limits:** The tab loads data only when it is opened.

## Spec Kit tab

Description: Lists the Spec Kit features found in the repo: id, phase (stage), a task progress bar (tasks done over total), the assigned agent or the agent of the most recently linked session, and the `clarify skipped` label when the spec passed the clarify step but `spec.md` has no Clarifications section. Each feature has a **Flow** link and a link to the feature's sessions, with at most 5 linked sessions.

- **Where to open:** [Workspaces](/workspaces) → choose a repo → **Spec Kit** tab (`?tab=speckit`). If the repo does not have Spec Kit installed, the Rules tab shows the install command.
- **CLI / MCP:** `acc speckit status [repo] [--all]`, `acc speckit install [repo]`, `acc workflow status [workspace] [--json]`. MCP: `get_workflow`.
- **Settings:** Turn on the Spec Kit tool for the repo in the **Workspace tools** card (off by default). Workflow: [Spec Kit defaults](/library/speckit/defaults).
- **Limits:** When there is no feature, the tab shows `No Spec Kit features found in this repo.`. `acc speckit install` needs `uv`.

## Disable and re-enable a workspace

Description: When a workspace is disabled, `acc sync` skips it (the automatic re-sync hook skips it silently). The files already written stay in the repo. The row of a disabled repo has an **Enable** button to turn it back on, and its status shows `Disabled`.

- **Where to open:** The stop button (square icon) in the action column of [Workspaces](/workspaces). The **Enable** button appears when the repo is disabled.
- **CLI / MCP:** `acc workspace disable <id>`, `acc workspace enable <id>`.
- **Settings:** None.
- **Limits:** Running `acc sync <repo>` by hand on a disabled repo shows the message `the workspace is disabled` when `--if-registered` is used.

## Delete and restore a workspace

Description: Deleting a workspace removes the files ACC wrote into the repo (files you edited by hand are kept and reported as `kept-modified`), removes the repo from the hook files, then hides the repo's sessions, memories and history. The data is permanently deleted after 30 days (`TRASH_DAYS`). Before that you can restore it, then run `acc sync <repo>` to write the files again. Delete always asks for confirmation.

- **Where to open:** The trash button in the action column of [Workspaces](/workspaces). The web has no restore button.
- **CLI / MCP:** `acc workspace delete <id> [--yes]` (without `--yes` it only prints a warning), `acc workspace deleted` (lists them, with the permanent deletion date), `acc workspace undelete <id>`.
- **Settings:** None.
- **Limits:** 30 days, fixed in code. Restore is available only through the CLI. A repo that is no longer on disk can still be deleted, and in that case there is nothing to clean up on disk.

## Merge a workspace

Description: A repo that was moved or cloned again shows up twice: the old row says "path not found" and holds all the knowledge and history, the new row is almost empty. **Merge into...** moves the data of the old workspace into the new one. A dialog asks for the target (the workspace with the same repo name or git remote is suggested first), then lists the groups of data with their row counts, all ticked: **Memories** (repo memories and the memory settings), **Profile and content** (project profile, content switch), **Handoffs**, **Sessions** (with their events, files and content), **Drift history**, **Sync and MCP history**, **Rules, skills and tools** (switches and tool choices), **Spec Kit** (features and flow choices). Where both workspaces already hold the same setting, you pick which one stays (the target by default). You can turn the old workspace off afterwards (default) or delete it (a confirm dialog, then the 30-day trash). A last step names the database backup that is taken first. The result shows what moved and the backup path. Stored absolute paths that start with the old folder (session folder, files, drift paths) are rewritten to the new folder. Memories that both sides already say are not duplicated: the stronger copy stays and the other becomes `superseded` by it, with a `merge` version; pending memories stay pending. Running the merge again moves nothing. All changes happen in one transaction, so a failure leaves the database as it was.

- **Where to open:** The **Merge into...** button (arrows icon) in the action column of [Workspaces](/workspaces). It is highlighted on a row whose path no longer exists.

Load overrides are included with rules, skills and tools: when both workspaces have an override for the same item, the target wins. The home match of the old workspace (`workspace_homes`) moves with the switches, and the target keeps its own if it has one. Budget snapshots and caches are derived data and are not merged; the target cache is invalidated so its budget is recomputed.

- **CLI / MCP:** `acc workspace merge <from> <to> [--only memories,profile,handoffs,sessions,drift,history,switches,speckit] [--dry-run] [--json] [--use-source <conflicts>] [--keep-source] [--remove-source --yes]`. `--dry-run` prints the plan (counts, conflicts, what stays behind) and changes nothing.
- **Settings:** None. The backup goes to `~/.acc/backup/acc.db.before-workspace-merge-<time>`.
- **Limits:** What stays on the old workspace: file hashes (`managed_files`), hook health, the Spec Kit install index and the repo graph (entities and edges). They describe files at the old path and are rebuilt by `acc sync <new repo>` and `acc rules scan <new>`. Text stored inside saved chats is not rewritten. Handoff files in `~/.acc/handoff/` are regenerated from the database. A workspace cannot be merged into itself.

## Home repo

Description: A home repo is a folder (usually a git repo) with an `acc.home.yaml` file that holds rules, skills, prompts and role presets shared by a group of repos. ACC reads it as a layer on top of the packaged registry: a home item with the same id replaces the packaged one, except a locked rule (the bootstrap rule and any other `locked: true` rule), which always stays the packaged one. Items from a home show a `home:<home id>/<path>` source path. `acc home add` shows what the folder holds and which rules apply on every prompt (`alwaysApply`), and asks before it registers the folder in `machine.yaml`. This release reads a local folder as it is on disk, including edits you have not committed. A git URL is cloned shallow (`--depth 1`) into `<ACC_HOME>/home/<id>/`; `acc home pull` fetches it, shows the new commits and changed files, and fast-forwards after you agree, and `machine.yaml` keeps `url`, `ref` and `sha` (the commit last applied). ACC runs `git` only in `acc home add` and `acc home pull` and never commits or pushes; `acc sync` and the MCP server only read files in the checkout, so they work offline. A home cannot hold hooks, MCP servers or tool definitions: `registry/hooks`, `registry/mcp` and `registry/tools` make `acc home add` refuse the folder and `acc lint` report an error. Links that lead outside the home folder are never followed.

A home also holds one **workspace manifest** per repo in `workspaces/<id>.yaml`: `id`, `match` (`remotes`, a list of git remotes in any spelling, and `folder`, a folder name used when no remote matches), and optional `group`, `profile`, `targets`, `tools`, `contentMode`, `rules` and `skills` (each with `on` and `off` lists of ids) and `team`. `acc sync` finds the manifest of a repo: it normalizes every git remote of the clone (`git@github.com:acme/shop.git`, `https://github.com/acme/shop` and `ssh://git@github.com/acme/shop.git` are the same `github.com/acme/shop`) and looks for a manifest that lists one, across all added homes; with no remote match it tries `match.folder` against the folder name. If two manifests match, ACC applies neither, `acc sync` prints a warning and `acc doctor` reports an error, until you pick one with `acc home attach`. The match is recorded per workspace (`workspace_homes`), the workspace id stays the folder name, and the home's rules, skills, prompts and role presets, plus its `project/<manifest id>/` rules, join the registry of that repo in `acc sync` and in the MCP server.

Manifest values are defaults, not orders. A choice you make on this machine always wins: `profile` fills only a workspace with no profile, `tools` applies once to a workspace with no stored tool choice, and `rules` and `skills` switches are written only for items this workspace has no switch for. `targets` narrows the targets written for the repo (a target the machine did not choose is still not written) and `contentMode` replaces the `acc.config.yaml` default for that repo. `acc home status` lists where this machine differs from the manifest and `acc home reset` takes the manifest values again.

A home can also share memories: `memory/global.jsonl` and `memory/<manifest id>.jsonl`, one memory per line. `acc home add` and `acc home pull` add new lines as active memories (source `home`) in the workspace that matches the manifest, and forget the memories whose line was removed; `acc home memory import` repeats that for a local folder you edited. `acc home memory propose` writes your own active memories into those files so you can commit them. It works only when `acc.home.yaml` sets `memory.publish: confirmed`. Details are in [Memory](./memory.md).

In the dashboard, [Settings → Homes](/settings/homes) lists the added homes and offers Add, Pull and Remove behind a confirm dialog. The page of a workspace has a **Home** line when a home describes the repo. It names the home and manifest that matched, how they matched (git remote, folder name or attached by hand) and the fields where this machine differs from the manifest, with a **Use manifest values** button that does what `acc home reset` does. Details are in [Settings](./settings.md).

- **Where to open:** [Settings → Homes](/settings/homes), and the **Home** line at the top of a [workspace page](/workspaces).
- **CLI / MCP:** `acc home add <path|git-url> [--ref <branch|tag>] [--yes]`, `acc home list [--json]`, `acc home pull [<id>] [--yes]`, `acc home remove <id> [--delete] [--yes]`, `acc home status [<workspace>] [--all] [--json]`, `acc home attach <workspace> <home> [--manifest <id>]`, `acc home detach <workspace>`, `acc home reset <workspace>`, `acc home init <dir> [--id <id>]`, `acc home memory propose [<id>] [--workspace <ws>] [--global]`, `acc home memory import [<id>]`. `acc sync` prints the matched manifest. `acc lint` checks every added home and its manifests, and `acc doctor` reports a repo that matches several homes.
- **Settings:** The `homes:` list in `~/.acc/machine.yaml`, written by `acc home add`. The folder itself holds `acc.home.yaml` (`schemaVersion: 1`, `id`, and optional `title`, `groups`, `defaults` with `targets` and `tools` that fill what a manifest leaves out, `memory.publish`) and `workspaces/*.yaml`.
- **Limits:** Git never asks for a password: use an SSH key or a git credential helper; a URL that holds a password or token is refused. `acc home pull` leaves a clone alone when it has local edits, when the remote history was rewritten, or when the new commit holds `registry/hooks`, `registry/mcp`, `registry/tools`, or an `acc.home.yaml` that is broken or renamed. `acc home remove` never deletes a local folder; `--delete` only deletes a clone that `acc home add` made in `<ACC_HOME>/home/`. A home rule cannot be `locked`, and a manifest cannot switch off a locked rule. `acc home detach` forgets the recorded match, but a repo that still matches by remote or folder is recorded again by the next `acc sync`; a match picked with `acc home attach` stays until detached. `acc home reset` writes the values into the database and does not sync: run `acc sync` afterwards. `targets` and `contentMode` are read from the manifest at every sync, so they are not stored and `reset` has nothing to restore for them. `team` and `group` are recorded and shown only. `acc home init` never overwrites a file.

## Repo catalog for agents

Description: ACC builds the repo catalog from the `workspaces` table. It stores no copy and does not copy CodeGraph databases. The MCP tool `find_repo` returns the list of registered repos, each with `id`, `path`, `disabled` and `codegraph` (`status`: `present`, `missing` or `repo-missing`, plus `indexPath` and `projectPath`). The agent takes `projectPath` and then calls the CodeGraph tools (`codegraph_search`, `codegraph_explore`, `codegraph_node`). The index is looked up at `<path>/.codegraph/codegraph.db`, then `<path>/.acc/codegraph/codegraph.db`. A disabled repo stays in the list with `disabled: true`.

- **Where to open:** There is no web page.
- **CLI / MCP:** The MCP tool `find_repo` with the parameter `query` (optional, filters by `id`, case-insensitive, partial match). There is no separate CLI command.
- **Settings:** Use `ACC_HOME` to point to a different `acc.db`.
- **Limits:** The tool does not open `codegraph.db` and does not return lists of functions or symbols. If there is no `acc.db` or no workspace yet, it returns `{ "repos": [] }`. Results are sorted by `id`.

## Not yet available

- A web page for the repo catalog (deliberately not built).
- The `find_function` and `find_services` tools and a skill for the repo catalog (decided not to build).
- Line-by-line diff for drifted files, and the **Copy diff**, **Open file** and **Contribute as PR** buttons (currently `soon` buttons on the Workspaces page).
- Restoring a deleted workspace on the web (only `acc workspace undelete` exists).

### Gateway

Use the AI tools tab to preview changes and pin native items. Context budget compares the native total with the plan and shows median fetch tokens over 14 days. Set `defaults.gateway: on` for new workspaces. Always-on rules remain native by default. Confirm with `--yes` after reviewing the preview. Pinning a server can expose credentials in local files.

```sh
acc gateway status --workspace demo
acc gateway on --workspace demo --dry-run
acc gateway off --workspace demo
acc gateway pin skill review --workspace demo
acc gateway unpin skill review --workspace demo
acc gateway stubs off --workspace demo
```
