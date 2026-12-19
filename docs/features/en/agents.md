---
title: Agents and ACP chat
order: 6
icon: bot
summary: Run Kiro, Cursor, Claude Code, Codex or Hermes Agent from the dashboard or `acc run` through the Agent Client Protocol, watch each step and approve risky actions.
---

# Agents and ACP chat

ACC can open an agent in a repo, take your prompt, show you each step and ask you before the agent does anything risky. This runs through the Agent Client Protocol (ACP). It is experimental and off by default. Every ACP session is recorded in [Sessions](/sessions) like a normal session.

## Library Agents and the Agents page

Description: Two different things share the name "Agents". The **Library › Agent definitions** page lists the subagent profiles in `registry/agents/`. Today ACC writes one file for them: `.claude/agents/<name>.md` for Claude Code, and only for a workspace that turned it on (see "Role presets" below). Kiro, Codex, Cursor and AGENTS.md get no agent files yet, and the adapter table on that page describes what is planned, not what is written. The **Agents** page (`/console`) is where you run a real agent and chat. It exists only when `experimental.acp` is on.

- **Where to open:** Profiles: [Agents](/library/agents), menu **Library** → **Agent definitions**. Chat: [Live chat](/console), the **Live chat** tab of **Sessions** (shown only when `experimental.acp` is on).
- **CLI / MCP:** `acc agent new <id> [--role <roleType>]` creates a new profile in `registry/agents/`. Everything else about profiles is under `acc agent` (see "Role presets"). Run an agent: `acc run` (see its own section).
- **Settings:** Adapters are enabled for the whole machine in [AI tools](/settings/ai-tools). The **New agent** button in Library shows `Coming later`.
- **Limits:** When `experimental.acp` is off, `/console` shows only a layout mockup named **Agent console**, with the note `Later phase`. It runs nothing and records no session.

## Role presets: model and effort per agent

Description: A role preset is an agent profile that also says which model, how much effort, whether it may write files and which model advises it. ACC ships six: `planner` (strong model, high effort, read-only), `worker` (balanced, medium, may write, strong advisor), `explorer` (fast, low, read-only), `researcher` (fast, medium, read-only, web), `advisor` (strong, high, read-only, called on demand) and `reviewer` (inherits the session). Models are tiers, `fast`, `balanced` and `strong`, or a literal model id. Each tool gets its own spelling of a tier: Claude Code `haiku`, `sonnet`, `opus`; Kiro `claude-haiku-5.5`, `claude-sonnet-5.5`, `claude-opus-5.5`. Codex and Cursor have no built-in ids: set `tiers.codex.balanced` in `roles.yaml` or write a literal id. Effort is `low`, `medium`, `high`, `xhigh` or `max`; Codex has no `max` (ACC sends `xhigh`) and Cursor has neither `xhigh` nor `max` (ACC sends `high`), each with a warning.

Layers, lowest first: the defaults of the role type, the registry file `registry/agents/<name>.md`, a team file when one is in use (see "Team positions and team files" below), your machine layer and then a workspace layer, both in `<ACC_HOME>/roles.yaml`. Each layer overrides field by field; a list replaces the list below it. `acc agent list` marks fields set in the machine or workspace layer, and `acc agent show` names the layer of every field. A role can also be defined in `roles.yaml` alone (it needs a `description`, and `prompt` is its text).

Two outputs. **Launch flags:** `acc agent flags worker --tool claude-code` prints `--model sonnet --effort medium --advisor opus`; for Kiro it prints `--model claude-sonnet-5.5 --effort medium`, for Codex `-m <id> -c model_reasoning_effort="medium"` (and `-s read-only` for a read-only role). Paste them after the tool's own command. Warnings go to stderr. **Claude Code agent files:** `acc agent enable` turns on `.claude/agents/<role>.md` for the current workspace (`acc agent sync` or any `acc sync` writes them). Each file starts with `---`, then a comment line `# Managed by agent-control-center (agent <role>)...`, then the frontmatter Claude Code reads (`name`, `description`, `tools`, `disallowedTools`, `model`, `effort`). ACC replaces or deletes such a file only when its hash still matches what ACC wrote and the marker is still there. A file you wrote, with or without the same name, is never overwritten or deleted: it is reported as `kept-unmanaged`, and a role whose `name` another file already declares is reported as `name-conflict`. A file you edited stays as `kept-modified` and is listed as drift, until you pass `--force-agents` (only for files that still have the marker).

