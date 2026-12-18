---
title: Troubleshooting
order: 16
icon: wrench
summary: Read the acc doctor output, handle drift, stale MCP commands, hooks that do not run and common errors.
---

# Troubleshooting

Start with `acc doctor`, or the Health page in the dashboard (same checks). Each line starts with `ok`, `warn` or `fail` and says how to fix it.

## acc doctor
The command prints its checks in this order: Node version, the registry in use and its source, `acc.config.yaml` and the registry, tools, whether the machine has had `acc init`, the hook script, Cursor and Claude Code hooks running twice, the rule and skill switches stored in the DB, MCP entries, kiro-cli, Spec Kit, `acc` running from the npx cache, profiles with no configuration, and silent hooks.

- **Where to open:** [Health](/settings/health)
- **CLI / MCP:** `acc doctor`, `acc lint`
- **Settings:** `--registry <dir>`, `ACC_REGISTRY`, `ACC_ROOT` change the registry that is checked
- **Limits:** `acc doctor` fixes nothing by itself, it only reports. The silent hook threshold is 24 hours

### Common lines

| Line | Meaning and fix |
| --- | --- |
| `fail node <v> needs >=22.16` | Upgrade Node to 22.16 or newer |
| `warn machine not initialized (acc init)` | Run `acc init` |
| `warn hook script not installed (acc hooks install)` | Run `acc hooks install` |
| `warn hook script is outdated (acc hooks install)` | Run `acc hooks install` again after upgrading the package |
| `warn root ..., not the registry packaged with this install` | `accPath` in `machine.yaml` points to another folder; delete it or set it back to the package's `pack/` |
| `warn mcp ... command ... is not executable` | Node was moved or deleted; run `acc init` (user-level files) or `acc sync` (repo files) |
| `warn mcp ... script ... does not exist` | `acc.js` is no longer at the recorded path; fix it as in the line above |
| `warn mcp ... runs bare "acc" and it is not on PATH` | Put `acc` on the PATH (`npm i -g @ptthien/acc`) or run `acc init` / `acc sync` to write absolute paths |
| `warn acc runs from the npx cache` | Install with `npm i -g @ptthien/acc` |
| `warn ... ACC hooks are installed for Cursor and Claude Code` | Cursor also reads Claude's hook file, so events run twice; remove one side with `acc hooks uninstall <ws> --target claude-code` |
| `warn ... Cursor hooks are only in ~/.cursor/hooks.json` | Sessions are still recorded, but the re-sync hook needs the project's file: `acc hooks install <ws> --target cursor` |
| `warn hooks ... installed, no event ever arrived` | The hook is installed but no event has arrived; see the section Hooks do not run |
| `warn hooks ... last event ... (over 24 h ago)` | No events for more than 24 hours |
| `warn speckit ...: ...` | Run `acc speckit install <repo>` |

## Health in the dashboard
The **Health** page shows the result of `acc doctor` together with four numbers: **Workspaces**, **Sessions today**, **MCP calls today**, **Open drift**. The **Run doctor** button runs the checks again. A line without an `ok`, `warn` or `fail` prefix is treated as a warning so nothing is hidden.

- **Where to open:** [Health](/settings/health), menu **Settings** > **Health**
- **CLI / MCP:** `acc doctor`
- **Settings:** None
- **Limits:** It only accepts requests to `127.0.0.1`. "Today" counts from midnight in the machine's time zone

## Drift and `acc restore`
ACC stores a hash of each file it writes. If the file on disk has a different hash, that is drift. `acc status` lists each file with the status `managed`, `drift`, `missing`, `tracked-skipped` or `kept-modified`. `acc restore` runs sync again for the repo and rewrites the content from the registry.

- **Where to open:** [Overview](/) (the **Edited by hand** card with the **Review** button) leads to the `drift` tab of the repo page in [Workspaces](/workspaces), which has the **Restore all** button
- **CLI / MCP:** `acc status [repo]`, `acc restore [repo]`, `acc sync [repo] --dry-run`
- **Settings:** None
- **Limits:** Restore overwrites managed files that were edited by hand (except files already in git, reported as `tracked-skipped`, and links or hand-edited files that ACC does not replace, reported as `kept-modified`). Run `acc sync <repo> --dry-run` first if you want to see what happens. To keep an edit, put it in the registry (rule, skill) instead of editing the generated file. Drift events are stored in the `drift_events` table and shown in the drift tab of the repo page

## Recover an earlier config file

List backups for the file with `acc config backups <path>` and inspect the changes with `acc config diff <path>`. Restore with `acc config restore <path>`. Use `--id <id>` with diff or restore to select a specific copy. Restore asks for confirmation, saves the current file if it exists, and reports whether `acc sync --user --dry-run` would change the restored file again.

