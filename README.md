# Agent Control Center

Monorepo scaffold for **Agent Control Center (ACC)**: one repo for tool-neutral rules, skills, and agent config, rendered later by the `acc` CLI through target adapters.

This tree is **scaffold only**. Packages typecheck and build, and the web app shows a placeholder page. Sync, the database client, adapters, and the MCP server are not implemented. The phase 0 spec (Vietnamese, draft v0.5) is in [`docs/spec-phase0.md`](docs/spec-phase0.md). Design review happens before feature code.

## Requirements

- Node.js 22.13 or newer (`.nvmrc` tracks the Node 22 line; `node:sqlite` needs 22.13+)
- pnpm 10 (`packageManager` is `pnpm@10.33.4`)

## Commands

```sh
pnpm install
pnpm build
pnpm lint
pnpm typecheck
pnpm format:check
```

`pnpm dev` starts the Next.js app. After a build, `pnpm exec acc` prints CLI help and exits.

## Commits

Commits use [Conventional Commits](https://www.conventionalcommits.org/) with a Sentence-case subject, for example `feat: Add workspace sync`. Husky runs lint-staged before each commit and commitlint on the message.

## Layout

```
agent-control-center/
├── acc.config.yaml          # example config (not loaded yet)
├── registry/                # future source of truth for markdown artifacts
│   ├── rules/
│   ├── skills/
│   ├── prompts/
│   ├── agents/
│   ├── mcp/
│   ├── hooks/
│   ├── bootstrap/
│   ├── project/
│   └── speckit/
│       ├── preset/
│       └── extensions/security-review/
├── apps/web/                # @acc/web — Next.js App Router, Tailwind, shadcn/ui, Animate UI
├── packages/
│   ├── core/                # @acc/core
│   ├── db/                  # @acc/db — Drizzle SQLite placeholder schema
│   ├── cli/                 # @acc/cli — bin `acc` (help only)
│   ├── mcp/                 # @acc/mcp — stub
│   ├── hooks-runtime/       # @acc/hooks-runtime — stub
│   ├── ui/                  # @acc/ui — shared UI placeholder
│   ├── config/              # @acc/config — tsconfig, eslint, prettier
│   └── adapters/            # built-in and custom in-repo adapters
│       ├── cursor/          # @acc/adapters-cursor
│       ├── kiro/            # @acc/adapters-kiro
│       ├── agents-md/       # @acc/adapters-agents-md
│       ├── claude-code/     # @acc/adapters-claude-code
│       └── codex/           # @acc/adapters-codex
├── docs/spec-phase0.md
└── .github/workflows/ci.yml # install, lint, typecheck, build on macOS and Windows
```

`acc.config.yaml` follows spec §10.1 and the temporary decisions in §17. Preset and extension paths point at `registry/`, which is the real layout from spec §4.1. `registry/` stays at the repo root because it is reviewable content, not a buildable package.
