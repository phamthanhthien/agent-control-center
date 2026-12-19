---
title: MCP
order: 13
icon: plug
summary: Reference for the ACC MCP server (acc mcp serve): each tool, resource, prompt, the gateway, how a repo is chosen, the mcp_calls log and how the entry is written for each agent.
---

# MCP

ACC runs an MCP server over stdio (`acc mcp serve`, server name `agent-control-center`, declared version `0.0.0`). Agents call it to get rules, skills, prompts, handoff, memory and Spec Kit status. Every tool returns one `text` block that holds JSON. Every tool writes one row to `mcp_calls`. This page lists the 31 tools in `packages/mcp/src/server.ts`, then the resources, prompts, gateway, how a repo is chosen and how the config is written for each agent.

## `get_rules`

Description: returns the rules that apply to a file. `always` rules come without a body (it is already in the repo files). Result: `{ rulesVersion, rules: [{ id, title, activation, project?, body? }] }`. `project` is the workspace id of a repo-specific rule. `body` is present only when `path` is passed and the rule is not `always`. A rule this workspace loads on demand (see [Workspaces](./workspaces.md)) always comes with its full body and `loading: "on-demand"`, because no file holds it.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `path` | string, optional | Path of the file about to be touched. `glob` rules match by `globs`, `always` and `auto` rules always match, `manual` rules never match. Without `path`, every rule except `manual` is returned, without a body. |
| `tags` | string[], optional | Keep rules that share at least one tag. |
| `target` | string, optional | Only rules that apply to this adapter (`targets.include/exclude`). |

- **Where to open:** None. The `acc-bootstrap` rule tells the agent to call this tool before planning or editing code. The call count shows on the rule detail page and in [Health](/settings/health).
- **CLI / MCP:** MCP `get_rules`, resource `acc://rules/<id>`. Closest CLI: `acc rule list`.
- **Settings:** the rule switch (`acc rule on|off|inherit`) decides which rules appear. `defaults.contentMode` (`files`, `hybrid`, `mcp-only`) decides which rules live in files and which are only fetched through MCP.
- **Limits:** rule bodies are cut at 800 characters with `…` added (a rule loaded on demand is not cut). Only rules enabled for the session's repo are returned.

## `get_skill`

Description: returns one skill by id, with the full body, or up to 5 skills at once with `ids`. Result for `id`: `{ rulesVersion, name, description, body, speckit? }`, or `{ rulesVersion, error: "unknown skill <id>" }`. Result for `ids`: `{ rulesVersion, skills: [...], notLoaded? }`. `skills` has one entry per id in the order asked (repeats dropped), each the same as the single result without `rulesVersion`, or `{ id, error }` for an unknown skill. Ids after the fifth are not loaded and are listed in `notLoaded`. `speckit` (`source`, `version`, `sourcePath`) is present when the skill was installed in the repo by Spec Kit.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `id` | string, optional | Skill name (`name`). |
| `ids` | string[], optional | Up to 5 skill names, loaded in one call. When it is not empty, `id` is ignored. With neither, the answer is `{ error }`. |

- **Where to open:** None. The call count shows on the skill detail page, in the MCP usage section ([Skills](/library/skills)).
- **CLI / MCP:** MCP `get_skill`, `get_prompt`, resource `acc://skills/<name>`. To find the id first, call `find_skill`. CLI: `acc skill list`.
- **Settings:** the skill switch (`acc skill on|off|inherit`).
- **Limits:** Spec Kit skills are read from the repo files at call time, so a Spec Kit upgrade takes effect at once, with no restart. If the source file is missing, `body` is `Source file <path> is missing. Run acc sync.`

## `search`

Description: deprecated, kept for one release; use `find_skill`, `find_rule` or `find_mcp`. It searches the registry's rules, skills and prompts with the FTS index. Result: `{ hits: [{ id, kind, title, description, snippet }] }`, at most 20 rows, best match first. `description` is the front-matter description (for a rule without one, its first line), cut to 200 characters, or an empty string. `snippet` is about 30 words of plain text around the match. The index in `acc.db` is the one `find_skill` uses and is rebuilt only when the content changed. Agent roles are not part of this tool.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `query` | string, required | Keywords. Accents are ignored and `đ` counts as `d`, in the query and in the indexed text, so `thiết kế`, `thiet ke` and `THIẾT KẾ` give the same hits. Then only words made of `a-z` and `0-9` are used, each matched by prefix, and every word must match. If no word is left, `hits` is empty. |
| `kind` | string, optional | `rule`, `skill` or `prompt`. |

- **Where to open:** None. The UI has its own search box at [Search](/search).
- **CLI / MCP:** MCP `search`.
- **Settings:** none.
- **Limits:** at most 20 hits. Characters other than letters and digits are dropped from the query (CJK and other non-Latin words are not searchable). The snippet is cut from the indexed text, so `đ` shows as `d` in it. To read the full content, call `get_skill`, `get_prompt` or a resource.

## `find_skill`

Description: finds a skill (a how-to for a task: a workflow, a framework, a tool). The agent calls it before starting a task type it has no skill loaded for, and before saying no skill exists. Result: `{ hits: [{ id, kind: "skill", title, description, snippet, delivery, source }], hint? }`. A hit has no body: load it with `get_skill`. `description` is cut to 200 characters. `snippet` is about 30 words around the match. `delivery` is `native` when the skill is a file in the agent's repo and `gateway` when this workspace loads it on demand. `source` is `registry`, `library` or `speckit:<source>`. `hint` says what to try when nothing matched.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `query` | string, optional | Keywords, matched like `search` (accents ignored, prefix match, every word must match). An empty query lists the skills by name. |
| `queries` | string[], optional | More queries in the same call, at most 5 in all with `query`. The results are merged and repeats are dropped. |
| `limit` | integer 1 to 20, optional | Hits to return. Default 8. |

