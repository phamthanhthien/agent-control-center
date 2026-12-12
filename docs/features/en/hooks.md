---
title: Hooks and ingest
order: 5
icon: zap
summary: How ACC installs hooks into each AI tool, receives events, loads them into the database and cleans up old data.
---

# Hooks and ingest

A hook is a command that an AI tool runs by itself at certain points in a session. ACC installs hooks into each tool's configuration file. Each time it runs, the hook writes one line to the spool folder on the machine, and then the ingest step loads the spool into `~/.acc/acc.db`. The [Sessions](/sessions) and [Threads](/threads) pages read from that database. The `AGENTS.md` adapter has no hooks.

## Install and remove hooks

Description: `acc hooks install` writes hooks into each tool's configuration file for registered repos, copies the hook script (`acc-hook.mjs`) into `~/.acc/bin/` and turns on telemetry. By default it installs for `cursor` and `kiro`. `claude-code`, `codex` and `hermes` are installed only when you choose them with `--target`. ACC only adds its own entries to existing files and remembers the original content, so `acc hooks uninstall` removes exactly what was added: a file created by ACC with nothing else left is deleted, and an existing file is returned to its original content when only ACC changed it.

- **Where to open:** [Sessions](/sessions) shows an **Install hooks** button when no hook is installed yet (with a link to [Hooks](/library/hooks)).
- **CLI / MCP:** `acc hooks install [ws...|--all] [--target t] [--scope workspace|user] [--kiro-agent name] [--dry-run]`, `acc hooks uninstall [ws...|--all] [--target t]`. After upgrading the ACC package, run `acc hooks install` again.
- **Settings:** `--target` accepts `cursor`, `kiro`, `claude-code`, `codex` and `hermes` (user level, see below). For a repo with `delivery: local`, the hook file in the repo is added to `.git/info/exclude`. The install state is stored in `~/.acc/hooks-state.json`.
- **Limits:** If the hook file in the repo is already tracked by git, ACC does not edit it. It installs at user level and prints a note. When ACC's hook exists in both the user file and the repo file of the same tool, the hook runs twice but ACC records it only once. `--dry-run` writes nothing. Removing hooks does not delete sessions already recorded.

## Hook status

Description: `acc hooks status` tells you, for each repo and tool, whether the hook is installed, at which level, how many entries there are out of the expected number, the latest event, the p95 run time, issues and what to do. Kiro IDE and Kiro CLI read two different files, so they are reported separately. On the web, the **Hook health** table on the Sessions page gives the same information, and the repo's **AI tools** tab shows `Reporting`, `Silent` or `Not installed`.

- **Where to open:** [Sessions](/sessions) (the **Hook health** table), [Overview](/) (the **Hooks silent** item in **Needs you**), the **AI tools** tab of each repo ([Workspaces](/workspaces)).
- **CLI / MCP:** `acc hooks status [--json]`. `acc doctor` also checks for a hook script older than the one in the package.
- **Settings:** None.
- **Limits:** A hook shows `Hooks working` only when at least one event has arrived. Installed with no events is reported as `installed, no events yet`.

## Cursor IDE

Description: ACC writes `.cursor/hooks.json` (repo) or `~/.cursor/hooks.json` (user level), in `version: 1` format, with ACC's entries placed after yours. Events ACC registers: `sessionStart`, `sessionEnd`, `postToolUse`, `postToolUseFailure`, `afterMCPExecution`, `afterFileEdit`, `subagentStop`, `preCompact`, `stop`, `beforeSubmitPrompt`, `afterAgentResponse`, `afterAgentThought`, `afterShellExecution`. With these, ACC records the session lifecycle, tool calls, MCP commands, file edits, shell commands, and (when the content switch is on) the prompts, replies and thoughts of the agent. ACC recognizes the `ide` surface from the editor's environment variables.

