---
title: Documentation overview
order: 0
icon: home
summary: Index of the ACC feature documentation and how to read it.
---

# ACC feature documentation

ACC is a CLI, MCP server and dashboard that run on your machine. It gives every AI coding agent (Cursor, Kiro, Claude Code, Codex) the same rules, memory and context in every repo. This documentation lists each feature that exists in the source code, for the project owner and the frontend team.

The files live in `docs/features/en/` (English) and `docs/features/vi/` (Vietnamese) of the repo. This page (`/docs`) reads those same files, so editing the markdown edits the documentation.

## Contents

| Page | Contents |
| --- | --- |
| [Install and setup](./install.md) | Requirements, `acc init`, `acc sync`, user-level install, the `.acc/` folder, opening the dashboard |
| [First-time setup](./first-setup.md) | The setup order on a machine with chat history: register repos, import old sessions, import memories, install hooks |
| [Workspaces and the repo index](./workspaces.md) | Registering repos, the tabs of the repo page, drift, disabling or deleting a workspace |
| [Sessions](./sessions.md) | Overview, session list, timeline, threads, usage and insights, search, command palette |
| [Hooks and ingest](./hooks.md) | Hooks for each AI tool (Cursor, Kiro, Claude Code, Codex), ingesting and pruning data |
| [Agents and ACP chat](./agents.md) | The Agents page, `acc run`, approving actions through ACP |
| [Session handoff](./handoff.md) | `resume_context`, `save_handoff`, `acc handoff` |
| [Long-term memory](./memory.md) | Extraction, review, injection into new sessions, search, graph, promote |
| [Library](./library.md) | Rules, skills, prompts, agents, tools, MCP, hooks, architecture, versions |
| [Spec Kit](./speckit.md) | Presets, extensions, the spec page, the 7-step flow, agent assignment |
| [Settings](./settings.md) | Every page under `/settings` |
| [CLI reference](./cli.md) | Every `acc` command, flag and environment variable |
| [MCP](./mcp.md) | Every tool, resource and prompt of the MCP server |
| [Packaging and installing on another machine](./packaging.md) | The `@ptthien/acc` package, install, upgrade, release |
| [Privacy and data on disk](./privacy.md) | The `~/.acc` folder, the content switch, secret masking, backup |
| [Troubleshooting](./troubleshooting.md) | `acc doctor`, drift, hooks that do not run, common errors |

## Find by screen

| Open | Read |
| --- | --- |
| [Overview](/) | [Sessions](./sessions.md) |
| [Sessions](/sessions) and [Threads](/threads) | [Sessions](./sessions.md), [Session handoff](./handoff.md) |
| [Insights](/insights) | [Sessions](./sessions.md) |
| [Workspaces](/workspaces) | [Workspaces and the repo index](./workspaces.md) |
| [Memory](/memory) | [Long-term memory](./memory.md) |
| [Library](/library/rules) | [Library](./library.md), [Spec Kit](./speckit.md) |
| [Settings](/settings/health) | [Settings](./settings.md) |
| [Search](/search) | [Sessions](./sessions.md) |
| [Agents](/console) | [Agents and ACP chat](./agents.md) |

## How to read a feature

Each feature is a `##` section with one description paragraph and four lines:

- **Where to open:** the dashboard route and the way in from the menu.
- **CLI / MCP:** the equivalent command or tool.
- **Settings:** the switches, config keys or environment variables that affect it.
- **Limits:** real limits taken from the source code.

The `## Not yet available` section at the end of a page collects things the spec mentions but the code does not do yet. Do not treat them as features.

## Keeping the docs correct

A test (`apps/dashboard/src/features/docs/lib/docs-coverage.test.ts`) reads the source code and fails when a CLI command or an MCP tool exists in the code but `cli.md` or `mcp.md` does not mention it. When you add a command or tool, add it to those two files as well. The test also checks that every link in the docs points to a real file or route.