- **Where to open:** None. The `acc-bootstrap` rule names the finders once the gateway is on for a workspace.
- **CLI / MCP:** MCP `find_skill`, then `get_skill`. CLI: `acc skill list`.
- **Settings:** the skill switch and project-only mode decide which skills can be found, as for `get_skill`.
- **Limits:** the index holds one copy of the content per workspace and is rebuilt only when the registry, the library, the project rules, `roles.yaml`, the switches, the project-only setting or the on-demand choices changed. Only letters and digits are searchable. Answers empty when ACC is off for the repo.

## `find_rule`

Description: finds a rule by topic when the agent is not touching a file yet ("is there a rule about X"). Result: `{ hits: [{ id, kind: "rule", title, description, snippet, delivery, source }], hint? }`. A hit has no body, so a search costs about 60 tokens per hit: read the rules for a file with `get_rules`, or one rule with the resource `acc://rules/<id>`. `source` is `registry`, `library` or `project` (a rule of this repo only).

| Parameter | Type | Meaning |
| --- | --- | --- |
| `query` | string, optional | Keywords, matched against the title, description and body. An empty query lists the rules by title. |
| `queries` | string[], optional | More queries, at most 5 in all. |
| `limit` | integer 1 to 20, optional | Default 8. |
| `path` | string, optional | Keep the rules that apply to this file, with the same match as `get_rules` (`glob` rules by `globs`, `always` and `auto` rules always, `manual` never). |

- **Where to open:** None. See [Library › Rules](/library/rules).
- **CLI / MCP:** MCP `find_rule`, then `get_rules`. CLI: `acc rule list`.
- **Settings:** the rule switch, project-only mode and the load-on-demand choice (`delivery: gateway`).
- **Limits:** `get_rules` stays the entry point that works by path. A rule is found only when it is on for the repo.

## `find_agent`

Description: finds an agent role, a preset such as a planner, reviewer or explorer, for a sub-task. A role comes from `registry/agents/*.md` with the machine, team and workspace layers of `roles.yaml` applied. It is not an agent program such as `kiro` or `claude`: `start_session` takes those. Result: `{ hits: [{ id, kind: "agent", title, description, snippet, delivery, source }], hint? }`. `delivery` is `native` when `acc sync` writes the role as a Claude Code agent file in this workspace, else `gateway`. `source` is the layer that set the description: `registry`, `team`, `machine` or `workspace`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `query` | string, optional | Keywords, matched against the role name, role type and description. An empty query lists the roles by title. |
| `queries` | string[], optional | More queries, at most 5 in all. |
| `limit` | integer 1 to 20, optional | Default 8. |

- **Where to open:** None. See [Agents](./agents.md).
- **CLI / MCP:** MCP `find_agent`, then `get_agent`. CLI: `acc agent` (see [Agents](./agents.md)).
- **Settings:** `roles.yaml` (`enabled: false` hides a role).
- **Limits:** the instructions of a role are not searched, only its name, type and description. A role that is switched off is not returned.

## `get_agent`

Description: returns one agent role by id. Result: `{ id, roleType, description, body, model, effort, tools, readonly, use }`, or `{ error: "unknown agent <id>" }`. `body` is the role's instructions. `model` and `effort` are the role's own values (a tier such as `strong`, a model id, or `inherit`). `use` says how to use the role from here: `{ native: "<name>" }` when the caller is Claude Code and the role is written as a Claude Code agent file in this workspace, otherwise `{ startSession: { agent, readonly, promptPrefix } }`. `agent` is the program that is calling (`claude`, `kiro`, `cursor`, `codex`) and `claude` when it is not known, `readonly` is the role's setting, and `promptPrefix` is the role's instructions to put in front of the task prompt of `start_session`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `id` | string, required | Role name, as returned by `find_agent`. |

- **Where to open:** None. See [Agents](./agents.md).
- **CLI / MCP:** MCP `get_agent`, `start_session`. CLI: `acc agent show <name>`.
- **Settings:** `roles.yaml`. A workspace opts in to Claude Code agent files with `export: claude-code: true`.
- **Limits:** nothing is started: the tool only reads. `use.native` is set for Claude Code only. When ACC is off for the repo, the answer is `{ error: "ACC is off for this repo." }`.

## `list_prompts`

Description: lists the enabled prompts and skills. Result: `{ prompts: [{ id, title, description, source? }] }`. `source` has the form `speckit:<source>` for Spec Kit skills. No parameters.

- **Where to open:** None. See [Library › Prompts](/library/prompts).
- **CLI / MCP:** MCP `list_prompts`, and an MCP prompt with the same id.
- **Settings:** the skill switch. Prompts have no switch.
- **Limits:** the list mixes prompts (`registry/prompts/`) and skills, and a skill's `title` is the skill name.

## `get_prompt`

