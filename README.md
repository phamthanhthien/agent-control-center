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