- **Where to open:** In a terminal
- **CLI / MCP:** `acc config backups [<path>] [--json] [--rescan]`, `acc config diff <path> [--id <id>]`, `acc config restore <path> [--id <id>] [--yes]`
- **Settings:** Copies are under `<ACC_HOME>/backups/`. Add `--rescan` when listing to find copies stored outside the index. Pass the original path to find its legacy backup
- **Limits:** Diff may display secrets from the config. Use `--yes` to confirm a restore in scripts

## Stale MCP command
After upgrading Node under nvm or moving the package, the command recorded in the MCP file points to a path that no longer exists. The session-start hook compares the user-level entry with `~/.acc/bin/acc-cli.json` and rewrites the entry when the command or script is missing or different. The hook only touches the `agent-control-center` entry in the four user files. It does not touch repo files, files already in git or other servers.

- **Where to open:** [Health](/settings/health), the `mcp` lines
- **CLI / MCP:** `acc init` (user files), `acc sync <repo>` (repo files), `acc sync --user`, `acc doctor`
- **Settings:** The repair log is at `~/.acc/mcp-repair.log`; `acc init`, `acc sync --user` and `acc hooks install` rewrite `acc-cli.json`
- **Limits:** The hook also runs with an absolute node path. If that node is gone, the hook does not run and nothing repairs itself. In that case run `acc init` from a working install. A bare `acc` entry is left as it is. After the hook repairs an entry, restart the agent or the MCP server to load it

## Hooks do not run
Hooks record sessions and re-run sync. If the Sessions page is empty or has no new events, check in this order.

- **Where to open:** [Hooks](/library/hooks) and [Health](/settings/health)
- **CLI / MCP:** `acc hooks status [--json]`, `acc hooks install [ws...|--all] [--target t]`, `acc hook <target> <native>` (try one payload by hand), `acc sessions ingest`
- **Settings:** `acc telemetry on|off`; `kiroCliAgent` in `machine.yaml` for kiro-cli
- **Limits:** Common causes:
  - Telemetry is off: run `acc telemetry` to see it, `acc telemetry on` to turn it on.
  - The hook is not installed or the script is old: `acc hooks install`.
  - kiro-cli 3 and later reads hooks from the agent config, not from `.kiro/hooks/*.json`: choose the agent with `acc hooks install --target kiro --kiro-agent <name>`. Doctor reports `kiro-cli hooks are off` when none is chosen.
  - Kiro IDE only runs hooks in a trusted workspace.
  - The repo is `disabled` or not registered: the re-sync hook uses `--if-registered`, so it skips.
  - The node used in the hook is gone: run `acc hooks install` again.

## Node version and FTS5
The memory commands need SQLite with FTS5. Node 22.13 to 22.15 has `node:sqlite` but lacks FTS5, and the command reports: "ACC needs a Node build whose SQLite has FTS5 (Node 22.16 or newer...)". `bin/acc.js` also blocks Node older than 22.16 at startup.

- **Where to open:** None
- **CLI / MCP:** `node --version`, `acc doctor`, `acc memory doctor`
- **Settings:** `.nvmrc` at the repo root, `engines.node >= 22.16.0` of the package
- **Limits:** After upgrading Node, the MCP entry may point to the old node; run `acc init` (see the section Stale MCP command)

## Common errors
Error messages and their causes, taken from the code.

- **Where to open:** None
- **CLI / MCP:** See the table below
- **Settings:** None
- **Limits:** The table lists only messages that exist in the code

| Message | Cause and fix |
| --- | --- |
| `<id> is disabled: run acc workspace enable <id> first` | The workspace is disabled; run `acc workspace enable <id>` |
| `No database at <file>. Run acc init.` | There is no `acc.db` yet; run `acc init` |
| `Run acc init first.` | `machine.yaml` is needed to change agent settings or `experimental` |
| `Pass --workspace <id>` | `acc content on|off` cannot find the workspace from the current directory |
| `Unknown workspace: <id>` | The id is not registered; run `acc sync <repo>` or see `acc workspace deleted` |
| `--registry needs a folder with acc.config.yaml and registry/` | Pass a path to a folder that has both |
| `Port <n> is already in use` | Use `acc dashboard --port <other>` |
| `ACC only accepts requests from 127.0.0.1` | A sync, restore or doctor action was refused because the host is not localhost; open the dashboard with `127.0.0.1` |
| `acc needs Node.js 22.16.0 or newer` | Upgrade Node (for example `nvm install 22`) |
| `acc is not built` | In a clone, run `pnpm --filter @ptthien/acc build` |
| `This deletes stored session content ... Re-run with --yes to confirm.` | Add `--yes` if you are sure |
