---
title: CLI reference
order: 12
icon: term
summary: Every `acc` command, subcommand, flag, environment variable and exit code of the CLI.
---

# CLI reference

This page lists every `acc` command by group, taken from `CLI_HELP` and the `*_USAGE` strings in `packages/cli/src`. A command with no arguments, or with the `--help` / `-h` flag, prints the help table. An unknown command prints `Unknown command` and exits with code 1.

## Global options and environment variables

Description: `--registry <dir>` (or `--registry=<dir>`) selects the ACC root folder (the folder that holds `acc.config.yaml` and `registry/`) for the running command. The flag is removed from the argument list and written to `ACC_REGISTRY`, so child processes see it too. See also [Install](./install.md) and [General settings](./settings.md).

- **Where to open:** None
- **CLI / MCP:** `acc --registry <dir> <command>`, `acc --help`
- **Settings:** Order in which the ACC root folder is looked up: (1) `ACC_REGISTRY`, then `ACC_ROOT`; if set, that folder must contain `acc.config.yaml`, otherwise the command reports an error; (2) `accPath` in `<ACC_HOME>/machine.yaml`; (3) the packaged `pack/` copy inside the package; (4) walking up from the current folder; (5) the clone that contains the running module. Other variables: `ACC_HOME` (default `~/.acc`, holds `acc.db`, `machine.yaml`, `tools/`, `archify/`, `project/`), `ACC_WEB_URL` (dashboard address that `acc run` uses to print the permission approval link, default `http://127.0.0.1:3456`).
- **Limits:** `--registry` needs a value that does not start with `--`, otherwise the command reports the error `--registry needs a folder with acc.config.yaml and registry/`. `ACC_REGISTRY` wins over `ACC_ROOT` when both are set.

## `acc init`

Description: Creates `machine.yaml` and `acc.db` in `ACC_HOME`, then installs the user-level MCP entry for every enabled target. See [Install](./install.md).

| Syntax | What it does |
| --- | --- |
| `acc init` | Writes the machine info, then runs the user-level install (one MCP entry, hook, handoff rule in the home folder) |
| `acc init` in a terminal | Shows a checkbox menu of Cursor IDE, Cursor CLI, Kiro IDE, Kiro CLI, Claude Code, Codex and Hermes. Detected tools are ticked and marked `(detected)`, the others `(not installed)`. Arrows or `j`/`k` move, space toggles, `a` toggles all, Enter confirms, Esc or Ctrl+C cancels and writes nothing. A short summary of what will be written follows |
| `acc init --no-menu` | Skips the menu and uses detection. The menu is also skipped with `--target`, `--yes`, `--json`, `CI` set, or when stdin or stdout is not a terminal |
| `acc init --target cursor,kiro` | Sets up exactly these tools, installed or not. Without it, only the tools found on this machine are set up and the others print `skip <tool> (not installed)` |
| `acc init --no-user` | Writes only the machine info, skips the user-level install |
| `acc init --dry-run` | Applies only to the user-level install step: prints the result without writing |

- **Where to open:** None
- **CLI / MCP:** `acc init`
- **Settings:** `ACC_HOME`, `ACC_ROOT`, `ACC_REGISTRY`
- **Limits:** If the user-level install step fails, the command prints `user install skipped: ...` to stderr and keeps the machine info it already wrote. Running it again changes nothing when everything already matches.

## `acc sync`

Description: Writes rules, skills, prompts and MCP config into the repo in each agent's format, and records hashes to detect drift. See [Workspace](./workspaces.md) and [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc sync [repo]` | Syncs the repo (default: the current folder) |
| `acc sync [repo] --dry-run` | Prints the list of files that would change, writes nothing |
| `acc sync [repo] --quiet` | Prints nothing, not even errors (errors are swallowed) |
| `acc sync [repo] --if-registered` | Skips if the repo is not registered or the workspace is disabled |
| `acc sync [repo] --tools codegraph,archify` | Chooses the tools for the workspace (also accepts `--tools=a,b`) |
| `acc sync [repo] --skip-tools` | Leaves the tool layer alone |
| `acc sync --user` | One-time install in the home folder for every repo (Cursor, Kiro), no `[repo]` needed |
| `acc sync --user --dry-run` | Same as above but writes nothing |

- **Where to open:** [Workspaces](/workspaces), the sync button on the repo page
- **CLI / MCP:** `acc sync`; MCP has `sync_status`
- **Settings:** `defaults.delivery` (`local` or `commit`), `defaults.link`, `defaults.inject` in `acc.config.yaml`
- **Limits:** For a new workspace in a terminal with a TTY (no `--quiet`, no `--dry-run`), the command asks which tools to enable. After a real sync, the command ensures the handoff and reconciles promoted drafts. `acc sync --user --quiet` prints nothing. Files already tracked by git are not written.

## `acc status`

Description: Lists the state of every file ACC manages in the repo (hash matches or drift). See [Workspace](./workspaces.md).

| Syntax | What it does |
| --- | --- |
| `acc status [repo]` | Prints `<state> <path>` for each file; `no managed files` if empty |

- **Where to open:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc status`
- **Settings:** None
- **Limits:** Read-only, it does not change files.

## `acc restore`

Description: Restores the files ACC manages to the content it wrote, discarding hand edits. See [Workspace](./workspaces.md).

| Syntax | What it does |
| --- | --- |
| `acc restore [repo]` | Restores drifted files, prints `restored <workspace> (<n> files)` |

- **Where to open:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc restore`
- **Settings:** None
- **Limits:** This command has no `--dry-run` flag of its own.

## `acc workspace`

Description: Disables, enables, deletes, restores and merges registered workspaces, and sets project-only mode. See [Workspace](./workspaces.md).

| Syntax | What it does |
| --- | --- |
| `acc workspace disable <id>` | Stops syncing the repo, files stay as they are |
| `acc workspace enable <id>` | Syncs again |
| `acc workspace delete <id> --yes` | Removes the ACC files written into the repo, removes it from the hooks, hides its sessions, memory and history for 30 days, then deletes them for good |
| `acc workspace undelete <id>` | Brings a deleted workspace back within 30 days (then run `acc sync <repo>`) |
| `acc workspace deleted` | Lists deleted workspaces, their deletion date and their permanent-deletion date |
| `acc workspace set <id> [--project-only on\|off] [--keep <item,...>] [--yes]` | Project-only mode: agents get only the repo's own rules, skills and memory. Shows the setting, or previews the sync (tokens and files per agent), asks, stores and syncs. See [Project-only mode](./workspaces.md#project-only-mode) |
| `acc workspace merge <from> <to> [--only <cats>] [--dry-run] [--json] [--keep-source]` | Moves the data of an old workspace into the new one after a database backup. `--only` takes a comma list of `memories`, `profile`, `handoffs`, `sessions`, `drift`, `history`, `switches`, `speckit`. `--dry-run` prints the plan and changes nothing. `--use-source <conflicts>` keeps the old side where both hold a setting. `--remove-source --yes` also deletes the old workspace |

