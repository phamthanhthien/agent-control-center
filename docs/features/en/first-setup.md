---
title: First-time setup
order: 2
icon: flag
summary: The order to set ACC up on a machine that already has agent chat history: install, register repos, back up, import old sessions, backfill files, import memories, assign unknown folders, install hooks.
---

# First-time setup

Do these steps once, in this order, on a machine that already has chat history from Cursor, Kiro, Claude Code or Codex. The order matters: imported sessions land on a workspace only when the repo is registered before the import. Each step names the page that has the full reference.

## 1. Install, init and register your repos

Install ACC globally, write the machine info, then run `acc sync` in every repo you worked in. The first sync registers the repo in `acc.db`, which is what lets an imported session find its workspace. `acc sync --user` installs the MCP entry once in your home folder for every repo, but it does not register repos, so it does not replace the per-repo sync.

```sh
npm i -g @ptthien/acc
acc init
acc sync ~/work/repo-a
acc sync ~/work/repo-b
```

- **Menu:** in a terminal, `acc init` asks which tools to set up (detected ones are ticked). Use `acc init --no-menu` for the detection-only behavior, for example in scripts
- **Where to open:** [Workspaces](/workspaces), the **Add workspace** button registers a repo from the dashboard
- **CLI / MCP:** `acc init`, `acc sync [repo]`, `acc sync --user`, `acc target enable claude-code` and `acc target enable codex` when you use those tools, and `acc target enable hermes` for Hermes Agent (`acc init` turns on only the tools it finds on the machine, Cursor and Kiro by default when present; a tool that is off is not shown anywhere in the dashboard). See [Install](./install.md)
- **Settings:** `ACC_HOME` changes the data folder (default `~/.acc`). A worktree of a registered repo maps to that repo
- **Limits:** A repo you skip here is not lost: its sessions are imported as `unassigned` and step 6 registers them later. Do not set ACC up with `npx`: the paths it writes point into the npx cache

## 2. Back up the database

The import only adds rows, but a backup makes it easy to go back. The command copies `acc.db` to a timestamped `.bak` file next to it and prints the file name.

```sh
acc db backup
```

- **Where to open:** None
- **CLI / MCP:** `acc db backup [--with-content]`
- **Settings:** `--with-content` also copies the session content store (prompts, replies, tool output)
- **Limits:** The copy is `~/.acc/acc.db.<time>.bak` by default, readable by you only. Copy it elsewhere if you want protection from a disk failure

## 3. Import the chat history

ACC reads the history that each agent keeps for itself, read-only (SQLite files are copied first). Sources: Cursor IDE (`cursor`), Cursor CLI (`cursor-cli`), Kiro IDE (`kiro-ide`), Kiro CLI (`kiro`), Claude Code (`claude`), Codex (`codex`) and Hermes Agent (`hermes`, `state.db` of `HERMES_HOME`, default `~/.hermes`, and its named profiles). A Hermes compression chain is one session. Look first with `--dry-run`, which writes nothing and prints the counts per source. Then run it for real, and add `--extract` to turn the sessions into memories in the same run.

```sh
acc sessions import --from all --since 90d --dry-run
acc sessions import --from all --since 90d
acc sessions import --from all --since 90d --extract
```

The last command skips what the second one already imported and extracts memories from all of it. `--extract` always runs the rule tier. The LLM tier runs only while the daily limit of the workspace allows. `--no-llm` turns the LLM tier off for this run, and `--llm-cap kiro=10,cursor=5` limits how many LLM calls each provider gets in this run. Sessions that a cap or the daily limit leave over stay queued for the normal extraction tick or `acc memory extract`.

- **Where to open:** [Sessions](/sessions). Imported sessions are marked as imported
- **CLI / MCP:** `acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|claude|codex|hermes|all] [--since <date|30d>] [--dry-run] [--with-thinking] [--json] [--extract [--no-llm] [--llm-cap kiro=10,cursor=5]]`
- **Settings:** `--since` takes a date (`2026-09-01`) or a span (`12h`, `90d`, `2w`). `ACC_HOME` must be the same as in step 1
- **Limits:** A second run adds nothing: a conversation is found again by the id its tool gave it. A conversation the hooks already recorded is left to the hooks. A session still running (touched in the last 10 minutes), one in a temporary folder and one with no prompt are skipped, and the report counts each reason. Sub-agents are imported as their own sessions, see below. `CLAUDE_CONFIG_DIR` and `CODEX_HOME` move the folders ACC reads for Claude Code and Codex

### Sub-agents, tokens and thinking

