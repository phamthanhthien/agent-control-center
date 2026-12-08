# Changelog

## Unreleased

## 0.1.1

- npm `keywords` for `@ptthien/acc`: the agent adapters it ships (Cursor, Kiro, Claude Code, Codex, Hermes, `AGENTS.md`), MCP, ACP, Spec Kit, hooks and worktrees. The package description names Hermes.

## 0.1.0

- Tool hub: one `.acc/` folder per repo with symlinks for Cursor, Kiro, Claude Code and Codex, a tool registry (CodeGraph, Archify, Spec Kit, Figma MCP) with per-workspace switches, `acc tools`, and `acc_search_tool` / `acc_call_tool`. Sync now removes the generated files of a disabled target. The Spec Kit preset has its `preset.yml`.
- Scaffold the monorepo (pnpm, Turborepo, package stubs, Next.js app shell, CI). No feature implementation.
