---
title: Agents and ACP chat
order: 5
icon: bot
summary: Run Kiro, Cursor, Claude Code or Codex from the dashboard or `acc run` through the Agent Client Protocol, watch each step and approve risky actions.
---

# Agents and ACP chat

ACC can open an agent in a repo, take your prompt, show you each step and ask you before the agent does anything risky. This runs through the Agent Client Protocol (ACP). It is experimental and off by default. Every ACP session is recorded in [Sessions](/sessions) like a normal session.

## Library Agents and the Agents page

Description: Two different things share the name "Agents". The **Library › Agents** page lists the subagent profiles in `registry/agents/` and shows which adapter file ACC renders each profile to (Kiro: `.kiro/agents/<name>.json`, Claude Code: `.claude/agents/<name>.md`, AGENTS.md: one line per role, Cursor and Codex have no file of their own). The **Agents** page (`/console`) is where you run a real agent and chat. It exists only when `experimental.acp` is on.

- **Where to open:** Profiles: [Agents](/library/agents), menu **Library** → **Agents**. Chat: [Agents](/console), the **Agents** item in the sidebar (shown only when `experimental.acp` is on).
- **CLI / MCP:** `acc agent new <id>` creates a new profile in `registry/agents/`. Run an agent: `acc run` (see its own section).
- **Settings:** Adapters are enabled for the whole machine in [AI tools](/settings/ai-tools). The **New agent** button in Library shows `Coming later`.
- **Limits:** When `experimental.acp` is off, `/console` shows only a layout mockup named **Agent console**, with the note `Later phase`. It runs nothing and records no session.

## The experimental.acp switch

Description: The switch that turns on everything that runs agents: the Agents page, the **Agents** sidebar item with its approval badge, the chat actions and the `acc run` command. The state is stored in `<ACC_HOME>/machine.yaml` (key `experimental.acp`). While it is off, every place returns a message that explains how to turn it on.

- **Where to open:** The **Run agents from the dashboard** switch in [Display](/settings/display) (menu **Settings** → **Display**).
- **CLI / MCP:** `acc experimental acp on|off|status`.
- **Settings:** The `experimental.acp` key in `machine.yaml`. Off by default (a missing key also means off).
- **Limits:** Run `acc init` first: without `machine.yaml` you cannot turn it on (`Run acc init first.`). Every chat and approval action on the web accepts requests from `127.0.0.1` only.

## Start an agent session

Description: In the left column of the Agents page, **New session** lets you pick a **Workspace**, an **Agent** and a **First prompt** (optional, `⌘ Enter` to send). Click **Start session**: ACC opens the agent in the workspace folder, attaches ACC's `agent-control-center` MCP server to the session and runs the first prompt in the background (if any). An agent that cannot start (missing command, missing npm) is disabled in the picker, with the reason. An agent that has not been tested shows the label `untested`.

- **Where to open:** [Agents](/console) → **New session**.
- **CLI / MCP:** `acc run <kiro|cursor|claude|codex> "<prompt>" [--workspace <path>]`.
- **Settings:** The `ACC_ACP_<ID>` variable (for example `ACC_ACP_KIRO`) replaces the agent start command with a command line split on spaces.
- **Limits:** A prompt is at most 20 000 characters. The workspace must be a registered repo. The left column lists only the 30 most recent ACP sessions.

## Chat and session controls

Description: Pick a session in the left column to chat. The main area shows the session timeline (the same timeline as the session detail page, updated live), the approval cards and the message box. **Cancel turn** cancels the running turn and **Stop** stops the session. A session that ended because the dashboard stopped has a **Resume** button: ACC starts the agent again and loads the conversation back, and the old session continues on the same timeline. States: `Starting`, `Ready`, `Working`, `Waiting for approval`, `Ended`, `Error`.

- **Where to open:** [Agents](/console), pick a session (`?session=<id>`).
- **CLI / MCP:** None for further chat. `acc run` runs one prompt and then stops.
- **Settings:** None.
- **Limits:** You can send messages, cancel turns and stop only sessions run by this dashboard. A session run by `acc run` in another process can be approved but not chatted with or stopped. A message is at most 20 000 characters. Session state arrives over the SSE stream `/api/acp/stream?session=<id>` (one shared stream for the whole tab), with no periodic polling. Only when the stream drops does the page poll `/api/acp` every 30 seconds until the stream opens again. Sessions stop when the dashboard is shut down.

## Approve actions (approvals)

Description: The agent asks for permission before it does anything risky. ACC answers at once for reading, searching and thinking inside the session folder. Everything else becomes a card waiting for you: editing, deleting or moving files, running commands, network access, unknown action types, and any action outside the session folder. A card has three buttons: **Allow once**, **Always allow in this session** and **Reject**. "Always allow" is remembered only for that session, per action type (for commands, per program, so allowing `git` does not unlock `rm`). It is not written to disk and is not passed to the agent as a permanent permission. A card that has been answered is shown collapsed with who decided.

