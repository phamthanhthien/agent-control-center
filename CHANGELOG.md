# Changelog

## Unreleased

### Added

- **`acc init` shows a checkbox menu of AI tools in a terminal.** Cursor IDE, Cursor CLI, Kiro IDE, Kiro CLI, Claude Code, Codex and Hermes; installed ones are ticked and marked `(detected)`. Arrows, space, `a` and Enter work as expected, and Esc or Ctrl+C cancels with nothing written. `--target`, `--yes`, `--json`, `CI`, a non-terminal stdin or stdout, and the new `--no-menu` flag skip it and keep the detection behavior. No new dependency.
- **`acc doctor` lists stray temp files** an interrupted config write left next to a config file, and `acc doctor --fix` removes them.
- **Record corrections with `/correct`.** The MCP prompt `correct` makes an agent restate what it got wrong and call the new tool `record_correction`, which stores the two sentences in `rule_corrections` with the rule they fall under (the best match of at least 0.5 by keyword share). Memory extraction also reads prompts that start with `/correct`, `correction:`, `sửa lại:` or `sai rồi` (outside code fences). `acc rules corrections [--workspace] [--rule] [--since 30d] [--json]` lists them. First part of the rules audit (`docs/design/rules-audit.md`).
- **`acc rules audit` checks each rule statement against the repo.** It splits the rules a workspace receives into statements and gives each a verdict (`enforced`, `enforceable`, `partly`, `prose` or `conflict`) from the repo facts of `acc rules scan` (`.gitattributes`, ESLint rules, tsconfig `strict`, package manager, commitlint, scripts). Where a check can hold the statement it prints the file, the snippet and a command to verify it; ACC never edits those files. Findings are ranked by conflicts, corrections in the last 30 days, verdict and token cost, stored in `rule_audit_findings`, and `acc rules audit dismiss <statement-id>` hides one. `acc doctor` warns about a rule corrected 3 times in 30 days that no audit has looked at. Second part of the rules audit.
- **The dashboard shows the rules audit.** Library > Rules has an **Audit** tab (`/library/rules?tab=audit`) and every rule page an **Audit** section: a workspace picker, **Run audit**, a count per verdict, one row per statement with the file, snippet and verify command of the suggested check, and the corrections behind it with links to their sessions. A finding can be dismissed, handed to an agent (a new worktree session with a prompt built from the finding), loaded on demand (the budget action), or, for an enforced statement of a project rule, cut out of the rule file after a diff preview. New server routes: `GET /api/v1/library/rules/audit` and `/corrections`, `POST /api/v1/library/rules/audit/run`, `dismiss`, `on-demand` and `shorten`. Third part of the rules audit.

### Changed

- **One safe write for config files.** `writeFileSafe` (in `@acc/core`, with a copy in the hook script) replaces six hand-made
  "temp file, rename" copies. It syncs the file to disk, keeps the mode of the file it replaces (a `0600` `~/.claude.json`
  stays `0600`), writes through a symlink so a dotfiles link stays a link, and removes its temp file when a write fails.
- Split the npm package README into a short user start page; moved build, pack, registry and branch notes to
  CONTRIBUTING.md.

### Fixed

- **`acc init` no longer sets up AI tools that are not installed.** It looks for Cursor, Kiro, Claude Code, Codex and Hermes (an executable on `PATH`, or the usual app folder on macOS, Linux and Windows), configures only those, prints `skip cursor (not installed)` for the others, and records the choice as `targets` in `machine.yaml`. Later syncs, `acc hooks install` and the user-level install follow that list, so a Kiro-only machine gets no Cursor files. `--target a,b` still sets up a tool before you install it, and `acc target enable <id>` adds it back. The dashboard onboarding Init uses the same detection.
- **Docs page layout.** The article column and the heading search now fit their container, inline code wraps and code blocks scroll inside themselves. The docs sidebar no longer lights "MCP" on the "Hooks and ingest" page, and hover is lighter than the active item.
- **Docs pages in the npm package.** `@ptthien/acc` now ships `docs/features` (vi and en), and the server finds it next to the installed bundle, so `/docs` in a global install no longer says "No docs found". `check:pack` and `check:install` fail when the docs are missing.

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
