# Team mode and the Sessions watchdog

Version 0.2 (2026-12-18). Status: proposed; phases 1 to 5 are implemented. Target release: 0.3.0. Scope: `@acc/core`,
`@acc/db`, `@acc/mcp`, `@acc/acp`, `@acc/cli`, `@acc/server` and the dashboard (`apps/dashboard`).

Every path and function named here was checked against `origin/develop` at `87bca39`, and the 0.2 additions (§2.5,
§6.3) at `7c89f59`. Names marked **new** do not exist yet. "Team" in this document means a set of agent roles that
work together on one task. It does not mean several people sharing one ACC server; that is the README's "team mode is
on the roadmap" and stays out of scope (§1.4).

---

## 1. Problem and goal

### 1.1 Problem

ACC can already run agents that start other agents: `start_session`, `send_to_session`, `get_session_result` and
`list_child_sessions` in `packages/mcp/src/server.ts`, limited to depth `MAX_CHILD_DEPTH = 2` and
`MAX_LIVE_CHILDREN = 3` per session (`packages/db/src/sessions/children.ts`). It also has role presets with model tiers:
`registry/agents/*.md`, `ROLE_TYPES`, `MODEL_TIERS = ['fast', 'balanced', 'strong']` and
`DEFAULT_TIERS` (`claude-code`: `haiku`, `sonnet`, `opus`) in `packages/core/src/config/role-schema.ts` and `roles.ts`.

The two are not connected:

- `start_session` takes an agent CLI id (`kiro`, `claude`, …), a prompt, `workspace` and `readonly`. It does not take a
  role, so a child gets no role body, no tier and no tool list. Every child runs on whatever model its CLI is set
  to, which is usually the one the person picked for main sessions.
- Nothing says which session may delegate to which. A depth-2 child is as free as the main session.
- Roles are personal: `<ACC_HOME>/roles.yaml` (`rolesFilePath` in `packages/core/src/config/roles-file.ts`). Two people
  on one project cannot share a team setup except by copying that file.
- The Sessions page shows status `running`, `idle`, `ended` or `error` (`finalize` in
  `packages/db/src/sessions/ingest.ts`), from the age of the last event. A session that calls the same failing tool
  for ten minutes is `running`. The loop guard (`packages/hooks-runtime/src/hot/guard.ts`) blocks the fourth identical
  failing call, but it keeps its state in hot-path files and the dashboard never sees a block.

### 1.2 Goal

1. **Role positions.** Three positions, `chief`, `director` and `specialist`, that decide who may delegate to whom and
   the default model tier: `strong` (opus), `balanced` (sonnet), `fast` (haiku).
2. **Delegation by role.** `start_session` takes a role. ACC applies its body, tier, effort and tools to the child,
   and refuses a role the caller's position may not start.
3. **Shared team config.** A team file that a person can pull from a git repo (the home repo, see `home-repo.md`),
   preview and apply, with personal overrides still winning.
4. **Watchdog.** ACC flags sessions that are stuck, looping or drifting, shows why on the Sessions page, and, for child
   sessions ACC itself hosts, can nudge or stop them.
5. **Workflow graph.** One live picture of a team run on the dashboard: which steps are done, which role and model run
   now (parallel worktree branches included), what is queued next and what waits on a person.

### 1.3 Targets

| Measure | Target |
| --- | --- |
| Share of child sessions started with a role once team mode is on | 100% (a role is required, §3.2) |
| Cost of a typical chief → 2 directors → 4 specialists run against the same run with every agent on `strong` | at least 50% lower (measured from `agent_sessions.cost_amount` and `tokens_*`) |
| Time from a loop starting to the alert on the Sessions page | under 60 s with the server running |
| False alerts on the 30-session fixture of normal work | zero `stuck` or `looping`, at most one `drifting` |
| Time from a child session changing state to the workflow graph showing it | under 2 s with the server running |

### 1.4 Non-goals

- Several people on one shared ACC server, accounts or permissions per person.
- Acting on sessions ACC does not host. A Cursor IDE chat or a Claude Code terminal session can be flagged, never
  stopped.
- A planner that splits tasks for the chief. The chief is an agent; its role body says how to split work.

---

## 2. Positions

### 2.1 Definition

