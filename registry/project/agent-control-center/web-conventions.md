---
id: acc-web-conventions
title: ACC dashboard conventions
description: Folder layout, import rules, copy, server actions and data readers in apps/web.
activation: glob
globs: ["apps/web/src/**"]
tags: [nextjs, react, tailwind]
enabled: false
priority: 50
owner: me
---
# Dashboard conventions

## Layout of `apps/web/src`

- `app/` holds routes only. A page is a server component: `Suspense`, one reader call, one view. It may import any feature.
- `features/<name>/` owns one URL area: `console`, `library`, `memory`, `overview` (`/`), `search`, `sessions` (also `/threads`), `settings`, `states`, `workspaces`. Inside a feature:
  - `components/` React views (kebab-case files, `'use client'` where needed).
  - `server/` code that imports `@acc/*` or `node:*`, and the feature's `'use server'` file `actions.ts`.
  - `lib/` pure, client-safe functions and types, with their tests beside them.
  - `dict.ts` the feature's `{ en, vi }` copy. Leave out a folder the feature does not need.
- `components/common/` generic widgets and building blocks that more than one feature renders. `components/layout/` the shell, navigation, command palette and `page-transition.tsx`.
- `lib/` shared code: `i18n/` (locale, `use-i18n.tsx`, `shell-dict.ts`, `v4.ts` and the dictionaries several features read), `server/` (readers and actions that three or more areas use, plus `live/`), `prefs.ts`, `markdown.ts`, `stages.ts`, `drift.ts`.
- No barrel files (`index.ts`). Import the file. Tests sit beside the file as `*.test.ts`.
- shadcn and Animate UI primitives live in `packages/ui/src/components`, never in `apps/web`. Add a new feature to `FEATURES` in `apps/web/eslint.config.mjs`.

## Import rules (ESLint errors, `apps/web/eslint.config.mjs`)

- Use `@/...` for anything outside the current folder and `./` only for the same folder. No `../`.
- A feature never imports another feature, with any specifier, and never imports `@/app/*`. Code that two features need moves to `components/common`, `components/layout` or `lib`. When a feature must show another feature's view, the page in `app/` builds it and passes it in as a prop (see `app/workspaces/[id]/page.tsx` and its memory tab).
- `components/` and `lib/` never import `@/features/*` or `@/app/*`.
- A `'use client'` file only does `import type` from a `server/` file. The exception is a server action file named `actions.ts`.
- `apps/web/src/structure-rules.test.ts` lints one bad and one good import per rule. `next build` also stops a client import of a module that pulls `node:*` or `@acc/db`, but not a server-only module that happens to be client-safe.

## File names

- `.ts` and `.tsx` files in `apps/web` and `packages/*` have kebab-case names (`use-foo.ts`, `foo-view.tsx`, `foo.test.ts`). Identifiers keep their usual case: components and types PascalCase, functions and hooks camelCase. ESLint enforces it (`acc-files/kebab-case`, `packages/config/eslint-file-names.mjs`), plus `react/jsx-pascal-case` in `apps/web`.
- Next.js names pass as they are: `page`, `layout`, `route`, `[id]`, `(group)`, `@slot`, `_private`. Folder names are not checked.
- Old camelCase files in `packages/*` stay as they are and are listed in `LEGACY_FILE_NAMES` in that file, with the reason. Do not add to the list: name a new file in kebab-case. Do not rename a file only to remove it from the list.

## Copy, actions and readers

- UI copy is a pair `{ en, vi }` in the feature's `dict.ts`, or in `src/lib/i18n/*.ts` when several features read it (`v4.ts` for the shell and switches). Read it with `useV()`. Add both languages in the same change.
- Server actions (`src/lib/server/actions.ts`, `src/features/memory/server/actions.ts`) call `assertLocalHost` first, validate input with zod plus `kebabId` and `assertWorkspaceId`, then delegate to `@acc/cli`. They only accept requests to `127.0.0.1`.
- Pages are thin: a server component calls a reader in `server/` (the feature's, or `src/lib/server/` when three or more areas read it) and passes plain data to a client component under `src/features/<name>/components/`. Resolution of switches and delivery is done in `@acc/core` and `@acc/cli`, never re-implemented in a component.
- Follow the existing tokens and classes (`card`, `th`, `td`, `chip`, `tag`, `seg`) before adding new ones.
