---
title: Sessions
order: 4
icon: messages
summary: Overview, the list of agent sessions, session details, threads, search and the command palette.
---

# Sessions

A session is one agent chat in a registered repo. The hooks in each tool send events to ACC, ACC writes them to `~/.acc/acc.db` and the pages below read from there. How hooks are installed: see [Hooks and ingest](./hooks.md).

## Overview

Description: The first page of the dashboard. It has a **Needs you** section (hand-edited files, silent hooks, each item with a **Review** or **Check** button), three number cards (**Workspaces in sync**, **Sessions that got rules** in the last 7 days, **Rules**), a workspace table with status and the number of enabled rules, and a **Recent activity** list (syncs, sessions, switch changes). The **Sync all** button syncs every workspace one after another.

- **Where to open:** [Overview](/), the **Overview** menu item.
- **CLI / MCP:** The **Sync all** button corresponds to `acc sync <repo>` run for each workspace. Per-file status: `acc status [repo]`. There is no CLI command for the whole page.
- **Settings:** None.
- **Limits:** The session cards count only the last 7 days. Recent activity shows at most 8 syncs and the 8 latest sessions.

## Session list

Description: A table of sessions. Each row has the AI tool, repo, start time, duration, mode and model, number of turns, number of tool calls, number of edited files, rule source (`MCP`, `In repo`, `None`), number of locked files and status (`Running`, `Idle`, `Ended`, `Error`). Inferred sessions (`Inferred`) and sessions imported from history (`Imported`) have their own labels. Above the table are four number cards for today (number of sessions, share of sessions that got rules, sessions that edited locked files, failed tool calls) and a collapsible **Hook health** table. When no hook is installed or no event has arrived, the page shows instructions instead of the table.

- **Where to open:** [Sessions](/sessions), the **Sessions** menu item.
- **CLI / MCP:** `acc sessions [--ws id] [--target t] [--since 7d] [--status s] [--no-rules] [--locked] [--subagents] [--limit n] [--json]`.
- **Settings:** Filters live in the query string and apply to the whole list in the database.
- **Limits:** 50 sessions per page. Running sessions (`Running`, `Idle`) always come first and appear in every time range.

### Filters

| Filter | Values | Query |
| --- | --- | --- |
| Repo | one workspace | `repo` |
| AI tool | a tool | `tool` |
| Feature | a Spec Kit feature (shown only when a repo with features is selected) | `feature` |
| Status | `running`, `idle`, `ended`, `error` | `status` |
| Time range | `Today` (`range=0`), `Last 7 days`, `Last 30 days` (default), `Last 180 days` | `range` |
| No rules | sessions that did not get rules | `norules=1` |
| Locked file edited | sessions that edited a locked file | `locked=1` |

The **Clear filters** button clears them all. The number cards above are shortcuts to the matching filter. The **Refresh** button reloads, and the **Threads** button opens [Threads](/threads).

## Session details

Description: The page of one session. The first card shows the tool, repo, git branch, Spec Kit feature, start and end time, end reason, model, mode, rules version, duration and machine. The **Compliance** section says whether the session received rules and from which source (`Got rules (MCP)`, `Got rules (MCP, estimate)`, `Rules in repo only`, `No rules`), lists the locked files and managed files that were edited, and has a button to the drift tab. Next come the session's handoff card (see [Handoff](./handoff.md)), the **Memory loaded** section (the memories ACC put into the session: at start through the hook and when the agent asked), seven counters (`Turns`, `Tool calls`, `Failed`, `Files edited`, `MCP calls`, `Subagents`, `Context peak`), the timeline, the file table and the debug event table.

- **Where to open:** Click a row in [Sessions](/sessions), or `/sessions/<id>`. It can also be opened from the repo's Sessions tab, the [Threads](/threads) page and the Command palette.
- **CLI / MCP:** `acc sessions show <id> [--json]`. `<id>` can be a prefix of the id.
- **Settings:** The content parts depend on the content switch, see the section Session content.
- **Limits:** Kiro IDE sessions have no tool events, so they only have file events. `Imported` sessions are read from the agent's chat history and are not written by hooks.

## Timeline (Trace)

Description: The **Timeline** section groups by turn: the prompt, each tool call (input, result, time, status dot `ok`, `failed`, `running`), file changes as diffs, subagents, shell commands by program, then the reply. The **Search in this session** box filters turns by prompt, reply or call. The **Follow** button keeps the view on the latest event and turns itself off when you scroll up. **Auto-scroll** scrolls once when a new event arrives. **Full screen** opens the timeline in a large window, and the `Esc` key closes it.

- **Where to open:** The **Timeline** part of the [session details](/sessions).
- **CLI / MCP:** `acc sessions show <id>` prints a summary, not the timeline.
- **Settings:** None.
- **Limits:** The **Follow** and **Auto-scroll** buttons are off once the session has ended. The content of each step (prompt, result, diff) exists only while ACC still stores the content of that session.

## Files touched