`position` is a **new** optional field of a role, next to `roleType`. `roleType` keeps deciding tool defaults and
read-only (`ROLE_TYPE_DEFAULTS` in `roles.ts`); `position` decides delegation and the default tier. They are separate
because a `reviewer` can sit at director or specialist level, and a `planner` can be the chief or a director.

| Position | Depth it runs at | May start | Default model | Default effort | Default `readOnly` |
| --- | --- | --- | --- | --- | --- |
| `chief` | 0 (a main session) | `director`, `specialist` | `strong` | `high` | from `roleType` |
| `director` | 1 | `specialist` | `balanced` | `medium` | from `roleType` |
| `specialist` | 1 or 2 | nobody | `fast` | `low` | from `roleType` |

The depths match `MAX_CHILD_DEPTH = 2` today, so no limit changes. Defaults apply only where the role, the machine
layer or the workspace layer did not set `model` or `effort` (the layer order of `resolveRoles` stays, §4.2).

### 2.2 Schema

```ts
// packages/core/src/config/role-schema.ts
export const POSITIONS = ['chief', 'director', 'specialist'] as const; // new
export type Position = (typeof POSITIONS)[number];

// roleFields gains:
position: z.enum(POSITIONS),
```

`agentFrontmatterSchema` and `roleLayerSchema` take it as optional. `ResolvedRole` gains `position: Position | null`.
`null` means "not part of a team": such a role is usable as today (`acc agent flags`, Claude export) but cannot be passed
to `start_session` while team mode is on.

### 2.3 Tiers per tool

Tiers already resolve per tool through `mergeTiers` and `resolveModel`. `DEFAULT_TIERS` covers `claude-code` and
`kiro`. Codex and Cursor have no entries, so a role on those tools resolves to `inherit` with the warning
`resolveModel` already returns; the team view shows it (§6.2). A team file can add `tiers:` for them (§4.1).

### 2.4 Starter roles

`registry/agents/` gains five files, each a short body that states the role's job and when to delegate. Phase 1 shipped
the first three; `explore.md` and `verifier.md` are **new** (§2.5):

| File | `roleType` | `position` | Model and effort | Read-only |
| --- | --- | --- | --- | --- |
| `chief.md` | `planner` | `chief` | position default (`strong`, `high`) | yes, from `planner` |
| `director.md` | `worker` | `director` | position default (`balanced`, `medium`) | no |
| `specialist.md` | `worker` | `specialist` | position default (`fast`, `low`) | no |
| `explore.md` | `explorer` | `specialist` | position default (`fast`, `low`) | yes, from `explorer` |
| `verifier.md` | `reviewer` | `specialist` | `balanced`, `medium`, set in the file | yes, runs commands (§2.5) |

The existing six (`advisor`, `explorer`, `planner`, `researcher`, `reviewer`, `worker`) get no position, so nothing
changes for a person who does not turn team mode on.

### 2.5 `explore` and `verifier`

Two jobs come up in almost every team run and fit none of the three generic roles well: reading code to answer a
question, and checking that finished work does what was asked. Both are specialists, so a chief or a director can start
them and they cannot start anyone.

**`explore`** keeps the caller's context clean. Instead of reading twenty files itself, a chief or director asks
`explore` "where is X and how does it work" and gets back paths, line numbers and a short answer. It runs on the `fast`
tier (`haiku` for `claude-code` through `DEFAULT_TIERS`), with the `explorer` defaults: `readOnly: true` and tools
`read`, `grep`, `glob`. The child starts on the `readonly` policy (`SessionPolicy` in `packages/acp/src/policy.ts`), in
the shared workspace, and its answer is capped by `RESULT_MAX_BYTES` (4 KiB) in `get_session_result`. The body says to
answer with paths and line numbers, never edit, and say so when something was not found. It differs from the existing
`explorer.md` only in having a position; `explorer` stays unchanged for people who do not use team mode.

**`verifier`** gives a second opinion from a fresh context. It gets only the brief (what was asked, what changed, how to
check it), never the caller's transcript, so it cannot inherit the caller's assumptions. It runs the app or the tests
and reports; it never fixes. Its result starts with one line, `PASS` or `FAIL`, followed by one entry per checked claim
with the command, its exit code and the output lines that prove it. A `FAIL` goes back to the caller, which decides who
fixes it.

