---
id: acc-web-conventions
title: ACC dashboard conventions
description: Copy, server actions and data readers in apps/web.
activation: glob
globs: ["apps/web/src/**"]
tags: [nextjs, react, tailwind]
enabled: false
priority: 50
owner: me
---
# Dashboard conventions

- UI copy is a pair `{ en, vi }` in `src/lib/dict/*.ts` (`v4.ts` for the shell and switches) read with `useV()`. Add both languages in the same change.
- Server actions (`src/lib/actions.ts`) call `assertLocalHost` first, validate input with zod plus `kebabId` and `assertWorkspaceId`, then delegate to `@acc/cli`. They only accept requests to `127.0.0.1`.
- Pages are thin: a server component calls a reader in `src/lib/data/*.ts` and passes plain data to a client component under `src/components/pages/<area>/`. Resolution of switches and delivery is done in `@acc/core` and `@acc/cli`, never re-implemented in a component.
- Use the `@/` alias for `src/`. Follow the existing tokens and classes (`card`, `th`, `td`, `chip`, `tag`, `seg`) before adding new ones.
