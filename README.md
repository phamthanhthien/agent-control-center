# Agent Control Center

Agent Control Center (ACC) keeps rules, skills, prompts, and MCP config in `registry/` and renders them into Cursor, Kiro, Claude Code, Codex, and `AGENTS.md`. The default mode is hybrid: critical rules and a bootstrap rule are files, and the agent loads the rest from the local `acc` MCP server.

## Requirements

- Node.js 22.16 or newer (`.nvmrc`; `node:sqlite` needs 22.13+, and the memory index needs its FTS5 build, which starts at 22.16)
- pnpm 10 (`packageManager` is `pnpm@10.33.4`)

## Quickstart

```sh
pnpm install
pnpm build
pnpm exec acc init
pnpm exec acc sync .
pnpm exec acc mcp serve
pnpm --filter @acc/web dev
```

`acc init` writes `~/.acc/machine.yaml` and `~/.acc/acc.db`. `acc sync` writes managed files for the enabled adapters and records hashes. `acc mcp serve` speaks MCP over stdio. The dashboard is the Next.js app; its sync and restore actions only accept requests to `127.0.0.1`.

Other checks:

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm format:check
pnpm exec acc doctor
pnpm exec acc lint
pnpm check:cycles
```

The publishable CLI is `packages/acc` (`@phamthanhthien/acc`): `pnpm build`, then `pnpm --filter @phamthanhthien/acc pack`. `--registry <dir>`, `ACC_REGISTRY` and `ACC_ROOT` point any command at another registry folder. `acc dashboard [--port 3456]` serves the dashboard from the packaged copy on `127.0.0.1`; in a clone use `pnpm --filter @acc/web dev`.

More commands: `acc db path|migrate|backup|reset`, `acc rule new`, `acc skill new`, `acc agent new`, `acc target list|enable|disable`, `acc speckit status|install`, and `acc release patch|minor|major`. `acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|all] [--since 30d] [--dry-run] [--extract]` reads the chat history the agents keep for themselves (read-only, SQLite files are copied first) into ACC sessions marked `imported`, and a second run adds nothing. `acc db reset` asks for confirmation (`--yes` skips the prompt). Drift detection and restore are stored in `drift_events` and shown on Activity and the repo page.

## Install from GitHub Packages

ACC is a personal tool. The owner installs the private package `@phamthanhthien/acc` (scope `@phamthanhthien`) on his own machine. It needs Node.js 22.16 or newer. The package is private: it is not on npmjs.com and needs a GitHub token with `read:packages`.

Put this in `~/.npmrc` (or a project `.npmrc`), with your own token:

```
@phamthanhthien:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=YOUR_GITHUB_TOKEN
```

Install it globally, so `acc` is on the PATH and has a stable install folder. `registry/mcp/servers.yaml` starts the MCP server with `acc`; `acc sync` writes that as the node binary plus the absolute path of the installed `bin/acc.js`, and `acc hooks install` copies the hook script from the same install:

```sh
npm i -g @phamthanhthien/acc
acc init
acc sync .
acc hooks install
acc dashboard
```

`npx @phamthanhthien/acc <command>` is fine to try one command. It does not put `acc` on the PATH, and the paths it writes point into the npx cache, which npm can clear or replace, so the MCP server and the hooks stop working. Do not set ACC up with `npx`.

After upgrading the package, run `acc hooks install` again. `acc doctor` warns when the installed hook script is older than the one in the package, when `acc` is not on the PATH or runs from the npx cache, and when the registry in use is not the one packaged with the install (for example an old `accPath` in `~/.acc/machine.yaml`).

To edit the registry from a clone and still use the installed CLI, pass `--registry <clone>` or set `ACC_REGISTRY`.

Maintainer notes:

- `pnpm release:package patch|minor|major` only bumps `packages/acc/package.json`. Commit it and push the tag `acc-v<version>`; the `Publish` workflow checks that the tag matches, builds, checks the tarball, and publishes with `secrets.GITHUB_TOKEN`. Nothing publishes without that tag.
- `pnpm --filter @phamthanhthien/acc check:pack` lists what `npm pack` would ship and fails on personal files, native binaries or `sharp`. `pnpm --filter @phamthanhthien/acc check:install -- --tarball <file>` installs a tarball into a temp prefix with a temp `ACC_HOME` and runs the CLI.
- `acc release` is for the rules version (`rules@x.y.z`) and refuses to run on the registry inside an installed package.

## Use the MCP server in Cursor or Kiro

From the repo you want the agent to work in (this repo is a valid target):

```sh
pnpm exec acc sync .
```

That merges an `acc` server into `.cursor/mcp.json` and `.kiro/settings/mcp.json` without removing servers you added. The command is `acc mcp serve`, so `acc` must be on the PATH the agent uses (`pnpm exec acc`, or the `acc` shim from `node_modules/.bin` after `pnpm build`).

In Cursor, open Settings → MCP and enable **acc**. In Kiro, the same server is under `.kiro/settings/mcp.json`. A new chat should see `get_rules`, `get_skill`, `search`, `list_prompts`, `get_prompt`, `sync_status`, `get_workflow`, and `get_constitution`, plus resources `acc://rules/…`, `acc://skills/…`, and `acc://constitution`. The bootstrap rule tells the agent to call `get_rules` before editing. Session start hooks run `acc sync --quiet` and restore locked files such as the bootstrap rule.

## Layout

`registry/` stays at the repo root because it is reviewable content, not a buildable package. Adapters live in `packages/adapters/<name>`. The spec is [`docs/spec-phase0.md`](docs/spec-phase0.md). The approved design is in `docs/design/`.

## Commits

Commits use [Conventional Commits](https://www.conventionalcommits.org/) with a Sentence-case subject, for example `feat: Add workspace sync`. Husky runs lint-staged before each commit and commitlint on the message.
