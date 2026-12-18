---
id: acc-package-layout
title: ACC package layout
description: Which workspace package owns which part of Agent Control Center, and the dependency direction between them.
activation: auto
tags: [monorepo, typescript]
enabled: false
priority: 50
owner: me
---
# Package layout

Draft from `acc rules scan` facts. Review before turning it on.

- pnpm workspace plus Turborepo: `apps/dashboard` (Vite + React SPA dashboard), `packages/*` (libraries), `packages/adapters/*` (one package per AI tool). Content that agents read lives in `registry/`, not in a package.
- `@acc/core`: schemas, loaders, resolver (`resolveArtifactState`), scan and Spec Kit readers. No database and no process spawning beyond reading files.
- `@acc/db`: `acc.db` access. `@acc/adapters-<tool>`: render canonical rules and skills into one tool's files. `@acc/cli`: commands and `syncRepo`. `@acc/mcp`: the stdio server. `@acc/hooks-runtime`: the hook shim. `@acc/ui`: shared components. `@acc/config`: eslint, prettier and tsconfig presets.
- Dependencies point from `cli`, `mcp`, `server` and `apps/dashboard` down to `core` and `db`. `pnpm check:cycles` fails on a cycle between workspaces; fix the direction instead of adding an exception.
- `apps/dashboard` is a browser app: it reads and writes only through the HTTP API of `@acc/server` (typed by `@acc/server-client/browser`) and never imports `@acc/cli`, `@acc/core` or `@acc/db`. Switch and delivery logic stays in `@acc/core`; the dashboard does not re-implement it.
- `packages/db/src` keeps `index`, `client`, `schema`, `migrations`, `ids` and `plain` at its root, with `sessions/` (sessions, ingest, handoff, content, prune, mcp, workspaceAuto), `registry/` (search, speckit, switches), `memory/` and `import/`. `index.ts` re-exports the same names as before.
- `packages/core/src` keeps `index.ts` at its root, with `config/` (schema, load, root, profiles, delivery, frontmatter, hash), `registry/` (content, lint, switches, rulegen, scan, constitution, hookfiles, events), `memory/` and `speckit/`. `root.ts` finds the clone from its own folder depth, and `config/root.test.ts` fails if that depth is wrong.
- `packages/cli/src` keeps the build entry points `index.ts` and `bin.ts`, plus `args.ts` and `accBin.ts`, at its root. `accBin.ts` is the only place that resolves `bin/acc.js` from `import.meta.url`, and it must stay at that depth. The rest is in `commands/` (commands, engine, switches, userInstall, dashboard, guard, speckit, rulesScan, targets, workflow), `doctor/`, `hooks/` (hooks, handoff, telemetry), `memory/` and `sessions/` (sessions, sessionsView, sessionsImport, content).
- Tests sit next to the code as `*.test.ts` and run from the repo root with Vitest (`packages/**` and `apps/dashboard/src/**`).