- **Where to open:** The [Agents](/console) page. A badge with the number of pending cards sits next to the **Agents** sidebar item and shows on every page.
- **CLI / MCP:** In `acc run` in a terminal: it asks `[y]es once / [a]lways in this session / [N]o`. Enter or Ctrl-D rejects.
- **Settings:** The browser asks for notification permission once (when you click start or send). When a new card arrives while the tab is hidden, the browser shows an **Approval needed** notification.
- **Limits:** "Always allow" is refused for actions outside the session folder: those always ask. The badge receives new cards over the SSE stream `/api/acp/stream` (one `EventSource` per tab, the server sends when data changes, checking every 500 ms on local SQLite), so there are no requests when idle. The stream stays open while the tab is hidden so notifications still appear. When the stream drops, the badge polls `/api/acp` every 30 seconds. The pending card list returns at most 50 cards. Card titles and descriptions have secrets masked when written.

## The acc run command

Description: `acc run` runs one prompt through the same engine as the dashboard, in the current process. The folder is `--workspace <path>` or the current folder, and must be inside a git repo (ACC registers it if it is not registered yet). The command prints each step, the agent's answer and the path to the session (`/console?session=<id>`). Finishing with `end_turn` exits with code 0, anything else 1, a missing argument or `experimental.acp` off exits with 2. When an approval card appears: in a terminal it asks right away. With no terminal but a running dashboard, it prints a link to approve on the web. With neither, it rejects.

- **Where to open:** None (the session shows in [Agents](/console) and [Sessions](/sessions)).
- **CLI / MCP:** `acc run <kiro|cursor|claude|codex> "<prompt>" [--workspace <path>]`.
- **Settings:** `ACC_WEB_URL` changes the dashboard address used for detection and for building links (default `http://127.0.0.1:3456`). `experimental.acp` must be on.
- **Limits:** One prompt per run, then the session stops. Ctrl-C stops the session and exits with code 130.

## Supported agents

Description: Four agents, each started through an ACP command. Kiro: `kiro-cli-chat acp`, or `kiro-cli acp` if that is missing. Cursor: `cursor-agent acp`. Claude Code and Codex run through npm adapters pinned to a version (`@agentclientprotocol/claude-agent-acp@0.114.0`, `@agentclientprotocol/codex-acp@2.12.1`) with `npm exec`, so they need `npm` on the PATH. The first command found on the PATH is used.

- **Where to open:** The **Agent** field of **New session** in [Agents](/console).
- **CLI / MCP:** `acc run <kiro|cursor|claude|codex> ...`.
- **Settings:** `ACC_ACP_KIRO`, `ACC_ACP_CURSOR`, `ACC_ACP_CLAUDE`, `ACC_ACP_CODEX` replace the default command.
- **Limits:** Claude Code and Codex carry the `untested` label: ACC has not run them for real on this machine, so they may fail to start or need a login. The npm adapters are not part of the ACC package because they pull in a large binary: the first run downloads them with `npm exec`.

## Agent file scope

Description: The `@acc/acp` package (the ACP host) lets the agent read and write files through ACC, and blocks every path outside the session folder. ACC declares to the agent that no terminal is provided through ACP (`terminal: false`).

- **Where to open:** None.
- **CLI / MCP:** None.
- **Settings:** None.
- **Limits:** A path outside the session folder is rejected with a parameter error. When approving, a file read whose path ACC cannot see is treated as outside the folder and must ask.

## Chat next to a spec

Description: The flow page of a Spec Kit spec has a chat panel that shares its actions with the Agents page (start, send a message, cancel a turn, approve, stop). The first prompt is the spec context plus the sentence you type, and the context is shown before sending so you can see what the agent is told. The default question is `Tell me where this spec stands and what the next step is.`. The default agent is the one assigned to the flow, if it can start.

- **Where to open:** The spec page of a feature, with a path like `/library/speckit/specs/<workspace>/<feature>`. The **Spec Kit** tab of a repo has a **Flow** link to it (see [Workspaces and the repo index](./workspaces.md)).
- **CLI / MCP:** None.
- **Settings:** `experimental.acp` must be on. Otherwise the panel shows how to turn it on (**Settings › Display** or `acc experimental acp on`).
- **Limits:** You can chat only in sessions run by this dashboard.

## Not yet available

- Running an agent from the **Agent console** mockup (choosing agent, mode, attached rules and skills, saved prompts, the **Run** button, `Later phase` in the UI): it is only a layout and has no spec. The real run is on the Agents page when `experimental.acp` is on.
- Creating an agent profile from the UI (the **New agent** button, `Coming later`).
