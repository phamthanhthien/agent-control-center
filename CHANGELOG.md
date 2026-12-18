# Changelog

## Unreleased

## [0.2.1] - 2026-12-18

What 0.2.1 ships:

- **Server write routes, file index, read cache and live stream (`@acc/server`).** The dashboard, the CLI and the MCP server now do their database work and writes through the local server: Memory and Workspaces actions, budget and handoff settings, and the dialog reads the dashboard still lacked. Reads are cached, a file index and a live stream keep the pages current, and the server client follows a restarted server on the next read. Memory bulk, item and maintenance operations were added to `@acc/db`.
- **Console and Quick install ported to `apps/dashboard`.** The Agents page has the Console panels (changes, runs, children, side chat) and the worktree actions, backed by new Console server routes. Library Quick install works from the server and the dashboard.
- **`apps/web` and Next.js removed.** The dashboard is only the Vite SPA in `apps/dashboard`, served by `@acc/server`. The Next.js and `server-only` dependencies are gone.
- **`acc init` shows a checkbox menu of AI tools in a terminal.** Cursor IDE, Cursor CLI, Kiro IDE, Kiro CLI, Claude Code, Codex and Hermes; installed ones are ticked and marked `(detected)`. Arrows, space, `a` and Enter work as expected, and Esc or Ctrl+C cancels with nothing written. `--target`, `--yes`, `--json`, `CI`, a non-terminal stdin or stdout, and the new `--no-menu` flag skip it and keep the detection behavior. No new dependency.
- **`acc init` no longer sets up AI tools that are not installed.** It looks for Cursor, Kiro, Claude Code, Codex and Hermes (an executable on `PATH`, or the usual app folder on macOS, Linux and Windows), configures only those, prints `skip cursor (not installed)` for the others, and records the choice as `targets` in `machine.yaml`. Later syncs, `acc hooks install` and the user-level install follow that list, so a Kiro-only machine gets no Cursor files. `--target a,b` still sets up a tool before you install it, and `acc target enable <id>` adds it back. The dashboard onboarding Init uses the same detection.
- **Docs pages in the npm package.** `@ptthien/acc` now ships `docs/features` (vi and en), and the server finds it next to the installed bundle, so `/docs` in a global install no longer says "No docs found". `check:pack` and `check:install` fail when the docs are missing.
- **Docs page layout.** The article column and the heading search now fit their container, inline code wraps and code blocks scroll inside themselves. The docs sidebar no longer lights "MCP" on the "Hooks and ingest" page, and hover is lighter than the active item.
- **CSRF hardening.** The local server and both dashboard proxies check `Origin`, `Referer` and `Sec-Fetch-Site` on browser requests and reject foreign, null and same-site callers. Browser writes need a JSON content type or `X-ACC-Request: 1`, so form and beacon posts are blocked. No CORS headers are sent on preflight.
- **Worktree fix.** `acc sync` and `acc hooks install` resolve `.git/info/exclude` through the common git directory in linked worktrees, so local delivery works there on macOS, Linux and Windows.
- **Library additions.** Opt-in `shadcn` (skills and MCP tool), `pstack` and five curated `agency-agents` profiles. They are off by default, so the default pack does not grow.
- **MCP tool annotations.** Every MCP tool now declares `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint` annotations, so agents can tell read-only tools from tools that change things.
- **npm README split.** The npm package README is a short user start page. Build, pack, registry and branch notes moved to CONTRIBUTING.md.
- **Dependencies.** Updated dependencies, including `motion` 15 and `zod` 4, and `@hono/node-server` raised to `^2.1.3` (serveStatic advisory). Dependabot now targets `develop` and ignores TypeScript majors. The `routeTree.gen.ts` file stays stable across builds, and the prepack progress no longer pollutes `npm pack --json`.
- **Design docs.** Specs for the tool gateway, home repo, rules audit, team mode and safe config writes under `docs/design/`.

## 0.2.0

What 0.2.0 ships:

- **Local HTTP server (`@acc/server`).** Fast local API, SSE live updates, ACP approvals stream, and static dashboard serving bundled directly into `@ptthien/acc` (cold start under 1 second, ~50% smaller npm tarball).
- **Vite + React 19 SPA dashboard (`apps/dashboard`).** Full 1:1 UI parity with the legacy web dashboard on `http://127.0.0.1:3456` (100% offline with local Geist fonts, TanStack Router, TanStack Query v5, standardized TanStack Table v9 `DataTable`, smooth route/section/KPI/tab animations with `prefers-reduced-motion`, and animated `MorphIcon` / `MorphStateIcon` controls).
- **ACP Global chat & role presets.** Global chat mode, improved New Session model picker and summaries, role/model presets, and stuck-loop breaker guardrails.
- **Sessions & UI polish.** Consolidated navigation, improved session timeline/filters, and auto-starting local ACC server in `pnpm dev` and Vite dev proxy.
- **Windows & cross-platform fixes.** Resolved Windows tool installer shims (`npm.cmd`, `.bin`, `findUv`), Codex hooks on Windows, MCP child process handling, and install/test reliability across macOS, Linux, and Windows.
- **Settings → Privacy restored.** Session-content capture (per workspace) and telemetry (this machine) toggles are back in the dashboard.
- **Removed the States page** from the dashboard.
- **Remaining pages ported to the dashboard.** Library: Packages (`/library/installed`, with update check, update diff and remove), Trash, Versions, Archify and Spec Kit Defaults, plus the per-spec flow with its agent chat (`/library/speckit/specs/$workspace/$feature`). Settings: System, About, Machines and the Onboarding wizard. New server routes back the Packages, Trash, Versions, Archify, Spec Kit flow, System, Machines and Onboarding pages.
- **404 page.** URLs that match no page now show a 404 page with a link to Overview. The "Coming soon" page and the "Open in legacy web" button are gone. `/insights/budget` redirects to `/settings/budget`.
- **Fixed the nav losing the active item on hover** in the sidebar and the Settings and Library sub-navs.

## 0.1.1

What 0.1.x ships:

- **CLI.** `acc init`, `acc sync`, `acc doctor`, `acc target`, `acc tools`, `acc content`, `acc telemetry`, `acc sessions import`, `acc handoff`, `acc memory`, `acc dashboard`, and related commands. One registry of rules, skills, prompts and MCP config; drift detection; per-repo `.acc/` with links or copies.
- **Adapters.** Cursor, Kiro, Claude Code, Codex, Hermes and `AGENTS.md`: rules, skills, MCP entries and hooks in each tool’s format. User-level MCP via `acc init` / `acc sync --user`.
- **Dashboard.** Local Next.js app on `127.0.0.1`: workspaces, sessions, memory, agents, Spec Kit, docs and settings.
- **Memory.** Short per-repo memories with lexical and optional semantic search; confirm before inject by default.
- **MCP / ACP.** Stdio MCP server for agents; optional ACP host for `acc run` and the Agents page (worktrees, side chats, nested sessions).
- **Spec Kit.** Preset, install and per-spec flow in the CLI and dashboard.
- **Hooks.** Cross-platform hot path for session start/end, tools and optional content capture; redaction before store; handoff into the next session.

## 0.1.0

- First published line of `@ptthien/acc`: monorepo, registry sync into Cursor/Kiro/Claude Code/Codex, tool hub (`.acc/`, CodeGraph, Archify, Spec Kit, Figma MCP) and packaging.