Description: returns the body of one prompt or skill. Result: `{ id, title, body }` or `{ error: "unknown prompt <id>" }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `id` | string, required | Prompt id, or skill name. |

- **Where to open:** None. The [Library › Prompts](/library/prompts) page shows the command name for each agent. Codex has no MCP prompts, so it uses this tool.
- **CLI / MCP:** MCP `get_prompt`.
- **Settings:** none.
- **Limits:** prompts are searched first, so on an id clash the prompt wins. `{{name}}` placeholders in the body are returned as written, ACC does not substitute values.

## `sync_status`

Description: the files ACC manages and the number of drifted files for every synced workspace on this machine. Result: `{ rulesVersion, workspaces: [{ id, managed, drift }] }`. No parameters.

- **Where to open:** None. The same data shows in [Workspaces](/workspaces).
- **CLI / MCP:** MCP `sync_status`. CLI: `acc status [repo]`, `acc restore [repo]`.
- **Settings:** none.
- **Limits:** lists every workspace in `acc.db`, not only the session's repo. Without `acc.db`, `workspaces` is empty. `tracked-skipped` files do not count as drift. When ACC is off for the repo, the result is `{ workspaces: [] }`.

## `get_workflow`

Description: the common working steps and skills. Result: `{ steps: ["plan", "implement", "review", "finalize"], skills: [{ id, description }] }`. No parameters.

- **Where to open:** None.
- **CLI / MCP:** MCP `get_workflow`.
- **Settings:** none.
- **Limits:** the step list is fixed in code. `skills` comes from the whole registry and is not filtered by the repo's switches. This is not the Spec Kit flow of a spec, see `workflow_status` and [Spec Kit](./speckit.md).

## `workflow_status`

Description: the Spec Kit stage of each feature in the repo, and the feature the git branch points to. Result: `{ workspace, branch, current, features: [{ featureId, name, stage, tasksDone, tasksTotal, updatedAt }] }`. No parameters.

- **Where to open:** None. The same data shows in the Spec Kit tab of a [Workspace](/workspaces).
- **CLI / MCP:** MCP `workflow_status`, CLI `acc workflow status [workspace] [--json]`.
- **Settings:** none.
- **Limits:** `current` is the feature whose `featureId` equals the part after the last `/` of the branch name, otherwise `null`. It reads only the `specs/` folder. When ACC is off for the repo, the result is `workspace: null, branch: null, current: null, features: []`. The `git` command has a 2 second timeout.

## `resume_context`

Description: the handoff for the repo and current git branch, called at the start of a new session. Result when found: `{ found: true, summary, workspace, branch, status, updatedAt, handoff, since, resumePrompt }` plus `profile` (the project profile) and `memories` (at most 8, each with `id`, `type`, `text`, `status`, `repo?`, `source`, and `unconfirmed: true` with `label: "chưa xác nhận"` when nobody has confirmed it). `since` describes what happened since the agent last wrote the handoff: at most 20 edited files, at most 10 failed commands, the number of turns. When not found: `{ found: false, reason }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `branch` | string, optional | Branch to read, default the current branch. |
| `spec` | string, optional | Split the handoff by spec. |

- **Where to open:** None. The handoff shows on the session and workspace pages, see [Handoff](./handoff.md).
- **CLI / MCP:** MCP `resume_context`. CLI: `acc handoff show|copy|list|write|clear|status`.
- **Settings:** `acc handoff on|off [--workspace <id> | --all]`. Memory for a repo on or off: `acc memory on|off`.
- **Limits:** `reason` can be: ACC is off for the repo, no git repo, no `acc.db` yet (run `acc init`), folder not registered, branch cannot be guessed (pass `branch`), handoff is off, or no handoff for the branch yet. Before reading, the tool also loads the hook events still in the spool. Memories are written to the recall log with the `resume_context` path. When memory is off for the repo, there is no `profile` and no `memories`.

## `save_handoff`

Description: saves a handoff for the next session (which can be another account or tool). Call it when the work is done or when the user says "bàn giao" or "handoff". Result: `{ saved: true, workspace, branch, updatedAt }` or `{ saved: false, reason }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `goal` | string, optional | The goal. |
| `done` | string, optional | What was done. |
| `decisions` | string, optional | Decisions. |
| `next` | string, optional | The next step. |
| `notes` | string, optional | Extra notes. |

- **Where to open:** None. See the result in [Handoff](./handoff.md).
- **CLI / MCP:** MCP `save_handoff`. CLI: `acc handoff write`.
- **Settings:** `acc handoff on|off`.
- **Limits:** each field has sensitive data masked, is trimmed and is capped at 2000 characters, and empty fields are dropped. A field present in the call overwrites that field and the other fields stay as they were. The calling tool is taken from the client name (`kiro`, `cursor`, `claude-code`, `codex`). With no git repo, no `acc.db`, or handoff turned off, the result is `saved: false`.

## `memory_search`

Description: searches long-term memory (decisions, fixes, conventions, lessons from sessions in every tool). Call it on an error, before an architecture decision, or when working in unfamiliar code. Result: `{ memories: [{ id, type, scope, repo?, text, status, confidence, unconfirmed?, label?, pinned?, score, seenIn, source, sources }] }`. `sources` has at most 3 entries `{ method, tool?, at }`. When unavailable: `{ memories: [], reason }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `query` | string, required | What to search for. If empty, it returns `reason: Pass a query.` |
| `repo` | string, optional | Workspace id, default the session's repo. |
| `type` | `decision`, `fix`, `convention`, `lesson`, `fact` | Filter by type. |
| `limit` | integer | Default 5, clamped to the range 1 to 20. |
| `includePending` | boolean | Include unconfirmed memories (label `chưa xác nhận`). |

- **Where to open:** None. Memory shows in [Memory](/memory).
- **CLI / MCP:** MCP `memory_search`. CLI: `acc memory search`.
- **Settings:** each repo can turn memory off and choose to return confirmed memories only (`confirmed_only`). See `acc memory help`.
- **Limits:** by default only confirmed memories are returned. Search combines BM25 and vectors when the model is on disk and the vectors are built, otherwise BM25 only. When memory is off for the repo, `reason: Memory is off for this repo.` Every result is written to the recall log with the `mcp-search` path.

## `memory_save`

Description: saves one self-contained sentence to long-term memory when a decision is made or a hard bug has just been fixed. Result: `{ saved: true, id, action, type, scope, status, conflict?, note? }` or `{ saved: false, reason }`. The memory is stored with status `active` and source `agent`. A sentence that duplicates an existing memory is merged into it (`action`).

| Parameter | Type | Meaning |
| --- | --- | --- |
| `text` | string, required | One sentence, at most 300 characters, no secrets. |
| `type` | `decision`, `fix`, `convention`, `lesson`, `fact` | Default `fact`. |
| `scope` | `repo` or `global` | Default `repo` when there is a repo, otherwise `global`. |
| `entities` | string[] | At most 10 entries are kept. |