Running tests needs a shell, and the `readonly` policy denies every `execute` call ("a command line cannot be proven
free of writes"). The verifier therefore gets a third policy mode, `verify` (**new** value of `PolicyMode`):

| Tool kind | `readonly` | `verify` (**new**) |
| --- | --- | --- |
| `read`, `search`, `think` inside the folder | allow | allow |
| `execute` | deny | allow when the program (`programOf`) is in the role's `commands` list, deny otherwise |
| `edit`, `delete`, `move`, `fetch` | deny | deny |

`commands` is a **new** optional role field, a list of program names, valid only with `readOnly: true` and a shell tool
(`usesShell`), and it may not name a shell itself (§8). `verifier.md` sets `tools: [read, grep, glob, shell]` and
`commands: [pnpm, npm, npx, node]`. A program on the list can still write files (a test cache, a build output,
`pnpm add`), so the list is a guard, not a sandbox. The backstop is a check at the end of each turn: the ACP host
compares `dirtyPaths` with what `captureStart` recorded at the start (`packages/acp/src/changes.ts`) and writes a
**new** `scope.dirty` event (path count and hashes, never content) for tracked paths that became dirty while the
read-only role ran. That event opens `drift.outside-scope` (§7.2), which the workflow graph shows on the verifier's node
(§6.3). Ignored files, such as test caches, do not count.

`verifier` runs on `balanced`, set in its file, because weighing evidence needs more than the `fast` default of a
specialist. A team file can move it to `strong` for release checks.

---

## 3. Delegation by role

### 3.1 `start_session` changes

```ts
inputSchema: {
  agent: z.string(),                       // unchanged: the agent CLI id
  prompt: z.string(),
  workspace: z.enum(['shared', 'worktree']).optional(),
  readonly: z.boolean().optional(),
  role: z.string().optional(),             // new: a role id from resolveRoles
}
```

With `role`:

1. ACC resolves it with `resolveRole(name, registryAgents, overrides, workspaceId)`.
2. It reads the caller's position from `agent_sessions.team_role` of the parent session (§5.1). A main session with no
   `team_role` counts as `chief` when team mode is on.
3. It refuses when the caller's position may not start the role's position (§2.1) or the role is disabled, with a
   reason the agent can act on, for example `A director may start specialist roles only. Roles you can start:
   specialist, reviewer-s.`
4. It starts the child with the role's model and effort for that agent CLI (`resolveModel`, `resolveEffort` with tool
   `acp`), the role body as a prompt prefix, `readonly` forced to `true` when the role is read-only (an explicit
   `readonly: false` cannot widen it), and the tool list mapped by `mapTools`. A read-only role with a `commands` list
   starts on the `verify` policy instead of `readonly` (§2.5).
5. It records `team_role` and `team_position` on the child row.

The model is set through the ACP session's model option (`readModelOption` in `packages/acp/src/models.ts`). When the
agent CLI does not offer the resolved model, the child starts on its default and the result says
`model: requested opus, running default`, so the chief can decide.

### 3.2 Team mode switch

A workspace setting, `team_mode` (`off` | `on`, §5.1). With `on`, `role` is required on `start_session`, and the tool
description gains one sentence: `Pass role (see list_team_roles).` A new read-only tool lists what the caller may
start:

```ts
tool('list_team_roles', { description: 'Roles you may start as child sessions, with position, model and whether they are read-only.', inputSchema: {} }, …);
// → { position: Position, roles: { id, title, position, model, effort, readOnly, description }[] }
```

With `off`, `start_session` works exactly as today and `role` is optional.

### 3.3 Limits

The existing limits stay (depth 2, 3 live children per session, `DEFAULT_MAX_HOSTS = 6` for all hosts). A team file may
lower them (§4.1), never raise them; `ChildLimits` in `packages/acp/src/children.ts` already carries them per call.

---

## 4. Shared team config

### 4.1 Team file

```yaml
# team.yaml (in a home repo, see home-repo.md, or <ACC_HOME>/teams/<id>.yaml)
schemaVersion: 1
id: web-squad
title: Web squad
roles:                    # same shape as roles.yaml roles:, plus position
  chief: { position: chief }
  director: { position: director, model: balanced }
  ui-specialist: { position: specialist, roleType: worker, prompt: "…" }
  reviewer-s: { position: specialist, roleType: reviewer, model: balanced }
tiers:                    # same shape as roles.yaml tiers:
  codex: { fast: gpt-5-mini, balanced: gpt-5, strong: gpt-5-pro }
limits: { maxLive: 2 }    # may lower ChildLimits.maxChildren; never raise
watchdog: { stuckMinutes: 15 }   # §7.3
```