- **Where to open:** Hook health in [Sessions](/sessions). The session detail page shows the `ide` surface next to the tool name.
- **CLI / MCP:** `acc hooks install --target cursor`, `acc sessions import --from cursor` (imports Cursor IDE chat history).
- **Settings:** Cursor needs a trusted workspace (`workspace-trust`). Handoff: the `beforeSubmitPrompt` hook puts the handoff into the first turn of each conversation when `inject` is on (see [Handoff](./handoff.md)).
- **Limits:** No permission hook is registered other than `beforeSubmitPrompt`. This hook always exits with code 0 and prints `{"continue":true}`, so it cannot block a prompt. There is no token usage or cost event.

## Cursor CLI

Description: `cursor-agent` reads the same `.cursor/hooks.json` file as the IDE, so it has the same set of events. The hook records the tool as `cursor` with the `cli` surface when the process has the `CURSOR_CLI` or `CURSOR_AGENT_CLI` variable and is not running inside an editor. In a new session, `sessionStart` returns `{"additional_context": "..."}` to put the handoff into the context.

- **Where to open:** Hook health in [Sessions](/sessions). The session detail page shows the `cli` surface next to the tool name.
- **CLI / MCP:** `acc hooks install --target cursor`, `acc sessions import --from cursor-cli`.
- **Settings:** Same as Cursor IDE.
- **Limits:** If neither IDE nor CLI is recognized, the surface is `unknown`. The CLI `sessionStart` hook does not reserve the `inject-seen` slot, so the IDE can still inject by itself at `beforeSubmitPrompt`.

## Kiro IDE

Description: ACC writes `.kiro/hooks/acc-telemetry.json` (recording) and `.kiro/hooks/acc-resync.json` (sync again when the session starts). Registered triggers: `SessionStart`, `UserPromptSubmit`, `Stop`, `PostToolUse`, `PostFileCreate`, `PostFileSave`, `PostFileDelete`, `PostTaskExec`, `PreCompact`, `SessionEnd`. This includes the Spec Kit task completion event (`PostTaskExec`). The `UserPromptSubmit` hook prints nothing to stdout, because the stdout of this trigger goes into the agent's context.

- **Where to open:** Hook health in [Sessions](/sessions), label `IDE`.
- **CLI / MCP:** `acc hooks install --target kiro`, `acc sessions import --from kiro-ide`.
- **Settings:** The hook runs only in a workspace that Kiro trusts.
- **Limits:** `PreToolUse` and `PreTaskExec` (they can block actions; the stuck loop breaker uses kiro-cli instead) and `SubagentStop` (the IDE does not recognize this trigger name) are not registered. The session detail page says that Kiro IDE sessions do not send tool events, so there are mostly file events.

## Kiro CLI

Description: kiro-cli 2.x keeps hooks in an agent's configuration file. ACC writes only into the agent you choose, with the default name `acc`, at `~/.kiro/agents/<name>.json`. Four hooks are registered: `agentSpawn`, `userPromptSubmit`, `postToolUse`, `stop`. `agentSpawn` is used to put the handoff and memory into a new session.

- **Where to open:** Hook health in [Sessions](/sessions), label `CLI`.
- **CLI / MCP:** `acc hooks install --target kiro --kiro-agent <name>`, `acc sessions import --from kiro`.
- **Settings:** The agent name is remembered in `~/.acc/machine.yaml` (`kiroCliAgent`). If it is not set, no hook is written for kiro-cli.
- **Limits:** The agent name must be lowercase (letters, digits, `.`, `_`, `-`, at most 61 characters) and must not start with `kirocrew-`. Those agents belong to Kiro Crew and ACC never touches them. Kiro CLI records fewer events than the other tools (no separate file events, no session end).

## Claude Code

Description: ACC writes hooks into `.claude/settings.local.json` (the default, not in git) and `.claude/settings.json` (when the repo has `delivery: commit` or with `--scope user`). Events: `SessionStart`, `SessionEnd`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `UserPromptSubmit`, `Stop`, `StopFailure`, `PreCompact`, `InstructionsLoaded`, `PostModelSwitch`. Many events run asynchronously, so Claude does not wait for the hook. Hooks run in exec form (`command` and `args`), not through a shell.

