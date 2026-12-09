# Changelog

## Unreleased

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