Schema: `teamFileSchema` (**new**, `packages/core/src/config/team-schema.ts`), built from `roleLayerSchema` and the
`tiers` part of `rolesFileSchema`, `.strict()`, with `limits` and `watchdog` checked against the bounds in §3.3 and §7.3.

### 4.2 Layer order

`resolveRoles` gains one layer between registry and machine:

```
default (roleType + position) < registry < team (new) < machine (roles.yaml) < workspace (roles.yaml workspaces.<id>)
```

A person's own `roles.yaml` keeps winning, so a team file can never take away a personal model or read-only choice.
`RoleLayerName` gains `'team'`, and `acc agent show` prints it as the source of a field.

### 4.3 Getting a team file

| Source | Command | What happens |
| --- | --- | --- |
| Home repo (`home-repo.md`) | `acc team use <id>` | Reads `teams/<id>.yaml` from the home repo checkout. Updates come with `acc home pull`. |
| Local file | `acc team use ./team.yaml` | Copied to `<ACC_HOME>/teams/<id>.yaml`. |
| Git URL | `acc team use https://…/team.yaml` | Fetched through the same fetcher as `acc install` (`packages/cli/src/install/service.ts`), saved with its sha256, shown before it is applied. |

Applying is per workspace (`team_id` column, §5.1). `acc team use` prints the resolved roles as a table (role,
position, model per tool, effort, read-only) and the diff against the current roles, and asks before applying unless
`--yes`. A team file never carries hooks, MCP servers or rules, so applying it cannot run code; it changes which model
and prompt children get.

---

## 5. Data model

### 5.1 New columns and tables

```sql
-- workspaces
ALTER TABLE workspaces ADD COLUMN team_mode TEXT NOT NULL DEFAULT 'off';  -- 'off' | 'on'
ALTER TABLE workspaces ADD COLUMN team_id TEXT;                           -- id of the team file in use

-- agent_sessions
ALTER TABLE agent_sessions ADD COLUMN team_role TEXT;      -- role id the session was started with
ALTER TABLE agent_sessions ADD COLUMN team_position TEXT;  -- 'chief' | 'director' | 'specialist'

CREATE TABLE IF NOT EXISTS session_alerts (
  id text PRIMARY KEY NOT NULL,
  session_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('stuck', 'looping', 'drifting')),
  reason text NOT NULL,            -- detector id, for example 'loop.same-failure' (§7.2)
  severity text NOT NULL CHECK (severity IN ('info', 'warn', 'critical')),
  evidence_json text NOT NULL,     -- event ids, counts, hashes; never content
  opened_at text NOT NULL,
  last_seen_at text NOT NULL,
  closed_at text,
  closed_by text,                  -- 'auto' | 'user' | 'action:<nudge|stop>'
  UNIQUE (session_id, reason, opened_at)
);
CREATE INDEX IF NOT EXISTS session_alerts_open ON session_alerts (closed_at, last_seen_at);
```

Columns go into `COLUMN_UPGRADES` and the table into `MIGRATION` in `packages/db/src/client.ts`, like the rest.

### 5.2 Loop guard blocks

The hot path writes nothing to the database. To let the watchdog see guard blocks, `hot/guard.ts` adds a spool event of
a **new** type `guard.block` (with `tool`, the call hash and the failure count, never the command) when it blocks. It
joins `KNOWN_TYPES` in `ingest.ts` and `AgentEventType` in `packages/core/src/registry/events.ts`. The ACP host's
`scope.dirty` event (§2.5) joins both lists the same way.

---

## 6. CLI and dashboard

### 6.1 CLI

```sh
acc team list                                  # team files available (home repo and <ACC_HOME>/teams)
acc team use <id|file|url> [--workspace <id>] [--yes]
acc team show [--workspace <id>] [--tool <tool>] [--json]
acc team on|off [--workspace <id>]
acc sessions alerts [--open] [--workspace <id>] [--json]
acc sessions watch [--interval 30s]            # runs the watchdog without the server (§7.1)
acc sessions actions [off|nudge|nudge-then-stop] [--workspace <id>]   # §7.4
```

