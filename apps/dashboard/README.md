# @acc/dashboard

Vite + React single-page dashboard for ACC. It is the default UI: `acc dashboard` serves its build (`apps/dashboard/dist`,\npackaged as `dashboard/` in `@ptthien/acc`) and proxies `/api` to the local server (`@acc/server`). `apps/web` (Next.js)\nstays in the repository as a legacy reference and is not published.

Migrated so far: **Overview** (`/`), **Sessions** (`/sessions`), **Memory** (`/memory`, `/memory/$id`, `/memory/repos/$id`,
`/memory/sessions/$id`, `/memory/settings`) and **Library** (`/library/rules`, `/library/skills`, `/library/prompts`,
`/library/agents`, `/library/tools`, `/library/mcp`). Every other sidebar item opens a placeholder that
links to the same path in the legacy dashboard (`VITE_ACC_LEGACY_WEB_URL`, default `http://127.0.0.1:3456`).

## Run it

```sh
acc server start            # the local server this app reads from
pnpm --filter @acc/dashboard dev
```

`vite` (and `vite preview`) proxy `/api/*` to the server. The proxy reads the port and token from
`<ACC_HOME>/server.json` on each request, adds the bearer token in Node (it never reaches the browser), and forwards only
GET reads, `POST /api/v1/ingest/once` and `POST /api/v1/library/switches` (the rule and skill switches). Cross-site requests and non-loopback hosts are refused.

## Stack

- Vite, React 19, TypeScript strict, Tailwind CSS v4 with the theme tokens of `apps/web` (light and dark).
- shadcn/ui primitives from `packages/ui`, re-exported in `src/components/ui/` (kebab-case, so `shadcn add` fits).
- Geist and Geist Mono bundled with `@fontsource-variable`: no font or CDN request at runtime.
- TanStack Query v5, TanStack Router (file routes), TanStack Table v9.
- EN/VI copy in `src/configs/locales/*.json`, taken from the `apps/web` dictionaries.
- API types come from the server's route table through `@acc/server-client/browser`; nothing is redeclared here.

## Why TanStack Router

React Router v7 in SPA mode was the alternative. TanStack Router was chosen because:

- search params are validated with a Zod schema per route (`src/features/sessions/lib/sessions-search.ts`) and typed at
  every `<Link search>` and `navigate()`, which the Sessions filters (`?repo=&tool=&range=&page=`) need;
- route loaders call `queryClient.ensureQueryData`, and `defaultPreload: 'intent'` runs them on hover, so a page's data
  is often in the cache before the click;
- file-based routes with automatic code splitting, and no server runtime.

## Layout

```
src/
  app/          shell, providers, router instance, sidebar items
  routes/       thin TanStack route files (validateSearch + loader prefetch -> feature page)
  features/     overview/, sessions/, memory/, library/, placeholder/: components/, hooks/, lib/, pages/
  services/     api/<domain>.ts, queries/<domain>/ (query keys + use*Query), mutations/<domain>/
  components/   ui/ (shadcn primitives, kebab-case), common/ (shared PascalCase components)
  configs/      query-client.ts, i18n.ts, app-config.ts, locales/
  hooks/        usePrefs, useI18n
  lib/          pure helpers
```

File names: PascalCase for components, `use*` camelCase for hooks, kebab-case for everything else
(`packages/config/eslint-file-names.mjs`, `dashboardFileNamesConfig`).