- **Where to open:** Hook health in [Sessions](/sessions).
- **CLI / MCP:** `acc hooks install --target claude-code`.
- **Settings:** Off by default: you must pass `--target claude-code`.
- **Limits:** There is no command to import Claude Code chat history. The hook does not print the handoff into the session, so the handoff reaches Claude Code only through MCP `resume_context`.

## Codex

Description: ACC writes `.codex/hooks.json` with the same three-level structure as Claude, where `command` is a string. Events: `SessionStart`, `SessionEnd`, `PostToolUse`, `SubagentStart`, `SubagentStop`, `UserPromptSubmit`, `Stop`, `PreCompact`. The `Stop` hook prints `{}`.

- **Where to open:** Hook health in [Sessions](/sessions).
- **CLI / MCP:** `acc hooks install --target codex`.
- **Settings:** Off by default: you must pass `--target codex`.
- **Limits:** Codex needs you to trust the hook once: run `/hooks` in Codex and trust the project (trust is based on a hash, so if the script changes you must trust it again). `PostModelRequest` (tokens) and permission events are not registered. There is no command to import chat history, and the hook does not print the handoff.

## Stuck loop breaker

Description: The one ACC hook that can block a tool call. When an agent runs the same tool call with the same input and gets the same error 3 times in a row in one session, ACC refuses the 4th identical attempt and tells the agent to change approach. `acc hooks install` adds a `PreToolUse` hook for Claude Code (shell, edit, write, web fetch and MCP tools), Codex (`Bash` only) and kiro-cli (`preToolUse`, exit code 2 blocks). It reads the failures that the telemetry hooks record, so it is installed together with them. The hook fails open: any error, a missing or damaged state file, a slow disk or a timeout (250 ms) allows the call. ACC keeps only hashes, the tool name, counts and times in `<ACC_HOME>/guard/loop/`, never the command, the input or the error text, and the block message does not repeat them. The streak resets on a success of the same call, a successful file edit, the next prompt of the user, a different call or error, or after 15 minutes.

- **Where to open:** The hook entries appear in `acc hooks status`. The settings are in `acc guard status`.
- **CLI / MCP:** `acc hooks install --no-loop-guard`, `acc guard status`, `acc guard loop on|off`, `acc guard reset`
- **Settings:** `<ACC_HOME>/guard.json` (`loop.enabled`, `loop.threshold`, `loop.ttlMinutes`, `loop.disabledRoots`). `ACC_LOOP_GUARD=off` and `ACC_LOOP_GUARD_THRESHOLD=<n>` override it for one run. A `guard.json` that cannot be read turns the guard off.
- **Limits:** Kiro IDE and Hermes are not covered: the IDE blocks on any non-zero exit code, so a stale node path would block every call, and Hermes is not verified. Cursor is not registered yet, because it is not known whether its `allow` answer skips Cursor's own approval. Claude Code runs the failure hook in sync mode while the guard is on. Two identical failures within 2 seconds count once (the hook may be registered twice). Claude Code and Codex ask you to trust a changed hook again. Earlier versions of ACC registered no hook that can block.

## Hermes Agent

Description: Opt-in and **untested with a real Hermes**. Hermes runs shell hooks from the `hooks:` block of `<Hermes home>/config.yaml` (`HERMES_HOME`, else `~/.hermes`; `%LOCALAPPDATA%\hermes` on Windows): for each event it starts the command, writes one JSON object to its stdin (`hook_event_name`, `tool_name`, `tool_input`, `session_id`, `cwd`, `profile`, `extra`) and ignores an empty stdout. `acc hooks install --target hermes` adds seven observer hooks in one marked block (`# >>> acc-hermes-hooks` … `# <<< acc-hermes-hooks`): `on_session_start` (session start), `pre_llm_call` (turn start), `post_tool_call` (tool, shell, file and MCP call), `post_llm_call` (turn stop), `subagent_stop`, `post_compaction` and `on_session_finalize` (session end). Each runs `node ~/.acc/bin/acc-hook.mjs hermes <event>` with a 5 second timeout. ACC uses no `pre_tool_call` hook, no `fail_closed` and prints nothing, so a hook can never block a tool or change a turn. Prompts and replies are kept only while the content switch of the workspace is on, as for the other tools. It is never installed by `acc hooks install --all`, by `acc init`, by onboarding or by switching the `hermes` adapter on: only by naming it.