### 6.2 Dashboard

- **Library → Agents** (`apps/dashboard/src/features/library/pages/AgentsPage.tsx`): a Position column and a team
  picker for the workspace, with the resolved model per tool and the tier warning for Codex and Cursor.
- **Sessions** (`features/sessions/components/SessionsView.tsx`): an alert badge per row (`stuck`, `looping`,
  `drifting`) using the status colors of `design-system.md` §2.4, and a filter "Needs attention".
- **Session detail** (`SessionDetail.tsx`, `SessionTimeline.tsx`): the alert with its evidence (the repeated events are
  highlighted in the timeline), and for ACC-hosted sessions the actions **Nudge** and **Stop**, both behind the confirm
  dialog of `design-system.md` §15. Children are shown in the workflow graph (§6.3).

### 6.3 Workflow graph

A team run is a tree of sessions that can run in parallel, and the timeline of one session cannot show it. The
workflow graph (**new**) draws the whole run as one left-to-right flow, after the flow diagram of Anthropic's AI-native
SDLC playbook: the chief on the left, the steps it delegated to the right, parallel branches stacked, and the next step
or the human approval gate at the end of each branch. It answers four questions at a glance: what is done, which role
and model is running now, what runs next, and what waits on a person.

**Where it shows.**

| Place | File | Scope |
| --- | --- | --- |
| Session detail | `features/sessions/components/SessionDetail.tsx` | A card above the timeline for any session with children or a `team_role`. Scope: the whole tree of its root. |
| Chat turn | `features/agents/components/ChatThread.tsx`, next to `ChildrenStrip` | A compact graph under the turn that started children. Scope: the children of that turn. |
| Spec task | `features/speckit/components/SpecFlowView.tsx` | Inside a task row whose related sessions include a session tree. Scope: that tree. |

**Data.** `GET /api/v1/sessions/:id/graph` (**new**) returns the output of `sessionGraph(db, rootId)` (**new**,
`packages/db/src/sessions/graph.ts`), a read of `listDescendants`, queued `session_requests`, open `acp_permissions` and
open `session_alerts`:

```ts
interface WorkflowNode {
  id: string;                         // session id, request id (queued) or permission id (gate)
  kind: 'session' | 'queued' | 'gate';
  parentId: string | null;
  role: string | null;                // team_role
  position: Position | null;          // team_position
  agent: string;                      // agent CLI id
  model: { requested: string | null; running: string | null };
  state: 'done' | 'running' | 'waiting' | 'failed' | 'next';
  branch: string | null;              // worktree branch when the child runs in a worktree
  alerts: { id: string; kind: 'stuck' | 'looping' | 'drifting'; severity: 'info' | 'warn' | 'critical' }[];
  startedAt: string | null;
  endedAt: string | null;
}
// → { rootId: string; stamp: string; nodes: WorkflowNode[] }
```

States come from `ChildStatus` and reuse the workflow vocabulary of `design-system.md` §5: `ended` and `idle` are done
(`synced`), `working` is running (`running`, cyan), `failed` is failed (`error`), `waiting_permission` and an open
permission card are waiting (`disabled` color, `clock` icon, label "Waiting for you"), and a queued request is next
(`disabled` color, `circle-dashed` icon, label "Next"). The graph holds metadata only: no prompt, no answer, no command
text.

**Drawing.** Hand-drawn SVG per `design-system.md` §8.5, with no graph library (no React Flow, `dagre`, `elk` or `d3`).
A pure `layoutWorkflow(nodes)` (**new**, `features/sessions/lib/workflow-layout.ts`, beside the existing
`speckit/lib/spec-flow-layout.ts`) puts nodes in columns by depth (0, 1, 2) and in rows by start time. Each child that
runs in a worktree gets its own lane with a `git-branch` label, so parallel branches read as parallel. Queued and gate
nodes sit at the end of their parent's lane. Above 30 nodes, finished siblings fold into one "+N done" node.