- **Where to open:** [Library › Agents](/library/agents) lists the profiles (read-only). Everything else is on the command line.
- **CLI / MCP:** `acc agent list`, `show`, `new --role`, `set`, `unset`, `flags`, `export`, `enable`, `disable`, `sync` (see [CLI](./cli.md)). No MCP tool.
- **Settings:** `<ACC_HOME>/roles.yaml` (see [Settings](./settings.md)). Export is per workspace and off until `acc agent enable`.
- **Limits:** Agent files exist for Claude Code only. The advisor is a session option of Claude Code (`--advisor`): a subagent file cannot set one, and Kiro, Codex and Cursor have no advisor. Read-only is enforced for Claude Code (`--tools` and `disallowedTools`) and Codex (`-s read-only`), and only advisory for Kiro and Cursor (a warning says so). Shell commands can still write in a read-only role. Cursor flags are untested, and Codex flags come from its documentation, not from a run. Environment variables win over ACC: `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CODE_SUBAGENT_MODEL` with `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`, `ANTHROPIC_MODEL` and `ANTHROPIC_DEFAULT_*_MODEL`; ACC only warns. ACC does not read the tool's own settings (`availableModels`), so a model the tool excludes fails when the tool starts. Model ids are checked for syntax, not against what the tool knows. An invalid `roles.yaml` is ignored as a whole and reported by `acc agent list`, `acc lint` and `acc doctor`; `acc sync` then writes and removes no agent files.

## Team positions and team files

Description: A role can have a **position** that says where it sits in a team: `chief` (leads, runs as a main session, defaults to the `strong` tier and `high` effort), `director` (owns one part, `balanced` and `medium`) or `specialist` (does one narrow step, `fast` and `low`). The position fills `model` and `effort` only where no layer set them, and it replaces the default of the role type; `readOnly`, tools and the advisor still come from the role type. A role with no position is not part of a team and behaves as before. ACC ships five starter roles. The `chief` plans the work, `director` and `specialist` implement it, `explore` answers codebase questions, and `verifier` independently checks results. A **team file** is a YAML file that sets positions and roles for people who work together: `schemaVersion: 1`, `id`, `title`, then optional `roles:` (the same fields as a role in `roles.yaml`, plus `position` and `prompt`), `tiers:` (model ids per tool, for example for Codex) and the checked bounds `limits: { maxLive: 1 to 3 }` and `watchdog: { stuckMinutes: 2 to 120 }`. It holds data only: no hooks, MCP servers or rules. `acc team use <id|file|url>` shows the resolved roles, the changes to your roles and every prompt before it applies the team, and `acc team show` prints it again.

With a team in use the layers, lowest first, are: defaults of the role type and position, the registry, **the team file**, your machine layer, your workspace layer. Your own `roles.yaml` always wins, so a team can never take away a model or a read-only choice you set. The same order holds for `tiers:`: built-in, team, machine. `acc agent list` and `acc agent show` mark a field set by the team with `[team]` and show the position. The team is chosen with the `team:` key of `roles.yaml`, for the machine or under `workspaces.<id>`; a team that is named but missing or invalid is reported and the roles resolve without it.

- **Where to open:** In Library → Agents, select a workspace and team. Review positions, prompts and model mappings before applying. A warning identifies tiers that fall back to the tool default.
- **CLI / MCP:** `acc team list`, `acc team use`, `acc team show` (see [CLI](./cli.md)), and `acc agent list|show` for the position. MCP `start_session` (optional `role`) and `list_team_roles` (see [MCP](./mcp.md)).
- **Settings:** `<ACC_HOME>/teams/<id>.yaml` (the file), `team:` in `<ACC_HOME>/roles.yaml` (the choice), and workspace `team_mode` (`off` \| `on`) in `acc.db`. Nothing is read from a repo.
- **Limits:** With `team_mode` on, `start_session` requires `role`; a main session with no role counts as `chief`, a director may start specialist roles only, and a specialist starts nobody. The child's model is set through ACP when the agent offers it; otherwise the result says `requested …, running default`. The team file can override watchdog thresholds for its workspace. Codex and Cursor have no built-in tier ids, so a position's tier resolves to `inherit` with a warning until `tiers:` names a model. The five starter roles are exported as Claude Code agent files like any enabled role when export is on for a workspace; limit them with `--only` or switch them off with `acc agent set`. A team file larger than 256 KB, or a URL that is not HTTPS, is refused. Reading teams from a shared home repo is not available yet.

The read-only specialists `explore` and `verifier` run at the fast and balanced tiers respectively. The verifier reports PASS or FAIL with the command, its exit code and relevant output for each check. A role with `readOnly: true` and a shell tool can declare `commands`. ACP's verify policy accepts direct calls to those programs. The verifier starts with pnpm, npm, npx and node. These programs can write files. The [session watchdog](./sessions.md) flags tracked files that become dirty during a verification turn.

## The experimental.acp switch

Description: The switch that turns on everything that runs agents: the Agents page, the **Live chat** tab of Sessions, the approval badge on the **Sessions** sidebar item, the chat actions and the `acc run` command. The state is stored in `<ACC_HOME>/machine.yaml` (key `experimental.acp`). While it is off, every place returns a message that explains how to turn it on.

- **Where to open:** The **Run agents from the dashboard** switch in [Display](/settings/display) (menu **Settings** → **Display**).
- **CLI / MCP:** `acc experimental acp on|off|status`.
- **Settings:** The `experimental.acp` key in `machine.yaml`. Off by default (a missing key also means off).
- **Limits:** Run `acc init` first: without `machine.yaml` you cannot turn it on (`Run acc init first.`). Every chat and approval action on the web accepts requests from `127.0.0.1` only.