Description: A table of the files the session edited: path relative to the repo, number of edits, number of lines `+ / −`, the `locked` or `managed` flag, and the last edit. A file labeled `from git` is a file inferred from git state and not from a tool event: shell commands (sed, heredoc, python, git commit) do not go through the editor's hooks, so at the end of each turn ACC reads git in the workspace and its worktrees over the session's time window and records those files with an edit count of 0. While the session is running, the table receives extra file rows through the live stream and reloads only once when the turn ends. Kiro paths that start with `~/` are expanded. Locked files and managed files are also listed separately in the Compliance section.

- **Where to open:** The **Files touched** section in the [session details](/sessions).
- **CLI / MCP:** `acc sessions show <id>` prints the file list with the label `LOCKED` or `managed`.
- **Settings:** None.
- **Limits:** Paths are counted from the repo root. The table is view-only and has no actions.

## Session content

Description: Prompts, replies, tool results and diffs are stored by ACC with the session when the repo's content switch is on. Secrets are masked before storing. `.env` files, `~/.ssh`, `~/.aws`, tokens and costs are never stored. When content is absent, the page shows a banner that explains why (the repo has content recording off, the content has expired, or the session has no content) and only metadata remains.

- **Where to open:** In the [session details](/sessions). The per-repo switch is in [Privacy](/settings/privacy).
- **CLI / MCP:** `acc content on|off [--workspace <id>]`, `acc content status [--json]`, `acc content purge [--workspace <id>] [--before <date>] [--yes]`.
- **Settings:** The per-repo content switch. Chats run through ACC (`acc run`, the Agents page) are always stored even when the switch is off (see [Agents and ACP chat](./agents.md)).
- **Limits:** Kept for 30 days (`CONTENT_RETENTION_DAYS`). Turning content off only stops recording from that moment. Data already stored is removed with `acc content purge`. `acc content purge` needs `--yes`.

## Threads

Description: Each pair of repo and branch is a thread. The page has two groups: **Open threads** (running, cut off, turn done) and **Ended threads**. Each row has the repo, the branch (with the spec if there is one), the status, the goal, the next step, the update time with the tool, a button to open the last session and a resume button that gives the prompt to continue in another tool or account.

- **Where to open:** [Threads](/threads), the **Threads** button on the [Sessions](/sessions) page.
- **CLI / MCP:** `acc handoff list`, `acc handoff show|copy [--workspace <id>] [--branch <name>]`. MCP: `resume_context`, `save_handoff` (see [Handoff](./handoff.md)).
- **Settings:** None.
- **Limits:** A thread appears only after the agent's first turn in a registered repo.

## Search

Description: A one-box search page for rules, skills, prompts, agents and workspaces. Results have chips by type (`All`, `Rules`, `Skills`, `Prompts`, `Agents`, `Workspaces`) with counts, the keyword is highlighted, and each row links to the page of that item. The keyword matches part of the id and the description, is case-insensitive, and is written to `?q=`. The `/` key moves the cursor into the search box.

- **Where to open:** [Search](/search). It has no menu item of its own: open it by link or from the palette.
- **CLI / MCP:** MCP tool `search`. To search memories: `acc memory search`, MCP `memory_search`.
- **Settings:** None.
- **Limits:** It searches only the id and description text, not session content. The **Mode**, **Scope** and **Adapter** boxes in the **Refine** row do not filter results yet.

## Command palette

Description: A quick search box opened with `⌘K` or `Ctrl+K` on every page (or by clicking the search box in the top bar). Result groups: pages (Overview, Sessions, Threads, Workspaces, Drift, Rules, Skills, Health, Display, Machines), rules, skills, prompts, agents, workspaces and sessions. Arrow keys move, `Enter` opens, `Esc` closes.

- **Where to open:** Every dashboard page, with the `⌘K` key. The [Search](/search) page has an **Open palette** button.
- **CLI / MCP:** None.
- **Settings:** None.
- **Limits:** The palette lists only the 5 latest sessions. A workspace is shown with its drift count or `synced`.

## Live updates

Description: The Sessions page and the session details update themselves and show a **Live** label. The page opens a Server-Sent Events stream: on the session details, new rows, status and counters are pushed straight into the page, and the page reloads only once when the session ends. On the list, each change triggers a rate-limited refresh. When the tab is hidden, the stream closes.

- **Where to open:** The **Live** label in [Sessions](/sessions) and on the session details page.
- **CLI / MCP:** None.
- **Settings:** None.
- **Limits:** When the stream drops, it reconnects with delays of 1, 2, 4 and 8 seconds. After 4 consecutive failures, the page switches to polling `/api/live` every 2.5 seconds and retries the stream after 60 seconds. The label has four states: `off`, `live`, `reconnecting`, `polling`.

## The acc sessions commands

Description: The CLI commands to view, import, ingest and clean up sessions. `acc sessions` lists, `acc sessions show <id>` prints one session. `acc sessions ingest` ingests the events still in the spool right away. `acc sessions import` reads the chat history that agents keep themselves (read-only, SQLite files are copied first) and creates sessions marked `imported`. A second run adds nothing. `acc sessions prune` deletes old data. The sources are Cursor IDE, Cursor CLI, Kiro IDE, Kiro CLI, Claude Code, Codex and Hermes Agent. For the order to run them on a new machine, see [First-time setup](./first-setup.md).