| Part | Look |
| --- | --- |
| Node | `rect` 176 × 48, `rounded-lg`, fill `var(--card)`, 1 px stroke in the state's token; StatusChip icon, role id, position as a Micro label, model in mono (`opus`, `sonnet`, `haiku`), and `requested opus, running default` when they differ (§3.1) |
| Edge | cubic `path`, stroke `var(--border)`; the edge into a running node uses `var(--running)` |
| Lane | `muted` band behind a worktree branch, branch name in mono, middle-truncated |
| Alert badge | pill on the node corner in `drift` (magenta) with `triangle-alert` and the alert kind as text; `critical` uses `error` |
| Selection and focus | `primary` (navy) stroke and the 2 px `ring` |

Colors come only from CSS variables (the `design-system.md` §12 lint rule bans hex), so both themes work unchanged.
Motion follows `design-system.md` §6: a node cross-fades its state in 200 ms when it changes, a new node fades in with
an 8 px shift, and a running node pulses its dot; nothing moves on a refresh that changed nothing, and under reduced
motion every change is instant.

**Clicks.** Every node is an SVG `<a>` that goes somewhere:

| Target | Opens |
| --- | --- |
| Session node | `/sessions/<id>` for that child |
| Gate node | the session's permission card (`PermissionCard.tsx`), where the person approves or rejects |
| Alert badge | the alert evidence in the session detail, with the repeated events highlighted (§6.2) |
| Lane label | the worktree's Changes panel (`ChangesPanel.tsx`) |
| "+N done" | expands the folded siblings in place |

**Live updates.** The graph rides the existing session stream, `GET /api/v1/live/stream?session=<root>`
(`packages/server/src/live/stream.ts`). `LiveSource` gains `treeMark(rootId)` (**new**), a digest of the stamps of the
root's descendants plus the counts of their queued requests, open permission cards and open alerts. When it changes,
the hub sends a **new** `tree` frame with the stamp, and the client refetches the graph, at most once per 500 ms. Since
the watchdog runs before `hub.notify()` (§7.1), an alert and the state change that caused it reach the graph in the
same refetch.

