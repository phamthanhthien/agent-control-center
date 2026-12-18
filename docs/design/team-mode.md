# Team mode and the Sessions watchdog

Version 0.1 (2026-12-18). Status: proposed, not implemented. Target release: 0.3.0. Scope: `@acc/core`, `@acc/db`,
`@acc/mcp`, `@acc/acp`, `@acc/cli`, `@acc/server` and the dashboard (`apps/dashboard`).

Every path and function named here was checked against `origin/develop` at `87bca39`. Names marked **new** do not exist
yet. "Team" in this document means a set of agent roles that work together on one task. It does not mean several
people sharing one ACC server; that is the README's "team mode is on the roadmap" and stays out of scope (§1.4).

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

### 1.3 Targets

| Measure | Target |
| --- | --- |
| Share of child sessions started with a role once team mode is on | 100% (a role is required, §3.2) |
| Cost of a typical chief → 2 directors → 4 specialists run against the same run with every agent on `strong` | at least 50% lower (measured from `agent_sessions.cost_amount` and `tokens_*`) |
| Time from a loop starting to the alert on the Sessions page | under 60 s with the server running |
| False alerts on the 30-session fixture of normal work | zero `stuck` or `looping`, at most one `drifting` |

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

`registry/agents/` gains three files (**new**), each a short body that states the position's job and when to delegate:

| File | `roleType` | `position` |
| --- | --- | --- |
| `chief.md` | `planner` | `chief` |
| `director.md` | `worker` | `director` |
| `specialist.md` | `worker` | `specialist` |

The existing six (`advisor`, `explorer`, `planner`, `researcher`, `reviewer`, `worker`) get no position, so nothing
changes for a person who does not turn team mode on.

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
   `readonly: false` cannot widen it), and the tool list mapped by `mapTools`.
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
joins `KNOWN_TYPES` in `ingest.ts` and `AgentEventType` in `packages/core/src/registry/events.ts`.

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
```

### 6.2 Dashboard

- **Library → Agents** (`apps/dashboard/src/features/library/pages/AgentsPage.tsx`): a Position column and a team
  picker for the workspace, with the resolved model per tool and the tier warning for Codex and Cursor.
- **Sessions** (`features/sessions/components/SessionsView.tsx`): an alert badge per row (`stuck`, `looping`,
  `drifting`) using the status colors of `design-system.md` §2.4, and a filter "Needs attention".
- **Session detail** (`SessionDetail.tsx`, `SessionTimeline.tsx`): the alert with its evidence (the repeated events are
  highlighted in the timeline), and for ACC-hosted sessions the actions **Nudge** and **Stop**, both behind the confirm
  dialog of `design-system.md` §15. Children are shown as a tree with their position.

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
| `drift.outside-scope` | drifting | A child in a worktree edits a path outside `worktree_path`, or a `readOnly` role's session has a `file.edit`. | 1, `critical` |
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

---

## 8. Security and privacy

- Evidence holds event ids, counts and hashes, never prompts, command text or file contents, like `agent_events` and the
  guard state.
- A team file is data only (§4.3): no hooks, MCP servers, rules or scripts. Its `prompt` bodies are shown before
  applying, because they become child prompts.
- Actions never reach a session ACC does not host, and are off by default.
- `drift.outside-scope` uses `isInside` from `packages/acp/src/pathGuard.ts` (`isPathInside` in `@acc/core`), which
  resolves `..` and symbolic links, so neither can hide an edit.

---

## 9. Test plan

- **Roles** (`packages/core/src/config/roles.test.ts`): position defaults fill only unset fields; the team layer sits
  between registry and machine; a team file cannot raise limits.
- **Delegation** (`packages/mcp/src/children.test.ts`, `packages/acp/src/children.test.ts`): director → director
  refused with the allowed list; specialist cannot start anyone; read-only role forces `readonly`; unknown model
  reported in the result.
- **Watchdog** (`packages/db/src/sessions/watchdog.test.ts`, **new**): one fixture per detector that fires and one
  that must not; alerts close on their own; the 30-session normal-work fixture produces no `stuck` or `looping` alert.
- **Ingest**: `guard.block` events are accepted and counted.
- **Server** (`packages/server/src/live/stream.test.ts`): an alert opened during ingest is in the next stream message.

---

## 10. Rollout

| Phase | PR | Contents |
| --- | --- | --- |
| 1 | `feat(core): Add role positions and the team layer` | `position`, defaults, `team-schema.ts`, team layer in `resolveRoles`, starter roles, `acc team list|use|show`. |
| 2 | `feat(mcp): Start child sessions by role` | `role` on `start_session`, `list_team_roles`, `team_mode`, `team_role` columns, model set through ACP. |
| 3 | `feat(db): Flag stuck, looping and drifting sessions` | `session_alerts`, `evaluateWatchdog`, `guard.block`, server hook, `acc sessions alerts|watch`, `watchdog.json`. |
| 4 | `feat(dashboard): Show team roles and session alerts` | Agents page position and team picker, Sessions badges and filter, detail evidence. |
| 5 | `feat(acp): Nudge or stop a hosted session the watchdog flagged` | Actions, per-workspace switch, timeline rows. |

`docs/features/en/agents.md`, `sessions.md` and their `vi/` copies are updated in phases 1 and 3.

---

## 11. Open questions

1. **Positions as role types.** Adding `chief`, `director` and `specialist` to `ROLE_TYPES` instead of a new field is
   simpler, but loses "a reviewer specialist". This spec picks the separate field; revisit if no team file uses the
   combination after phase 1.
2. **Cursor children.** Cursor's ACP agent does not offer a model option today, so its children always run on the
   default model. The team view says so; whether to block Cursor as a child agent in team mode is a product call.
3. **Edit churn threshold.** Six edits with cancelling diffs is a guess; phase 3 tunes it on imported sessions before
   it can trigger actions.
