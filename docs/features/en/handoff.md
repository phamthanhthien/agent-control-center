---
title: Session handoff
order: 7
icon: history
summary: ACC keeps a short summary for each repo and branch so a new session, in another account or tool, can continue unfinished work.
---

# Session handoff

When you switch accounts or tools midway, the new agent does not know what you were doing. ACC already records every session on the machine, so it keeps a handoff for each thread of work and gives it to the new session. The handoff stays on this machine, and secrets are masked before it is written. Design details: `docs/spec-handoff.md` in the ACC repo.

## Threads and handoffs

Description: A thread is a pair of repo and git branch. All sessions in the same repo and branch belong to the same thread. For the branches `main`, `master` and `develop`, ACC adds the Spec Kit feature the latest session is working on to separate threads (repo, branch and spec). Each thread has one handoff with the status `Running`, `Turn done`, `Cut off mid-turn` or `Ended`. A session counts as cut off when it ends with a turn error, or when it started a turn and then stayed silent for more than 10 minutes.

- **Where to open:** The **Handoff** card at the top of the repo page ([Workspaces](/workspaces)) and on the session detail page. The thread list is at [Threads](/threads).
- **CLI / MCP:** `acc handoff list [--workspace <id>] [--json]`, `acc handoff show [--workspace <id>] [--branch <name>]`.
- **Settings:** None.
- **Limits:** A thread with no events for 30 days is deleted (`HANDOFF_RETENTION_DAYS`). The handoff does not store emails or account names. `--branch` is required when ACC cannot read the current branch.

## The automatic part

Description: ACC computes the automatic part itself, without an LLM, after each ingest that has a turn end, a turn error, a session end or a detected cut-off session. Contents: the default goal is the first prompt of the thread, the number of sessions and turns, changed files (path and `+/-`, taken from file-edit events and from git), recent failed commands, unfinished specs and tasks, git info (branch, last commit, comparison with the base branch, uncommitted files) and the last prompt when the turn was cut off. This part is always present, even when the agent had no time to write anything (for example when credit ran out mid-turn).

- **Where to open:** The **Handoff** card ([Workspaces](/workspaces) → repo) and [Threads](/threads).
- **CLI / MCP:** `acc handoff write [--workspace <id>] [--branch <name>]` recomputes it right away.
- **Settings:** The **Keep handoffs** switch (see the section Turning handoff on and off).
- **Limits:** It does not run on the hook hot path: it runs inside ingest. Git commands wait at most 2 seconds. At most 30 files, and the last prompt is cut to 500 characters. A repo with content off only gets the automatic part built from metadata, with no prompt.

## The narrative part (save_handoff)

Description: The agent writes four fields `goal`, `done`, `decisions`, `next` and an optional `notes` with the MCP tool `save_handoff`. The `session-handoff` rule that ACC syncs to every (enabled) tool tells the agent to call this tool when it finishes a task or when you say "bàn giao" or "handoff". The narrative part is shown together with the automatic part: the `goal` field replaces the default goal (the first prompt), and `next` replaces the inferred next step. If new events arrive afterwards, that field is marked as older than the automatic part.

- **Where to open:** The result shows on the **Handoff** card (`Goal`, `Next step`).
- **CLI / MCP:** MCP `save_handoff({ goal, done, decisions, next, notes })`. The server works out the repo and branch from the current directory.
- **Settings:** The `session-handoff` rule in [Rules](/library/rules).
- **Limits:** Each field is at most 2000 characters, with secrets masked. It returns `saved: false` when ACC is off for the repo, when the directory is not a registered workspace or when handoff is off.

## Loading the handoff into a new session (resume_context)

Description: The MCP tool `resume_context` returns the handoff of the current repo and branch, what happened since the agent last wrote, the project profile (`profile`) and the matching memories (when memory is on for the repo). The `session-handoff` rule tells the agent to call it before answering the first message. Before it returns, the tool quickly ingests the pending spool so the latest version is readable.

- **Where to open:** None (the agent calls it).
- **CLI / MCP:** MCP `resume_context({ branch?, spec? })`. It returns `found: false` with a reason when there is no handoff.
- **Settings:** None.
- **Limits:** Works in every tool that has the ACC MCP server, including Claude Code and Codex (these tools have no hook that injects into the session). The directory must be a registered workspace.

## Automatic injection into the session (inject)

Description: When `inject` is on for a repo, the hook puts the handoff, the project profile and the memories into the new session without the agent calling anything. Kiro prints to stdout at `agentSpawn` (kiro-cli) and `SessionStart` (Kiro IDE). Cursor returns `additional_context`: at `sessionStart` (CLI) and on the first turn of each conversation through `beforeSubmitPrompt` (IDE, once per conversation). The hook only reads the file `~/.acc/handoff/<repo>/<branch>.inject.txt` that ACC has already computed. It does not open the database and does not run git.

