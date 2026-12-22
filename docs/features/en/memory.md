---
title: Long-term memory
order: 8
icon: db
summary: ACC long-term memory: extraction from sessions, review, search, injection into new sessions, the graph, project profiles and every `acc memory` command.
---

# Long-term memory

Memory stores the decisions, fixes, conventions, lessons and system knowledge that ACC extracts from agent sessions. Everything lives in `~/.acc/acc.db`, on this machine only. Handoff ([Handoff](./handoff.md)) answers "where did I leave off", memory answers "what do we already know". This page describes exactly what the code does.

## Memory entries, types and statuses

Description: an entry is one self-contained sentence of at most 300 characters (`MEMORY_TEXT_MAX`). Each entry has a type, a scope, a status, `confidence`, `strength`, a recurrence count (`count`), a pinned flag, a `stale` flag and a `conflict` flag.

- Types: `decision`, `fix`, `convention`, `lesson`, `fact`.
- Scope: `global` (every repo) or `repo` (one repo). An entry always records the repo it came from.
- Entry source (`originMethod`): `user`, `agent` (via `memory_save`), `auto-rule`, `llm`, `import`, `home` (shared through a home repo).
- Status: `active` (confirmed), `pending` (unconfirmed), `archived` (hidden, can be restored), `superseded` (replaced by a newer entry), `forgotten` (forgotten, waiting to be deleted).
- Text has `<private>…</private>` blocks removed and secrets masked before it is stored.

Initial status: an entry with evidence (a fix whose rerun passed, a fact read from code, an explicit "ghi nhớ…/remember…" statement, `memory_save`) starts as `active`. An entry inferred by the LLM without evidence starts as `pending`, and becomes `active` when a second session sees it again.

- **Where to open:** [Memory](/memory) in the main menu.
- **CLI / MCP:** `acc memory list [--repo <id>] [--scope global|repo] [--type t] [--status s|all] [--pinned] [--limit n] [--json]`, `acc memory show <id> [--json]`, `acc memory status`.
- **Settings:** none. By default `acc memory list` returns 100 entries.
- **Limits:** you can type the first 12 characters of an id. `acc memory status` prints entry counts by status, the number of entries waiting for review, the number of pairs to compare and the switches for each repo.

## Add, edit, review, pin, merge

Description: manage entries by hand. Add a new entry, edit the sentence (each edit creates a version), approve or reject pending entries, archive, restore, pin. When you merge two entries, the merged entry keeps the sources and the recurrence count, and the other entry becomes `superseded`.

- **Where to open:** [Memory](/memory), the **Add memory** button and the buttons on each row. The detail page `/memory/[id]` has an edit form and a merge box.
- **CLI / MCP:** `acc memory add "<text>" [--type decision|fix|convention|lesson|fact] [--scope global|repo] [--repo <id>] [--pending]`, `acc memory edit <id> [--text "<text>"] [--type t] [--scope s] [--repo <id>]`, `acc memory approve|reject|archive|restore|forget <id>`, `acc memory pin|unpin <id>`, `acc memory merge <keep-id> <fold-id> [--text "<text>"]`. Agents use `memory_save`.
- **Settings:** none.
- **Limits:** `acc memory add` defaults to type `fact`; the scope is `repo` when run inside a registered repo, otherwise `global`. Scope `repo` needs `--repo` or a run inside a repo. If the new entry contradicts an `active` entry, it waits for review; if it matches an existing entry, it is merged into that entry. The web page has bulk actions (approve, reject, pin, archive, forget, restore).

## Extraction from sessions

Description: ACC reads the new part of a session since the previous run and creates entries. There are two tiers. The rule tier always runs and needs no network: it finds evidenced fixes (a failing command, then a file edit, then the same command passing), finds "ghi nhớ…/remember…" sentences in prompts, and reads facts from the repo's code and config. The LLM tier uses the CLI of the tool that created the session (Kiro or Cursor), reads a secret-masked excerpt of at most 8 KB, returns at most 8 entries, and `confidence` is capped at 0.7.