- **Where to open:** None. View and review in [Memory](/memory).
- **CLI / MCP:** MCP `memory_save`. CLI: `acc memory add`.
- **Settings:** when memory is off for the repo, nothing is saved.
- **Limits:** empty text or text longer than 300 characters is rejected with a reason. If it contradicts an active memory, the result has `conflict: true` and the memory waits for a person to confirm. `scope: repo` without a repo becomes `global`. The tool remembers the ids of the memories saved on this connection so that `memory_forget` knows them.

## `memory_forget`

Description: forgets a memory. A memory saved by this same connection is forgotten at once. Any other memory (including the `[mem:<id>]` lines printed at session start or the `memory_search` results) is only flagged for a person to review. Result: `{ forgotten: true, id }`, or `{ forgotten: false, proposed: true, id, reason }`, or `{ forgotten: false, reason }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `id` | string, required | Full id or the first 12 characters, the `mem:` prefix is accepted. |

- **Where to open:** None. The delete proposal shows in [Memory](/memory) for the reviewer.
- **CLI / MCP:** MCP `memory_forget`. CLI: `acc memory forget`.
- **Settings:** none.
- **Limits:** without an id, `reason: Pass the memory id.`, and when not found `No memory <id>.` Forgetting is a soft delete, and the record is purged after 30 days. The list of "memories saved by this connection" is lost when the server stops.

## `record_correction`

Description: records that the person corrected the agent: what it did, what is right instead, and the rule it concerns. Agents call it after the person runs the `correct` prompt (see the Prompts section below), or on their own when the person says "no, that is wrong because ...". The text is cleaned like a memory (`<private>` blocks removed, secrets redacted). When `ruleId` is missing or not a rule this repo serves, ACC matches the text against the rule texts and returns the three best rules; the best one with a score of at least 0.5 is stored as the rule of the correction. The score is the share of the correction's keywords found in the rule (0 to 1). Result: `{ recorded: true, id, ruleId?, matchedRules: [{ id, title, score }] }`, or `{ recorded: false, reason }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `wrong` | string, required | What the agent did, one sentence, at most 300 characters. |
| `right` | string, required | What is right instead, one sentence, at most 300 characters. |
| `ruleId` | string, optional | Id of the rule that covers it. |
| `paths` | string[], optional | Files involved, at most 10. |

- **Where to open:** none yet. `acc rules corrections` lists them.
- **CLI / MCP:** MCP `record_correction`. CLI: `acc rules corrections`.
- **Settings:** none. A correction is stored with the repo and, when the client's tool has a running session in it, that session. It is kept as long as session telemetry (180 days by default).
- **Limits:** an empty `wrong` or `right` gives `recorded: false` with a reason. The tool adds a row each time, so calling it twice stores two corrections. It does not run when ACC is off for the repo or `acc.db` is missing (`Run acc init`). A correction with no matching rule is stored with no rule.

## `run_command`
Description: runs one of the repo's commands (`dev`, `test`, `lint`, `typecheck`, `build`, a workspace command like `web:test`, or one from `.acc/run.json`) in the folder of the session, and returns how it ended. The person approves it first on the same approval card as a shell command (**Allow once**, **Always allow in this session**, **Reject**); nothing runs before that. Result when it ran: `{ runId, command, status, exitCode, output, port?, url? }`, where `status` is `passed`, `failed`, `stopped`, `timeout` or `running`, and `output` holds the last 80 lines (secrets masked, at most 6000 characters). A dev server (a command with `port: true`) answers at once with `status: running`. Other results: `{ status: "rejected" }`, `{ status: "not-answered" }` (no answer within 5 minutes, the card is closed), `{ error, available? }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `id` | string, required | Command id. An unknown id returns the list of ids in `available`. |
| `wait` | boolean, optional | Wait for the command to end (up to 2 minutes). Default `true`, and `false` for a dev server. |

- **Where to open:** The approval card and the run show on the [Agents](/console) page, see [Run commands](./agents.md).
- **CLI / MCP:** MCP `run_command`. No CLI command.
- **Settings:** `experimental.acp` on. The session passes its folder in `ACC_SESSION_CWD` and its id in `ACC_SESSION_ID` when it hands the ACC MCP server to the agent. `.acc/run.json` adds commands.
- **Limits:** Works only in a session started from the Agents page (or `acc run`) and still open; anywhere else it returns an `error`. The session is found from `ACC_SESSION_ID` (a session that ACC started before that existed falls back to its folder, where two open sessions in one folder share the newest). "Always allow" is remembered by this MCP connection only. The command ends when the agent closes the connection.

## `read_run_output`

