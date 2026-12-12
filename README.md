# ACC: agent control center and MCP server for AI coding agents

Keep Claude Code, Cursor, Codex, Kiro and Hermes on the same rules, memory and context, in every repo.

[![npm version](https://img.shields.io/npm/v/@ptthien/acc)](https://www.npmjs.com/package/@ptthien/acc)
[![CI](https://github.com/phamthanhthien/agent-control-center/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/phamthanhthien/agent-control-center/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Agent Control Center (ACC) is a CLI, MCP server and dashboard that gives every AI coding agent you use the same rules, memory and context, in every repo you work on. It runs on your machine today; team mode is on the roadmap.

## Stability and security

ACC is version 0.x: behavior may change between minor releases. It is a personal tool, not a supported product (no support promise or roadmap commitment). Issues and pull requests are welcome; I may be slow or decline them (see [CONTRIBUTING.md](CONTRIBUTING.md)).

- Supported systems: macOS, Windows and Linux (all three run in CI).
- By default `acc sync` writes **project** files in the repo (rules, MCP entries, hooks, `.acc/`). **User-level** files (`~/.cursor/mcp.json`, `~/.kiro/settings/mcp.json`, `~/.claude.json`, `~/.codex/config.toml`, and Hermes `config.yaml` when present) are written only by `acc init` or `acc sync --user` (see `packages/cli/src/commands/userInstall.ts`): the ACC MCP entry for each enabled target, plus the global `session-handoff` rule and telemetry hooks for Cursor and Kiro when telemetry is on.
- `~/.acc` holds sensitive data (`acc.db`, session content, machine settings). Treat it like credentials. Session content from other tools is recorded for a registered workspace unless you turn it off with `acc content off` (chats you run through ACC itself are always stored). Secret redaction before store is best effort — see [SECURITY.md](SECURITY.md).
- Try first without touching your real home: `ACC_HOME=$(mktemp -d) pnpm exec acc init` (or the same with a global install).

## Why acc

| Without acc (hand-kept files) | With acc |
| --- | --- |
| Rules copied by hand into `.cursor/rules/`, `CLAUDE.local.md` and `.claude/rules/`, `.kiro/steering/`, `AGENTS.md` and `AGENTS.override.md` | One source in `registry/`. `acc sync <repo>` writes each format |
| Edits to a generated file go unnoticed | `acc sync` records a hash of every file it writes. Hand edits show up as drift, and are restored only when you ask |
| MCP server entry added by hand to `.cursor/mcp.json`, `.kiro/settings/mcp.json`, `.mcp.json` and `.codex/config.toml` | Written for every enabled target, other servers in those files kept |
| A new session, or another agent, starts without context | Hooks record the goal, decisions and next step. The next session in any tool starts from them (`resume_context`) |
| Decisions and fixes live in one chat | Short per-repo memories, searched by words and by meaning. Only confirmed ones are injected by default |
| No overview of repos, sessions or drift | `acc dashboard` on `127.0.0.1` |

## What it does

- **One source of rules.** Rules, skills, prompts and MCP config live in one place (`registry/`). `acc sync <repo>` writes them in the format each agent reads: Cursor, Kiro, Claude Code, Codex and `AGENTS.md`. Critical rules go in files; the agent loads the rest from the `acc` MCP server (hybrid mode).
- **No silent drift.** ACC records a hash of every file it writes. Hand edits show up as drift, and `acc sync` restores them only when you ask. Files already tracked by git in the repo are left alone.
- **Handoff between sessions and tools.** Hooks record what each agent session did. The next session, in the same or another tool, starts with the goal, the decisions and the next step (`resume_context`).
- **Chat content.** Hooks and the importer record prompts and replies only while the workspace content switch (`acc content on|off`) is on. Chats you run through ACC itself (`acc run`, the dashboard Agents page) are always stored, even with the switch off, because the chat page would be empty after a reload without them.
- **Memory per repo.** Decisions, fixes and conventions are saved as short memories and searched by words and by meaning. Only confirmed memories are injected by default.
- **Dashboard.** `acc dashboard` shows repos, sessions, drift, memory and settings on `127.0.0.1`.

ACC is not an agent and does not replace the settings of your agents. It writes their config files and answers their MCP calls. The only optional LLM step, `acc memory review`, runs through an agent CLI you already use.

It is meant for a developer who uses more than one AI coding agent across several repos and wants them to follow the same rules and remember the same things.

## Install

Requirements: Node.js 22.16 or newer (`node:sqlite` needs 22.13+, and the memory index needs its FTS5 build, which starts at 22.16).

```sh
npm i -g @ptthien/acc
acc init
acc sync .
acc hooks install
acc dashboard
```

Install it globally, so `acc` is on the PATH and has a stable install folder. `acc init` and `acc sync` write the MCP server entry as the absolute node binary plus the absolute path of the installed `bin/acc.js`, and `acc hooks install` copies the hook script from the same install. `npx @ptthien/acc <command>` is fine to try one command, but the paths it writes point into the npx cache, which npm can clear, so the MCP server and the hooks would stop working. Do not set ACC up with `npx`.

After upgrading the package, run `acc hooks install` again. `acc doctor` warns when the installed hook script is older than the one in the package, when `acc` is not on the PATH or runs from the npx cache, and when the registry in use is not the one packaged with the install.

`acc init` writes `~/.acc/machine.yaml` and `~/.acc/acc.db`, and adds the ACC MCP entry to the user-level MCP file of every enabled target (see [The MCP command](#the-mcp-command)). `acc sync` writes managed files for the enabled adapters and records their hashes. `acc dashboard [--port 3456]` serves the dashboard on `127.0.0.1`.

## Develop from source

Requirements: Node.js 22.16 (`.nvmrc`) and pnpm 10 (`packageManager` is `pnpm@10.33.4`).

```sh
pnpm install
pnpm build
pnpm exec acc init            # writes to ~/.acc; set ACC_HOME=<temp dir> to try it without touching your home
pnpm exec acc sync .
pnpm --filter @ptthien/acc exec acc dashboard   # or, for development: pnpm --filter @acc/dashboard dev
```

`pnpm exec acc` does not put `acc` on the PATH, and none of this needs it to: the MCP entries that `acc init` and `acc sync` write start the server with the absolute node binary and the absolute `bin/acc.js` of the CLI that wrote them. The dashboard is a Next.js app; its sync and restore actions only accept requests to `127.0.0.1`.

Checks:

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm format:check
pnpm check:cycles
pnpm exec acc doctor
pnpm exec acc lint
```

The publishable CLI is `packages/acc` (`@ptthien/acc`): `pnpm build`, then `pnpm --filter @ptthien/acc pack`. `--registry <dir>`, `ACC_REGISTRY` and `ACC_ROOT` point any command at another registry folder.

More commands: `acc db path|migrate|backup|reset`, `acc rule new`, `acc skill new`, `acc agent new`, `acc target list|enable|disable`, `acc speckit status|install`, and `acc release patch|minor|major`. `acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|claude|codex|hermes|all] [--since 30d] [--dry-run] [--with-thinking] [--extract]` reads the chat history the agents keep for themselves (read-only, SQLite files are copied first) into ACC sessions marked `imported`, and a second run adds nothing. `acc db reset` asks for confirmation (`--yes` skips the prompt). Drift detection and restore are stored in `drift_events` and shown on Activity and the repo page. Full documentation is in [`docs/features/en/`](docs/features/en/index.md) (Vietnamese in [`docs/features/vi/`](docs/features/vi/index.md)).

For maintainers: `pnpm release:package patch|minor|major` only bumps `packages/acc/package.json`. Commit it and push the tag `acc-v<version>`; the `Publish` workflow verifies the tag, runs the full checks and stages the tarball on npmjs.com with `npm stage publish` and npm trusted publishing (no token secret). Staging does not make the package public: approve it on npmjs.com (Staged Packages tab) or run `npm stage approve <id>` (asks for 2FA). Nothing is staged without that tag. `pnpm --filter @ptthien/acc check:pack` lists what `npm pack` would ship and fails on personal files, native binaries or `sharp`; `pnpm --filter @ptthien/acc check:install -- --tarball <file>` installs a tarball into a temp prefix with a temp `ACC_HOME` and runs the CLI. `acc release` is for the rules version (`rules@x.y.z`) and refuses to run on the registry inside an installed package.

## Use the MCP server in Cursor or Kiro

From the repo you want the agent to work in:

```sh
acc sync .
```

That merges an `agent-control-center` server into `.cursor/mcp.json`, `.kiro/settings/mcp.json`, `.mcp.json` (Claude Code) and `.codex/config.toml` without removing servers you added. In Cursor, open Settings → MCP and enable **agent-control-center**. A new chat should see `get_rules`, `get_skill`, `search`, `list_prompts`, `get_prompt`, `sync_status`, `get_workflow`, and `get_constitution`, plus resources `acc://rules/…`, `acc://skills/…`, and `acc://constitution`. The bootstrap rule tells the agent to call `get_rules` before editing. Session start hooks run `acc sync --quiet` and restore locked files such as the bootstrap rule.

### The MCP command

Agents start an MCP server with their own PATH, which often has no `acc` (a clone, `npx`, a GUI app that does not see the nvm or npm global bin folder). So ACC never relies on it. Every absolute path is worked out on the machine that writes the file (`process.execPath`, the location of the running `acc.js`), never hardcoded in the registry or the code.

| Where                                                                                                       | What `acc` writes                                                              |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Repo MCP files, `delivery: local` (default). They are in `.git/info/exclude`, so they never reach git.      | `<absolute node> <absolute acc.js> mcp serve --workspace <repo>`               |
| Repo MCP files, `delivery: commit`. They are meant to be committed.                                         | `acc mcp serve --workspace <repo>`: portable, no path of this machine.         |
| A repo MCP file already tracked by git                                                                      | Nothing. ACC skips tracked files (`tracked-skipped`), so no path lands in it.  |
| User-level files (`~/.cursor/mcp.json`, `~/.kiro/settings/mcp.json`, `~/.claude.json`, `~/.codex/config.toml`) | `<absolute node> <absolute acc.js> mcp serve`, written by `acc init`.          |

`acc init` (once per machine, again after you move or reinstall ACC) writes the user-level entry for every enabled target, merges only the `agent-control-center` key, keeps every other server and key, and records the entry in `acc.db` so drift is detected. Running it again changes nothing. `acc sync --user` does the same without the machine setup.

Which entry wins when a repo file and a user file both define `agent-control-center`: the repo file, in every agent, and the whole entry is used (fields are not merged). Kiro: workspace over user ([MCP configuration](https://kiro.dev/docs/mcp/configuration/)). Cursor: project over global ([MCP integrations](https://cursor.com/help/customization/mcp)). Claude Code: local, then project, then user ([MCP scopes](https://code.claude.com/docs/en/mcp)). Codex: a trusted project's `.codex/config.toml` over `~/.codex/config.toml` ([config basics](https://developers.openai.com/codex/local-config)). So with `delivery: local` both entries start the server. With `delivery: commit` or a tracked file that says `acc`, the repo entry wins and needs `acc` on the PATH the agent uses:

- global install: `npm i -g @ptthien/acc`
- from a clone, after `pnpm build`: `cd packages/acc && npm link` (puts `acc` in the npm global bin folder, which is on the PATH when `npm` is). `pnpm link --global` is not recommended: it only printed its usage text with pnpm 10.

#### When the written command goes stale

Node upgraded under nvm, or the package moved. Three things handle it:

- `acc doctor` checks the ACC entry in every repo MCP file and in the four user-level files. A command or script that no longer exists is reported with the fix: `acc init` (user-level files) or `acc sync` (repo files). A bare `acc` only produces a warning when it is a written command and `acc` is not on PATH.
- The session-start hook repairs the user-level entry by itself. `acc init`, `acc sync --user` and `acc hooks install` record the node and `acc.js` they run from in `~/.acc/bin/acc-cli.json`. At the start of each agent session the hook compares the ACC entry in the four user-level files with it, and rewrites that entry (only that entry) when its command or script is missing or different. It does a few `stat` and file reads, prints one line when it repaired something, and never blocks the session. It never touches repo files, tracked files or other servers, and it leaves a bare `acc` entry alone. Repairs are logged in `~/.acc/mcp-repair.log`.
- Limit: the hook is started with an absolute node path too. If that node binary is gone, the hook cannot run and nothing repairs the entry. Run `acc init` (user-level files) or `acc sync` (repo files) from a working install, or follow what `acc doctor` says.

## One `.acc/` folder and the tool hub

For a repo with `delivery: local`, `acc sync` writes what ACC owns into `.acc/` (excluded through `.git/info/exclude`) and points each tool at it with symlinks:

- `.acc/rules/<id>.md` is one rule file with the frontmatter keys of Cursor, Kiro and Claude Code. `.cursor/rules/acc/<id>.mdc`, `.kiro/steering/acc-<id>.md` and `.claude/rules/acc/<id>.md` are links to it.
- `.acc/skills/` holds skills. `.kiro/skills`, `.claude/skills` and `.agents/skills` (Cursor and Codex) link to it, or one link per skill when the folder also holds real files.
- `.acc/manifest.json` records which paths are links and which are copies. Where a link cannot be made (Windows without privilege, `EPERM`) or `defaults.link: copy` is set, ACC writes copies and tracks their hash instead. MCP configs, hook files, `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.local.md` and `.codex/config.toml` stay real files. Spec Kit keeps `.specify/` and `specs/` at the repo root.
- An existing file ACC wrote earlier is replaced by a link only when it is unchanged; a hand edit is reported (`kept-modified`) and left alone. With `delivery: commit` nothing is linked.

Tools are described in `registry/tools/<id>.yaml` (pinned version, install method, privacy settings). CodeGraph and Archify are on by default, Spec Kit and Figma MCP are off. A new workspace gets the defaults, or `acc sync <repo> --tools codegraph,archify`; `--skip-tools` leaves the tool layer alone. The Add workspace dialog and the Tools tab of a workspace have the same switches.

```sh
acc tools list [--workspace <id>]
acc tools install <id>                      # Spec Kit needs uv: install it yourself, ACC never runs an installer script
acc tools enable <id...> --workspace <id>
acc tools disable <id...> --workspace <id> [--delete-data] [--yes]
```

Tools install into `<ACC_HOME>/tools/<id>/` at the pinned version, with telemetry switched off. `acc doctor` reports a missing or different version. Switching a tool off removes its MCP entry (only the one ACC wrote), skills and links; `.acc/codegraph` is deleted only with `--delete-data` or the checkbox in the web app. Tools marked `gateway: true` are not written into each agent's MCP file; the ACC MCP server reaches them through `acc_search_tool` and `acc_call_tool`. See [`docs/features/en/library.md`](docs/features/en/library.md).

## Project rules and the inject default

Rules about one repo of yours (`acc rules scan <workspace>` writes the facts, an agent drafts the rules from `generate_repo_rules`) are private to the machine. They live in `<ACC_HOME>/project/<workspace-id>/` (default `~/.acc/project/<id>/`), next to `acc.db` and `machine.yaml`, and never in the registry that is committed or packaged. For one release `acc` still reads the old `registry/project/` folder of the registry in use; `acc rules migrate` copies it into `<ACC_HOME>/project/` (it keeps the source and never overwrites a file that is already there).

`defaults.inject` in `acc.config.yaml` (`on` or `off`, default `off`) decides whether a repo with no setting of its own injects its handoff and memory into a new session. `acc handoff inject on|off --workspace <id>` and the memory setting per repo win over it.

## Personal profiles

`profiles:` (display-only: the dashboard onboarding dropdown and the profile tags in the MCP view; `acc sync` does not read them) is personal setup data. It lives in `<ACC_HOME>/machine.yaml` (default `~/.acc/machine.yaml`), next to `machineId` and `accPath`, so it works for a packaged install and is never committed or packaged. `acc.config.yaml` has no `profiles:` block (`check:pack` fails if the packaged one has it). A `profiles:` block in the root `acc.config.yaml` is still read for clone users, and a profile with the same id in `machine.yaml` wins. With no profiles, the dashboard shows no profile dropdown and `acc lint`/`acc doctor` say nothing; they warn when a workspace in `acc.db` has a `profile_id` that is not configured.

```yaml
# ~/.acc/machine.yaml
profiles:
  my-profile:
    include: { tags: [base, ts] }
    skills: [workflow-plan]
    mcp: [codegraph]
    speckit: true
```

## Layout

`registry/` stays at the repo root because it is reviewable content, not a buildable package. Adapters live in `packages/adapters/<name>`. The default dashboard is the Vite SPA in `apps/dashboard`; `apps/web` (Next.js) stays in the repo as a legacy reference and is not published. The dashboard in `apps/web/src` is split by URL area: `features/<name>/` holds each area's views, server code and copy, `components/` and `lib/` hold what several areas share, and ESLint enforces the import rules. The design system is in [`docs/design/design-system.md`](docs/design/design-system.md).

## Contributing, security, license

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). ACC is released under the [MIT license](LICENSE). Third-party material is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