**Accessibility.** The SVG has `role="group"` and an `aria-label` that counts the states ("Workflow: 3 done, 2
running, 1 waiting for you"). Tab moves through nodes in flow order, arrow keys move along and across lanes, and Enter
opens the target. Each node has a tooltip (§Hints in `design-system.md`) with the full role, model, duration and cost. A
"View as list" toggle shows the same nodes in the dashboard `DataTable`. State changes go to the `aria-live="polite"`
region, at most one announcement per 2 s.

---

## 7. Watchdog

### 7.1 Where it runs

`evaluateWatchdog(db, now)` (**new**, `packages/db/src/sessions/watchdog.ts`) is a pure read of `agent_sessions`,
`agent_events` and `agent_session_files` plus writes to `session_alerts`. It runs:

- in the server right after each ingest commit, before `hub.notify()` (`packages/server/src/ingest/ingester.ts`), so an
  alert reaches the live stream in the same tick;
- from `acc sessions watch` when no server runs.

It looks only at sessions with status `running` or `idle` and at most the last 500 events of each, so its cost does
not grow with history.

### 7.2 Detectors

Each detector has an id, a kind, a default threshold and the evidence it stores.

| Id | Kind | Fires when | Default |
| --- | --- | --- | --- |
| `stuck.open-turn` | stuck | A `turn.start` has no `turn.stop` or `turn.error` and no event for N minutes. | 10 min |
| `stuck.waiting-approval` | stuck | An `acp_permissions` card for the session is open for N minutes. | 15 min, `info` |
| `stuck.child-waiting` | stuck | A parent waits in `get_session_result` on a child that is itself `stuck`. | inherits |
| `loop.same-failure` | looping | N `tool.failed` events in a row with the same tool and the same failure signature. The hot path already computes it (`failureSignature` in `hot/signature.ts`); the spool event gains its `sigHash` (**new** field `tool.sig`, a 16-character hash), stored in `meta_json`. | 3 in 10 min |
| `loop.guard-block` | looping | Any `guard.block` event (§5.2). | 1, `critical` |
| `loop.edit-churn` | looping | The same file edited N times in one turn with `added` and `removed` cancelling out (±10%). | 6 |
| `loop.tool-storm` | looping | More than N `tool.call` events in one turn. | 150 |
| `drift.locked-edit` | drifting | A `policy.locked_edit` event (already derived at ingest). | 1 |
| `drift.outside-scope` | drifting | A child in a worktree edits a path outside `worktree_path`, a `readOnly` role's session has a `file.edit`, or a `scope.dirty` event arrives (§2.5). | 1, `critical` |
| `drift.compaction` | drifting | N `context.compact` events, or `context_peak_pct` at or above P. | 2, 90% |
| `drift.over-budget` | drifting | `cost_amount` or `tokens_input + tokens_output` passes the session cap of the team file. | off unless set |

A detector closes its alert itself (`closed_by = 'auto'`) when the condition has been false for one interval, for
example a `turn.stop` arrives.

### 7.3 Settings

Thresholds live in `<ACC_HOME>/watchdog.json` (**new**), the same pattern as `guard.json`: missing means defaults, a
file that does not parse turns the watchdog off and `acc doctor` says so. A team file's `watchdog:` block overrides per
workspace. Each threshold has bounds (for example `stuckMinutes` 2 to 120) and values outside them are clamped, as
`guardClamp` does.

### 7.4 Actions

Only for sessions ACC hosts (`agent_sessions.source = 'acp'`, `ACP_SOURCE` in `packages/db/src/sessions/acp.ts`:
children, side chats and chats started from the Agents page or `acc run`), and only when
the person turns them on per workspace (`watchdog.actions: off | nudge | nudge-then-stop`, default `off`):

- **Nudge**: one message through the same path as `send_to_session`, worded per detector, for example "You have
  failed the same `pnpm test` call 3 times. Stop, explain what is failing, and try a different approach or ask." At most
  one nudge per alert.
- **Stop**: `AcpManager.stop(id, 'watchdog')` (`packages/acp/src/manager.ts`), which stops its children too. Only after
  a nudge got no `turn.stop` within 5 minutes, and only with `nudge-then-stop`.

Every action is a `session_alerts.closed_by` value and a timeline row, so the person sees what ACC did.

As built (phase 5): the switch is the `workspaces.watchdog_actions` column, set with `acc sessions actions`, not a key
of the team file, because a shared team file must not be able to let ACC stop a person's sessions. Detectors that wait on
a person or a child (`stuck.waiting-approval`, `stuck.child-waiting`) and `info` alerts get no action. A message cannot
join a turn in progress, so a nudge first cancels the open turn. A session gets one nudge at a time (no second nudge until
the first is 5 minutes old). The nudge is the `watchdog.action` event itself (alert id in its meta), which makes "one per
alert" a single atomic insert; a stop closes its alert with `action:stop`, and an alert that clears after a nudge closes
with `action:nudge`. The server runs the actions in the same pass as the watchdog; `acc sessions watch` has no hosted
sessions and never acts.

---

## 8. Security and privacy

- Evidence holds event ids, counts and hashes, never prompts, command text or file contents, like `agent_events` and the
  guard state.
- A team file is data only (§4.3): no hooks, MCP servers, rules or scripts. Its `prompt` bodies are shown before
  applying, because they become child prompts.
- Actions never reach a session ACC does not host, and are off by default.
- `drift.outside-scope` uses `isInside` from `packages/acp/src/pathGuard.ts` (`isPathInside` in `@acc/core`), which
  resolves `..` and symbolic links, so neither can hide an edit.
- The `verify` policy (§2.5) widens `readonly` by named programs only. `commands` cannot name a shell (`bash`, `sh`,
  `pwsh`, `cmd`), so a role cannot get a general shell through it, and the dirty-path check catches what a listed
  program writes.
- The workflow graph endpoint (§6.3) sits behind the same token and host checks as the rest of `/api/v1`, and returns
  ids, roles, models, states, branch names and alert kinds only.

---

## 9. Test plan

- **Roles** (`packages/core/src/config/roles.test.ts`): position defaults fill only unset fields; the team layer sits
  between registry and machine; a team file cannot raise limits; `explore` resolves to `fast`, `low`, read-only;
  `verifier` keeps `balanced` from its file; `commands` is refused without `readOnly: true` and a shell tool, and
  refused when it names a shell.
- **Delegation** (`packages/mcp/src/children.test.ts`, `packages/acp/src/children.test.ts`): director → director
  refused with the allowed list; specialist cannot start anyone; read-only role forces `readonly`; a read-only role with
  `commands` starts on `verify`; unknown model reported in the result.
- **Policy** (`packages/acp/src/policy.test.ts`): `verify` allows reads and listed programs, and denies unlisted
  programs, edits, deletes, moves and fetches without a card.
- **Watchdog** (`packages/db/src/sessions/watchdog.test.ts`, **new**): one fixture per detector that fires and one
  that must not; alerts close on their own; the 30-session normal-work fixture produces no `stuck` or `looping` alert;
  a verifier that leaves a tracked file dirty opens `drift.outside-scope`, one that only writes ignored files does not.
- **Ingest**: `guard.block` and `scope.dirty` events are accepted and counted.
- **Server** (`packages/server/src/live/stream.test.ts`): an alert opened during ingest is in the next stream message;
  a child changing state sends one `tree` frame on its root's stream, and a tick with no change sends none.
- **Workflow graph data** (`packages/db/src/sessions/graph.test.ts`, **new**): a chief with two parallel worktree
  children, a queued request and an open permission card gives the expected nodes, states and branches; no prompt,
  answer or command text appears in the output.
- **Workflow graph layout** (`apps/dashboard/src/features/sessions/lib/workflow-layout.test.ts`, **new**): columns by
  depth, one lane per worktree branch, queued and gate nodes at the end of their lane, folding above 30 nodes, stable
  positions when a state changes.
- **Workflow graph UI**: axe-core on the session detail with a graph in both themes; a keyboard pass (Tab, arrows,
  Enter reach every node and its target); "View as list" shows the same nodes; no hex color in the component.

---

## 10. Rollout

| Phase | PR | Contents |
| --- | --- | --- |
| 1 | `feat(core): Add role positions and the team layer` | `position`, defaults, `team-schema.ts`, team layer in `resolveRoles`, starter roles, `acc team list|use|show`. |
| 2 | `feat(mcp): Start child sessions by role` | `role` on `start_session`, `list_team_roles`, `team_mode`, `team_role` columns, model set through ACP; `explore` and `verifier` starter roles, the `commands` field and the `verify` policy (§2.5). |
| 3 | `feat(db): Flag stuck, looping and drifting sessions` | `session_alerts`, `evaluateWatchdog`, `guard.block`, server hook, `acc sessions alerts|watch`, `watchdog.json`; `scope.dirty` and its check in `drift.outside-scope`. |
| 4 | `feat(dashboard): Show team roles, session alerts and the workflow graph` | Agents page position and team picker, Sessions badges and filter, detail evidence; `sessionGraph`, `GET /api/v1/sessions/:id/graph`, `treeMark` and the `tree` frame, `layoutWorkflow` and the graph in session detail, chat turns and spec tasks (§6.3). |
| 5 | `feat(acp): Nudge or stop a hosted session the watchdog flagged` | Actions, per-workspace switch (workspaces.watchdog_actions, cc sessions actions), timeline rows (watchdog.action events). |

Phase 4 reads what phases 2 and 3 write (`team_role`, `team_position`, `session_alerts`) and adds no column, so phases 1
to 3 ship and work without it. Before phase 3 the graph simply shows no alert badges, and between phases 2 and 3 a
verifier runs on the `verify` policy without the `scope.dirty` backstop.

`docs/features/en/agents.md`, `sessions.md` and their `vi/` copies are updated in phases 1, 2, 3 and 4.

---

## 11. Open questions

1. **Positions as role types.** Adding `chief`, `director` and `specialist` to `ROLE_TYPES` instead of a new field is
   simpler, but loses "a reviewer specialist". This spec picks the separate field; revisit if no team file uses the
   combination after phase 1.
2. **Cursor children.** Cursor's ACP agent does not offer a model option today, so its children always run on the
   default model. The team view says so; whether to block Cursor as a child agent in team mode is a product call.
3. **Edit churn threshold.** Six edits with cancelling diffs is a guess; phase 3 tunes it on imported sessions before
   it can trigger actions.
4. **Planned steps in the graph.** The graph shows as "next" only what is already queued (`session_requests`). A chief
   that has planned four more steps but not started them shows none. A **new** MCP tool for the chief to declare its
   plan would fill the graph ahead of time, at the cost of one more tool call per run; decide after phase 4 shows
   whether people miss it.
5. **Verifier commands.** `pnpm`, `npm`, `npx` and `node` cover this repo. Repos on other stacks need their own list
   in the team file; whether ACC should guess one from the repo profile is open.