Description: the last lines of a run that `run_command` started in this session, with its status and exit code. Result: `{ runId, command, status, exitCode, url?, lines }`, secrets masked. A run of another session returns `{ error }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `runId` | string, required | The `runId` that `run_command` returned. |
| `tail` | integer, optional | Number of lines, 1 to 1000, default 100. |

- **Where to open:** The same output shows in the Run dock of the session on the [Agents](/console) page.
- **CLI / MCP:** MCP `read_run_output`. No CLI command.
- **Settings:** none.
- **Limits:** Only runs of the session this MCP server belongs to. The output comes from the run's log file, so a dev server that is still running can be read while it runs.

## `start_session`

Description: hands a sub-task to another agent as a **child session** and returns its id at once. The person approves every start first, on a card in the parent session (**Allow once**, **Always allow in this session**, **Reject**); nothing starts before that. The child gets `prompt` as its first message and works on its own. With `role`, ACC resolves that role, checks that the caller's position may start it, prefixes the role body onto the prompt, forces `readonly` when the role is read-only, asks ACP for the role's model, and records `team_role` / `team_position` on the child. Result when it started: `{ id, agent, depth, workspace, readonly, status, branch?, path?, role?, position?, model?, note }`. When the agent CLI does not offer the resolved model, `model` is `requested <id>, running <default>`. Other results: `{ status: "rejected" }`, `{ status: "not-answered" }` (no answer within 5 minutes, the card is closed), and `{ error }` for a request that cannot start: unknown agent or role, empty or too long prompt (over 8 000 characters), a role the caller may not start, team mode on without `role`, too deep, too many children, too many agents, an agent that is switched off, or no dashboard running.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `agent` | string, required | Id of the agent that does the task: `kiro`, `cursor`, `claude`, `codex` or `hermes`, when switched on in Settings. |
| `prompt` | string, required | What the child should do and what to report back. |
| `workspace` | `shared` or `worktree`, optional | `shared` (default) works in the folder of the calling session; children that may change files take turns. `worktree` gives the child its own git worktree on a new branch. |
| `readonly` | boolean, optional | `true` lets the child read and search only; ACC refuses everything else with no card. Default `false`. A read-only role forces `true` even when this is `false`. |
| `role` | string, optional | Role id from `list_team_roles` / `resolveRoles`. Required when the workspace `team_mode` is `on`. |

- **Where to open:** The card, the child in the session list and its card in the thread show on the [Agents](/console) page, see [Child sessions](./agents.md).
- **CLI / MCP:** MCP `start_session`. No CLI command.
- **Settings:** `experimental.acp` on. `experimental.acpMaxHosts` in `machine.yaml` (Settings → Display) caps the agents that run at once, default 6. Workspace `team_mode` (`off` \| `on`) in `acc.db`. The session passes its id in `ACC_SESSION_ID` when it hands the ACC MCP server to the agent.
- **Limits:** Works only in a session started from the Agents page of a running dashboard, not in `acc run`. A depth over 2, a fourth live child of one session, and agents over the cap are refused before any card opens. With team mode on, a main session with no role counts as `chief`; a director may start specialist roles only; a specialist starts nobody. The dashboard checks again when it starts the child and checks that the card was allowed for the same session. "Always allow" is remembered by this MCP connection only. A child stops with its parent, and by itself after 15 minutes idle.

## `list_team_roles`

Description: roles the calling session may start as child sessions, with position, resolved model, effort and whether each is read-only. Result: `{ position, teamMode, roles: [{ id, title, position, model, effort, readOnly, description }] }`. A main session with no role counts as `chief` when `teamMode` is `on`. Optional `agent` picks which CLI the model tier is resolved for (`claude` → Claude Code tiers, and so on).

| Parameter | Type | Meaning |
| --- | --- | --- |
| `agent` | string, optional | Agent CLI id used to resolve model tiers (`kiro`, `cursor`, `claude`, `codex`, …). |

- **Where to open:** None. The list is for the agent that calls `start_session`.
- **CLI / MCP:** MCP `list_team_roles`. No CLI command.
- **Settings:** Workspace `team_mode` and the roles resolved for that workspace (registry, team file, `roles.yaml`).
- **Limits:** Only roles the caller's position may start. Roles without a position are omitted. Works only in a session started from the Agents page.

## `send_to_session`

Description: sends a follow-up message to a live child session that the caller started. The child gets it as its next message, after any turn it is still working on is over; a child that is working returns an error, so read its result first. Result: `{ id, status: "sent", queued? }`, or `{ error }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `id` | string, required | A child's id, from `start_session` or `list_child_sessions`. |
| `text` | string, required | The message, at most 8 000 characters. |

- **Where to open:** The message shows in the child's own timeline on the [Agents](/console) page.
- **CLI / MCP:** MCP `send_to_session`. No CLI command.
- **Settings:** none.
- **Limits:** Only a direct child of the calling session, and only while the child is alive; an ended child returns an error and its result can still be read. No approval card, because the person already approved the child.

## `get_session_result`

Description: the result of a child session the caller started. Result: `{ id, agent, status, done, depth, workspace, readonly, live, title, result, files, truncated?, worktree? }`. `status` is `queued` (waiting for its turn to write), `working`, `waiting_permission`, `idle` (the turn is over), `ended` or `failed`; `done` is true for the last three. `result` is the child's last assistant message followed by a `Changes:` summary of the files it changed, at most 4 KB (4096 bytes, the message is cut first). `files` lists the paths. For a `worktree` child that is done and changed files, `worktree` holds `{ branch, path, baseRef, state, mergeSuggestion }`; the suggestion tells the agent to review the diff and not to merge without asking the person.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `id` | string, required | A child's id. |
| `wait_seconds` | number, optional | Wait up to this many seconds (0 to 600, default 0) for the child to finish its turn before answering. When the parent waits, ACC records a local event so the watchdog can flag a parent waiting on a stuck child. |

- **Where to open:** The same result shows on the card of the child in the thread of the [Agents](/console) page.
- **CLI / MCP:** MCP `get_session_result`. No CLI command.
- **Settings:** none.
- **Limits:** Only direct children of the calling session. A call that waits holds the agent's tool call open, so a long wait can reach the agent's own tool timeout.

## `list_child_sessions`

Description: the child sessions the caller started, oldest first. Result: `{ children: [{ id, agent, status, depth, workspace, readonly, live, title }], limits: { depth, liveChildren } }`. No parameters.

- **Where to open:** The same list shows as the **Children** strip on the [Agents](/console) page.
- **CLI / MCP:** MCP `list_child_sessions`. No CLI command.
- **Settings:** none.
- **Limits:** Only the children of the calling session, not those of its children.

## `find_repo`

Description: lists the repos registered in ACC and where each repo keeps its CodeGraph index. The tool returns only the repo catalog, not functions or symbols. To find a function, call a CodeGraph tool with the `projectPath` taken from here. Result: `{ repos: [{ id, path, disabled, codegraph: { status, indexPath, projectPath } }] }`, sorted by `id`. `status` is `present`, `missing` or `repo-missing`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `query` | string, optional | Filter by repo id, case-insensitive, partial match. |

