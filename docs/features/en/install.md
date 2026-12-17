---
title: Install and setup
order: 1
icon: download
summary: Install ACC, run acc init and acc sync, choose how files are delivered (local or commit) and open the dashboard.
---

# Install and setup

ACC is a CLI, an MCP server and a dashboard that run on your machine. This page goes from software requirements to the first sync and opening the dashboard. If the machine already has agent chat history, continue with [First-time setup](./first-setup.md): register repos, import old sessions, import memories and install hooks.

## Software requirements
You need Node.js 22.16 or newer and pnpm 10 (when running from a clone). `node:sqlite` exists from 22.13, but only 22.16 and newer have the FTS5 that the memory index needs. `bin/acc.js` checks Node before loading the bundle and prints upgrade instructions if it is too old.

- **Where to open:** none
- **CLI / MCP:** `acc doctor` prints the line `ok node <version>` or `fail node <version> needs >=22.16`
- **Settings:** `.nvmrc` in the repo; `packageManager` is `pnpm@10.33.4`
- **Limits:** Node 22.13 to 22.15 can run `node:sqlite` but lacks FTS5, so memory commands report an error and ask you to upgrade Node

## Quickstart from a clone
Use this when you have the ACC source. The commands run through `pnpm exec`, so `acc` does not need to be on the PATH.

```sh
pnpm install
pnpm build
pnpm exec acc init
pnpm exec acc sync .
pnpm exec acc mcp serve
pnpm --filter @acc/dashboard dev
```

- **Where to open:** none
- **CLI / MCP:** `acc init`, `acc sync .`, `acc mcp serve`; also check with `acc doctor` and `acc lint`
- **Settings:** `--registry <dir>`, the variable `ACC_REGISTRY` or `ACC_ROOT` point commands at another registry folder (`--registry` wins over `ACC_ROOT`)
- **Limits:** `pnpm exec acc` does not put `acc` on the PATH. The MCP entry written by `acc init` and `acc sync` uses absolute paths to node and `bin/acc.js`, so the PATH is not needed

## acc init
Run once per machine. The command writes `~/.acc/machine.yaml`, creates `~/.acc/acc.db` and (unless `--no-user` is given) runs the user-level setup. Running it again changes nothing if nothing changed.

It sets up only the AI tools installed on the machine: Cursor, Kiro, Claude Code, Codex and Hermes. A tool counts as installed when its executable is on `PATH` (`cursor`, `kiro`, `claude`, `codex`, `hermes`, plus `cursor-agent` and `kiro-cli`) or its app is in the usual place (`/Applications` or `~/Applications` on macOS, `%LOCALAPPDATA%\Programs` on Windows, `/opt` and `/usr/share` on Linux). A config folder such as `~/.cursor` does not count, because ACC creates it. The command prints one line per tool (`use kiro (found ...)`, `skip cursor (not installed)`) and saves the chosen tools as `targets` in `machine.yaml`. Syncs, `acc hooks install` and the user-level install then skip the others and create no file or folder for them. `--target cursor,kiro` names the tools yourself and wins over detection, so you can set up a tool before you install it. Install a tool later, then run `acc init` again, or run `acc target enable <id>`.

- **Where to open:** none. Machine information is shown in [Machines](/settings/machines) and [Paths & database](/settings/system)
- **CLI / MCP:** `acc init [--no-user] [--target <ids>]`
- **Settings:** `ACC_HOME` changes the data folder (default `~/.acc`). `accPath` in `machine.yaml` records the registry in use; when you run from an installed package without a clone, `accPath` is the package's `pack/` folder
- **Limits:** Run it again after you move or reinstall ACC, or after you upgrade Node under nvm, so the user-level MCP entry points to the right place

## acc sync for one repo
Writes rules, skills, MCP config and hooks into the repo in the format of each adapter enabled in `acc.config.yaml`. The first time, the command registers the repo in `acc.db` (the id is the folder name) and records the hash of each file. A file already tracked by git is skipped (`tracked-skipped`).

- **Where to open:** [Workspaces](/workspaces), the **Add workspace** button and the **Sync** button
- **CLI / MCP:** `acc sync [repo] [--dry-run] [--quiet] [--if-registered] [--tools codegraph,archify] [--skip-tools]`, `acc status [repo]`
- **Settings:** `targets` and `defaults.contentMode` (`files`, `hybrid`, `mcp-only`; default `hybrid`) in `acc.config.yaml`. `acc target list|enable <id>|disable <id>` turns adapters on and off. By default cursor and kiro are on; agents-md, claude-code and codex are off
- **Limits:** A repo with `disabled` is refused until you run `acc workspace enable <id>`. `--if-registered` skips folders that are not registered (hooks use this flag). `--dry-run` only prints the plan

## User-level setup (`acc sync --user`)
Puts one MCP entry in the MCP file in the home folder of each enabled adapter (Cursor, Kiro, Claude Code, Codex), plus the telemetry hook and the `session-handoff` rule for Cursor and Kiro. One time for all repos. The entry has no `--workspace`; the server finds the repo on each request. Only the `agent-control-center` key is written, other servers stay as they are.