## Start an agent session

Description: The left column of the Agents page sits where the sub-navigation of Library and Settings sits, with the same width. **New session** opens the form. **Repository** is a searchable list: each row shows the workspace name, its short path (`~/Personal/acc`), the branch checked out and the number of uncommitted files. A card under it shows the full path, the branch, how far it is ahead of or behind its remote, and a warning when another live session already works in the same folder. **Workspace** has three tiles: **Current checkout** (with its branch and changes), **New worktree** (pick the base branch and edit the new branch name) and **Existing worktree** (pick one of the repo's worktrees; only folders that `git worktree list` names are accepted). **Agent** is a row of cards with each agent's status (`Ready`, `Not installed`). Under it are a **Model** picker (models the agent answered with before; `Default model` lets the agent choose) and a **Read-only** switch for the first message. A line above **Start session** says what will happen, for example `Kiro will work in ~/Personal/acc on main.` `⌘ Enter` starts the session from anywhere in the form, and the form remembers the last repository, agent, workspace choice and read-only switch. The right column lists recent sessions and the repositories you use most.

- **Where to open:** [Agents](/console) → **New session**.
- **CLI / MCP:** `acc run <kiro|cursor|claude|codex|hermes> "<prompt>" [--workspace <path>]`.
- **Settings:** The `ACC_ACP_<ID>` variable (for example `ACC_ACP_KIRO`) replaces the agent start command with a command line split on spaces. The last choices are kept in the browser (`acc.console.start` in localStorage).
- **Limits:** A prompt is at most 20 000 characters. The workspace must be a registered repo. An agent lists its models only once it runs. When the form opens, ACC starts the chosen agent in the background (temp folder, no session recorded, 8 s timeout, process closed afterwards) and asks for its model list, so the picker shows a loading state and never blocks Start. The answer is cached per agent for 24 hours in the server process; the refresh button next to the picker asks again. The picker merges that list with models the agent answered with in past sessions, and falls back to those silently when the probe fails. The left column lists the 60 most recent ACP sessions, plus up to 60 archived ones.

## One worktree per session

Description: So several sessions can run on one repo without overwriting each other, **New session** has a **Workspace** choice. **Current checkout** is the old behaviour: the agent edits the repo folder itself. **New worktree** creates a separate git folder with `git worktree add -b <branch> <path> <base>`; the agent runs with that folder as `cwd`, so every write is confined to the worktree. The default is **New worktree** when this dashboard already runs another session in the same repo. Two fields come with it: **Branch name** (prefilled `acc/<slug-of-the-prompt>-<4 chars>`) and **Base ref** (empty means the current HEAD). The worktree lives in `<repo>/.worktrees/acc-<shortid>`, and `.worktrees/` is added to `.git/info/exclude`, never to `.gitignore`. ACC records `base_sha` (the commit at the start) and the branch on the session.

The session header shows a branch badge, the worktree state (`Open`, `Kept`, `Merged`, `Discarded`) and the path with a copy button. Once the session has ended, the **Worktree** menu has three actions:

- **Keep**: leave the folder and the branch as they are and record the decision.
- **Merge into base**: merge the branch into the base branch in the main checkout (a fast-forward when possible, otherwise a merge commit). The main checkout must be on the base branch and clean, and the worktree must have no uncommitted changes. On a conflict the merge is aborted so the checkout is as it was, and the conflicting files are listed; ACC never resolves one itself.
- **Discard…**: a confirm dialog. If the worktree has uncommitted changes, ACC refuses unless you tick **Discard uncommitted changes**. The branch is kept unless you also tick the box that deletes it.

The **Worktrees** button in the left column opens the cleanup list: sessions whose worktree is not yet merged or discarded, with clean/dirty state and the commits ahead of and behind the base. ACC never removes a worktree or a branch on its own.

Optional `.acc/worktree.json` in the repo: `{ "copy": [".env.local"], "setup": "npm ci" }`. The files in `copy` are copied from the repo into the worktree after it is created (a path outside the repo is skipped), then `setup` runs in the worktree before the agent starts. The result shows in the session timeline as a shell command named `worktree setup`.

- **Where to open:** [Agents](/console) → **New session** → **Workspace**. The **Worktree** menu in the header of an ended session. The **Worktrees** button in the left column.
- **CLI / MCP:** None. `acc run` always runs in the current folder.
- **Settings:** `.acc/worktree.json` in the repo (`copy`, `setup`). The `worktree_path`, `base_ref`, `base_sha` and `worktree_state` columns of `agent_sessions` hold the state.
- **Limits:** The repo must be a real git repository with at least one commit. ACC never removes a worktree or a branch by itself. No push, no pull request, no separate network port per worktree. The `setup` command runs through the shell with your permissions and finishes before the agent starts, so its output is recorded in the session after it opens, not line by line while it runs. Merge and Discard only work once this dashboard no longer runs that session.

## Chat and session controls

Description: Pick a session in the left column to chat. Each row shows the title, then the repository and the branch or worktree it works on, then the agent and the time. The column collapses to a thin rail that keeps **New session**, **Worktrees** and the expand button (the button at the top of the column, or `Alt+Shift+L`; the choice is kept in the browser). The **Worktrees** button has a tooltip that says what it opens.

The chat has a fixed height: the header and the message box stay in place and the timeline is the only part that scrolls. Follow, Auto-scroll and Full screen work as on the session page. Replies stream while the agent writes them (see "How a reply reaches the page" below).

The message box is one rounded card. Enter sends, Shift+Enter adds a line and `⌘ Enter` also sends. Enter never sends while an input method composes a word (Vietnamese Telex, Pinyin, Kana), so the Enter that confirms a word only confirms it. A hint with the keys shows while the box has focus. The box grows with the text up to 40% of the window and then scrolls. `@` opens a menu of agents and of files of the session folder (names only, from `git ls-files`). The toolbar inside the card holds, on the left, the agent picker (icon, name, and a list with each agent's status: `Joined`, `Not joined yet: joins on your first message`, `Not installed`, `Off in settings`, and its model when known), the model picker and the approval menu (**Ask before changes** or **Read-only**, which replaces the old Read-only box). On the right are a ring with the context window fill when the agent reported it, and a round Send button that becomes a Stop square while a turn runs (the same action as Cancel turn). Above the card, a slim bar says `N files changed` with **Review**, which opens the Changes panel. When the session cannot take a message, the card says why (waiting for approval, working, ended, run by another process). An unsent message is kept per session in the browser. **Stop** stops the session, and its child sessions after a confirm. A session that ended because the dashboard stopped has a **Resume** button. States: `Starting`, `Ready`, `Working`, `Waiting for approval`, `Ended`, `Error`.

How a reply reaches the page: the agent sends ACP `session/update` chunks. ACC used to write a reply only when the agent did something else or the turn ended, so the page saw it in one piece at the end. Now the mapper hands the text so far to the recorder at most every 250 ms. The recorder keeps one `agent.reply` event and updates it in place (`meta.streaming`, `meta.partial`), and stores the final text once when the reply ends. The live stream `/api/live/stream` checks the database every 100 ms while a session page is open (500 ms otherwise) and sends a reply that grew again as an `update`; the page replaces the text of that reply.

Replies are rendered as GitHub-flavored Markdown: tables, lists, task lists, headings, inline code, links and fenced code blocks with syntax highlight and a copy button. The renderer is Streamdown, loaded on first use, and it copes with text that is still being written (an open code fence or a half table stays one block, so the layout does not jump). The same rendering is used for the reply in the timeline, the side chat and the result of a child session. Your own messages stay plain text. Each agent reply has a **Copy raw** button that copies the text exactly as the agent wrote it. Safety: HTML in a reply is shown as text, never run; only `http`, `https` and `mailto` links are clickable (others, such as `javascript:`, show as plain text); links open in a new tab with `rel="noopener noreferrer"`; remote images are not loaded. Wide tables scroll inside the reply, not the page. With "Redact names" on, names are masked in the rendered text and in Copy raw.

- **Where to open:** [Agents](/console), pick a session (`?session=<id>`).
- **CLI / MCP:** None for further chat. `acc run` runs one prompt and then stops.
- **Settings:** Column open or closed: `acc.console.list`. Drafts: `acc.draft.<session>`. Approval mode: `acc.approval.<session>` (all in localStorage).
- **Limits:** You can send messages, cancel turns and stop only sessions run by this dashboard. A message is at most 20 000 characters. Attachments and `/` commands are not offered: ACC has no attachment support and no session commands to list. The `@` menu lists at most 200 files. Sessions stop when the dashboard is shut down.

## Archive and delete sessions

Description: **Archive** hides a session from the Agents list. It stays on the Sessions page and in Insights, and **Restore** brings it back. An **Archived (N)** filter at the top of the list shows the archived ones. **Delete…** removes the session after a confirm dialog: its events, stored messages, files, approval cards, participants, runs and run logs, and its `session_usage` rows. Usage goes with the session on purpose: Insights sums `session_usage` by day, agent and workspace, so keeping the rows of a deleted session would make those totals disagree. Deleting a session lowers the Insights totals by its usage, as retention pruning does. A session that still runs is kept (stop it first), and so is one whose worktree is still open or kept (merge or discard it first). When the sessions have child sessions, the dialog asks whether to delete them too; left unticked, they stay as top-level sessions. The select button above the list turns on checkboxes for bulk **Archive** and **Delete…**. Each row also has an archive button on hover, and the session header has a `…` menu with Archive and Delete.

- **Where to open:** [Agents](/console), the session list and the `…` menu of the session header. Auto-archive: [Display](/settings/display).
- **CLI / MCP:** `acc sessions archive <id...>`, `acc sessions unarchive <id...>`, `acc sessions delete <id...> [--with-children] --yes`. An id may be a unique prefix.
- **Settings:** **Archive ended sessions** in Display (`experimental.acpAutoArchiveDays` in `machine.yaml`; 0 is off and the default, up to 365). The mark is `agent_sessions.archived_at`.
- **Limits:** Only Agents-page (ACP) sessions can be archived or deleted here. Delete cannot be undone. Auto-archive runs when the Agents page is read; a parent is archived only when its children ended too.

## Several agents in one session

Description: One session can have several agents. The toolbar of the message box holds an agent picker, a model picker (when the agent offers a choice) and the approval menu (**Read-only**). Starting a message with `@kiro`, `@cursor`, `@claude`... sends it to that agent and removes the mention. A name that is not an agent (`@types/node`) stays text. An agent starts the first time you send it a message, in the same folder as the others. The session header lists the agents that took part and shows which ones run and which one holds the write turn. Every turn in the thread has its agent and model badge, and an approval card says which agent asked. The choice of the last used agent sticks for the session.

When a message goes to an agent that missed turns, ACC puts a handoff block in front of it: the goal, one line per missed turn, the last two turns in full (up to 4 KB), the files changed so far and open approval notes (8 KB in all). An agent that already took part gets only the turns since its last turn. The thread shows what you wrote, not the block. **Hand off** in the header sends the block with an optional instruction to the agent you pick.

Only one message that may change files runs at a time, whichever agent it goes to. A second one waits and the composer says `Waiting for Kiro to finish`. A **Read-only** message runs next to it: ACC refuses its changes and commands without asking. **Cancel turn** stops every agent and drops waiting messages. **Stop** stops all agents.

- **Where to open:** [Agents](/console), pick a session, then use the picker under the message box or **Hand off** in the header.
- **CLI / MCP:** None. `acc run` runs one agent.
- **Settings:** Only agents switched on in [AI tools](/settings/ai-tools) can join. The data is in `session_participants` of `acc.db`, and `agent_events` and `acp_permissions` have an `agent_id` column.
- **Limits:** A model can be picked once the agent has joined and only when the agent lists its models. An agent that is busy or has a message waiting does not take a second one. Agents do not talk to each other, and ACC does not choose an agent for you. Only the dashboard that started the session can send to it.

## Changes panel

Description: A panel on the right of an open session that lists every file the session changed in its folder, read from git, with a diff of the picked file. **Changes (n)** in the session header opens it; `Alt+Shift+C` flips it, and the choice is remembered. The divider between chat and panel is draggable.

- **Where to open:** Agents page, open a session, then **Changes (n)** in its header (or `Alt+Shift+C`).
- **Settings:** `experimental.acp` must be on. The panel itself has no settings; it remembers open or closed and the unified or split layout in this browser.
- **Base of the diff:** For a worktree session, the commit the worktree started from (`base_sha`). For a session in the checkout itself, the HEAD recorded when the session started. A session from before that record existed is compared with HEAD and the panel says so (commits already made are not shown).
- **File list:** Path, status (A added, M modified, D deleted, R renamed), added and removed lines (the numbers of `git diff --numstat`), and a chip per turn that edited the file. A file git sees as changed but no recorded edit names (a shell command, another program, you) shows **Unknown turn**. A file that already had uncommitted changes when the session started shows **Was already changed**, so the agent is not blamed for it. **Whole session** and **Last turn** filter the list.
- **Diff:** Unified or split, syntax highlighted, with the unchanged stretch between two hunks folded into one row. A binary file, or one with more than 2000 changed lines, shows a summary with **Load anyway**. A file that looks like a secrets file (`.env`, keys) stays hidden until **Show anyway**.
- **Per file:** **Open in editor** (a `cursor://` or `kiro://` link of the session's agent, or of another switched-on agent that has one; hidden when none does), **Copy path**, and **Revert…** with a confirm dialog. Revert puts the file back to the base version, or deletes it when the base did not have it. It is refused for a file that was already changed before the session (it would discard your own edits).
- **Commit:** Tick files, write a message and commit only those files. ACC suggests a Conventional Commit subject in Sentence case (from where the files live and what happened to them). The message is checked before anything is committed: with the repo's own commitlint when the repo has a config and `@commitlint/cli` installed, otherwise with ACC's built-in Conventional Commits check. The errors are shown and nothing is committed. Git hooks run as usual; a failing hook's output is shown.
- **History tab:** The commits made in the session folder since the base.
- **While the agent works:** Revert and commit wait until the turn ends. The list refreshes (after 500 ms) when the live stream reports a new file edit or the end of a turn.
- **API:** `GET /api/sessions/<id>/changes`, `GET /api/sessions/<id>/changes/diff?path=<file>[&force=1]` and `GET /api/sessions/<id>/changes/history`. Local requests only. Every path must be one git lists as changed, inside the folder.
- **CLI / MCP:** None.
- **Limits:** The panel shows ACP sessions (started from this page or `acc run`). The **Last turn** filter lists files with an edit event in the last turn; the diff itself is always against the base, not per turn. Staging single hunks, inline comments and pull requests are not available.

## Run commands (Smart Run)

Description: Start the repo's test, lint, typecheck, build and dev server from the session, and let the agent read the output. Commands run in the session folder (the worktree when the session has one), each as its own process group started by this dashboard. **Run** buttons in the session header (**Dev server**, **Test**, **Lint**, **Typecheck**, **Build**, and a **More** menu for the rest) start them. A **Run** dock opens under the timeline with one tab per command: live output (the last 5000 lines are kept in memory, the whole output goes to a log file), status (`Running`, `Passed`, `Failed`, `Stopped`, `Timed out`), exit code, duration, **Stop** and **Restart**. A command that is already running shows as pressed, and clicking it opens its tab. Stopping a session also stops the commands it started.

Which commands exist: the `dev` (or `start`, `serve`), `test`, `lint`, `typecheck` (or `check-types`, `types`, `tsc`) and `build` scripts of the root `package.json`, run with the package manager the lock file names (`pnpm run`, `yarn`, `bun run`, `npm`). When the repo has a `turbo.json`, the same scripts of the workspace packages are added as `<package>:<name>` (for example `web:dev`). A `.acc/run.json` in the session folder, or else in the repo the worktree came from, adds commands and replaces a detected command with the same id:

```json
{ "commands": [{ "id": "test", "cmd": "npm test", "cwd": ".", "port": false, "label": "Unit tests", "timeoutMs": 900000 }] }
```

`id` is 1 to 40 letters, digits, `-`, `_`, `:` or `.`. `cwd` must stay inside the session folder. `timeoutMs: 0` means no limit. A broken file or entry is ignored and the reason is shown under the Run buttons.

A command with `"port": true` (the dev server is marked this way) gets a free port in the `PORT` environment variable, chosen from 3460 upward. Ports 3456 to 3459 are never given out, and neither is a port something already listens on. The dock shows the URL the command printed (`http://localhost:<port>`), or `http://127.0.0.1:<PORT>` when it printed none. Every command stops after 15 minutes, except a dev server, which has no limit; `timeoutMs` changes either.

**Send to agent:** on a failed or timed-out command, this button puts a block in the message box: the command, the exit code and the last 200 lines of output (at most 8 KB, secrets masked). You edit it, then send it. **Auto-send failures** (a switch in the dock, off by default, remembered per session in this browser) sends the block by itself when a command you started here fails and the agent is free; when the agent is busy, the block goes to the message box instead.

**The agent can ask for a run.** The ACC MCP server of the session has `run_command` and `read_run_output` (see [MCP](./mcp.md)). A request opens the same approval card as a shell command; nothing runs until you allow it. The run shows in the dock with a **Started by the agent** note, and you can stop it from there.

- **Where to open:** Agents page, open a session: **Run** buttons in the header, **Run** dock under the timeline (it hides with its chevron; the choice is remembered).
- **Settings:** `experimental.acp` must be on. `.acc/run.json` in the repo. Per run: the `session_runs` table of `acc.db` and the log `<ACC_HOME>/runs/<session>/<run>.log` (mode 600).
- **API:** `GET /api/sessions/<id>/runs[?commands=1][&run=<id>&after=<line>]`. Local requests only. The dock reads the run list once a second while a command runs, every 4 seconds otherwise, and not while the tab is hidden.
- **CLI / MCP:** MCP `run_command` and `read_run_output`. No CLI command.
- **Limits:** Stop ends the process group of the command (`SIGTERM`, then `SIGKILL` after 3 seconds; `taskkill /T /F` on Windows). If the process that started a run is gone (the dashboard was killed), the run is shown as `Stopped` and ACC does not signal a pid it can no longer vouch for. The log is not masked for secrets, only the text sent to the agent is. The agent finds its session from the folder it runs in, so two open sessions in the same folder share the newest one. No remote runners and no CI.

## Side chat

Description: A drawer for a quick question next to a session, without interrupting its turn. **Side chat** in the session header opens it; `Alt+Shift+S` flips it. It starts a separate agent in the same folder (the session's worktree when it has one). That agent is read-only: it can read and search inside the folder, and ACC refuses everything else at once, with no approval card (file edits, deletes, moves, shell commands, network, other action types, any path outside the folder, and file writes sent straight through ACC). The main session keeps working, does not wait for the side agent and does not see the side thread. You can pick any agent that is switched on and ready (the session's own agent is the default). **Insert into main** under an answer copies it into the main message box without sending it.

- **Where to open:** Agents page, open a session, then **Side chat** in its header (or `Alt+Shift+S`).
- **CLI / MCP:** None.
- **Settings:** `experimental.acp` must be on. No settings of its own. The side agent does not get ACC's MCP server, so it has no memory tools.
- **Context:** The first question of each side agent carries a block that ACC builds, not the agent: the session title, a short summary of the last 3 turns (prompt and answer) and the list of changed files. It is at most 3 KB (UTF-8 bytes). The block is sent to the agent and is not stored in the side thread; the thread records what you typed and what the agent answered.
- **Idle stop and reopen:** A side agent stops after 10 minutes with no question running. Opening that chat and asking again starts a new agent on the same chat and gives it the context block again plus the earlier messages of the thread (the last 6, up to 2 KB).
- **Earlier side chats:** A collapsed list under the thread. **Open** shows a chat, **Delete** removes it (and its stored text) after a confirm dialog. The chat's agent cannot be changed after the first question; use **New side chat** to pick another.
- **Data:** A side chat is a row of `agent_sessions` with `kind = 'side'` and `parent_session_id` set to the main session (`kind` is `main` for every other session). It does not appear in the Agents session list or count as another running session in the repo. It does appear in the Sessions page like any ACP session.
- **Limits:** The read-only rule covers what an agent asks ACC for (approval requests and file writes). An agent that edits files itself without asking cannot be stopped by ACC; Kiro and Cursor ask first. A side question needs the session folder to still exist. A question is at most 8 000 characters. A side agent stops when the dashboard shuts down and is not resumed.

## Child sessions (an agent hands work to another agent)

Description: An agent in a session can start another agent as a **child session**, give it a task and read the answer, while you stay in control. The agent calls the ACC MCP tools `start_session`, `send_to_session`, `get_session_result` and `list_child_sessions` (see [MCP](./mcp.md)). Every `start_session` opens an approval card in the parent session, like a shell command: **Allow once**, **Always allow in this session** or **Reject**. Nothing starts before you allow it. A child is a session of its own: it appears **indented under its parent** in the session list, with its own timeline, message box, Changes panel and approval cards. In the parent, a **Children** strip under the title shows each child with its live status (`Waiting for its turn`, `Working`, `Needs approval`, `Done`, `Ended`, `Failed`), and a collapsible card per child sits at the end of the thread with its agent, status, folder mode, the start of its last message, the number of files it changed, and **Open**, **Reply** and **Stop**. A child page shows a link back to its parent. A child works in one of two ways. **This folder** (`shared`) is the folder of its parent. **Own worktree** (`worktree`) is a new git worktree on the branch `acc/child-<id>`, started from the parent's branch when the parent has one. A child may also be **read-only**: ACC answers its reads and refuses everything else with no card.

What the parent gets back: `get_session_result` returns the child's status, its last assistant message followed by a summary of the files it changed (at most 4 KB, cut at a character boundary, the summary kept whole), and the list of files. For a worktree child that is done and changed files, the result also carries a merge suggestion: review the diff and merge the branch, or let you merge or discard the worktree from the child's page. The parent is told not to merge on its own.

- **Where to open:** [Agents](/console): the list on the left, the **Children** strip under the title of the parent, and the cards at the end of the thread. A card or a chip opens the child (`?session=<id>`); **Reply** opens it with the message box focused.
- **CLI / MCP:** MCP `start_session`, `list_team_roles`, `send_to_session`, `get_session_result`, `list_child_sessions`. No CLI command. They work in sessions started from this page, not in `acc run` (nothing there answers the request).
- **Settings:** `experimental.acp` must be on. **Settings → Display → Agents running at once** (shown when the switch is on) sets `experimental.acpMaxHosts` in `~/.acc/machine.yaml`, a whole number from 1 to 20, default 6.
- **Limits:** Depth is at most 2: a main session starts a child (depth 1), a child may start one more (depth 2), and that one cannot start any. At most 3 live children per session. At most 6 agent processes in all sessions together (the setting above; the agents of a session, side chats and children all count). A request over a limit returns an error to the calling agent at once, with no card. **Stopping a parent stops all its children and their children**, also when the parent agent dies; the Stop button asks first when a session has live children. A child with nothing to do stops by itself after 15 minutes; its result stays readable. **Writing in a shared folder:** children of the same folder that may change files take turns, in the order they were asked, and a child waiting for its turn shows `Waiting for its turn`. A read-only child and a child in its own worktree never wait. The parent is not in that line: it waits for its child. `get_session_result` and `send_to_session` reach only the direct children of the caller, and `send_to_session` only while that child is alive and free. A message is at most 8 000 characters. The dashboard checks the approval card again before it starts anything, so a request without an allowed card of that session is refused. "Always allow" lasts as long as the agent's MCP connection. The session is found from `ACC_SESSION_ID`, which ACC puts in the MCP entry of every session it starts; an older session falls back to its folder.

## Approve actions (approvals)

Description: The agent asks for permission before it does anything risky. ACC answers at once for reading, searching and thinking inside the session folder. Everything else becomes a card waiting for you: editing, deleting or moving files, running commands, network access, unknown action types, and any action outside the session folder. A card has three buttons: **Allow once**, **Always allow in this session** and **Reject**. "Always allow" is remembered only for that session, per action type (for commands, per program, so allowing `git` does not unlock `rm`). It is not written to disk and is not passed to the agent as a permanent permission. A card that has been answered is shown collapsed with who decided.

- **Where to open:** The [Agents](/console) page. A badge with the number of pending cards sits next to the **Sessions** sidebar item and shows on every page.
- **CLI / MCP:** In `acc run` in a terminal: it asks `[y]es once / [a]lways in this session / [N]o`. Enter or Ctrl-D rejects.
- **Settings:** The browser asks for notification permission once (when you click start or send). When a new card arrives while the tab is hidden, the browser shows an **Approval needed** notification.
- **Limits:** "Always allow" is refused for actions outside the session folder: those always ask. The badge receives new cards over the SSE stream `/api/acp/stream` (one `EventSource` per tab, the server sends when data changes, checking every 500 ms on local SQLite), so there are no requests when idle. The stream stays open while the tab is hidden so notifications still appear. When the stream drops, the badge polls `/api/acp` every 30 seconds. The pending card list returns at most 50 cards. Card titles and descriptions have secrets masked when written.

## The acc run command

Description: `acc run` runs one prompt through the same engine as the dashboard, in the current process. The folder is `--workspace <path>` or the current folder, and must be inside a git repo (ACC registers it if it is not registered yet). The command prints each step, the agent's answer and the path to the session (`/console?session=<id>`). Finishing with `end_turn` exits with code 0, anything else 1, a missing argument or `experimental.acp` off exits with 2. When an approval card appears: in a terminal it asks right away. With no terminal but a running dashboard, it prints a link to approve on the web. With neither, it rejects.

- **Where to open:** None (the session shows in [Agents](/console) and [Sessions](/sessions)).
- **CLI / MCP:** `acc run <kiro|cursor|claude|codex|hermes> "<prompt>" [--workspace <path>]`.
- **Settings:** `ACC_WEB_URL` changes the dashboard address used for detection and for building links (default `http://127.0.0.1:3456`). `experimental.acp` must be on.
- **Limits:** One prompt per run, then the session stops. Ctrl-C stops the session and exits with code 130.

## Supported agents

Description: Five agents, each started through an ACP command. Kiro: `kiro-cli-chat acp`, or `kiro-cli acp` if that is missing. Cursor: `cursor-agent acp`. Claude Code and Codex run through npm adapters pinned to a version (`@agentclientprotocol/claude-agent-acp@0.114.0`, `@agentclientprotocol/codex-acp@2.12.1`) with `npm exec`, so they need `npm` on the PATH. The first command found on the PATH is used. Hermes Agent: `hermes acp`, or the `hermes-acp` launcher it installs next to it; ACC runs `hermes acp --check` first and shows its output when the ACP extra is missing. Only the agents whose adapter is switched on in [Settings › AI tools](/settings/ai-tools) are offered in **New session**.

- **Where to open:** The **Agent** field of **New session** in [Agents](/console).
- **CLI / MCP:** `acc run <kiro|cursor|claude|codex|hermes> ...`.
- **Settings:** `ACC_ACP_KIRO`, `ACC_ACP_CURSOR`, `ACC_ACP_CLAUDE`, `ACC_ACP_CODEX`, `ACC_ACP_HERMES` replace the default command.
- **Limits:** Claude Code, Codex and Hermes Agent carry the `untested` label: ACC has not run them for real on this machine, so they may fail to start or need a login. The npm adapters are not part of the ACC package because they pull in a large binary: the first run downloads them with `npm exec`.

## Hermes Agent

Description: Hermes Agent (Nous Research) serves ACP itself. Install it from its [installation guide](https://hermes-agent.nousresearch.com/docs/getting-started/installation), then run `hermes acp --check` (verifies the ACP dependency) and `hermes acp --setup` (picks the provider and model; ACC never configures a provider and never installs Hermes). Switch on the `hermes` adapter in [Settings › AI tools](/settings/ai-tools) and Hermes Agent appears in **New session** and in `acc run hermes "<prompt>"`. A session saved by Hermes can be resumed from ACC with `session/load`. ACC maps its permission answers to Hermes' `allow_once` and `deny`: it never picks `allow_always` or `allow_session`, so Hermes keeps no permanent approval. The ACC MCP server is passed to Hermes in `session/new`, and `acc init` can also write it into `~/.hermes/config.yaml` (see [MCP](./mcp.md)).

- **Where to open:** [Agents](/console), field **Agent**.
- **CLI / MCP:** `acc run hermes "<prompt>"`, `hermes acp --check`, `hermes acp --setup`.
- **Settings:** `ACC_ACP_HERMES` replaces the command. `HERMES_HOME` moves the Hermes home.
- **Limits:** Untested: ACC has not run it against a real Hermes yet. Hermes hooks that report to ACC are opt-in (`acc hooks install --target hermes`, see [Hooks](./hooks.md)), so by default only sessions run from ACC and imported ones appear. Hermes runs shell commands without asking when another host answers its prompts; inside ACC every prompt goes through ACC's policy.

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