- **Where to open:** None. The repo list is in [Workspaces](/workspaces).
- **CLI / MCP:** MCP `find_repo`.
- **Settings:** the CodeGraph tool is enabled for the workspace ([Library › Tools](/library/tools)).
- **Limits:** it only checks that files exist and does not open CodeGraph. It looks for the index at `.codegraph/codegraph.db` first, then `.acc/codegraph/codegraph.db`. It returns every workspace, not limited to the session's repo. Without `acc.db`, `repos` is empty.

## `generate_repo_rules`

Description: a document bundle for an agent to draft repo-specific rules for one workspace: scanned facts, the constitution title, existing repo rules, a rule template and writing guidance. The agent writes the rules to `<ACC_HOME>/project/<workspace>/*.md` (default `~/.acc/project/<workspace>/`). The result is the brief, or `{ error }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `workspace` | string, required | Workspace id. |

- **Where to open:** None. Repo-specific rules show in [Library › Rules](/library/rules), in the Repo rules group.
- **CLI / MCP:** MCP `generate_repo_rules` and an MCP prompt with the same name. CLI: `acc rules scan <workspace> [--json]`, `acc rules brief <workspace>`.
- **Settings:** `ACC_HOME` changes the `project/` folder.
- **Limits:** error `unknown workspace <id>` when the id is not in `workspaces` of `acc.config.yaml`. Error `has not been synced on this machine` when the repo has not been `acc sync`ed or the folder is gone. `acc rules brief` does not check the `workspaces` list of `acc.config.yaml` and uses the workspace stored in `acc.db`. The tool writes no files, the agent does the writing.

## `find_mcp`

Description: finds a tool of the MCP servers that ACC serves for this repo (for example Figma). The words are matched against the server name, tool name, title and description of the catalog ACC keeps in `acc.db`, accents ignored. Then you run the tool you found with `call_tool`. Result: `{ hits: [{ id, kind: "mcp", title, description, snippet, delivery: "gateway", source, server, tool, inputSchema, access, approval }], hint?, errors?: [{ source, error }] }`. `access` reports read, write or destructive access. `approval` reports allow, ask or deny for this workspace.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `query` | string, optional | Words to match (every word is a prefix, `a-z`, `0-9`, accents ignored). Empty lists the tools. |
| `queries` | string[], optional | Up to 5 more queries in one call. The hits are merged without repeats. |
| `limit` | integer, optional | 1 to 20, default 8. |
| `server` | string, optional | Only this server. With an empty `query` it lists the tools of that server. |

- **Where to open:** None. The gateway switch is in [Library › Tools](/library/tools).
- **CLI / MCP:** MCP `find_mcp`.
- **Settings:** the tool has `mcp.gateway: true` in `registry/tools/<id>.yaml` and is enabled for the workspace.
- **Limits:** a server is listed once (it starts, answers `tools/list`, and stays warm), and its tools are stored in the catalog tables `gateway_servers`, `gateway_tools` and `gateway_tools_fts`. Later searches start nothing. The list is refreshed when it is older than 24 hours (in the background, the stored list answers the current call), when the server's start config changed, and when the server sends a `tools/list_changed` notice. A server that fails keeps its last list, and its error is in `errors`; it is not started again for 30 seconds. Without a workspace, the gateway is empty. The catalog sizes are what the [context budget](/workspaces) charges for a listed server instead of its flat estimate.

## `call_tool`

Description: runs one tool found with `find_mcp`, on a server that ACC keeps warm. Result: `{ server, tool, isError, content }`, plus `truncated: true` and `originalBytes` when the content was cut. Connection or call error: `{ server, tool, error }`. Server missing or disabled: `{ server, tool, refused: true, reason, approval: "deny", servers: [...] }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `server` | string, required | Tool id (for example `figma`). |
| `tool` | string, required | Tool name on that server. |
| `args` | object, optional | Arguments of the tool. |

- **Where to open:** None.
- **CLI / MCP:** MCP `call_tool`.
- **Settings:** same as `find_mcp`. `gateway.maxResultBytes` in `<ACC_HOME>/machine.yaml` changes the result cap.
- **Limits:** 60 second timeout per call. The result text is cut at 24 KB by default; an image or resource that does not fit in what is left is replaced by a one-line note. A call that was running when its server died reports the error and is not repeated; the next call starts the server again. The gateway is not a way around the switches: a server not enabled for the workspace is refused. Secrets stay out of tool arguments: a `${secret:<name>}` reference in a server config is resolved when the server starts, and a secret value of 8 characters or more in a result is shown as `[secret:<name>]`. A hosted server that signs in with OAuth (Figma) needs `acc gateway login figma` once; until then `find_mcp` lists it in `errors` with that command.

## `acc_search_tool`

Description: deprecated alias of `find_mcp`, kept for one minor release. It reads the same catalog and returns the old shape: `{ results: [{ server, tool, description, inputSchema }], servers, errors: [{ server, error }] }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `query` | string, required | All words must appear (each as a prefix). If empty, it lists everything. |

- **Where to open:** None. The gateway switch is in [Library › Tools](/library/tools).
- **CLI / MCP:** MCP `acc_search_tool`. Use `find_mcp`.
- **Settings:** same as `find_mcp`.
- **Limits:** at most 20 results and no `limit`, `queries` or `server` parameter. Errors are `{ server, error }`.

## `acc_call_tool`

Description: deprecated alias of `call_tool`, kept for one minor release. Result: `{ server, tool, isError, content }`. Connection or call error: `{ server, tool, error }`. Server missing or disabled: `{ error: "Unknown or disabled gateway server: <id>", servers: [...] }`.

| Parameter | Type | Meaning |
| --- | --- | --- |
| `server` | string, required | Tool id (for example `figma`). |
| `tool` | string, required | Tool name on that server. |
| `args` | object, optional | Arguments of the tool. |

- **Where to open:** None.
- **CLI / MCP:** MCP `acc_call_tool`. Use `call_tool`.
- **Settings:** same as `call_tool`.
- **Limits:** same as `call_tool`, including the result cap.

## `get_constitution`

Description: the Spec Kit constitution template. Result: `{ path: "registry/speckit/preset/constitution-template.md", body }` or `{ error: "constitution template is missing" }`. No parameters.

- **Where to open:** None. See the constitution status of each repo in [Library › Preset](/library/speckit/preset).
- **CLI / MCP:** MCP `get_constitution`, resource `acc://constitution`.
- **Settings:** none.
- **Limits:** returns ACC's template, not the constitution installed in the repo (`.specify/memory/constitution.md`).