- **Where to open:** none
- **CLI / MCP:** `acc sync --user [--dry-run]`; `acc init` also runs this command
- **Settings:** Files written to: `~/.cursor/mcp.json`, `~/.kiro/settings/mcp.json`, `~/.claude.json`, `~/.codex/config.toml`
- **Limits:** When both the repo file and the user file have `agent-control-center`, the repo entry wins and is used whole (fields are not merged). The re-sync hook is installed per repo only, not at user level. Each file is backed up once before the first write

## How files are delivered: delivery local or commit
`delivery` decides whether the files ACC writes go into git. `local` (default) writes the files and adds them to `.git/info/exclude`, so they never reach git. `commit` is for files you plan to commit, so it uses the bare `acc` command, with no path from this machine.

- **Where to open:** the **Add workspace** dialog in [Workspaces](/workspaces), section **Delivery**
- **CLI / MCP:** `acc sync <repo>` uses the value stored for the repo
- **Settings:** `defaults.delivery` in `acc.config.yaml`. Order of precedence: the option passed in, the value stored for the repo in `acc.db`, then `defaults.delivery`
- **Limits:** With `commit`, or an MCP file already in git that says `acc`, the agent needs `acc` on its PATH (`npm i -g @ptthien/acc`, or `npm link` in `packages/acc` when running from a clone). With `commit` there are no symlinks

## The `.acc/` folder and symlinks
With `delivery: local`, ACC puts the content it owns in `.acc/` and points each tool at it with symlinks. `.acc/rules/<id>.md` is one rule file; `.cursor/rules/acc/<id>.mdc`, `.kiro/steering/acc-<id>.md` and `.claude/rules/acc/<id>.md` are links to it. `.acc/skills/` is linked from `.kiro/skills`, `.claude/skills` and `.agents/skills`. `.acc/manifest.json` records which paths are links and which are copies.

- **Where to open:** none
- **CLI / MCP:** `acc sync <repo>`, `acc status <repo>`
- **Settings:** `defaults.link: copy` in `acc.config.yaml` forces copies instead of links
- **Limits:** Where a link cannot be made (Windows without enough privilege, `EPERM`), ACC writes a copy and tracks its hash. MCP files, hooks, `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.local.md` and `.codex/config.toml` are always real files. A file ACC wrote earlier is replaced by a link only when it has not been edited; a file edited by hand is reported as `kept-modified` and left as it is

## The MCP command written per machine
Agents run the MCP server with their own PATH, which often has no `acc`. So ACC writes an absolute command worked out on the machine that writes it: `<absolute node> <absolute acc.js> mcp serve --workspace <repo>`. The paths are never fixed in the registry or the code.

- **Where to open:** [MCP servers](/library/mcp) and the **MCP server** section in [Paths & database](/settings/system)
- **CLI / MCP:** `acc mcp serve [--workspace <id>]`, `acc mcp list`, `acc init`, `acc sync`
- **Settings:** none
- **Limits:** A repo MCP file already tracked by git is not written. When node changes (nvm) or the package moves, the old command breaks. The session-start hook repairs the user-level entry automatically; repo files need `acc sync`. Details are on the troubleshooting page

## Open the dashboard
`acc dashboard` serves the dashboard (a static Vite SPA, no external network requests) from the packaged copy, listens on `127.0.0.1` and opens the browser. Sync and restore actions only accept requests to `127.0.0.1`.

- **Where to open:** the browser at `http://127.0.0.1:3456`
- **CLI / MCP:** `acc dashboard [--port 3456] [--no-open]`; from a clone run `pnpm --filter @acc/dashboard build` and then `acc dashboard`, or `pnpm --filter @acc/dashboard dev` for hot reload
- **Settings:** `--port` takes an integer from 1 to 65535. The default is 3456
- **Limits:** It does not change the port when the port is taken. The dashboard binds only `127.0.0.1`. It needs an install that has a `dashboard/` folder; in a clone without `apps/dashboard/dist` the command prints instructions to build it instead of opening the dashboard. `apps/dashboard` is the default UI; `apps/web` stays in the repository as a legacy reference only

## Install the dashboard as an app
The dashboard has a web app manifest, so the browser can install it as its own window without an address bar. There is no service worker: the app still needs the dashboard to be running.

- **Where to open:** Chrome or Edge: the install button at the end of the address bar (or menu ⋮ > Cast, save and share > Install page as app). Safari: File > Add to Dock
- **CLI / MCP:** None
- **Settings:** None
- **Limits:** The app is tied to the origin, including the port (for example `127.0.0.1:3456`). A different `--port` is a different app and has to be installed again

## Not yet available
- `acc sync --adopt` to bring committed files under ACC management. `acc sync` has no such flag; a committed file is always `tracked-skipped`.