A session is due when it has ended or been interrupted, or when about one hour of new data has accumulated. Sessions under 3 turns are skipped. `tick` and ingest start a background process `acc memory extract --auto` by themselves; hooks never wait for it. Only one process runs at a time (lock file).

- **Where to open:** the run log is in [Memory → Settings](/memory/settings), section **Extraction log**. The number of sessions waiting is on the **Memory status** card on the same page.
- **CLI / MCP:** `acc memory extract [--session <id>] [--no-llm] [--llm-cap kiro=n,cursor=n]`, `acc memory runs [--limit n] [--json]`, `acc memory maintain`. `acc sessions import ... --extract [--no-llm] [--llm-cap kiro=10,cursor=5]` extracts right after importing chat history.
- **Settings:** `acc memory llm kiro|cursor|off [--repo <id> | --all]` chooses the CLI that reads sessions (default: the session's own tool). The default quota is 20 LLM calls per tool per day (`DEFAULT_DAILY_LLM_LIMIT`), adjustable in Settings → Memory (0 to 500). The environment variable `ACC_NO_MEMORY_EXTRACT` turns off the automatic background start.
- **Limits:** if the CLI is missing, not logged in or the quota is used up, that session runs the rule tier only. An LLM call that failed or was unavailable is not repeated for the same session within 30 minutes. Each LLM call has a 180-second timeout. Each batch handles at most 20 sessions. `--no-llm` runs the rule tier only; `--llm-cap` sets an extra ceiling on calls for that run alone. The daily quota has no CLI command and can only be changed in the dashboard.

## Backfill

Description: re-extract old sessions, newest first. Use it after importing chat history or when you have just turned memory on for a repo.

- **Where to open:** none (CLI only).
- **CLI / MCP:** `acc memory extract --backfill [--days 30] [--no-llm] [--llm-cap cursor=5]`.
- **Settings:** `--days` defaults to 30. The daily LLM quota still applies.
- **Limits:** the output prints the number of sessions read, the number of entries created by the rule tier, the number of LLM calls, the number of errors, and the number of sessions left for the next day or because a cap was hit. It only reads sessions still inside the content retention window. If another extraction is running, the command returns "another extraction is already running".

## Assign sessions to memory sources (sources backfill)

Description: match memory sources saved by agents that have no session yet with the `memory_save` call that wrote them, using the same time window as the assignment of recall events to sessions. As a result, a memory saved by an agent shows the session that created it.

- **Where to open:** none (CLI only).
- **CLI / MCP:** `acc memory sources backfill [--dry-run]`.
- **Settings:** none.
- **Limits:** `--dry-run` only prints the plan. The output prints the number of sources without a session, the number matched, the number skipped and the number updated, plus each source, memory and session pair. Any subcommand other than `backfill` prints the usage.

## LLM review

Description: the LLM reads `pending` entries and tags each one `keep`, `merge`, `rewrite` or `reject`, with a reason. It changes no status; you decide. Each call handles a batch of at most 25 entries.

- **Where to open:** [Memory](/memory), tab **To review**, section **LLM review**. You can filter by tag, select several entries to approve or reject (**Reject (archive)**), use the rewritten sentence (**Use this text**) and **Merge now**.
- **CLI / MCP:** `acc memory review [--repo <id>] [--dry-run] [--again] [--tool kiro|cursor] [--json]`, `acc memory review apply <id>` (applies the rewrite or merge the LLM proposed).
- **Settings:** `--tool` forces Kiro or Cursor. Review has its own quota: `acc memory auto-review ... --limit n`, default 20 per tool per day.
- **Limits:** `--dry-run` prints the plan (number of entries, number of calls, runs used today) and the first prompt, without calling the LLM. `--again` re-reviews entries that already have a current tag. If the run is blocked (quota used up, CLI missing), the command prints the reason. A command that stops partway reports the number of entries still not reviewed.

## Background auto-review

Description: ACC runs the LLM review in the background for every repo that has this mode on. There are four values: `off` (disabled), `tag` (only store the tag, every entry stays `pending`), `apply` (follow the tag), `inherit` (follow the global switch). In `apply` mode: `keep` approves, `reject` archives (does not delete), `rewrite` applies the new sentence and then approves, `merge` merges into the target entry. It never creates a rule or a skill.

- **Where to open:** [Memory → Settings](/memory/settings), section **Automatic review of pending memories** (global) and the **Per repo** table.
- **CLI / MCP:** `acc memory auto-review off|tag|apply|inherit [--repo <id> | --all] [--limit n]`, `acc memory review --auto` (one pass now; the job `tick` starts).
- **Settings:** default `off`. `--limit` is the number of reviews per tool per day (0 to 1000 in the CLI, 0 to 500 in the dashboard), default 20. `inherit` can only be used per repo.
- **Limits:** an auto-review pass only runs for repos that have it on, when there is work waiting and the tool still has quota; it also stops when the day's extraction quota is used up. A pass that has started is not repeated within 10 minutes. Only one pass runs at a time.

## Injection into new sessions and confirmed-only injection

Description: when a new session starts, the hook prints a block with the handoff, the project profile and the top-ranked memory entries. The block is precomputed in the background and written to `~/.acc/memory-inject/<repo>/<branch>.txt`; the hook only reads the file, does not touch SQLite, and does not search or embed. Each entry prints as one line `- (type) text [mem:<first 12 characters of id>]`. A `pending` entry carries the label `chưa xác nhận`.

The **Only inject confirmed memories** switch (on by default) makes the session-start block, `resume_context` and `memory_search` return only `active` entries. When it is off, `pending` entries are returned, ranked lower and labeled. `memory_search` can still fetch pending entries with `includePending`.

- **Where to open:** [Memory → Settings](/memory/settings): the **Session-start block** card shows the size of each part per repo and the **Only inject confirmed memories** switch. The per-repo injection switch is on the Memory tab of the repo page.
- **CLI / MCP:** `acc memory inject on|off [--repo <id> | --all]`, `acc memory confirmed-only on|off [--repo <id> | --all]`, `acc memory inject show [--repo <id> | --all] [--branch <name>]`, MCP `resume_context` (also returns the profile and top entries).
- **Settings:** `defaults.inject` in `acc.config.yaml` (`on` or `off`, default `off`) decides for repos that have not set their own. A repo's switch wins over the global switch (`--all`).
- **Limits:** 4096 bytes in total: handoff 2048, profile 512, memory 1536 and at most 8 entries; anything over is cut from the end. The block is refreshed after every `acc memory` command that changes its content and after every write of the handoff file. Turning off memory for a repo (`acc memory off`) injects nothing for that repo. A repo in project-only mode (see [Project-only mode](./workspaces.md#project-only-mode)) gets only its own memories plus the global ones it kept; `memory_search` and `resume_context` follow the same rule.

## Search: keyword, vector and hybrid

Description: search uses FTS5 (BM25, Vietnamese diacritics removed) and, when enabled, adds meaning-based search with vectors. One ranker is shared by the session-start block, `memory_search`, `acc memory search` and `resume_context`. Score = 0.35 search + 0.20 same repo + 0.15 entity match + 0.10 confidence + 0.10 strength + 0.05 type + 0.05 recency. Pinned entries always come first, `pending` entries are multiplied by 0.7, and entries that only mention `<outside>/` paths are multiplied by 0.6. `archived`, `forgotten` and `superseded` entries are never candidates.

Vectors use the model `Xenova/multilingual-e5-small` (384 dimensions, about 135 MB, downloaded once into `~/.acc/models/`) and the `sqlite-vec` extension, and run entirely on this machine. When the model or `sqlite-vec` is missing, or the switch is off, search uses keywords only and reports no error.

- **Where to open:** the search box in [Memory](/memory). The **Hybrid search** card in [Memory → Settings](/memory/settings) has the **Use vectors in search** switch and shows the status of the model, `sqlite-vec`, and the number of vectors stored and waiting.
- **CLI / MCP:** `acc memory search <query> [--repo <id>] [--all] [--type t] [--limit n] [--include-pending] [--json]`, `acc memory embed [--limit n]`, `acc memory vectors on|off|status`, MCP `memory_search`.
- **Settings:** the vector switch is one global switch, on by default (`acc memory vectors on|off`). `acc memory search` returns 8 results by default.
- **Limits:** embedding runs in the background (`acc memory embed --auto`), never inside a hook; by default `acc memory embed` handles at most 2000 entries per run. The first model download may need `NODE_USE_SYSTEM_CA=1` on networks that inspect TLS; ACC sets this variable itself when it downloads. An entry that was just created or edited has no vector yet, so search uses keywords only for that entry. A candidate found by meaning alone must reach a minimum cosine of 0.82, and at most 5 entries. The variable `ACC_NO_MEMORY_EMBED` turns off the automatic embed start.

## Graph

Description: ACC scans the code of registered repos (no LLM) to build entities (repo, package, module, shared library, service) and the edges between them, then links memory entries to the entities they mention. The graph supports ranking, "related entries" and the project profile.

- **Where to open:** [Memory](/memory), tab **Graph** (the **Scan repos** button; click a repo to open its packages, a package to open its modules, a module to see memory entries). The Memory tab of the repo page has a graph for that repo alone.
- **CLI / MCP:** `acc memory graph scan [--repo <id>]`, `acc memory graph show [--repo <id>]`.
- **Settings:** none.
- **Limits:** it scans only when you ask; ACC does not rescan on lockfile changes or daily. The graph shows at most 600 nodes; the rest are trimmed, and you can pick one repo to see it in full. A repo that cannot be scanned is shown with the reason (`skipped`).

## Project profile

Description: a short summary of the repo (stack, structure, build/test commands, related repos), generated when code is scanned, at most 500 bytes. You can write it by hand; a handwritten profile wins over the generated one and is kept across scans. The profile is the middle part of the session-start block.

- **Where to open:** [Workspaces](/workspaces) → pick a repo → tab **Memory**, section **Project profile** (**Edit**, **Back to generated**, **Scan code**). The table of every repo's profile is in [Memory](/memory), tab **Graph**.
- **CLI / MCP:** `acc memory profile show|set "<text>"|clear [--repo <id>]`.
- **Settings:** none.
- **Limits:** if there is no profile yet, run `acc memory graph scan`. When injected into a session, the profile is cut to 512 bytes.

## Promote to a rule or skill

Description: a `convention`, `decision` or `lesson` entry that appears in at least 3 sessions (as source, injected or searched) is suggested on the **To review** tab. When you accept, ACC writes a disabled draft (`enabled: false`) to `registry/rules/base/<id>.md` or `registry/skills/<id>/SKILL.md`, and links it to the entry. The entry stays `active`; when you enable the draft in Library, the entry is archived so the same content is not injected twice, and it is restored if you disable the draft (only if the promotion itself archived it). Default suggestion: `lesson` becomes a skill, `convention` and `decision` become a rule.

- **Where to open:** [Memory](/memory), tab **To review**, section **Could be a rule or a skill** (**Promote to rule**, **Promote to skill**, **Not now**) and the **Promoted drafts** list.
- **CLI / MCP:** `acc memory promote [--repo <id>]` (lists suggestions), `acc memory promote <id> --rule|--skill [--id <draft-id>]`, `acc memory promote <id> --dismiss`.
- **Settings:** the threshold of 3 sessions is a constant in the code (`PROMOTE_MIN_SESSIONS`).
- **Limits:** the entry must be `active` and one of the three types above. ACC does not enable the draft by itself and syncs nothing. If `--id` matches an existing file, ACC adds a numeric suffix. The command writes into the ACC registry you are using, not into the repo you are working in. When it prints its result, the CLI says the entry "is archived", but the code only archives the entry after the draft is enabled.

## Import and export

Description: import entries from a file or from a repo's rules, and export everything to JSON or Markdown. Import always previews and writes nothing until you confirm; duplicate entries are merged, not added twice. For the order to run imports on a new machine, see [First-time setup](./first-setup.md).

- **Where to open:** [Memory](/memory), the **Import and export** button: the **Import** panel (pick a file or paste text, **Preview**, then **Import**) and the **Export** panel.
- **CLI / MCP:** `acc memory import <file> [--format markdown|acc-json|agentmemory] [--scope s] [--type t] [--repo <id>] [--yes]`, `acc memory import --from-repo [<id>] [--yes]` (reads the repo's `AGENTS.md`, rules and steering), `acc memory export [--repo <id>] [--format json|md] [--all] [--output <file>]`.
- **Settings:** none.
- **Limits:** without `--yes` the CLI only prints a preview (the first 40 lines at most) and writes "Nothing written". Rule files default to type `convention`, other sources default to `fact`. JSON keeps versions, sources and scores and can be re-imported as is; Markdown is for reading only. Export takes `active` and `pending` by default; `--all` adds `archived` and `superseded`; `forgotten` entries are never exported. `--output` writes the file with permission 0600.

## Shared memories (home repo)

Description: a [home repo](./workspaces.md) can carry memories for a group of repos. `memory/global.jsonl` holds memories that belong to no repo and `memory/<manifest id>.jsonl` holds those of one repo, one memory per line in the record shape of `acc memory export --format json`. `acc home add` and each `acc home pull` read the files and add every new line as an `active` entry with source `home`: a repo memory goes to the local workspace that matches the manifest, a global one stays global. Only the `id`, `text` and `type` of a line are used; the status, pin, confidence and scope of an entry are decided on this machine, and the text is redacted like any other entry. A line is added once: a text this machine already has (your own entry, or one added from the home before) is left as it is, and an entry you forgot is not brought back. An entry whose line was deleted from the file is forgotten (it stays 30 days like any forgotten entry). `acc home memory propose` goes the other way: it writes your `active` entries into the checkout so you can review, commit and open a pull request with your own tools.

- **Where to open:** [Memory](/memory), filter **Source** = `home`. The detail page shows the source of an entry.
- **CLI / MCP:** `acc home memory propose [<id>] [--workspace <ws>] [--global]`, `acc home memory import [<id>]`. Both are described in [CLI](./cli.md). `memory_forget` on a `home` entry only flags it for review, like any entry the agent did not save in this chat; to remove it for everyone, delete its line in the home repo.
- **Settings:** `memory.publish` in `acc.home.yaml`: `off` (default) or `confirmed`. `acc home memory propose` does nothing while it is `off`.
- **Limits:** `propose` offers only `active` entries (never `pending` ones), never an entry that came from a home, never a repo entry of a workspace that matches no manifest, and never a line that is already in the file (same id, or same type and text). A line keeps the export record shape with versions, sources and entities left empty and the pin, stale, conflict and delete flags cleared; the manifest id replaces the local folder name. Texts are redacted again before they are written. Lines of a repo this machine has no workspace for wait until `acc sync <repo>` registers it and `acc home memory import` runs. A file larger than 1 MiB, more than 2000 lines in a file, a bad line, or a file named after a manifest the home does not have is skipped with a warning. A file or folder that links outside the home is never read or written. ACC never commits or pushes the home.

## Unassigned sessions

Description: a session imported from chat history but run in a folder that belongs to no registered repo is put in `unassigned` and has no memory yet. Register that folder and the sessions are assigned to the new repo; the rule tier reads them right away, and the LLM tier queues them according to the quota.

- **Where to open:** [Memory → Settings](/memory/settings), section **Imported sessions in unknown folders** (the **Register workspace** button). The **Show unassigned** filter in [Memory](/memory) shows the entries of this area.
- **CLI / MCP:** `acc memory unassigned [--json]`, `acc memory unassigned register <folder>`.
- **Settings:** none.
- **Limits:** only a folder that still exists on this machine can be registered (the folder is replaced by its git root if there is one). The **With 3+ turns** column shows how many sessions have enough turns to extract. ACC writes nothing into that folder.

## Doctor

Description: reports the state of memory: entry counts by status, the number of repos with memory and injection on, the queues (due sessions, entries waiting for review, pairs to compare, promote suggestions, entries an agent asked to delete, unassigned sessions), today's LLM call count, the graph, the vectors and the most recent runs.

- **Where to open:** [Memory → Settings](/memory/settings), the **Memory status** card (the same numbers as the CLI).
- **CLI / MCP:** `acc memory doctor [--json]`, `acc memory runs [--limit n] [--json]`.
- **Settings:** none.
- **Limits:** `acc memory runs` shows 20 rows by default. Doctor is read-only and fixes nothing.

## Usage statistics and recall log

Description: each time an entry is given to an agent, one row is written to the recall log, with the recall path (`hook-start`, `hook-prompt`, `mcp-search`, `resume_context`), rank, score and session. From that log ACC computes which entries are recalled often, for how many sessions, and which entries were never recalled (candidates for archiving). Being recalled does not prove the agent followed it.

- **Where to open:** [Memory](/memory), tab **Recall log** (section **Used by agents** and the log table). The entry detail page has **When it was recalled** and **How agents used it**. The session detail page in [Sessions](/sessions) has a **Memory loaded** section.
- **CLI / MCP:** no dedicated command; `acc memory show <id>` prints "recalled N times".
- **Settings:** none.
- **Limits:** the recall log is kept for 90 days (`RECALL_RETENTION_DAYS`); older rows are removed during maintenance or by `acc memory purge`. ACC does not archive never-recalled entries by itself.

## Versions

Description: each edit of an entry (by you, by an agent, by a merge or by the LLM) creates a version with the old text, the editor and the reason. Restoring a version creates a new version with that text.

- **Where to open:** `/memory/[id]`, section **Versions** (the **Restore this version** button), from the entry's link in [Memory](/memory).
- **CLI / MCP:** `acc memory versions <id>`, `acc memory restore-version <id> <version>`.
- **Settings:** none.
- **Limits:** the edit button on the web lets you enter a reason (**Why (optional)**). Permanently deleting an entry also deletes its versions.

## Duplicate and conflicting pairs

Description: when a new entry is close to or the opposite of an older entry, ACC opens a "pair". ACC handles clear cases by itself: nearly identical entries are merged; clearly opposite polarity makes the new entry `pending` with a conflict label. Ambiguous cases need the LLM; if the LLM is off or its quota is used up, the pair sits in **Needs a look**. ACC never overwrites by itself: when you choose **Replace with new**, the old entry becomes `superseded`.

- **Where to open:** [Memory](/memory), tab **To review**: the groups **Conflicts**, **Needs a look** (buttons **Keep both**, **Keep current**, **Merge**) and **May be out of date** (entries that mention a file or folder no longer in the repo; buttons **Still true**, **Archive**).
- **CLI / MCP:** `acc memory pairs prune [--kind review|replace|contradiction] [--dry-run]` closes pairs in which one entry is no longer alive (archived, superseded or forgotten).
- **Settings:** none.
- **Limits:** a pair in which both entries are alive is always kept open. `--dry-run` only reports how many pairs would be closed. `acc memory status` and doctor count the pairs waiting.

## Maintenance, decay and automatic archiving

Description: once a day (about every 23 hours, called by `tick`) ACC tidies memory. `fix` and `lesson` entries fade by `strength = exp(-days / 365)` counted from the last use; below 0.1 they are archived. `decision`, `convention`, `fact` and pinned entries do not fade. A `pending` entry nobody touches for 14 days is archived. An entry that mentions a file or package that has disappeared is marked `stale`. A `forgotten` entry past its time is deleted for good. No `active` entry is deleted automatically.

- **Where to open:** no dedicated screen; `archived` entries are in [Memory](/memory), tab **Archive**.
- **CLI / MCP:** `acc memory maintain`.
- **Settings:** the thresholds (365 days, 0.1, 14 days) are constants in the code.
- **Limits:** `acc memory maintain` prints the number of entries faded, archived, marked `stale` and deleted. An `archived` entry can be restored with `acc memory restore <id>`.

## Forget and the 30-day trash

Description: "forget" moves an entry to `forgotten`: hidden from search, the injected block and export, but restorable for 30 days. After that ACC deletes it for good. You can also delete at once, with no undo, together with the entry's versions and recall log.

- **Where to open:** [Memory](/memory): the **Forget** and **Delete for good** buttons on each entry; the **Archive** tab has a **Purge forgotten now** button.
- **CLI / MCP:** `acc memory forget <id>`, `acc memory forget <id> --now`, `acc memory restore <id>`, `acc memory purge`. Agents use `memory_forget`.
- **Settings:** none. The 30-day period is `FORGET_RETENTION_DAYS`.
- **Limits:** `acc memory purge` deletes `forgotten` entries past their time and old recall log rows. The web page shows a confirmation box before forgetting or deleting. The `forgotten` status is visible on the **Archive** tab with the status filter.

## Corrections

Description: a correction is a record that a person told an agent "that was wrong, this is right". It is not a memory: it is stored in its own table `rule_corrections` with the two sentences, the rule it concerns (when one matches), the files and the session. Three paths add one. The MCP prompt `correct` (for example `/mcp__agent-control-center__correct` in Claude Code) makes the agent restate the mistake and call `record_correction` (method `prompt`). An agent can call `record_correction` by itself (method `tool`). When a repo keeps session content, the rule tier of extraction also reads prompts that start with `/correct`, `correction:`, `sửa lại:` or `sai rồi` (method `detected`). Write `wrong -> right` (also `=>` or `→`) after the marker to fill both sides; without the arrow the whole text is the `right` side. A marker inside a code fence is ignored. A detected prompt is not stored again when the agent already recorded a correction in the same session within 10 minutes after it. Detected corrections carry no rule yet, and they follow the same rules as extraction: a session under 3 turns, or a repo with memory off, is skipped.

- **Where to open:** the **Audit** tab of [Library › Rules](/library/rules?tab=audit) lists them under the findings (newest first, with the count per rule and a link to the session), and so does the **Audit** section of a rule page. In the terminal use `acc rules corrections`.
- **CLI / MCP:** `acc rules corrections [--workspace <id>] [--rule <id>] [--since 30d] [--limit n] [--json]`; MCP `record_correction`.
- **Settings:** `acc content on` for detection from prompts. Corrections are kept for the telemetry retention (180 days by default), are removed by `acc sessions prune --all`, and move with the repo on `acc workspace merge`; `acc workspace delete` takes them to the trash with the workspace.
- **Limits:** each side is at most 300 characters, cleaned like a memory (`<private>` removed, secrets redacted), at most 10 paths. A correction is never turned into a memory by itself. `acc rules audit` splits each rule into statements and counts the corrections of the last 30 days per statement (by the share of the correction's keywords found in the statement), so the rules people keep correcting come first.

## Memory MCP tools
Description: agents read and write memory through three ACC MCP tools. They return an empty result with a reason instead of an error when ACC is off for the repo, the database is missing or memory is off.

| Tool | Parameters | Behavior |
| --- | --- | --- |
| `memory_search` | `query`, `repo`, `type`, `limit`, `includePending` | Returns entries of the current repo plus `global` entries, with id, type, status, `confidence`, score, source and the `chưa xác nhận` label. Default 5 results, maximum 20. Each result is written to the recall log with path `mcp-search`. |
| `memory_save` | `text`, `type`, `scope`, `entities` (at most 10) | Saves an `active` entry with source `agent`. A contradicting entry waits for a person to confirm; content that already exists is merged. |
| `memory_forget` | `id` (full id, first 12 characters or the form `mem:<id>`) | An entry saved by that same connection is forgotten at once. Any other entry is only marked "asked to delete" for a reviewer. |

`resume_context` also returns the project profile and the top entries when memory is on for the repo.

- **Where to open:** none (agents call through MCP). Entries an agent asked to delete appear on the **To review** tab of [Memory](/memory) with the label **Agent asks to delete**.
- **CLI / MCP:** `memory_search`, `memory_save`, `memory_forget`, `resume_context`.
- **Settings:** `acc memory on|off [--repo <id> | --all]` turns memory on or off for a repo (on by default). The `session-handoff` rule already tells agents to call these tools.
- **Limits:** text is at most 300 characters and contains no secrets. The entry's session source is stored as the tool's most recent running session in the repo, because the MCP server does not know which session it is serving.

## Memory page

Description: where you manage the memory of every repo. It has five tabs: **All**, **To review**, **Archive**, **Graph**, **Recall log**. The list is paged at 50 rows.

- **Where to open:** [Memory](/memory) in the main menu.
- **CLI / MCP:** see the other sections of this page (`acc memory ...`).
- **Settings:** filters are kept in the URL: text search, repo, scope, type, status, source (`user`, `agent`, `auto-rule`, `llm`, `import`), tool, **Since**, **Pinned only**, **Show unassigned**. Table columns: type, text, where, `confidence`, recurrence count, recall count, updated.
- **Limits:** the **To review** tab combines entries waiting for review, pairs that need a look, stale entries and promote suggestions; the number badge on the tab is their total. `unassigned` entries are hidden unless **Show unassigned** is on. Name-masking mode in [Display](/settings/display) masks entry text.

## Entry detail page

Description: the page `/memory/[id]` shows one entry in full: text and status, scores (`confidence`, `strength`, recurrence count), creator, creation time and last use, sources (links to the session and turn; a session older than 30 days shows "session no longer kept" but the entry stays), versions, entities, related entries, recall history and promotions.

- **Where to open:** click an entry in [Memory](/memory); the URL looks like `/memory/<id>`.
- **CLI / MCP:** `acc memory show <id> [--json]`.
- **Settings:** none.
- **Limits:** from this page you can edit (**Edit**, **Save as a new version**), change the scope, merge another entry into it (**Merge another memory into this one**), restore a version, pin, and forget. A replaced entry shows **Replaced by**; a forgotten entry shows the date it is deleted for good (**Purged for good on**).

## Repo Memory tab

Description: exactly what an agent sees when working in that repo: the repo's entries plus `global` entries, the project profile, recently injected entries and the repo's graph.

- **Where to open:** [Workspaces](/workspaces) → pick a repo → tab **Memory**.
- **CLI / MCP:** `acc memory list --repo <id>`, `acc memory on|off [--repo <id>]`, `acc memory inject on|off [--repo <id>]`.
- **Settings:** the **Memory for this repo** switch (when off, extraction and injection stop for the repo; `global` entries from other repos are not injected here either) and **Inject at session start** (puts the profile and top entries into a new session).
- **Limits:** the list is shortened, with a "Showing {n} of {total}" line and an **Open in Memory** button to see all. A handwritten profile is limited to 500 bytes.

## Per-repo and global switches

Description: every memory switch has two layers: the repo's own value, then the global value (`--all`), then the built-in default. A row the repo does not set takes the global value.

- **Where to open:** [Memory → Settings](/memory/settings), the **Per repo** table (the **Memory** switch, session-reading CLI, quota, auto-review, review quota). See also [Settings](./settings.md).
- **CLI / MCP:** `acc memory on|off [--repo <id> | --all]`, `acc memory inject on|off [--repo <id> | --all]`, `acc memory confirmed-only on|off [--repo <id> | --all]`, `acc memory llm kiro|cursor|off [--repo <id> | --all]`, `acc memory auto-review off|tag|apply|inherit [--repo <id> | --all] [--limit n]`.
- **Settings:** defaults: memory on, inject follows `defaults.inject` (default `off`), `confirmed-only` on, `llm` follows the session's tool, `auto-review` `off`, quotas 20 and 20.
- **Limits:** the commands above need `--repo <id>`, `--all` or a run inside a registered repo; otherwise the command reports an error. After a change, the session-start block is rewritten. `acc memory llm auto` returns the session-reading CLI to the default (follow the session's tool); this value is not in the usage line.

## Not yet available

- Automatic graph rescan when a lockfile or `package.json` changes, or every day: the code only scans when you call `acc memory graph scan` or press the **Scan repos** button.
- The LLM rewriting the project profile when there are 5 or more new entries or every week: the profile is only generated from code or written by hand.
- A "Memory created from this session" section on the session detail page: the page only has the **Memory loaded** section. An entry's source still leads back to the session from `/memory/[id]`.
- The optional lightweight embedding model `all-MiniLM-L6-v2`: the code only uses `multilingual-e5-small`.
- A CLI command to set the daily extraction LLM quota (`daily_llm_limit`): it can only be changed in Settings → Memory.