- **Where to open:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc workspace disable`, `acc workspace enable`, `acc workspace delete`, `acc workspace undelete`, `acc workspace deleted`, `acc workspace set`, `acc workspace merge`
- **Settings:** None
- **Limits:** The trash keeps items for 30 days (`TRASH_DAYS`). `acc workspace delete` needs `--yes` (see the exit codes section). An unknown id reports the error `Unknown workspace`. A missing id or a wrong subcommand prints the usage. `acc workspace merge` refuses to merge a workspace into itself, rejects an unknown category or conflict name, and `--remove-source` needs `--yes`. Details: [Merge a workspace](./workspaces.md).

## `acc home`

Description: Registers, lists, pulls and forgets home repos: folders or git repositories with an `acc.home.yaml` that hold rules, skills, prompts and role presets shared by a group of repos. See [Home repo](./workspaces.md#home-repo).

| Syntax | What it does |
| --- | --- |
| `acc home add <path\|git-url> [--ref <branch\|tag>] [--yes]` | A folder: checks it, shows what it holds and the rules that apply on every prompt, asks, then adds it to `homes:` of `machine.yaml`. A git URL: clones it (`--depth 1`, at `--ref` or the default branch) into `<ACC_HOME>/home/<id>/`, shows the same preview with the commit, asks, then adds it with `url`, `ref` and `sha`. Without a terminal and without `--yes` it adds nothing and removes the clone |
| `acc home list [--json]` | Lists the homes with their folder, remote, ref and commit, their counts and whether the folder is still there |
| `acc home pull [<id>] [--yes]` | Fetches a cloned home (every cloned home without `<id>`), shows the new commits and the changed files, asks, then fast-forwards and records the new `sha`. It leaves a clone alone when it has local edits, when the remote history was rewritten, or when the new commit holds `registry/hooks`, `registry/mcp` or `registry/tools`, or an `acc.home.yaml` that is broken or renamed. Without a terminal and without `--yes` it only shows the preview |
| `acc home remove <id> [--delete] [--yes]` | Forgets the home. A local folder is never deleted. `--delete` also deletes a clone that `acc home add` made in `<ACC_HOME>/home/`, after asking |
| `acc home status [<workspace>] [--all] [--json]` | Shows the home manifest a workspace matched (default: the repo you are in; a folder that is not registered yet is shown as it would match) and where this machine differs from it. `--all` prints one line per registered workspace |
| `acc home attach <workspace> <home> [--manifest <id>]` | Uses this home for the workspace even when another one matches. The manifest is the one that matches the repo, or `--manifest`. It stays until `acc home detach` |
| `acc home detach <workspace>` | Forgets the recorded match. A repo that still matches by remote or folder is recorded again by the next `acc sync` |
| `acc home reset <workspace>` | Writes the manifest's profile, tool choices and switches into this machine again. Run `acc sync` afterwards |
| `acc home init <dir> [--id <id>]` | Writes a starter home: `acc.home.yaml` and one manifest per registered workspace (git remotes, folder name, profile, enabled tools). Never overwrites a file |
| `acc home memory propose [<id>] [--workspace <ws>] [--global]` | Writes your `active` memories of the repos that match a manifest of the home, and are not yet in it, into `memory/<manifest id>.jsonl` of the checkout (`--workspace` limits it to one workspace, `--global` adds your global memories to `memory/global.jsonl`), and prints `git diff --stat` when the home is a git repo. It needs `memory.publish: confirmed` in `acc.home.yaml`. You review, commit and open a pull request yourself |
| `acc home memory import [<id>]` | Reads the memory files of a home again (every home without `<id>`): adds the new lines as `active` memories with source `home` and forgets the memories whose line is gone. `acc home add` and `acc home pull` run it for you; use this one after you edit a local folder, or after `acc sync` registered a repo that was waiting |

- **Where to open:** There is no web page yet.
- **CLI / MCP:** `acc home add`, `acc home list`, `acc home pull`, `acc home remove`, `acc home status`, `acc home attach`, `acc home detach`, `acc home reset`, `acc home init`, `acc home memory`
- **Settings:** None
- **Limits:** Needs `acc init` first. `--ref` applies to a git URL only. ACC runs `git` only in `add` and `pull` (`clone`, `fetch`, `log`, `diff --stat`, `merge --ff-only`); it never commits or pushes, and `acc sync` and the MCP server read the checkout without calling git, so they work offline. Git never asks for a password: use an SSH key or a git credential helper, and a URL that holds a password or token is refused. The folder must hold a valid `acc.home.yaml` and no `registry/hooks`, `registry/mcp` or `registry/tools`, its rules must not replace a locked rule, and its manifests must parse. A duplicate id, URL or folder is refused; a remote that another home also claims is a warning. `attach`, `detach` and `reset` need a registered workspace (`acc sync <repo>` first) and `reset` needs a home that matches. `acc home init` refuses a folder that already has an `acc.home.yaml`. `acc home pull` of a local folder is an error, and without an id it skips local folders. `acc home add` and `acc home pull` also read `memory/*.jsonl` of the home and add its lines as memories (see [Memory](./memory.md)); `acc home memory propose` runs `git diff --stat` on the checkout and nothing else, and ACC never commits or pushes it.

## `acc budget`

Description: Shows how many tokens ACC puts into each agent's context for a workspace, and moves rules and skills to on-demand loading. See [Workspaces](./workspaces.md).

| Syntax | What it does |
| --- | --- |
| `acc budget [workspace] [--agent <id>] [--json] [--fresh]` | Tokens per agent and part, the 10 heaviest items and the warnings. `--fresh` skips the cache |
| `acc budget on-demand <rule\|skill> <id> [--workspace <id>] [--yes]` | Stops writing the file; the agent loads it over MCP. Shows the preview, asks, then syncs |
| `acc budget restore <rule\|skill> <id> [--workspace <id>] [--yes]` | Writes the file again |
| `acc budget disable <rule\|skill> <id> [--workspace <id>] [--yes]` | Switches the item off for the workspace (same as `acc rule off <id> --workspace <id>`) |
| `acc budget thresholds [--set rules=5000 --set total=15000] [--reset]` | Shows or edits the limits (0 switches one off) |
| `acc budget help` | Prints the usage |

- **Where to open:** [Workspaces](/workspaces) → **Context budget** tab; [Insights › Budget](/insights/budget) for the limits; [Settings › Budget](/settings/budget) to edit the thresholds
- **CLI / MCP:** `acc budget`, `acc budget on-demand`, `acc budget restore`, `acc budget disable`, `acc budget thresholds`, `acc budget help`; MCP `get_rules` and `get_skill` serve what is loaded on demand
- **Settings:** the limits in `acc.db` (`context_budget_settings`); `defaults.contentMode` decides which rules and skills are files at all
- **Limits:** The workspace is the id, a path, or the current folder. Without a terminal and without `--yes` a change only prints its preview. Locked rules cannot be moved. Token counts are a heuristic (about ±25%).

## `acc install`

Description: Installs a skill, rule, prompt or MCP server from a GitHub URL, a `SKILL.md` link, an `npx` command, MCP JSON, a local path or an archive, after a preview. Removed and replaced items go to a 30-day trash. See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc install <input> [--workspace <id,...>] [--on-demand] [--select <kind:id,...>] [--rename <kind:id=new-id>] [--replace <kind:id>] [--dry-run] [--yes] [--json] [--sync]` | Reads the source, prints the preview (files, tokens, agents, safety, clashes), asks, then installs. `--dry-run` only previews. `--json` needs `--yes` or `--dry-run`. Quote an `npx` command or MCP JSON |
| `acc install list [--json]` | What was installed, from where, and which items have an update |
| `acc install check [--force] [--json]` | Asks the sources for newer versions (an item at most once a day, `--force` skips that) |
| `acc install update <kind:id> [--yes]` | Shows the diff, asks, then replaces the item. The old copy goes to the trash |
| `acc install help` | Prints the usage |

- **Where to open:** [Library › Installed](/library/installed) and the box at the top of the Library
- **CLI / MCP:** `acc install`, `acc install list`, `acc install check`, `acc install update`, `acc install help`. No MCP tool.
- **Settings:** `<ACC_HOME>/library/` (content and `installed.json`); `ACC_INSTALL_CODELOAD_URL`, `ACC_INSTALL_RAW_URL`, `ACC_INSTALL_API_URL` replace the GitHub hosts
- **Limits:** Nothing downloaded is run: an `npx` command and MCP JSON are only parsed and saved. Without a terminal and without `--yes` the command prints the preview and installs nothing. A clash with the registry cannot be replaced, only renamed. Replacing needs `--replace <kind:id>` and `--yes`. `--sync` runs `acc sync` for the chosen workspaces (all workspaces for a global install).

## `acc uninstall`

Description: Moves an item that quick install added to the trash. See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc uninstall <kind:id> [--yes]` | Asks, then moves the item to the trash and removes its workspace switches. `kind` is `skill`, `rule`, `prompt` or `mcp` |

- **Where to open:** [Library › Installed](/library/installed)
- **CLI / MCP:** `acc uninstall`. No MCP tool.
- **Settings:** None
- **Limits:** only items listed by `acc install list`. Run `acc sync` afterwards to take the item out of repos. Restore it with `acc trash restore`.

## `acc trash`

Description: Lists, restores and purges the library trash of installed items. It is separate from the workspace trash of `acc workspace delete`. See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc trash list [--json]` | Items in the trash, why, and the day they stop being restorable |
| `acc trash restore <trash-id>` | Puts the item back with its switches |
| `acc trash purge [--all] [--yes]` | Deletes entries older than 30 days; `--all` deletes everything (asks first) |

- **Where to open:** [Library › Trash](/library/trash)
- **CLI / MCP:** `acc trash list`, `acc trash restore`, `acc trash purge`. No MCP tool.
- **Settings:** the 30 days are fixed
- **Limits:** restore fails when the same item exists again or after 30 days. Run `acc sync` after a restore.

## `acc tools`

Description: Manages tools (CodeGraph, Archify, Spec Kit, Figma MCP...) installed in `<ACC_HOME>/tools/<id>/` at a pinned version. See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc tools list [--workspace <id>]` | Tools in the registry, their state on this machine and in the workspace |
| `acc tools install <id>` | Installs the pinned version (Spec Kit needs `uv`, ACC does not install it) |
| `acc tools enable <id...> [--workspace <id>]` | Enables the tool for the workspace and syncs |
| `acc tools disable <id...> [--workspace <id>] [--delete-data] [--yes]` | Disables the tool; `--delete-data` also deletes `.acc/codegraph` (asks, or use `--yes`) |
| `acc tools help` | Prints the usage |

- **Where to open:** [Tools](/library/tools); the **Add workspace** dialog and the workspace Tools tab
- **CLI / MCP:** `acc tools list`, `acc tools install`, `acc tools enable`, `acc tools disable`, `acc tools help`; MCP has `find_mcp` and `call_tool` (and the older `acc_search_tool`, `acc_call_tool`) for tools with `gateway: true`
- **Settings:** `registry/tools/<id>.yaml` (version, install method, privacy)
- **Limits:** An unknown tool id prints `Unknown tool` with the usage. The confirmation prompt only runs when there is a terminal; without a terminal the default answer is no.

## `acc archify`

Description: Builds architecture diagrams for the registered workspaces into `~/.acc/archify`. See [Workspace](./workspaces.md).

| Syntax | What it does |
| --- | --- |
| `acc archify build` | Builds diagrams for every workspace and the overview page |
| `acc archify build --workspace <id>` | Builds only this workspace (one id) |

- **Where to open:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc archify build`
- **Settings:** `<ACC_HOME>/archify/repos/` (storage location), the `archify` tool in the registry
- **Limits:** A subcommand other than `build` prints `Usage: acc archify build [--workspace <id>]` and exits with code 1. An unknown id reports `Unknown workspace`. For each repo the command prints `ok` or `failed`, with the module count and import count.

## `acc doctor`

Description: Checks the install: MCP entry, hooks, the registry in use, tool versions, `acc` on the PATH. See [Troubleshooting](./troubleshooting.md).

| Syntax | What it does |
| --- | --- |
| `acc doctor` | Prints one line per check; a line starting with `warn ...` is a warning. Temp files an interrupted write left next to a config file (older than one minute) are listed. A rule corrected 3 times or more in the last 30 days that no `acc rules audit` has looked at since gets one line: `warn rule line-endings was corrected 3 times: acc rules audit <workspace>` |
| `acc doctor --fix` | The same, and deletes those temp files |

- **Where to open:** [Health](/settings/health)
- **CLI / MCP:** `acc doctor`
- **Settings:** None
- **Limits:** Always exits with code 0, even when there are warnings. If the extended checks fail, the command prints one line `warn extra checks failed: ...` and still prints the rest.

## `acc lint`

Description: Checks the registry (rules, skills, agents, prompts) and the saved switches. See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc lint` | Prints each problem as `<file>: <message>`; `ok registry` if clean |

- **Where to open:** None
- **CLI / MCP:** `acc lint`
- **Settings:** None
- **Limits:** A line starting with `warn` is a warning and does not make the command fail. Errors make it exit with code 1.

## `acc dashboard`

Description: Opens the web dashboard on `127.0.0.1`. See [Install](./install.md).

| Syntax | What it does |
| --- | --- |
| `acc dashboard` | Runs the dashboard on port 3456 and opens the browser |
| `acc dashboard --port <n>` | Changes the port (also accepts `--port=<n>`) |
| `acc dashboard --no-open` | Does not open the browser |
| `acc dashboard --help` | Prints the help |

- **Where to open:** [Overview](/)
- **CLI / MCP:** `acc dashboard`
- **Settings:** `--port`, `--no-open`, `--registry`
- **Limits:** Listens only on `127.0.0.1`. The port must be an integer from 1 to 65535. It serves the built Vite SPA (`apps/dashboard`) from the `dashboard/` folder of the npm package and starts the local server if it is not running; in a clone run `pnpm --filter @acc/dashboard build` first. An unknown option reports the error `Unknown option for acc dashboard`.

## `acc server`

Description: Runs the local ACC server (one per ACC home) on `127.0.0.1`. Nothing uses it yet; the dashboard, CLI and MCP still read the database directly.

| Syntax | What it does |
| --- | --- |
| `acc server start` | Starts the server in the background and waits until it answers |
| `acc server stop` | Stops it through its authenticated shutdown endpoint |
| `acc server status` | Shows pid, port and start time; exit code 3 when it is not running |
| `acc server run` | Runs it in the foreground (what `start` launches) |
| `acc server help` | Prints the help |

- **Where to open:** None (terminal only)
Read mode: with `ACC_READ_MODE=server` the dashboard asks the running server for the overview, shell, health report and search palette (typed local client, 5 s timeout) and reads the database itself when no server answers. The default is `direct`; set it back to roll back. The server reads the registry from the folder where `acc server start` ran.

File index: while it runs, the server indexes the spool folder and the registry (path, modification time and size; file contents are never read). It watches both folders, waits 200 ms to merge bursts of events, checks only the changed paths, and rescans everything every 60 s and after any watcher error, overflow or new directory. A failed scan keeps the last good snapshot and retries with a growing delay. In server ingest mode a changed spool file starts a spool pass at once. `GET /api/v1/health` reports `index` (`indexing`, `ready`, `stale` or `error`, a change counter, entry counts and the state of each root, or `null` when there is no index).

Read cache: the server keeps read results (summary, sessions, workspaces, library, memory, insights and the other `/api/v1` reads) in a cache keyed by a generation: the database `PRAGMA data_version` (it moves when any other connection commits, including the server's own ingest and direct writers such as the CLI) plus the file index change counter. Any change drops every entry. An entry also expires after 10 s, and concurrent identical reads share one fill. Failed or unavailable (`null`) results are never cached, and the sessions stamp, the health report and the memory export are always read live. The cache belongs to one home and is never shared. With the cache the reads open the database read-only without migrating. `GET /api/v1/health` reports `cache` (hits, misses, coalesced fills, invalidations, expirations, evictions, errors, entries and the current generation).

Live stream: GET /api/v1/live/stream serves the sessions list and one session (`?session=<id>`, resumed from `Last-Event-ID` or `?since=<id>`) as Server-Sent Events from one shared hub that checks the database each tick while a client is connected. Event ids are `<epoch>:<seq>` (a new epoch per server start); a client that resumes with an id from another epoch gets one `resync` frame. An open stream counts as activity for the idle exit.

The same flag moves the Sessions list and the live poller to `GET /api/v1/sessions` (page of 50, filters in SQL, KPIs, facets), `GET /api/v1/sessions/:id` (one session: row, token counts, stamp) and `GET /api/v1/sessions/stamp`. Hook health still comes from the web process, and session detail with events stays direct until a later slice.

The live session stream reads new timeline rows from `GET /api/v1/sessions/:id/events?after=<seq>&limit=<n>` (at most 1000 rows per page; the answer holds `rows`, `last` and `more`). The Console panels read the git state and the run manager of the server process through `/api/v1/acp/sessions/:id/changes`, `/runs`, `/children`, `/side` and `/worktree` (and `/api/v1/acp/side/:id`). They answer 503 until the server runs with the ACP services, and every write checks the same token, Host and Origin as the other `/acp` routes.

The Library switch lists (rules, skills, and the data behind the Overview and repo pages) come from GET /api/v1/library/switches?offset=<n>&limit=<n> (skills are paged, at most 500 per page; rules, history and the Spec Kit state are always whole). The data is slimmer in both modes: the 3x3 result table is sent once per kind of artifact instead of once per row, per-repo results are looked up from it, and how each tool receives Spec Kit is sent once per repo. Skill bodies are not in this list; the detail page reads them on demand.

The Library Prompts, Agents and Tools pages come from GET /api/v1/library/prompts, /library/agents and /library/tools (bodies, placeholder names, enabled targets in display order, and tool state with per-workspace switches). Rule detail and skill detail stay in the web process for now; skill bodies are already read on demand by the detail page. The Memory pages (list with the URL filters at 50 per page, memory detail, repo Memory tab, Memory settings, the Memory loaded list of a session) and the export download come from GET /api/v1/memory/list, /memory/items/:id, /memory/repos/:id, /memory/settings, /memory/sessions/:id/recalls and /memory/export; the shaping is shared in @acc/db, so both paths return the same data. Memory writes stay in the web process. The Insights page and its CSV export come from GET /api/v1/insights?from=&to= (one range of local days), and the Budget settings and a workspace's Budget trend from GET /api/v1/budget/thresholds and /budget/trend/:id; the trend shaping is shared in @acc/db. The system settings page, onboarding tool detection and the budget report itself stay in the web process (they need the request host, the web package version and the sync plan). Settings > AI tools comes from GET /api/v1/integrations/targets, Library > MCP and Hooks from /integrations/mcp, the Spec Kit preset page from /speckit and its extensions from /speckit/extensions; the shaping is shared in @acc/cli. Threads come from GET /api/v1/threads, the Handoff card of a workspace and of a session from /handoffs/repos/:id and /handoffs/repos/:id/sessions/:session, and the handoff switches in Settings from /handoffs/switches; the shaping is shared in @acc/db. The web process still moves the spool into the database before a handoff read, as it does in direct mode. The Agent console stays in the web process.

The Vite dashboard (apps/dashboard) also reads one rule from GET /api/v1/library/rules/:id (settings, raw frontmatter and body, the enabled targets it is rendered for) and one skill from GET /api/v1/library/skills/:id (body and file list, read when its page or preview opens). It writes rule and skill switches with POST /api/v1/library/switches, a JSON array of up to 500 `{ kind, id, workspaceId, state }` changes. The server validates the whole batch, writes it in one transaction and syncs the workspaces it touched, as the web action does; a rejected batch answers 422 with `errors` and changes nothing. The dashboard dev proxy forwards only this POST and `POST /api/v1/ingest/once`.

Dashboard writes: the Vite dashboard sends its Memory, Workspaces and Settings changes to the server, with the same bearer token, Host and Origin checks as every route. Settings: PUT and DELETE /api/v1/budget/thresholds (the four limits, whole numbers 0 to 10000000) and POST /api/v1/settings (a handoff switch `{op: "handoff-switch", workspaceId, key, value}` with `inherit` only for `*`, or the summary tool `{op: "handoff-summarizer", value}`). Memory: PUT /api/v1/memory/switch and /memory/setting, POST /api/v1/memory/bulk (1 to 200 ids), /memory/item (add, edit, merge, restore-version, resolve-conflict, profile), /memory/maintenance (purge, scan-graph, dismiss-promotion, apply-review), /memory/import (`mode` preview or commit; the file must fit the 1 MiB body cap), /memory/promote, /memory/unassigned and /memory/review (one LLM call). Workspaces: PUT /api/v1/workspaces/enabled, POST /api/v1/workspaces/sync (`restore` for drifted files), /workspaces/delete, /workspaces/tools, /workspaces/project-only and its /preview, /workspaces/add and /workspaces/merge, and the reads behind their dialogs: GET /api/v1/workspaces/add/options, /workspaces/add/browse?path=&hidden=1, /workspaces/:id/tools, /workspaces/:id/project-only, /workspaces/:id/merge/targets and /workspaces/:id/merge/plan?to=. A refusal answers 200 with `{status: "failed", message}`, a malformed body 400, and a server started without the write services 503. The dashboard proxies (Vite and `acc dashboard`) forward only these writes with their own methods; the MCP and CLI routes stay closed to the browser. Writes that run a sync, install a tool or call an LLM get a 10 minute timeout. Memory changes rewrite the session-start blocks right away, and a handoff switch runs one locked spool pass.

Library for other processes: `@acc/server-client` (`connectServer`) finds the server of an ACC home from `server.json`, checks the token and the version handshake (API version, home, optional app version) and returns the typed client. With a `start` callback (`spawnDetachedServer` runs `acc server run` detached, output to `logs/server.log`) it starts the server on demand and waits up to a timeout (15 s by default). Failures are `ServerClientError` with a `code` (`not-running`, `start-failed`, `start-timeout`, `incompatible`, `unauthorized`, `invalid-response`); `tryConnectServer` returns null so callers can fall back to direct access. It never writes to stdout, which keeps it safe inside the MCP stdio server.

MCP hot path: with `ACC_MCP_MODE=server`, the MCP tools `resume_context`, `save_handoff` and `find_repo` ask the server of the ACC home (POST /api/v1/mcp/resume-context, POST /api/v1/mcp/save-handoff, GET /api/v1/mcp/repos). When no server runs, `acc mcp serve` starts one on demand and waits up to 5 s. When the server cannot be reached, is too old or answers with an error, the tool answers from its own process as before. The server runs the spool pass itself under the ingest lock before a handoff read or write. The default is `direct`.

The same flag covers the memory tools and telemetry: `memory_search`, `memory_save` and `memory_forget` (POST /api/v1/mcp/memory/search, /save and /forget) and the `mcp_calls` row of every tool call (POST /api/v1/mcp/telemetry, sent only while the telemetry switch is on, without waiting for it). The MCP connection keeps the ids it saved and sends them with a forget, so only those are removed outright. On any failure the call runs in the MCP process as before.

The agent-side tools use the same flag for their database work: `run_command` and `read_run_output` (session lookup and approval cards), `start_session`, `send_to_session`, `get_session_result` and `list_child_sessions` (session, card and request rows), and the gateway tools `acc_search_tool` and `acc_call_tool` (the tool switches of the workspace) send each plain read or write to POST /api/v1/mcp/db-op, a fixed list of named operations. The MCP process keeps what lives and ends with the agent connection: the commands `run_command` started and the downstream MCP servers of the gateway. The ACP host, the child broker and the run manager keep their own database connection in the process that owns the agent (the dashboard, `acc run` or an MCP connection), because they write on every streamed update and must work without a server. On any failure an operation runs in the MCP process as before.

The CLI has its own flag, `ACC_CLI_MODE=server`. With it `acc sync` reads what it needs (switches, load overrides, project-only mode, delivery, tool choices, managed files) in one call and records the result in one call, `acc status` reads the managed files, and `acc workspace disable|enable|delete|undelete|merge` do their database steps through POST /api/v1/cli/db-op, a fixed list of named operations; the server is started on demand with the same `acc` binary. Files in the repo, tool installs and prompts stay in the CLI process. Without the flag, or when the server does not answer, the same operations run in the CLI process. `acc budget thresholds`, `acc hooks status`, `acc speckit status`, `acc tools list|enable|disable`, `acc sessions archive|unarchive|delete`, `acc memory list|show|status` and the workspace lookups behind them (`workspaceList`, `workspaceResolve`) use the same route and the same fallback. Direct-only commands, which keep their own database connection: `acc init`, `acc doctor`, `acc database *`, ingest and prune (`acc sessions ingest|prune|backfill|import|content`, which `acc hooks status` and `acc sessions` run first), `acc memory` subcommands that write or call an LLM or an embedding model (`add|edit|forget|merge|import|export|search|extract|review|embed|vectors|graph|profile|promote|...`), `acc budget` reports and changes (they need the repo files and a sync), `acc install`, `acc hooks install|uninstall|probe`, `acc handoff`, `acc acp` and the project-only commands.

The Workspaces pages read `GET /api/v1/workspaces` and `GET /api/v1/workspaces/:id` (404 for an unknown id). The server counts managed, drifting and skipped files per workspace, files per sync run and drift per target in SQL, and sends only the files that drift right now, so the whole managed-files table is no longer read into the page. The workspace page also sends the browser only the fields it renders. Registry, config and path checks stay in the web process.

- **CLI / MCP:** `acc server`
- **Settings:** `--idle-exit <minutes>` (default 10, `0` = never exit when idle)
- **Limits:** One server per home (`server.lock`). Its port and token are written to `<ACC_HOME>/server.json`, readable by your user only. Logs go to `<ACC_HOME>/logs/server.log`. Requests must use Host localhost:<port> or 127.0.0.1:<port> with the bearer token, any Origin must match, and bodies over 1 MiB get 413.
## `acc mcp`

Description: Runs the ACC MCP server over stdio, or lists the MCP servers in the registry. See [MCP](./mcp.md).

| Syntax | What it does |
| --- | --- |
| `acc mcp serve` | Runs the MCP server over stdio (the default when you type only `acc mcp`) |
| `acc mcp serve --workspace <id>` | Runs it bound to one workspace |
| `acc mcp list` | Lists the MCP servers in the registry: `<id> <command or url>` |

- **Where to open:** [MCP](/library/mcp)
- **CLI / MCP:** `acc mcp serve`, `acc mcp list`
- **Settings:** `registry/mcp/servers.yaml`, `ACC_REGISTRY`, `ACC_ROOT`
- **Limits:** Any other subcommand prints `Unknown mcp command` and exits with code 1. Agents usually run this command outside the ACC repo, so the root folder comes from `accPath` in `machine.yaml`.

## `acc run`

Description: Runs a prompt through an agent over the ACP protocol, using the same engine as the dashboard Agents page. See [Agents page](./agents.md).

| Syntax | What it does |
| --- | --- |
| `acc run kiro "<prompt>" [--workspace <path>]` | Runs Kiro CLI (`kiro-cli-chat acp`, or `kiro-cli acp`) |
| `acc run cursor "<prompt>" [--workspace <path>]` | Runs `cursor-agent acp` |
| `acc run claude "<prompt>" [--workspace <path>]` | Runs Claude Code through `@agentclientprotocol/claude-agent-acp` |
| `acc run codex "<prompt>" [--workspace <path>]` | Runs Codex through `@agentclientprotocol/codex-acp` |

- **Where to open:** [Agents](/console)
- **CLI / MCP:** `acc run`
- **Settings:** `experimental.acp` (turn it on with `acc experimental acp on` or in Settings), `ACC_WEB_URL`, `ACC_HOME`
- **Limits:** The main help text (`CLI_HELP`) lists only `<kiro|cursor>`, but `RUN_USAGE` and the code (`AGENT_IDS` in `packages/acp/src/registry.ts`) accept four agents: `kiro`, `cursor`, `claude`, `codex`. Any other agent reports `Unknown agent`. `--workspace` is a folder path and must be inside a git repo (an unregistered repo gets registered). When the agent asks for permission: with a TTY the command asks, `y` for once and `a` for the whole session, anything else denies; without a TTY but with the dashboard running, it prints an approval link on the dashboard; with neither, it denies. Exit codes: 0 when the run ends with `end_turn`, 1 when it stops for another reason, the agent fails to start or the turn fails, 2 when an argument is missing, `experimental.acp` is off or the session could not be prepared, 130 on Ctrl-C.

## `acc experimental`

Description: Turns the experimental ACP feature on or off, or shows its state (running agents through `acc run` and the Agents page). See [Agents page](./agents.md).

| Syntax | What it does |
| --- | --- |
| `acc experimental acp on` | Turns `experimental.acp` on |
| `acc experimental acp off` | Turns it off |
| `acc experimental acp status` | Prints `experimental.acp on` or `off` (the default when no action is given) |

- **Where to open:** [Display](/settings/display)
- **CLI / MCP:** `acc experimental acp on`, `acc experimental acp off`, `acc experimental acp status`
- **Settings:** the `experimental.acp` key in `<ACC_HOME>/machine.yaml`; a missing file or key means off
- **Limits:** Only the `acp` feature exists. Any other argument prints the usage and exits with code 2.

## `acc config`

List, compare, or restore previous versions of a config file. Restore saves the current file first if it exists.

- **Where to open:** In a terminal
- **CLI / MCP:** `acc config backups [<path>] [--json] [--rescan]`, `acc config diff <path> [--id <id>]`, `acc config restore <path> [--id <id>] [--yes]`
- **Settings:** `ACC_HOME` controls where the copies and `index.jsonl` are stored
- **Limits:** Diff and restore default to the newest copy for the path. Restore asks for confirmation unless you pass `--yes`

## `acc db`

Description: Manages the SQLite file `acc.db`. See [Data and privacy](./privacy.md).

| Syntax | What it does |
| --- | --- |
| `acc db path` | Prints the path of `acc.db` (the default when you type only `acc db`) |
| `acc db migrate` | Runs migrations, prints `migrated <version>` |
| `acc db backup` | Backs up the DB, prints `backup <file>` |
| `acc db backup --with-content` | Also backs up session content (not backed up by default) |
| `acc db reset` | Deletes the DB after asking for confirmation |
| `acc db reset --yes` | Deletes the DB without asking |

- **Where to open:** None
- **CLI / MCP:** `acc db path`, `acc db migrate`, `acc db backup`, `acc db reset`
- **Settings:** `ACC_HOME`
- **Limits:** `acc db reset` exits with code 1 and prints `database kept` if you do not confirm. Any other subcommand prints `Unknown db command` and exits with code 1.

## `acc rule`

Description: Creates new rules and turns rules on or off globally or per workspace. See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc rule new <id>` | Creates a new rule in the registry, then lints the registry |
| `acc rule on <id> [--workspace <id>]` | Turns the rule on (globally or for one workspace) |
| `acc rule off <id> [--workspace <id>]` | Turns the rule off |
| `acc rule inherit <id> [--workspace <id>]` | Removes the own setting and inherits from the higher level |
| `acc rule list [--workspace <id>]` | Lists rules and their switch state |

Combined syntax: `acc rule on|off|inherit <id> [--workspace <id>]`.

- **Where to open:** [Rules](/library/rules)
- **CLI / MCP:** `acc rule new`, `acc rule on`, `acc rule off`, `acc rule inherit`, `acc rule list`; MCP has `get_rules`
- **Settings:** switches are stored in `acc.db`; `registry/rules/`
- **Limits:** A switch takes effect only after you run `acc sync <repo>` (the command reminds you). A wrong id prints a validation error and exits with code 1. `acc rule` with no subcommand prints the usage and exits with code 1.

## `acc skill`

Description: Creates new skills and turns skills on or off globally or per workspace. See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc skill new <id>` | Creates a new skill, then lints the registry |
| `acc skill on <id> [--workspace <id>]` | Turns the skill on |
| `acc skill off <id> [--workspace <id>]` | Turns the skill off |
| `acc skill inherit <id> [--workspace <id>]` | Inherits |
| `acc skill list [--workspace <id>]` | Lists skills and their state |

Combined syntax: `acc skill on|off|inherit <id> [--workspace <id>]`.

- **Where to open:** [Skills](/library/skills)
- **CLI / MCP:** `acc skill new`, `acc skill on`, `acc skill off`, `acc skill inherit`, `acc skill list`; MCP has `get_skill`
- **Settings:** switches are stored in `acc.db`; `registry/skills/`
- **Limits:** Same as `acc rule`: you need `acc sync` to apply the change.

## `acc agent`

Description: Lists, shows, creates and changes role presets (agent profiles with a model, an effort and a read-only flag), prints the launch flags of a role for a tool, and exports roles as Claude Code agent files. See [Agents](./agents.md) and [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc agent list [--workspace <id>] [--json]` | One row per role: type, position, model, effort, read-only, enabled, and the model each tool gets. Fields set in the machine or workspace layer are marked. Exit code 1 when `roles.yaml` is invalid |
| `acc agent show <name> [--workspace <id>] [--tool <tool>] [--json]` | The resolved role, the layer of each field, and per tool the model, effort, advisor, read-only state, launch flags and warnings |
| `acc agent new <id> [--role <roleType>]` | Creates a new agent in the registry, then lints it. `--role` prefills model, effort, read-only and tools from the role type |
| `acc agent set <name> [--model <m>] [--effort <e>] [--advisor <m>\|--no-advisor] [--read-only\|--no-read-only] [--tool <tool>] [--workspace <id>]` | Writes the machine layer of `roles.yaml`, the workspace layer with `--workspace`, or `overrides.<tool>` with `--tool`. Validates first and keeps the file unchanged on an error |
| `acc agent unset <name> [<field>...] [--tool <tool>] [--workspace <id>]` | Removes the named fields from that layer, or the whole entry when none is named |
| `acc agent flags <name> --tool <claude-code\|kiro\|codex\|cursor> [--workspace <id>] [--model <m>] [--effort <e>] [--shell posix\|powershell\|cmd] [--json]` | Prints the arguments to add to the tool's command, quoted for the shell (default `powershell` on Windows, `posix` elsewhere). Warnings go to stderr. `--model` and `--effort` beat every stored layer. `--json` prints the full result |
| `acc agent export <name>\|--all --tool claude-code [--out <dir>] [--dry-run]` | Without `--out`, prints the rendered agent file(s). With `--out`, writes `<dir>/<name>.md`, replacing only files that carry the ACC marker |
| `acc agent enable\|disable [--workspace <id>] [--tool claude-code] [--only <a,b>] [--no-sync]` | Turns Claude Code agent export on or off for a workspace (default: the current folder), with an optional subset of roles, then runs the sync unless `--no-sync` |
| `acc agent sync [repo] [--dry-run] [--force-agents]` | Runs the normal `acc sync` for the repo and prints only the agent file lines. `--force-agents` also replaces an edited file that still has the ACC marker |

- **Where to open:** [Agents](/library/agents) (read-only list)
- **CLI / MCP:** `acc agent list`, `acc agent show`, `acc agent new`, `acc agent set`, `acc agent unset`, `acc agent flags`, `acc agent export`, `acc agent enable`, `acc agent disable`, `acc agent sync`. `acc restore [repo] [--force-agents]` takes the same flag
- **Settings:** `registry/agents/` and `<ACC_HOME>/roles.yaml`
- **Limits:** `acc agent sync` is a full `acc sync` underneath, one pipeline and one hash table. `set`, `unset`, `enable` and `disable` write only `<ACC_HOME>/roles.yaml` and the repo. An unknown subcommand prints the usage and exits with code 1. `acc agent new` exits with code 1 when lint reports a problem, after printing each one. `--shell cmd` refuses a value with `%` or `!`. Cursor results are marked untested.

## `acc team`

Description: Lists, applies and shows a team file: a set of agent roles that work together on one task, each with a position (`chief`, `director` or `specialist`). Phase 1 of team mode changes only which roles, models and prompts `acc agent` resolves; it starts no session and changes no MCP tool. See [Agents](./agents.md).

| Syntax | What it does |
| --- | --- |
| `acc team list [--json]` | One row per file in `<ACC_HOME>/teams`: id, title, number of roles and where it is in use (`machine` or `ws:<id>`). An invalid file is listed as `invalid` with its error on stderr and exit code 1 |
| `acc team use <id\|file\|url> [--workspace <id>] [--yes] [--dry-run]` | Reads a team (an id in `<ACC_HOME>/teams`, a local file, or an HTTPS URL), checks it, and prints its sha256, the resolved roles per tool, the changes to your roles and every prompt it adds. It then asks before it applies, unless `--yes`. Applying copies the file to `<ACC_HOME>/teams/<id>.yaml` and writes `team: <id>` into `roles.yaml` (the workspace entry with `--workspace`, else the machine default). `--dry-run` prints and writes nothing. Without a terminal and without `--yes` nothing is applied and the exit code is 1 |
| `acc team show [--workspace <id>] [--tool <tool>] [--json]` | The team in use and its roles: position, model, effort, read-only and the model each tool gets. A tool with no model for a tier (Codex and Cursor have none built in) shows `inherit` and a warning |

- **Where to open:** None yet (the dashboard gets a team picker in a later release).
- **CLI / MCP:** `acc team list`, `acc team use`, `acc team show`. No MCP tool yet.
- **Settings:** `<ACC_HOME>/teams/<id>.yaml` and the `team:` key of `<ACC_HOME>/roles.yaml` (top level, or under `workspaces.<id>`).
- **Limits:** A team file is data only: `schemaVersion`, `id`, `title`, `roles`, `tiers`, `limits` and `watchdog`. It cannot carry hooks, MCP servers or rules. `limits.maxLive` is 1 to 3 and `watchdog.stuckMinutes` is 2 to 120; a value outside refuses the file. A file larger than 256 KB is refused. A URL must be HTTPS (plain HTTP only for `localhost`). The `id` must equal the file name. To stop using a team, delete the `team:` key from `roles.yaml`. Reading a team from the home repo is not available yet. The limits and the watchdog are checked and shown but nothing enforces them yet.

## `acc target`

Description: Lists, enables or disables the targets (Cursor, Kiro, Claude Code, Codex, `AGENTS.md`) that `acc sync` writes files for. See [General settings](./settings.md).

| Syntax | What it does |
| --- | --- |
| `acc target list` | Lists targets and their state (the default when you type only `acc target`) |
| `acc target enable <id>` | Enables the target |
| `acc target disable <id>` | Disables the target |

- **Where to open:** [Settings](/settings/system)
- **CLI / MCP:** `acc target list`, `acc target enable`, `acc target disable`
- **Settings:** `acc.config.yaml`
- **Limits:** Any other subcommand prints `Usage: acc target list|enable <id>|disable <id>` and exits with code 1.

## `acc speckit`

Description: Shows and installs Spec Kit for a repo. See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc speckit status [repo]` | Spec Kit state in the registry and in the repo (default: the current folder) |
| `acc speckit status --all` | Adds the state of every workspace |
| `acc speckit install [repo]` | Installs Spec Kit for the repo |

- **Where to open:** [Spec Kit](/library/speckit/preset)
- **CLI / MCP:** `acc speckit status`, `acc speckit install`
- **Settings:** the `speckit` tool in `registry/tools/`; off by default
- **Limits:** Spec Kit needs `uv`, which you install yourself. Any other subcommand prints `Usage: acc speckit status [repo] [--all] | install [repo]` and exits with code 1.

## `acc rules`

Description: Scans a repo to create repo-specific rules. Repo-specific rules live in `<ACC_HOME>/project/<workspace-id>/`. See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc rules scan <workspace>` | Scans the repo, prints the facts |
| `acc rules scan <workspace> --json` | Prints the facts as JSON |
| `acc rules brief <workspace>` | Prints the JSON brief, same as the MCP tool `generate_repo_rules` |
| `acc rules migrate` | Copies the old `registry/project/` to `<ACC_HOME>/project/`, without overwriting existing files |
| `acc rules corrections [--workspace <id>] [--rule <id>] [--since 30d] [--limit n] [--json]` | Lists the corrections people made to agents, newest first, with a count per rule. `--since` takes `7d`, `12h`, `2w`, `30m` or an ISO date. `--limit` defaults to 50 |
| `acc rules audit [<workspace>] [--rule <id>] [--json]` | Splits the rules into statements (each list item, each paragraph) and gives each a verdict: `enforced` (the repo already checks it), `enforceable` (a check can hold it), `partly`, `prose` (no tool can check it) or `conflict` (the repo config contradicts it). Where a check exists it prints a suggestion with the file, the snippet to add and a command to verify it. With a workspace it uses the rules that workspace receives and its repo facts; without one it audits the registry and library rules with no repo facts. Findings are listed with conflicts first, then the most corrected in the last 30 days, then by verdict and token cost |
| `acc rules audit dismiss <statement-id> [--workspace <id>]` | Marks a finding `dismissed`. It stays hidden while the statement and the repo facts do not change. `--workspace` is needed only when several workspaces have the statement |
- **Where to open:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc rules scan`, `acc rules brief`, `acc rules migrate`, `acc rules corrections`, `acc rules audit`; MCP has `generate_repo_rules` and `record_correction`
- **Settings:** `ACC_HOME`
- **Limits:** `scan` and `brief` need a workspace id. If it is missing, the command prints `Usage: acc rules scan <workspace> [--json] | brief <workspace> | migrate | corrections | audit` and exits with code 1. `migrate` keeps the source. `corrections` only reads `acc.db` and prints `No corrections yet.` when there is none. `audit` never edits lint, type or test files: it only suggests. It stores its findings in `acc.db` (table `rule_audit_findings`) when that file exists; without it nothing is stored. The workspace must be known to ACC (`acc sync` in the repo). `--llm` and `--resolve` are not available yet and the command refuses them.

## `acc hooks`

Description: Installs, removes and shows the status of the hooks that record agent sessions. See [Sessions](./sessions.md).

| Syntax | What it does |
| --- | --- |
| `acc hooks install [ws...]` | Installs hooks for the named workspaces (default: the current workspace) |
| `acc hooks install --all` | Installs for every workspace |
| `acc hooks install --target <t>` | Chooses the target: `cursor`, `kiro`, `claude-code`, `codex` (default: `cursor` and `kiro`) |
| `acc hooks install --scope workspace\|user` | Installs in the repo or in the home folder |
| `acc hooks install --kiro-agent <name>` | Sets the Kiro CLI agent name to attach the hook to |
| `acc hooks install --no-loop-guard` | Installs without the stuck loop breaker (see [Hooks](./hooks.md#stuck-loop-breaker)) |
| `acc hooks install --dry-run` | Prints the plan, writes nothing |
| `acc hooks uninstall [ws...\|--all] [--target <t>]` | Removes hooks |
| `acc hooks status [--json]` | Hook state of each workspace |
| `acc hooks probe on` | Turns on a 24-hour probe: hooks also record the key names of each payload (not the values) |
| `acc hooks probe off` | Turns off the probe and prints the key names collected |

- **Where to open:** [Hooks](/library/hooks)
- **CLI / MCP:** `acc hooks install`, `acc hooks uninstall`, `acc hooks status`, `acc hooks probe`
- **Settings:** `--target`, `--scope`, `--kiro-agent`; `acc hooks probe` with no argument prints the state
- **Limits:** `--scope` accepts only `workspace` or `user`. `--kiro-agent` must be lowercase and must not start with `kirocrew-`. An unknown target reports an error. After you upgrade the package, run `acc hooks install` again. With no subcommand the default is `status`; a wrong subcommand prints `Usage: acc hooks install|uninstall|status|probe` and exits with code 1.

## `acc guard`

Description: Settings of the stuck loop breaker, the one ACC hook that can block a tool call. See [Hooks](./hooks.md#stuck-loop-breaker).

| Syntax | What it does |
| --- | --- |
| `acc guard status [--json]` | Shows whether the guard is on, the threshold, the window and how many session state files exist |
| `acc guard loop on` | Turns the guard on (default) |
| `acc guard loop off` | Turns the guard off at once. The hook entries stay in the agent config and allow every call |
| `acc guard loop on --threshold <n> --ttl <minutes>` | Changes the number of identical failures (2 to 10, default 3) and the block window (1 to 120 minutes, default 15) |
| `acc guard reset` | Deletes every loop state file |

- **Where to open:** [Hooks](/library/hooks)
- **CLI / MCP:** `acc guard status`, `acc guard loop`, `acc guard reset`
- **Settings:** `<ACC_HOME>/guard.json`. The environment variable `ACC_LOOP_GUARD=off` turns the guard off for one agent run, and `ACC_LOOP_GUARD_THRESHOLD=<n>` overrides the threshold
- **Limits:** `--threshold` and `--ttl` must be whole numbers in the ranges above, or the command reports an error and changes nothing. A wrong subcommand prints `Usage: acc guard status [--json] | loop on|off [--threshold n] [--ttl minutes] | reset` and exits with code 1.

## `acc hook`

Description: The internal entry point of hooks. Agents call this command (through a shim) when an event happens; you only run it by hand to try a payload. See [Sessions](./sessions.md).

| Syntax | What it does |
| --- | --- |
| `acc hook <target> <native>` | Reads the payload from stdin, records the event, then prints the hook response for the agent |

- **Where to open:** None
- **CLI / MCP:** `acc hook <target> <native>`
- **Settings:** `acc hooks install` creates the hooks that call this command
- **Limits:** Never breaks the calling process (it sets no error exit code). It is not a command for everyday use.

## `acc sessions`

Description: Views, imports and cleans up agent sessions. See [Sessions](./sessions.md).

| Syntax | What it does |
| --- | --- |
| `acc sessions` | Lists sessions |
| `acc sessions --ws <id>` | Filters by workspace |
| `acc sessions --target <t>` | Filters by target |
| `acc sessions --since <range>` | Filters by time: `7d`, `12h`, `2w`, `30m` or an ISO date |
| `acc sessions --status <s>` | Filters by status |
| `acc sessions --no-rules` | Only sessions that never called ACC rules |
| `acc sessions --locked` | Only sessions with locked files |
| `acc sessions --subagents` | Also list imported sub-agent runs (hidden by default). The TOKENS column is input, output and cache tokens; `-` when the source holds none |
| `acc sessions --limit <n>` | Limits the number of rows |
| `acc sessions --json` | Outputs JSON |
| `acc sessions show <id> [--json]` | Details of one session, including MCP calls, tokens and its sub-agent runs (or its parent when it is one) |
| `acc sessions ingest` | Loads the spooled hook data into the DB, prints the result |
| `acc sessions alerts [--open] [--workspace <id>] [--json]` | Lists alerts. Use JSON for evidence. |
| `acc sessions watch [--interval 30s]` | Runs the watchdog without the ACC server. |
| `acc sessions actions [off\|nudge\|nudge-then-stop] [--workspace <id>] [--json]` | Shows or sets what the watchdog may do to a flagged session the ACC server hosts. `--workspace` is required to set a mode. `off` is the default. |
| `acc sessions prune` | Cleans up old sessions according to the retention policy |
| `acc sessions prune --all --yes` | Deletes every session, event, MCP call and stored content |
| `acc sessions import` | Imports the chat history that the agents keep for themselves |
| `acc sessions backfill-files` | Fills **Files touched** of old sessions from recorded events and from git |

Flags of `acc sessions backfill-files`:

| Flag | Meaning |
| --- | --- |
| `--session <id>` | Only one session |
| `--since <date\|30d>` | Only sessions that started at or after this point |
| `--dry-run` | Only counts, writes nothing |

The command only adds or refreshes rows and never deletes. A row that already has edits (`edits` > 0) is left alone, so a second run changes nothing and no path is duplicated. Sources: the session's recorded `file.edit` events, then git (commits and uncommitted changes inside the session's time window, in the repo and its worktrees), stored with `edits = 0` and shown as "from git". A session whose repo folder is gone skips the git step. The last line prints the sessions checked, the sessions changed, and the files from events and from git.

Flags of `acc sessions import`:

| Syntax | What it does |
| --- | --- |
| `acc sessions import --from cursor\|cursor-cli\|kiro\|kiro-ide\|claude\|codex\|all` | Chooses the source |
| `acc sessions import --since <date\|30d>` | Imports only from this point on |
| `acc sessions import --with-thinking` | Also imports thinking (Claude `thinking`, Codex reasoning summaries) as collapsed `thought` content. Off by default; grows the data; never used for memory extraction |
| `acc sessions import --dry-run` | Only reports, writes nothing |
| `acc sessions import --json` | Outputs JSON |
| `acc sessions import --extract` | After importing, extracts memory from the sessions |
| `acc sessions import --extract --no-llm` | Extracts memory without using an LLM |
| `acc sessions import --extract --llm-cap kiro=10,cursor=5` | Caps the number of LLM calls per tool |

- **Where to open:** [Sessions](/sessions)
- **CLI / MCP:** `acc sessions`, `acc sessions show`, `acc sessions ingest`, `acc sessions prune`, `acc sessions import`, `acc sessions backfill-files`
- **Settings:** `acc content on|off` decides whether content is stored; see `acc content`
- **Limits:** `acc sessions prune --all` requires `--yes`, otherwise it prints a warning and exits with code 1. `import` only reads the agents' data (SQLite files are copied first), a second import adds nothing, and imported sessions are marked `imported`. An unrecognized source reports an error with `IMPORT_USAGE` and exits with code 1. A malformed `--since` reports an error.

## `acc workflow`

Description: Shows which step of the workflow each workspace is at (Spec Kit and related artifacts). See [Library](./library.md).

| Syntax | What it does |
| --- | --- |
| `acc workflow status [workspace]` | Workflow status table (the default when you type only `acc workflow`) |
| `acc workflow status [workspace] --json` | Outputs JSON |

- **Where to open:** [Workspaces](/workspaces)
- **CLI / MCP:** `acc workflow status`; MCP has `get_workflow`
- **Settings:** None
- **Limits:** A subcommand other than `status` reports the error `Usage: acc workflow status [workspace] [--json]`.

## `acc handoff`

Description: Views and manages handoffs, the notes passed between sessions and tools. See [Handoff](./handoff.md).

| Syntax | What it does |
| --- | --- |
| `acc handoff show` | Prints the handoff of the current branch (the default when you type only `acc handoff`) |
| `acc handoff copy` | Copies the resume prompt to the clipboard |
| `acc handoff list` | Lists handoffs (add `--json` for JSON output) |
| `acc handoff write [--summarize [--tool kiro\|cursor]]` | Recomputes the handoff of this thread; `--summarize` asks an LLM to write the narrative part |
| `acc handoff summarizer kiro\|cursor\|off\|inherit [--workspace <id> \| --all]` | Chooses the tool for `--summarize` (default: kiro) |
| `acc handoff clear` | Deletes the handoff of the workspace (or of `--branch`) |
| `acc handoff status` | Handoff and inject switches of each workspace, agent ingest state |
| `acc handoff tick` | Periodic entry point: loads hook data, then re-evaluates every thread |
| `acc handoff on [--workspace <id> \| --all]` | Turns handoff on |
| `acc handoff off [--workspace <id> \| --all]` | Turns handoff off (saved handoffs are deleted) |
| `acc handoff inject on [--workspace <id> \| --all]` | Turns on loading the handoff at the start of a session |
| `acc handoff inject off [--workspace <id> \| --all]` | Turns the loading off |
| `acc handoff agent on` | Installs the ingest LaunchAgent (macOS) |
| `acc handoff agent off` | Removes the LaunchAgent |
| `acc handoff agent status` | Shows the LaunchAgent state (also the default of `acc handoff agent`) |

Shared flags: `--workspace <id>`, `--branch <name>`.

- **Where to open:** the repo page in [Workspaces](/workspaces)
- **CLI / MCP:** `acc handoff show`, `acc handoff copy`, `acc handoff list`, `acc handoff write`, `acc handoff summarizer`, `acc handoff clear`, `acc handoff status`, `acc handoff tick`, `acc handoff on`, `acc handoff off`, `acc handoff inject`, `acc handoff agent`; MCP has `resume_context` and `save_handoff`
- **Settings:** `defaults.inject` in `acc.config.yaml` (default `off`); a per-workspace switch wins over the default
- **Limits:** `on`, `off` and `inject` also accept the value `inherit` in the code. The LaunchAgent exists only on macOS; elsewhere the command reports it is not supported. A wrong command prints `HANDOFF_USAGE` and exits with code 1; other errors print a message to stderr and exit with code 1.

## `acc memory`

Description: Manages per-repo or global memory, stored in `acc.db`. See [Memory](./memory.md). `acc memory help` prints the full usage.

View and search:

| Syntax | What it does |
| --- | --- |
| `acc memory list [--repo <id>] [--scope global\|repo] [--type t] [--status s\|all] [--pinned] [--limit n] [--json]` | Lists memories |
| `acc memory search <query> [--repo <id>] [--all] [--type t] [--limit n] [--include-pending] [--json]` | Searches by words and by meaning; by default only confirmed memories |
| `acc memory show <id> [--json]` | Details of one memory |
| `acc memory versions <id>` | Version history |
| `acc memory status` | Counts by status and the switches of each repo |
| `acc memory doctor [--json]` | Numbers, queue, LLM calls today, latest run |

Create and edit:

| Syntax | What it does |
| --- | --- |
| `acc memory add "<text>" [--type decision\|fix\|convention\|lesson\|fact] [--scope global\|repo] [--repo <id>] [--pending]` | Adds a memory |
| `acc memory edit <id> [--text "<text>"] [--type t] [--scope s] [--repo <id>]` | Edits a memory |
| `acc memory approve <id>` | Confirms |
| `acc memory reject <id>` | Rejects |
| `acc memory archive <id>` | Archives |
| `acc memory restore <id>` | Restores |
| `acc memory forget <id>` | Forgets, kept for 30 days; add `--now` to delete for good |
| `acc memory pin <id>` | Pins |
| `acc memory unpin <id>` | Unpins |
| `acc memory merge <keep-id> <fold-id> [--text "<text>"]` | Merges two memories |
| `acc memory restore-version <id> <version>` | Goes back to the text of a version |
| `acc memory purge` | Permanently deletes memory data |
| `acc memory sources backfill [--dry-run]` | Assigns sessions to the sources of memories saved by agents, matching them with the `memory_save` calls that wrote them |

Import and export:

| Syntax | What it does |
| --- | --- |
| `acc memory import <file> [--format markdown\|acc-json\|agentmemory] [--scope s] [--type t] [--repo <id>] [--yes]` | Imports from a file; preview only until you add `--yes` |
| `acc memory import --from-repo [<id>] [--yes]` | Imports from the repo's `AGENTS.md`, rules and steering |
| `acc memory export [--repo <id>] [--format json\|md] [--all] [--output <file>]` | Exports to stdout or a file |

Switches and loading into sessions:

| Syntax | What it does |
| --- | --- |
| `acc memory on [--repo <id> \| --all]` | Turns memory on |
| `acc memory off [--repo <id> \| --all]` | Turns memory off |
| `acc memory inject on [--repo <id> \| --all]` | Turns on loading memory at the start of a session |
| `acc memory inject off [--repo <id> \| --all]` | Turns the loading off |
| `acc memory inject show [--repo <id> \| --all] [--branch <name>]` | Shows the block that will be printed at session start, with its size |
| `acc memory confirmed-only on\|off [--repo <id> \| --all]` | Uses only confirmed memories (on by default) |
| `acc memory llm kiro\|cursor\|off [--repo <id> \| --all]` | Chooses the LLM tool for the repo (the value `auto` is also valid) |
| `acc memory profile show [--repo <id>]` | Shows the repo profile |
| `acc memory profile set "<text>" [--repo <id>]` | Sets the repo profile |
| `acc memory profile clear [--repo <id>]` | Clears the repo profile |

Extract, review and clean up:

| Syntax | What it does |
| --- | --- |
| `acc memory extract [--session <id>] [--no-llm] [--llm-cap kiro=n,cursor=n]` | Extracts memories from the sessions that are due |
| `acc memory extract --backfill [--days 30] [--no-llm] [--llm-cap cursor=5]` | Extracts from the sessions of recent days, newest first |
| `acc memory runs [--limit n] [--json]` | Log of extraction runs |
| `acc memory maintain` | Fades, marks stale, cleans up |
| `acc memory review [--repo <id>] [--dry-run] [--again] [--tool kiro\|cursor] [--json]` | An LLM labels pending memories (keep, merge, rewrite, drop); it does not change the status |
| `acc memory review --auto` | One automatic pass now (only repos with auto-review on) |
| `acc memory review apply <id>` | Applies the rewrite or merge that the LLM proposed |
| `acc memory auto-review off\|tag\|apply\|inherit [--repo <id> \| --all] [--limit n]` | Background review; `tag` only labels, `apply` also approves, archives, rewrites and merges on its own |
| `acc memory pairs prune [--kind review\|replace\|contradiction] [--dry-run]` | Closes open pairs in which one memory is no longer alive |
| `acc memory sources backfill [--dry-run]` | Assigns sessions to the sources of memories saved by agents, matching them with the `memory_save` calls that wrote them |
| `acc memory embed [--limit n]` | Computes vectors for hybrid search |
| `acc memory vectors on\|off\|status` | Turns vectors on or off, or shows their state (the model downloads on the first run) |

Graph, proposals and unassigned memory:

| Syntax | What it does |
| --- | --- |
| `acc memory graph scan [--repo <id>]` | Scans the memory graph |
| `acc memory graph show [--repo <id>]` | Shows the graph |
| `acc memory promote [--repo <id>]` | Suggests memories that appear in 3 or more sessions and could become a rule or a skill |
| `acc memory promote <id> --rule\|--skill [--id <draft-id>]` | Writes a disabled draft into `registry/` and links it to the memory |
| `acc memory promote <id> --dismiss` | Stops suggesting it |
| `acc memory unassigned [--json]` | Folders of imported sessions that belong to no registered repo |
| `acc memory unassigned register <folder>` | Registers that repo and assigns the sessions to it |

Combined forms in the help: `acc memory approve|reject|archive|restore|forget <id>`, `acc memory pin|unpin <id>`, `acc memory on|off`.

- **Where to open:** [Memory](/memory)
- **CLI / MCP:** every command in the tables above; MCP has `memory_search`, `memory_save`, `memory_forget`
- **Settings:** per-repo switches (`acc memory on`, `acc memory inject on`, `acc memory confirmed-only`, `acc memory llm`, `acc memory auto-review`); `defaults.inject` in `acc.config.yaml`. The block loaded into a session is limited to 4096 bytes (`INJECT_BYTES`).
- **Limits:** `acc memory import` writes nothing until you pass `--yes`. A command with missing arguments prints `MEMORY_USAGE` and exits with code 1. The `--format` of `export` accepts only `json`, `md` or `markdown`. `acc memory review` runs through an agent CLI you already have (Kiro or Cursor).

## `acc telemetry`

Description: Turns the local telemetry switch on or off, or shows it. Hooks and the MCP server record only while it is on. See [Data and privacy](./privacy.md).

| Syntax | What it does |
| --- | --- |
| `acc telemetry on` | Turns it on |
| `acc telemetry off` | Turns it off |
| `acc telemetry status` | Prints `telemetry on` or `telemetry off` |
| `acc telemetry` | Same as `status` |

- **Where to open:** [Privacy](/settings/privacy)
- **CLI / MCP:** `acc telemetry on`, `acc telemetry off`, `acc telemetry status`
- **Settings:** The flag is the file `<ACC_HOME>/telemetry.on`; the **Telemetry** switch in Privacy writes the same file. It is off until `acc hooks install` or `acc telemetry on` turns it on
- **Limits:** Any argument other than `on`, `off` and `status` is an error.

## `acc content`

Description: The per-workspace switch for storing chat content (prompts, replies, tool output, diffs). The content stays on your machine. See [Data and privacy](./privacy.md).

| Syntax | What it does |
| --- | --- |
| `acc content on [--workspace <id>]` | Turns content storage on |
| `acc content off [--workspace <id>]` | Turns it off: only metadata is stored from now on |
| `acc content status [--json]` | State of each workspace (the default when you type only `acc content`) |
| `acc content purge [--workspace <id>] [--before <date>] --yes` | Deletes stored content, keeps metadata |

- **Where to open:** [Privacy](/settings/privacy)
- **CLI / MCP:** `acc content on`, `acc content off`, `acc content status`, `acc content purge`
- **Settings:** per-workspace switch
- **Limits:** `on` and `off` need `--workspace <id>` or a workspace that can be recognized from the current folder, otherwise they report `Pass --workspace <id>`. `purge` without `--yes` only prints a warning and exits with code 1. Chats run through ACC itself (`acc run`, the Agents page) are always stored, even when the switch is off.

## `acc release`

Description: Bumps the rules version (`rules@x.y.z`) and adds a tag. For registry maintainers. See [Install](./install.md).

| Syntax | What it does |
| --- | --- |
| `acc release patch` | Bumps the patch version |
| `acc release minor` | Bumps the minor version |
| `acc release major` | Bumps the major version |

- **Where to open:** None
- **CLI / MCP:** `acc release patch`, `acc release minor`, `acc release major`
- **Settings:** None
- **Limits:** Refuses to run on a registry inside an installed package. A value other than `patch`, `minor`, `major` prints `Usage: acc release patch|minor|major` and exits with code 1. This command differs from `pnpm release:package`, which only bumps the package version.

## Exit codes and output conventions

Description: How commands report results to scripts. Shared by every command group above.

- **Where to open:** None
- **CLI / MCP:** `--json`, `--yes`, `--dry-run`, `--quiet`
- **Settings:** These flags have no environment variables of their own
- **Limits:** See the sections below.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success. `acc doctor` always returns 0 |
| 1 | Unknown command, missing or wrong arguments, lint errors, the user did not confirm (`acc db reset`, `acc content purge`, `acc sessions prune --all`), errors from `acc memory`, `acc handoff`, `acc archify` |
| 2 | Only for `acc run` and `acc experimental`: a missing argument, `experimental.acp` is off, or the session could not be prepared |
| 130 | `acc run` interrupted with Ctrl-C |

### Shared flags

| Flag | Meaning | Applies to |
| --- | --- | --- |
| `--json` | Outputs JSON instead of text | `acc sessions`, `acc sessions show`, `acc sessions import`, `acc hooks status`, `acc content status`, `acc rules scan`, `acc workflow status`, `acc handoff list`, many `acc memory` commands |
| `--yes` | Confirms a destructive action without asking | `acc workspace delete`, `acc tools disable`, `acc db reset`, `acc sessions prune --all`, `acc content purge`, `acc memory import` |
| `--dry-run` | Only prints the result, writes nothing | `acc sync`, `acc sync --user`, `acc init`, `acc hooks install`, `acc sessions import`, `acc memory review`, `acc memory pairs prune` |
| `--quiet` | Prints nothing | `acc sync` (errors are also swallowed), `acc sync --user` |

Error and usage messages go to stderr; results go to stdout.

### Gateway approvals

List policy, set an exact or wildcard rule, or review the last seven days of calls. See [MCP](./mcp.md).

```sh
acc gateway status [--workspace <id>]
acc gateway on --workspace <id> [--dry-run] [--yes]
acc gateway off --workspace <id> [--dry-run]
acc gateway pin <kind> <id> --workspace <id> [--dry-run] [--yes]
acc gateway unpin <kind> <id> --workspace <id> [--dry-run]
acc gateway stubs on|off --workspace <id> [--dry-run]
acc gateway import [repo] [--from cursor|kiro|claude|codex|all] [--dry-run] [--remove-originals]
acc gateway policy list [--workspace <id>]
acc gateway policy set <server>/<tool|*> allow|ask|deny [--workspace <id>]
acc gateway calls [--workspace <id>] [--since 7d]
```

### Gateway secrets and sign-in

MCP server secrets live in the system secret store, never in a repo file, a library file or `acc.db`. A server config refers to a secret as `${secret:<name>}` in `env` or `headers`; the gateway swaps in the value only when it starts the server, and replaces the value by `[secret:<name>]` in anything the server returns. `acc install` of an MCP server moves each credential (a key such as `TOKEN`, `API_KEY`, `PASSWORD`, `Authorization`, or a value that looks like a token) into the store and keeps the reference. Names are lowercase kebab-case. The value comes from stdin or a hidden prompt, never from the command line.

```sh
acc secret set <name>        # hidden prompt; a piped stdin works too
acc secret list              # names and the backend, never values
acc secret rm <name>
acc gateway login <server>   # OAuth server: opens the browser, keeps the tokens as oauth-<server>
```

The backend is the macOS Keychain, the Linux Secret Service (`secret-tool`), Windows DPAPI (cipher text in `<ACC_HOME>/secrets/<name>.dpapi`, readable by your Windows user only) or, when none exists, a file with mode 600 in `<ACC_HOME>/secrets/`. `ACC_SECRET_BACKEND=file|keychain|secret-service|dpapi` forces one. A value is a single line of at most 16,384 characters. `acc doctor` warns when a reference has no stored value, when the backend does not work or is the plain file, and when an agent's MCP file holds a plain value because the agent starts that server itself.

`acc gateway login <server>` works for a server with a URL, from the registry (for example `figma`) or installed. It listens on `127.0.0.1` for the one redirect, waits up to 5 minutes, and prints the sign-in link in case no browser opens. Until you run it, `find_mcp` reports `<server> needs sign-in. Run: acc gateway login <server>` in `errors`.