- **Sub-agents:** Claude Code writes each sub-agent run to its own file (`agent-<id>.jsonl` next to the session file, or `<session>/subagents/agent-<id>.jsonl` in newer versions). Codex writes a sub-agent as its own rollout file whose `source.subagent` is `thread_spawn` (with the parent session), `review` or `compact`. Each run is imported as a session of its own and linked to its parent by the tool's native id. The Sessions page lists top-level sessions by default; the **Show sub-agents** button (or `acc sessions --subagents`) lists the runs too, marked with a Sub-agent badge. The detail page of a parent has a collapsed list of its sub-agent runs with links, and a sub-agent's page links back to its parent. Cursor and Kiro do not write sub-agents as separate sessions in their history, so there is nothing to link.
- **Tokens:** Claude Code writes `usage` on every assistant message (one message sits on several lines, so ACC counts it once per `message.id`). Codex writes totals in the last `token_count` event. ACC stores totals per session (input, output, cache read, cache write, reasoning) and shows them on the detail page and in `acc sessions` and `acc sessions show`. For Codex the cached part is moved out of the input tokens, and reasoning tokens are already part of the output tokens. Where the source holds no usage the value stays blank; ACC never fills in a zero or an estimate. Kiro CLI has token fields but they are all 0, so they are not read. Sessions imported earlier get their tokens on the next `acc sessions import` (each file is read for this once).
- **`--with-thinking` (off by default):** also imports Claude Code `thinking` blocks and Codex reasoning summaries as `thought` content, shown collapsed on the detail page. Codex encrypted reasoning is never read. Thoughts are not used for memory extraction. Privacy and size: thoughts can hold code, paths and secrets that the reply does not, so the same secret redaction and `<private>` removal apply, but turn it on only when you need it. Size grows noticeably over prompts and replies alone (Claude thinking is often longer than the reply), and it sits in `~/.acc/content/` with the same 30-day retention. Running again without the flag does not delete thoughts already imported, and an imported session is not read again to add thoughts.

## 4. Backfill the files touched

Old sessions have no per-file counts yet. This fills the **Files touched** list from the session events and from git.

```sh
acc sessions backfill-files --since 90d
```

- **Where to open:** [Sessions](/sessions), the **Files touched** block of a session
- **CLI / MCP:** `acc sessions backfill-files [--session <id>] [--since <date|30d>] [--dry-run]`
- **Settings:** None
- **Limits:** `--dry-run` writes nothing. `--session <id>` does one session. See [Sessions](./sessions.md)

## 5. Import memories from your repo files

Bring in what the repos already say about themselves: `AGENTS.md`, the rules and the Kiro steering files. You can also import a file you exported earlier or wrote by hand. Both commands only print a preview until you add `--yes`.

```sh
acc memory import --from-repo repo-a
acc memory import --from-repo repo-a --yes
acc memory import notes.md --repo repo-a --yes
```

- **Where to open:** [Memory](/memory), the **Import and export** button
- **CLI / MCP:** `acc memory import --from-repo [<id>] [--yes]`, `acc memory import <file> [--format markdown|acc-json|agentmemory] [--scope s] [--type t] [--repo <id>] [--yes]`
- **Settings:** `--from-repo` without an id uses the repo you are in. Pass the id (the folder name) from anywhere
- **Limits:** Duplicates are merged, not added twice. Repeat `--from-repo` for each repo. See [Memory](./memory.md)

## 6. Assign sessions that ran in unknown folders

Sessions imported from a folder that is in no registered repo are kept as `unassigned`, with their folder. List the folders, then register each one that matters. Registering moves the sessions to the repo and reads them with the rule tier right away. A repo that is not registered yet also needs `acc sync` so that it gets rules, MCP config and hooks.

```sh
acc memory unassigned
acc memory unassigned register ~/work/old-project
acc sync ~/work/old-project
```

- **Where to open:** [Memory → Settings](/memory/settings), the **Imported sessions in unknown folders** block. Review the new entries on the [Memory](/memory) page and approve or reject them
- **CLI / MCP:** `acc memory unassigned [--json]`, `acc memory unassigned register <folder>`, `acc sync [repo]`, `acc memory approve|reject <id>`
- **Settings:** Only a folder that still exists on this machine can be registered. ACC replaces it by its git root. Only confirmed memories go into new sessions by default
- **Limits:** The sessions are moved by `register`. Running the import again does not move them, because it finds them by id and adds nothing. Run the import again later only to pick up conversations that are new since the last run. The LLM tier for the moved sessions waits for `acc memory extract` and the daily limit

## 7. Install hooks for new sessions

From now on, hooks record each new session as it happens. `--all` covers every registered repo. By default it installs for Cursor and Kiro. Name the other tools with `--target`.

```sh
acc hooks install --all
acc hooks install --all --target cursor,kiro,claude-code,codex
acc hooks status
```

- **Where to open:** [Sessions](/sessions), the **Install hooks** button shows when no hook is installed
- **CLI / MCP:** `acc hooks install [ws...|--all] [--target t] [--scope workspace|user] [--dry-run]`, `acc hooks status`
- **Settings:** `--target` accepts `cursor`, `kiro`, `claude-code`, `codex`, comma-separated
- **Limits:** Run `acc hooks install` again after you upgrade the ACC package. See [Hooks and ingest](./hooks.md)