- **Where to open:** None.
- **CLI / MCP:** `acc sessions [--ws id] [--target t] [--since 7d] [--status s] [--no-rules] [--locked] [--limit n] [--json]`, `acc sessions show <id> [--json]`, `acc sessions ingest`, `acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|claude|codex|hermes|all] [--since <date|30d>] [--dry-run] [--with-thinking] [--json] [--extract [--no-llm] [--llm-cap kiro=10,cursor=5]]`, `acc sessions prune [--all --yes]`, `acc sessions backfill-files [--session <id>] [--since <date|30d>] [--dry-run]`.
- **Settings:** `--since` accepts `30m`, `12h`, `7d`, `2w` or an ISO date.
- **Limits:** `acc sessions prune` deletes agent sessions, events, files, MCP calls and drift older than 180 days, plus expired content. `--all` deletes everything and requires `--yes`. For imported sessions, the 180 days are counted from the time of import.

## Usage and Insights

Description: Where agent time and tokens go, from the sessions ACC recorded. Number cards for sessions, turns, tool calls (with the failure rate), file edits and tokens. Below them: a bar per day, then tables by agent, by repo and by day (sessions, turns, tool calls, failure rate, edits, tokens, peak context), the top tools, the slowest tools (average and slowest `duration_ms` of calls that reported one), the most-edited files and the share of turns per agent in sessions where more than one agent took turns. Every table has a **CSV** button. The **Daily token budget** box sets an optional number; the sidebar then shows today's tokens against it. The sidebar also has a small **Today** widget: turns and tokens per enabled tool. Tokens are shown only when the tool reports them. A tool that sent none shows **not reported**, never `0`. ACC cannot see a provider plan or quota, so there is no plan limit anywhere.

- **Where to open:** [Insights](/insights), the **Insights** menu item, or the **Today** widget in the sidebar.
- **CLI / MCP:** None. The CSV download is `/api/insights/csv?by=agent|repo|day|tool|slow|file` with the same `range` (`today`, `7`, `30`, `90`) or `from` and `to` (`YYYY-MM-DD`) as the page, local requests only. `acc sessions show <id>` prints the tokens of one session.
- **Settings:** The date range is in the query string: `range=today|7|30|90` (default 30 days) or `from` and `to` (at most one year, not after today). Days are local calendar days. The daily token budget is saved in this browser only (`localStorage` key `acc-usage-budget`). Tools that are switched off are left out of the by-agent table; the totals still count their sessions.
- **Limits:** Sessions count on the day of their last activity, empty ghost sessions excluded; a sub-agent run adds its turns, calls, edits and tokens but is not counted as a session. Tokens are counted by the time of the usage row, kept in the table `session_usage` (one row per turn, or one row per session when only a total is known). The table and a one-time backfill of older imports are created when the database opens, so no command is needed. Only tools that write tokens to their chat history report them today: Claude Code (per API message) and Codex (session total), read by `acc sessions import`. Kiro, Cursor and Hermes send none, and ACP sessions run by ACC report the context window, not token counts. The per-agent share needs turns that name their agent: until they do, every session counts as one agent and the card says so. Pruning a session deletes its usage rows.

## Session watchdog

ACC checks running and idle sessions for stalled turns, old approvals, waits on stuck children, repeated failures, guard blocks, edit churn, bursts of tool calls, locked or out-of-scope edits, context pressure and team budget caps. Alerts close automatically when the condition clears. Evidence includes event IDs, counts and hashes. Start with `acc sessions alerts --open` to list current alerts. Add `--workspace <id>` to filter by workspace or `--json` to see the evidence.

The ACC server evaluates alerts after ingestion and on its reconciliation timer. Without a server, run `acc sessions watch --interval 30s`. Default thresholds apply without a file. Set thresholds in `<ACC_HOME>/watchdog.json`, for example `{"stuckMinutes":15}`, or set `enabled` to `false` to turn off evaluation. `acc doctor` reports invalid settings. A team's `watchdog` block can override workspace thresholds and set `maxCost` or `maxTokens`.

- **Where to open:** Session alerts are available in the CLI.
- **CLI / MCP:** `acc sessions alerts [--open] [--workspace <id>] [--json]`, `acc sessions watch [--interval 30s]`.
- **Settings:** Configure `watchdog.json` or the active team file.
- **Limits:** Each pass checks up to 500 recent events per running or idle session.

## Not yet available

- The **Refine** filters (Mode, Scope, Adapter) on the Search page: the boxes exist but do not filter yet.
- Team roles on the Sessions page: child sessions started with `role` record `team_role` and `team_position` in `acc.db`, but the Sessions page does not show them yet. Delegation rules and `list_team_roles` are live (see [Agents](./agents.md) and [MCP](./mcp.md)).
- Dashboard alert badges and actions to nudge or stop a flagged session.