- **Where to open:** The **Hook health** table in [Sessions](/sessions) shows one Hermes row (only while the `hermes` adapter is on), marked "untested with real Hermes".
- **CLI / MCP:** `acc hooks install --target hermes [--hermes-home <dir>] [--dry-run]`, `acc hooks uninstall --target hermes`, `acc hooks status` (a `hermes:` line, shown when Hermes is set up or the hooks are installed). Sessions that ran outside ACC still come in with `acc sessions import --from hermes`.
- **Settings:** The Hermes home is `HERMES_HOME`, else the platform default, or the folder you pass with `--hermes-home` (a profile has its own `config.yaml`). Before it changes `config.yaml`, ACC copies it to `config.yaml.acc-backup-<date>-<time>` next to it and keeps its permissions. The install state is `~/.acc/hermes-hooks.json`. Sources: https://hermes-agent.nousresearch.com/docs/user-guide/features/hooks and the Hermes source (`agent/shell_hooks.py`, `hermes_cli/plugins.py`).
- **Limits:** **Hermes asks you to approve each hook the first time it runs it** (seven hooks, seven approvals). `hermes hooks list` shows which are approved, and `hermes chat` asks; the gateway, cron and `hermes acp` never ask, so approve once in `hermes chat` or start Hermes with `--accept-hooks` or `HERMES_ACCEPT_HOOKS=1`. ACC never writes Hermes' allowlist. Hermes waits for each hook, so every event costs one short Node start (p95 under 50 ms on macOS and Linux, under 80 ms on Windows). ACC writes nothing when `config.yaml` does not exist (run `hermes setup`), does not parse, is not a mapping, has `hooks:` as something other than a plain block, or already has one of the seven events under `hooks:`: it prints `manual` and the exact YAML to paste, and changes no file. A `hooks:` block of yours with other events (for example `pre_tool_call`, `outbound`) is kept as it is. `acc hooks uninstall --target hermes` removes only the marked block; `acc hooks uninstall --all` leaves it and says so. A Hermes session whose id changes after a context compression shows up as a new session in ACC. The field names come from the Hermes docs and source, not from a captured payload.

## Hook script and spool

Description: Every hook runs the same script, `<ACC_HOME>/bin/acc-hook.mjs`, with the arguments `<target> <native>`. The script reads the payload from stdin (up to 1 MiB), normalizes it into an event, masks secrets and appends one line to `<ACC_HOME>/spool/<yyyymmdd>-<target>.ndjson`. Session content (prompts, replies, diffs) goes into a separate `content-spool` and only when the repo's content switch is on. The script does not open SQLite, does not run git and never breaks the tool that calls it.

- **Where to open:** None.
- **CLI / MCP:** `acc hook <target> <native>` runs the same logic through the full CLI so you can test a payload by hand (it reads stdin and prints exactly the stdout the tool expects).
- **Settings:** `acc telemetry on|off` (creates or deletes `<ACC_HOME>/telemetry.on`; when it is off, the hook writes nothing). `telemetry.shell` in `machine.yaml`: `off`, `program`, `program+sub` (default `program+sub`). The [Privacy](/settings/privacy) page has a **Telemetry** switch that writes the same flag file.
- **Limits:** The hook stops itself after 300 ms. Each spool line is at most 3900 characters. If the spool is too large, the oldest file is deleted and ingest reports `spool overflow`. `.env` files, `~/.ssh`, `~/.aws`, tokens and cost are never stored.

## Probe

Description: Probe mode additionally records the names of the keys in the hook payload (never the values) to learn what the tool sends. When probe is turned off, ACC ingests the data and prints the keys it saw for each event.

- **Where to open:** None.
- **CLI / MCP:** `acc hooks probe on|off`, `acc hooks probe` (shows the state).
- **Settings:** None.
- **Limits:** It expires by itself after 24 hours.

## Ingest