## Resources

Description: ACC publishes content as `text/markdown` resources: `acc://rules/<id>` (content `# <title>` followed by the rule body), `acc://skills/<name>` and `acc://constitution`. The resource list is taken once when the server starts.

- **Where to open:** None. In Cursor, open Settings › MCP and enable **agent-control-center** to see the tools and resources.
- **CLI / MCP:** MCP `resources/list`, `resources/read`.
- **Settings:** `--workspace <id>` decides the list.
- **Limits:** with `--workspace`, it lists the enabled rules and skills of that workspace. Without it, it lists only content not tied to a repo (rules that are not repo-specific, ACC skills). Reading a resource applies the switches at that moment. Reading a missing id returns `unknown rule <id>` or `unknown skill <id>`.

## Prompts

Description: ACC publishes MCP prompts: `generate_repo_rules` (parameter `workspace`, the content is the JSON of the brief) and every prompt or skill in the registry is a prompt with the same id, and its content is the JSON `{ id, title, body }`. The prompt `correct` is the exception: it has an optional parameter `note` and its content is plain text that tells the agent to restate the mistake and call `record_correction`. Claude Code shows it as `/mcp__agent-control-center__correct`. The next `record_correction` on that connection within 10 minutes is stored with method `prompt`. This is where agents with slash commands (Cursor, Kiro, Claude Code) get them. Codex has no MCP prompts.

- **Where to open:** [Library › Prompts](/library/prompts) has a table of command names per agent.
- **CLI / MCP:** MCP `prompts/list`, `prompts/get`.
- **Settings:** `--workspace <id>` as for Resources.
- **Limits:** the list is taken once at startup, so adding or changing a prompt needs a server restart. The command name each agent shows is decided by the agent.

## Gateway

Description: tools with `mcp.gateway: true` (currently Figma MCP) are not written to each agent's MCP file, because their tool lists are too long. Agents reach them through `find_mcp` and `call_tool` (the older names `acc_search_tool` and `acc_call_tool` still work for one minor release). ACC starts the server on first use (the tool's stdio command, or an HTTP URL) and keeps it warm for the next calls: at most 4 servers at once, each closed after 5 minutes without a call, the least recently used one first when there is no room. The tools it lists are kept in a catalog in `acc.db`, so a search starts nothing. The tool's `privacy.env` variables are passed to that process. The servers end with the MCP connection.

- **Where to open:** [Library › Tools](/library/tools) shows which tools go through the gateway (`through the ACC gateway`) and which workspaces have them enabled.
- **CLI / MCP:** MCP `find_mcp`, `call_tool` (aliases `acc_search_tool`, `acc_call_tool`). CLI: `acc tools enable|disable <id> --workspace <id>`.
- **Settings:** `mcp.gateway` in `registry/tools/<id>.yaml`. Tools with `gateway: false` (CodeGraph) are still declared directly in each agent's MCP file.
- **Limits:** only tools enabled for the session's workspace. 60 second timeout per call and 20 seconds to start a server. One pool per agent connection.

## Choosing the repo and workspace

Description: each request is tied to a repo so that the rule, skill and memory switches of the right repo apply. There are two ways. Fixed: `acc mcp serve --workspace <id>` pins the workspace for the whole process. Automatic: without the flag, each request takes the first `file://` folder that the client reports through MCP roots (waiting up to 1.5 seconds), or if there is none, the process folder, and then finds the git root. A repo that was never synced is registered at once (nothing is written into the repo). Without a git repo, only content not tied to a repo is available. A repo that was deleted from ACC is not registered again by the agent, and gets the global scope only. A repo with ACC turned off (the handoff switch) makes every tool return empty.

