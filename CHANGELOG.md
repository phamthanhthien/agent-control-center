# Changelog

## 0.3.0

### Added

- **Config history and restore.** ACC backs up config files before writing. Review and restore earlier versions in the dashboard's Config History view or run `acc config restore`. Use `acc doctor` to find temporary files left by interrupted writes and `acc doctor --fix` to remove them.
- **Team mode.** Define positions such as `explore` and `verifier` in the team layer and start child sessions by role. The dashboard shows team roles, session alerts and a live workflow graph. The watchdog flags stuck, looping or drifting sessions. You can nudge or stop flagged hosted sessions.
- **Home repositories.** Use `acc home` to clone or pull a home repo. ACC reads it as a registry layer, matches repositories to workspace manifests and lets you share memories through the repo. Browse homes and their workspaces in the dashboard.
- **Corrections and rules audit.** The `/correct` prompt uses `record_correction` to capture feedback. Review it with `acc rules corrections`. Run `acc rules audit` to check statements against repository facts and track enforced rules. Each statement receives a verdict of `enforced`, `enforceable`, `partly`, `prose` or `conflict`. In the dashboard's Audit tab, dismiss a finding, hand it to an agent, switch a rule to on-demand loading or preview shortening an enforced project rule.
- **Tool gateway.** Discover content with `find_skill`, `find_rule`, `find_agent` and `get_agent`. Use `find_mcp` and `call_tool` with per-tool approval policies and an audit log. Choose gateway mode and pin delivery per workspace. The local server shares warm downstream MCP servers across agents. A cached catalog speeds up discovery, and a 300-skill benchmark checks latency and misses.
- **MCP secrets.** Store server secrets outside config files using macOS Keychain, Windows DPAPI, Linux Secret Service or an encrypted file.
- **Dashboard and CLI.** The Agents page now includes Console panels and worktree actions, backed by server routes for changes, runs, children and side chat. Library adds Quick Install, `shadcn`, `pstack` and curated agency agents. Settings supports budget and handoff edits. Interactive `acc init` offers a checkbox menu with detected AI tools selected.

### Changed

- Config writes use `writeFileSafe` for atomic replacement while preserving permissions and symlinks.
- The local server handles dashboard writes, CLI and MCP database operations, memory maintenance and telemetry. It adds a file index, read cache and live event stream. Clients reconnect after a server restart.
- All MCP tools now include annotations. Gateway calls reuse the approval database connection for catalog reads. The benchmark allows 100 ms p95 for `call_tool` on Windows and retains 50 ms on macOS and Linux.
- The README focuses on getting started. Contributor instructions moved to `CONTRIBUTING.md`. Updated dependencies include Motion 15 and Zod 4.

### Fixed

- ACC preserves personal fields in the MCP entries it manages. By default, `acc init` configures only installed AI tools. Explicit targets still work.
- Hardened the dashboard and local server against cross-site request forgery.
- Fixed Docs overflow and sidebar selection. Global installs now include English and Vietnamese `docs/features` pages in `@ptthien/acc`.
- Fixed Git exclude handling in linked worktrees and kept prepack output from breaking JSON parsing during install checks.

### Removed

- Removed the legacy `apps/web` app and Next.js dependencies. The Vite and React 19 dashboard is now the sole UI.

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
