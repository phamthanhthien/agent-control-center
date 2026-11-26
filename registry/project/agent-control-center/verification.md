---
id: acc-verification
title: ACC verification commands
description: The commands that must pass before a change to Agent Control Center is done, and their order.
activation: manual
tags: [tooling]
enabled: false
priority: 50
owner: me
---
# Verification

Run from the repo root (or the worktree).

1. In a fresh worktree run `pnpm install` and `pnpm build` before `pnpm typecheck`; typecheck failed before the first build in earlier work.
2. `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check`, `pnpm check:cycles`.
3. `pnpm exec acc lint` validates `registry/` (rules, project rules, skills, stored switches).
4. Tests that call `syncRepo` write files; give them a temporary `ACC_HOME` and a temporary repo. Never point a test or a manual check at `~/.acc` or a real repo.
- Commits use Conventional Commits with a Sentence-case subject, for example `feat: Add workspace sync`. Husky runs lint-staged before each commit and commitlint on the message.