- **Where to open:** None. Turn ACC on or off per repo on the workspace page.
- **CLI / MCP:** `acc mcp serve [--workspace <id>]`, `acc handoff on|off [--workspace <id> | --all]`.
- **Settings:** `--workspace`. Rule and skill switches are re-read on every call, so changes take effect at once.
- **Limits:** a repo in project-only mode (see [Project-only mode](./workspaces.md#project-only-mode)) gets only its own rules, skills and prompts plus the global items it kept, from `get_rules`, `get_skill`, `search`, `list_prompts`, `get_prompt` and the resources; memory tools use the repo's memories plus the kept ones, and `memory_save` always stores repo scope there. With `--workspace`, ACC does not check the per-repo off switch. Without `--workspace`, an off repo gets empty rules, prompts and skills, empty `sync_status` and `workflow_status`, and `resume_context`, `save_handoff` and `memory_*` return a reason. `get_workflow`, `get_constitution`, `find_repo` and `generate_repo_rules` do not change with this switch.

## The mcp_calls log

Description: every ACC tool call writes one row to the `mcp_calls` table in `~/.acc/acc.db`: the tool name, the parameter names (no values), the rule, skill or agent ids in the result (for `get_rules`, `get_skill`, `get_prompt`, `get_agent`, and the hits of `find_skill`, `find_rule`, `find_agent`; only the first three count as use of a rule or skill), the client name and version taken from `initialize`, the workspace, the run time and the call time. It is used to count tool calls, match them to agent sessions and show a skill's usage count.

- **Where to open:** [Health](/settings/health) (`MCP calls today`), the skill detail page (MCP usage), and the link between calls and sessions in [Sessions](/sessions).
- **CLI / MCP:** `acc sessions prune` deletes expired data, including `mcp_calls`. No MCP tool reads the log.
- **Settings:** `recordCall` writes only while the telemetry switch is on (`acc telemetry on`, or the switch in Privacy); while it is off, no row is written. `ACC_HOME` changes where `acc.db` lives.
- **Limits:** metadata only, the content of the question or the result is not stored. It writes only when `acc.db` already exists (`acc init` creates it) and never makes a tool fail. Kept for 180 days by default. A call that fails before returning a result is not recorded.

## Running the server: acc mcp serve and acc mcp list

Description: `acc mcp serve [--workspace <id>]` runs the MCP server over stdio. It is the default when you type `acc mcp`. The server finds the ACC root (registry and `acc.config.yaml`) from the current folder, and if it finds none, uses the path saved by `acc init`. `acc mcp list` prints each server in `registry/mcp/servers.yaml` on one line `<id> <command or url>`.

- **Where to open:** [Library › MCP servers](/library/mcp) shows the registry's server list.
- **CLI / MCP:** `acc mcp serve [--workspace <id>]`, `acc mcp list`, `acc --registry <dir> mcp serve`.
- **Settings:** `--registry <dir>`, `ACC_REGISTRY`, `ACC_ROOT`, `ACC_HOME`.
- **Limits:** stdout is reserved for the MCP protocol, and startup errors go to stderr. Any other subcommand reports `Unknown mcp command` and exits with code 1. There is no `acc mcp sync` command: MCP entries are written by `acc init` and `acc sync`.

## MCP entry for each agent

Description: `acc sync` writes an entry named `agent-control-center` into the repo's MCP file, and `acc init` (or `acc sync --user`) writes it into the user-level file. ACC merges only this key and leaves other servers and keys alone. Agents run with their own PATH, which often has no `acc`, so ACC writes the absolute path of the node and `acc.js` that are running (computed on the machine that writes the file, not hardcoded in the registry).

| Agent | Repo file | User-level file |
| --- | --- | --- |
| Cursor | `.cursor/mcp.json` | `~/.cursor/mcp.json` |
| Kiro | `.kiro/settings/mcp.json` | `~/.kiro/settings/mcp.json` |
| Claude Code | `.mcp.json` | `~/.claude.json` |
| Codex | `.codex/config.toml` | `~/.codex/config.toml` |
| Hermes Agent | none | `config.yaml` in the Hermes home (`HERMES_HOME`, else `~/.hermes`), key `mcp_servers` |

- **Where to open:** [Settings › AI tools](/settings/ai-tools) and [Library › MCP servers](/library/mcp). The state of each file shows in [Workspaces](/workspaces).
- **CLI / MCP:** `acc init`, `acc sync [repo]`, `acc sync --user`, `acc doctor`, `acc hooks install`.
- **Settings:** `delivery` in `acc.config.yaml` or per workspace. `local` (default) writes `<absolute node> <absolute acc.js> mcp serve --workspace <id>` and excludes the file from git through `.git/info/exclude`. `commit` writes `acc mcp serve --workspace <id>` (no machine path, needs `acc` on the agent's PATH). A repo MCP file already tracked by git is skipped (`tracked-skipped`).
- **Limits:** when both the repo file and the user file define `agent-control-center`, the repo entry wins and is used whole, with no field-by-field merge. Hermes has no per-repo file, so only `acc init` and `acc sync --user` write it, and only when the `hermes` adapter is on and `config.yaml` already exists (run `hermes setup` first). ACC puts the entry in a marked block under `mcp_servers:`, keeps the rest of the file and its comments, and prints `manual` instead of writing when `mcp_servers` is not a plain block or already has an `agent-control-center` entry you wrote. Hermes reads rules from `AGENTS.md` (switch on the `agents-md` adapter) and skills from `~/.hermes/skills/`; ACC writes neither. Codex writes a block between `# >>> agent-control-center` and `# <<< agent-control-center`. When an old path breaks (node upgrade, install moved), `acc doctor` reports it and says how to fix it (`acc init` for the user file, `acc sync` for the repo file). The session-start hook repairs the user-level entry by itself from `~/.acc/bin/acc-cli.json` and writes `~/.acc/mcp-repair.log`. It does not touch repo files, git-tracked files or other servers, and it leaves a bare `acc` entry alone. If the node binary itself is gone, the hook cannot run and nothing repairs it.

## Gateway approvals

`acc gateway policy list [--workspace <id>]` shows settings from `<ACC_HOME>/gateway/policy.yaml`.
Use `acc gateway policy set <server>/<tool|*> allow|ask|deny [--workspace <id>]` to change one rule.
For example, `acc gateway policy set figma/get_design_context allow --workspace shop-web` allows only that tool in shop-web.
Workspace rules take priority over machine rules. An exact tool wins over `*` within each scope.
A rule may also specify `{access: read, approval: ask}`. Only servers marked `trustAnnotations: true` can declare reads.
Reads default to allow. Writes, unknown tools and destructive operations require approval. Invalid policy makes every call ask.

Both `call_tool` and `acc_call_tool` ask the MCP client first, then the dashboard if the client lacks support.
Allow once, allow that tool for this connection, or reject. A card expires after five minutes.
Without an approver the refusal includes the command to allow the tool.

`acc gateway calls [--workspace <id>] [--since 7d]` lists calls including refusals even with telemetry off.
Sessions shows access, decision and who decided. Audit summaries are redacted and saved only with content recording on.
Calls without a session expire after 90 days.

- **Where to open:** Sessions for the audit, Agents for pending approvals.
- **CLI / MCP:** `acc gateway policy`, `acc gateway calls`, `find_mcp`, `call_tool`.
- **Settings:** Machine and workspace rules in `gateway/policy.yaml`.
- **Limits:** A session approval applies to one downstream tool on one connection.