Description: Ingest reads the spool, creates or updates sessions, events, edited files, MCP calls and drift in `acc.db`, then loads session content, writes the log of loaded memories and recomputes the handoff. Once a day it also cleans up expired data. Ingest runs when you call `acc sessions ingest`, when a hook starts `acc handoff tick` after a turn or at session start or end, and when the ingest agent runs (see the section below).

- **Where to open:** None.
- **CLI / MCP:** `acc sessions ingest`.
- **Settings:** `telemetry.retention.days` in `machine.yaml` (default 180).
- **Limits:** Only one tick runs at a time. A `tick.run` lock older than 120 seconds is treated as dead.

## Clean up old data

Description: `acc sessions prune` deletes sessions, events, files, MCP calls and agent drift older than the retention period, along with expired content. Ingest calls the retention cleanup by itself once a day. Workspaces deleted more than 30 days ago also leave the trash during ingest.

- **Where to open:** None.
- **CLI / MCP:** `acc sessions prune`, `acc sessions prune --all --yes`, `acc content purge [--workspace <id>] [--before <date>] [--yes]`.
- **Settings:** `telemetry.retention.days` (default 180 days for metadata). Session content is kept for 30 days, fixed in code.
- **Limits:** `--all` deletes all sessions, events, MCP calls and content, and requires `--yes`. Deletion runs in batches of 5000 rows so the database is not locked for long.

## Import chat history

Description: `acc sessions import` reads the chat history that agents keep for themselves and creates sessions marked `imported`, so older sessions (from before the hooks were installed) are also in ACC. It is read-only: SQLite files are copied first. A second run adds nothing. Sources: Cursor IDE, Cursor CLI, Kiro CLI, Kiro IDE.

- **Where to open:** Imported sessions show the **Imported** label in [Sessions](/sessions).
- **CLI / MCP:** `acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|claude|codex|hermes|all] [--since <date|30d>] [--dry-run] [--json] [--extract [--no-llm] [--llm-cap kiro=10,cursor=5]]`.
- **Settings:** `--since` accepts `30m`, `12h`, `7d`, `2w` or an ISO date.
- **Limits:** The sources include Claude Code, Codex and Hermes Agent (`state.db`, read-only, a compression chain is one session). For imported sessions, the 180-day period counts from the time of import.

## Ingest agent on macOS

Description: On macOS, ACC installs a LaunchAgent `com.acc.ingest` (file `~/Library/LaunchAgents/com.acc.ingest.plist`) that runs `acc handoff tick` in the background, so spool data is loaded even when no hook triggers it. It runs every 60 seconds, when the spool or `content-spool` folder changes (at least 20 seconds apart) and at login. The log is at `~/.acc/ingest-agent.log`. `acc sync` and `acc hooks install` install this agent by themselves for the real home folder.

- **Where to open:** None.
- **CLI / MCP:** `acc handoff agent on|off|status`.
- **Settings:** `acc handoff agent off` creates the file `~/.acc/ingest-agent.off` so that ACC does not install it again.
- **Limits:** macOS only. Other systems report `ingest agent is only available on macOS`: ingest still runs through hooks after each turn. ACC does not install the agent when `ACC_HOME` is not `~/.acc`.

## Hooks in the library

Description: The Library **Hooks** page lists the hooks in `registry/hooks/` (currently the `sessionStart` hook that runs `acc sync --quiet`, used to sync again and restore locked files when a session starts), the standard events and each adapter's native events, and the status `Synced` or the number of drifts. The right column lists the hook file each adapter receives and the number of hooks.

- **Where to open:** [Hooks](/library/hooks), the **Library** menu → **Hooks**.
- **CLI / MCP:** `acc sync [repo]` writes the re-sync hook, `acc hooks status`.
- **Settings:** `registry/hooks/*.json`.
- **Limits:** The **Enabled** switches, the **Preview sync** button and **Add server** on the page do not write to the registry yet. Telemetry hooks (spool) do not appear in this table. They are written by `acc hooks install`.

## Not yet available

- A background ingest agent for Windows and Linux: the design wants ingest to run by itself without depending on the dashboard, but the code has only a LaunchAgent for macOS.