- **Where to open:** The **Print the handoff into new sessions** switch (global) and **Inject** (per repo) in [Privacy](/settings/privacy).
- **CLI / MCP:** `acc handoff inject on|off [--workspace <id> | --all]`, `acc handoff status`.
- **Settings:** `defaults.inject: on|off` in `acc.config.yaml` (default `off`) applies to repos without their own setting. The repo's own setting wins, then the global switch, then `defaults.inject`.
- **Limits:** The printed block is at most 4096 bytes in total: handoff 2048, profile 512, memories 1536 (at most 8 memories). When it is too long, memories are cut first, then the profile, then the handoff. A handoff older than 7 days is not printed. Claude Code and Codex have no such inject path. A note in the interface says inject is on by default for the four main repos, but the default in code is `defaults.inject` (`off`).

## Copy the resume prompt

Description: The **Copy resume prompt** button on the **Handoff** card and in each Threads row puts a prompt on the clipboard that you can paste into any tool: "Here is the handoff of the unfinished work in repo ..., branch ... Read it, confirm the goal and the next step in 3 lines, then continue." followed by the whole handoff.

- **Where to open:** The **Handoff** card on the repo page and the session detail page, and the last column of [Threads](/threads).
- **CLI / MCP:** `acc handoff copy [--workspace <id>] [--branch <name>]` (without a clipboard it prints the prompt to the screen).
- **Settings:** None.
- **Limits:** The **Redact names** mode only hides names on screen. The copy still carries the real content.

## LLM summary (summarize)

Description: `acc handoff write --summarize` asks a tool (Kiro by default, or Cursor) to write the narrative part with the goal, what was done, decisions and the next step, from a secret-masked excerpt of the last session. It costs one credit of that tool and counts toward `daily_llm_limit`. It never runs by itself. If it cannot run, the handoff keeps the automatic summary. `acc handoff summarizer` chooses the tool for one repo or for all.

- **Where to open:** [Settings → Privacy](/settings/privacy), the **Tool that writes the summary** selector (`kiro`, `cursor`, `off`).
- **CLI / MCP:** `acc handoff write --summarize [--tool kiro|cursor]`, `acc handoff summarizer kiro|cursor|off|inherit [--workspace <id> | --all]`.
- **Settings:** The tool is stored per repo in `acc.db`. `inherit` returns to the default (`kiro`). `acc handoff status` prints an extra `summarize` column.
- **Limits:** `off` disables `--summarize` completely. When it is skipped, the command prints `summarize skipped (<status>): kept the automatic summary`.

## Turning handoff on and off

Description: The **Keep handoffs** switch turns handoff on or off globally or per repo. When it is off, ACC stops creating new handoffs, deletes the stored ones and does not inject them into sessions: the card shows `Handoff is off for this repo` with a link to Privacy. `acc handoff clear` deletes the handoff of one thread without turning the feature off.

- **Where to open:** [Privacy](/settings/privacy), the **Session handoff** section (the global switch and the **Per repo** list).
- **CLI / MCP:** `acc handoff on|off [--workspace <id> | --all]`, `acc handoff clear [--workspace <id>] [--branch <name>]`, `acc handoff status`.
- **Settings:** On by default. A repo's own setting wins over the global switch.
- **Limits:** `acc handoff status` lists the `handoff` and `inject` switches of each workspace and the state of the ingest agent.

## Automatic updates (tick and ingest agent)

Description: Every step that creates and updates a handoff runs automatically, and you do not need to type a command. A hook starts `acc handoff tick` after a turn, at session start or at session end: tick ingests the spool and then recomputes every thread. On macOS, the ingest agent (LaunchAgent `com.acc.ingest`) runs tick every 60 seconds so that a cut-off turn is detected even when no hook runs any more. `acc sync` and `acc hooks install` install this agent automatically. For details see [Hooks and ingest](./hooks.md).

- **Where to open:** None.
- **CLI / MCP:** `acc handoff agent on|off|status`, `acc handoff tick`.
- **Settings:** `acc handoff agent off` writes the file `~/.acc/ingest-agent.off` so ACC does not install it again.
- **Limits:** macOS only. Other systems report `ingest agent is only available on macOS`: the handoff is still updated through hooks after each turn. Only one tick runs at a time.

## Threads by branch

Description: The **Threads** page groups threads by repo and branch, split into **Open threads** (running, cut off, turn done) and **Ended threads**. Each row has the repo, the branch (with the spec), the status, the goal, the next step, the update time with the last tool, a **Last session** button and a copy-resume-prompt button. When several tools work on the same thread, the handoff records which tool edited which file and which file is half-edited by which session. The handoff is also stored at `~/.acc/handoff/<workspace>/<branch>.md` (permissions 0600).

- **Where to open:** [Threads](/threads), the **Threads** button in [Sessions](/sessions).
- **CLI / MCP:** `acc handoff list [--workspace <id>] [--json]`, `acc handoff show --branch <name>`.
- **Settings:** None.
- **Limits:** A thread appears only after the agent's first turn in a registered repo. This page has no action other than opening a session and copying a prompt.

## Not yet available

- Syncing handoffs between machines or with other people on a team: spec-handoff.md (section 1.2) reserves this for Phase 2, Team Center.
- Learning rules or skills automatically from session data: spec-handoff.md (section 13) is only a direction and has no spec of its own yet.
