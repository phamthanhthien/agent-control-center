# ACC Tool Gateway

Version 0.1 (2026-12-18). Status: proposed, not implemented. Scope: `@acc/mcp`, `@acc/core`, `@acc/db`, `@acc/cli`,
`@acc/server` and the dashboard (`apps/dashboard`). It extends the gateway that already exists in
`packages/mcp/src/gateway.ts` (`acc_search_tool`, `acc_call_tool`) instead of replacing it.

Every path, table and function named here was checked against `origin/develop` at `532f9c3`. Names marked **new** do
not exist yet.

---

## 1. Problem and goal

### 1.1 Problem

Each agent session starts by loading everything its config points at: always-on rules, the name and description of
every skill, every MCP server's full tool list (name, description and JSON schema per tool), subagent definitions and
the session-start block. The cost grows with what a person has installed, not with what the task needs.

ACC already measures this. `measureBudget` in `packages/cli/src/budget/service.ts` plans a dry-run sync and charges
each agent for rules, skills, MCP tool descriptions, memory and handoff (`BUDGET_PARTS` in
`packages/core/src/budget/breakdown.ts`). The defaults in `packages/core/src/budget/thresholds.ts` warn at
`skills: 3000` and `total: 15000` tokens. Two gaps make the MCP part worse than the numbers show:

- An MCP server ACC cannot list is charged a flat `UNKNOWN_SERVER_TOKENS = 800` (`packages/cli/src/budget/plan.ts`).
  A real server with 30 tools and full schemas usually costs several thousand tokens, so the report under-counts.
- Only registry tools with `mcp.gateway: true` (today only `registry/tools/figma.yaml`) are kept out of the agents' MCP
  files. Servers installed through the library (`<ACC_HOME>/library/mcp/servers.yaml`, read by `loadMcpServers` in
  `packages/core/src/config/load.ts`) are written into every repo's MCP files.

### 1.2 Goal

ACC holds the full catalog of skills, MCP servers, agents and rules centrally. A repo needs only:

1. the ACC MCP entry (`agent-control-center`, written by `acc sync` as today), and
2. one short always-on rule (the bootstrap rule, §6.1),

plus a small **pinned native set** (§4) of things that must stay directly attached. Everything else is found and used
through compact meta-tools (§3).

### 1.3 Targets

| Measure | Target | How it is checked |
| --- | --- | --- |
| Session-start tokens for a workspace with 30 skills and 5 MCP servers (about 120 tools) | at least 70% lower than without the gateway | Context budget report, `gateway` section (§7.3) |
| Gateway meta-tool descriptions added to the ACC tool list | at most 900 tokens for all `find_*`, `get_agent` and `call_tool` (phase 2 measured about 1050: the whole descriptor counts, and the `query`, `queries` and `limit` schema of each finder plus the SDK's `$schema` URL cost about 100 each; `descriptors.test.ts` enforces 1100 until the schemas shrink) | `accToolDescriptors` measured by `heuristicEstimator` |
| `find_*` latency, warm | p95 under 150 ms | bench in `packages/mcp/scripts/` (**new**) |
| `call_tool` overhead on top of the downstream call, warm server | p95 under 50 ms | same bench |
| Secret values in repo files, MCP files, tool results or `acc.db` | zero | leak test (§10.4) |

### 1.4 Non-goals

- Proxying hooks. Hooks are run by the agent itself (`.cursor/hooks.json`, `.kiro/hooks/`, `~/.kiro/agents/<name>.json`)
  and cannot go through MCP. They are always native (§4.1).
- Replacing an agent's own permission system for its native tools (read, edit, shell).
- Team or remote mode. The gateway runs on the person's machine, like the rest of ACC.
- A hosted catalog. Search covers what is installed on this machine only.

---

## 2. What exists today

| Piece | Where | What it does now | What the gateway changes |
| --- | --- | --- | --- |
| Gateway tools | `packages/mcp/src/gateway.ts` | `searchGatewayTools` starts every enabled gateway server, lists its tools, matches words with `String.includes`, closes it. `callGatewayTool` starts the server, calls one tool, closes it. 60 s timeout, 20 results. | Catalog cache (§5.2), warm pool (§5.3), policy (§8), audit (§8.5), renamed to `find_mcp` / `call_tool` with the old names kept as aliases for one release. |
| Tool registry | `packages/core/src/tools/index.ts` (`toolSchema`, `loadTools`, `toolEnabled`) and `registry/tools/*.yaml` | `mcp.gateway` boolean per tool. | Stays the registry default. A workspace can pin a gateway tool natively or move a direct tool behind the gateway (§4.2). |
| Library MCP servers | `packages/core/src/install/mcp.ts` (`parseMcpInput`), `packages/cli/src/install/ledger.ts`, `<ACC_HOME>/library/mcp/servers.yaml` | Parsed from `npx ...` or MCP JSON. `env` is stored as plain text. Always written into repo MCP files. | Gateway-capable, `env` values move to the secret store (§9). |
| Registry search | `packages/db/src/registry/search.ts` (`replaceRegistryIndex`, `searchRegistryIndex`), `searchContent` in `packages/mcp/src/tools.ts` | FTS5 `registry_fts` with `unicode61 remove_diacritics 2`, manual `đ` fold, prefix terms, `snippet()`, 20 hits. The index is dropped and rebuilt on every `search` call. | Reused by every `find_*` tool. Rebuilt only when its fingerprint changes (§5.1). |
| On-demand loading | `workspace_load_overrides` table, `readLoadOverrides` / `setLoadOverride` in `packages/db/src/budget/store.ts` | A rule or skill with `mode = 'on-demand'` gets no file; `get_rules` and `get_skill` serve its text. | Same table carries the pin and gateway choices for every kind (§4.3). |
| Context budget | `packages/core/src/budget/*`, `packages/cli/src/budget/plan.ts`, `service.ts`, workspace tab `?tab=budget` | Per-agent bars, heaviest items, never-used filter, load-on-demand action. | Real downstream tool sizes from the catalog, a gateway savings section and runtime fetch cost (§7). |
| Approval cards | `acp_permissions` table, `approve()` in `packages/mcp/src/children.ts`, `SessionPolicy` in `packages/acp/src/policy.ts` | Cards for `start_session` and `run_command`, answered on the dashboard. | Reused for `call_tool` writes (§8.3). |
| Call log | `mcp_calls` table, `callRow` / `recordCallRow` in `packages/mcp/src/telemetry.ts` | Tool name, argument names (never values), artifact ids, duration. Only while telemetry is on. | `artifactIdsOf` learns the new tools; gateway calls also go to `gateway_calls` (§8.5). |
| Role presets | `registry/agents/*.md`, `resolveRoles` in `packages/core/src/config/roles.ts` | Rendered as `.claude/agents/<role>.md` for opted-in workspaces; Kiro agent configs in `~/.kiro/agents`. | Searchable with `find_agent`, readable with `get_agent` (§3.4). |
| Server mode | `ACC_MCP_MODE=server`, `mcpModeOf` in `packages/mcp/src/via-server.ts`, `POST /api/v1/mcp/db-op` in `packages/server/src/app.ts` | Database work goes through the local server; on failure it runs in the MCP process. | Phase 6 moves the warm pool into the server so agents share one pool (§5.3). |

The ACC server registers 24 tools in `packages/mcp/src/server.ts` (`docs/features/en/mcp.md` still says 22). The
gateway adds 5 tools and, after the alias release, removes 2 (§3.7).

---

## 3. Meta-tool surface

All tools are registered with the `tool(...)` wrapper in `createServer` (`packages/mcp/src/server.ts`), so each call
gets the per-request `RepoContext` and a `mcp_calls` row. All return one `text` block of JSON, like every ACC tool.
All respect the scope rules of `scopedRegistry`: `scope.off` answers empty, project-only mode hides global items that
are not kept, and switched-off artifacts are never returned.

### 3.1 Shared shapes

```ts
// packages/mcp/src/gateway/types.ts (new)
export type FindKind = 'skill' | 'mcp' | 'agent' | 'rule';

export interface FindArgs {
  /** Words to match. Accents are ignored ("thiết kế" = "thiet ke"). Empty lists the top items. */
  query: string;
  /** Several queries in one call; results are merged and de-duplicated. At most 5. */
  queries?: string[];
  /** 1 to 20, default 8. */
  limit?: number;
}

export interface FindHit {
  id: string;
  kind: FindKind;
  title: string;
  /** At most 200 characters, from `trimmed()` in packages/db/src/registry/search.ts. */
  description: string;
  /** Around 30 tokens of text around the match, from FTS5 snippet(). */
  snippet: string;
  /** Native items are already in the agent's context: the agent should use them directly. */
  delivery: 'native' | 'gateway';
  /** Where it comes from: registry, library, speckit:<source>, tool:<id>, project. */
  source: string;
}

export interface FindResult {
  hits: FindHit[];
  /** Set when nothing matched: what the agent can try next. */
  hint?: string;
  /** Catalog sources that failed (a server that would not start). The rest of the result still holds. */
  errors?: { source: string; error: string }[];
}
```

A small default `limit` (8) keeps each answer short; an agent that needs more passes `limit`. Hits never carry bodies
or input schemas, except `find_mcp`, which returns the schema of each hit because the agent needs it to call the tool.

### 3.2 `find_skill` and `get_skill`

- `find_skill(query, queries?, limit?)` searches the skills of the scoped registry (`scopedRegistry(root, scope).skills`:
  registry skills, library skills, Spec Kit skills of the repo and registry tool skills).
- `get_skill(id | ids)` is the existing tool. It gains an optional `ids: string[]` (at most 5) so an agent can load
  related skills in one round trip. A single `id` keeps today's result shape exactly.

Description (tool text the agent reads, about 60 tokens):

> Find a skill (a how-to for a task: a workflow, a framework, a tool). Call it before starting a task type you have no
> skill loaded for, and before saying no skill exists. Returns ids with a short description; load one with get_skill.

### 3.3 `find_mcp` and `call_tool`

- `find_mcp(query, queries?, limit?, server?)` searches the tool catalog of every MCP server that is served through
  the gateway for this workspace (§4). Each hit is `FindHit` plus:

  ```ts
  interface McpHit extends FindHit {
    kind: 'mcp';
    server: string;
    tool: string;
    inputSchema: unknown;
    /** From the downstream tool annotations and ACC policy (§8.1). */
    access: 'read' | 'write' | 'destructive';
    /** What call_tool will do for this tool right now. */
    approval: 'allow' | 'ask' | 'deny';
  }
  ```

  `server` limits the search to one server. An empty `query` with `server` lists that server's tools (capped by
  `limit`).

- `call_tool(server, tool, args?)` calls one downstream tool through the pool (§5.3) after the policy check (§8). The
  result is `{ server, tool, isError, content }` like `callGatewayTool` today, plus `truncated: true` when the content
  was cut (§5.4). A refusal is `{ server, tool, refused: true, reason, approval }`, never an exception.

Descriptions:

> find_mcp: Find a tool of the MCP servers ACC serves for this repo (for example Figma, GitHub, a database). Returns
> server, tool, input schema and whether it needs approval. Then run it with call_tool.

> call_tool: Run one tool found with find_mcp: server, tool and its arguments. Tools that change things may need the
> person's approval first; the result says so.

### 3.4 `find_agent` and `get_agent`

An "agent" here is a role preset: `registry/agents/*.md` resolved with workspace overrides by `resolveRoles`
(`packages/core/src/config/roles.ts`). It is not an agent CLI id (`kiro`, `cursor`, `claude`, `codex`, checked by
`isAgentId` in `@acc/acp/agents`), which `start_session` takes.

- `find_agent(query, queries?, limit?)` searches role name, `roleType` and description.
- `get_agent(id)` returns:

  ```ts
  interface AgentCard {
    id: string;
    roleType: RoleType;
    description: string;
    /** The role's instructions (the markdown body). */
    body: string;
    model: ModelRef;
    effort: EffortRef;
    tools: string[];
    readonly: boolean;
    /** How to use it from here: a native subagent name when the target has one, else a start_session template. */
    use: { native?: string; startSession?: { agent: string; readonly: boolean; promptPrefix: string } };
  }
  ```

`use.native` is set when the role is pinned (§4.1) and rendered for the calling target, for example
`.claude/agents/<role>.md` or a Cursor subagent. Otherwise `use.startSession` tells the agent how to hand the work to a
child session with the role's body as the prompt prefix.

### 3.5 `find_rule`

- `find_rule(query, queries?, limit?, path?)` searches rule title, description and body. With `path`, hits are
  limited to rules whose `globs` match it (the same `globMatches` as `get_rules`).
- Bodies come from `get_rules` (unchanged) or the resource `acc://rules/<id>`. `find_rule` returns no body, so a
  search never costs more than about 60 tokens per hit.

`get_rules` stays the path-driven entry point that the bootstrap rule names. `find_rule` is for "is there a rule
about X" when no file is being touched yet.

### 3.6 The existing `search` tool

`search` (rules, skills and prompts) stays for one release with its current shape. Its description gains "Prefer
find_skill, find_rule or find_mcp". It is removed together with the aliases (§3.7).

### 3.7 Renames and aliases

| Today | New | Alias period |
| --- | --- | --- |
| `acc_search_tool(query)` | `find_mcp(query, …)` | One minor release: registered with the old name, a description that starts with "Deprecated: use find_mcp", and the old result shape. |
| `acc_call_tool(server, tool, args)` | `call_tool(server, tool, args)` | Same. |
| `search(query, kind)` | `find_skill`, `find_rule` | Same. |

The alias tools are excluded from the gateway token target (§1.3), but the budget shows their cost while they exist.

---

## 4. Pinned native set

### 4.1 What is always native

These are written as files by `acc sync`, exactly as today, whatever the gateway setting:

| Item | Why it cannot go behind the gateway |
| --- | --- |
| The ACC MCP entry | It is the gateway. |
| Locked rules (`locked: true`, for example `registry/bootstrap/acc-bootstrap.md`) | The agent must read them before its first tool call. `facts.lockedRuleIds` already marks them. |
| Hooks (`registry/hooks/*.json`, telemetry hooks) | The agent runs them itself, outside MCP. |
| Kiro agent configs (`~/.kiro/agents/<name>.json`) | They carry hooks and resources; Kiro reads them at start. |

### 4.2 What is native by default and can be changed per workspace

| Item | Default | Can move to the gateway? |
| --- | --- | --- |
| Always-on rules (`activation: always`, not locked) | native | Yes, as `on-demand` (exists today). |
| Glob, auto and manual rules | native in `files` and `hybrid` content modes | Yes. |
| Skills | native | Yes, as `on-demand` (exists today). |
| Role presets rendered as subagents (`.claude/agents/`, Cursor subagents) | native when the workspace opted in to roles | Yes. The agent then uses `get_agent` and `start_session`. |
| Registry tool MCP servers with `mcp.gateway: false` (CodeGraph) | native | Yes. |
| Registry tool MCP servers with `mcp.gateway: true` (Figma) | gateway | Can be pinned native. |
| Library MCP servers (`<ACC_HOME>/library/mcp/servers.yaml`) | native until the workspace turns gateway mode on, then gateway | Can be pinned native. |
| MCP servers the person wrote by hand into a repo file | untouched | Not managed. `acc gateway import` can adopt them (§11.2). |

"Hot" MCP servers, the ones the agent calls in almost every turn, should stay pinned: the per-call round trip through
ACC costs more than their descriptions. The dashboard suggests pins from `gateway_calls` (§8.5): a gateway server
called in more than half of the sessions of the last 14 days is shown with a **Pin** suggestion.

### 4.3 Data model

The existing `workspace_load_overrides` table (`workspace_id`, `kind`, `artifact_id`, `mode`, `updated_at`) gains new
kinds and a new mode. Today `kind` is `rule | skill` and `mode` is only `on-demand`.

| Column | Values after the change |
| --- | --- |
| `kind` | `rule`, `skill`, `mcp` (**new**), `agent` (**new**) |
| `mode` | `on-demand` (served through the gateway), `pinned` (**new**: always native, even in gateway mode) |

No row means the default of §4.2. `LoadKind` and `LoadChoice` in `packages/db/src/budget/store.ts` widen accordingly;
`setLoadOverride` keeps its signature. A row with `kind = 'rule'` and `mode = 'pinned'` for a locked rule is refused
(it is native anyway). The schema stays in `packages/db/src/client.ts` (`CREATE TABLE IF NOT EXISTS`), so no data
migration is needed; the existing rows keep their meaning.

The workspace-level switch is one **new** column on the `workspaces` table:

```sql
ALTER TABLE workspaces ADD COLUMN gateway_mode TEXT NOT NULL DEFAULT 'off'; -- 'off' | 'on'
```

`off` is today's behavior. `on` makes every non-pinned skill, non-always rule, role preset and library MCP server
default to `on-demand`. Always-on rules stay native in `on` mode unless the person moves them one by one, because they
hold the instructions the agent needs before it knows what to search for.

A machine-wide default for new workspaces goes into `acc.config.yaml` next to `defaults.inject`:

```yaml
defaults:
  gateway: off # on | off, default off until phase 6
```

### 4.4 Resolution

```ts
// packages/core/src/gateway/delivery.ts (new)
export type Delivery = 'native' | 'gateway';

export interface DeliveryInput {
  kind: 'rule' | 'skill' | 'mcp' | 'agent';
  id: string;
  locked?: boolean;
  activation?: 'always' | 'glob' | 'auto' | 'manual';
  /** registry/tools mcp.gateway for a registry tool server. */
  registryGateway?: boolean;
  source: 'registry' | 'library' | 'speckit' | 'tool' | 'project';
}

export function resolveDelivery(input: DeliveryInput, mode: 'on' | 'off', override: 'on-demand' | 'pinned' | undefined): Delivery;
```

Order: locked or hook → `native`; explicit `pinned` → `native`; explicit `on-demand` → `gateway`; registry tool server
→ `registryGateway`; `mode = 'on'` and not an always-on rule → `gateway`; else `native`. The sync planner
(`syncRepo` in `packages/cli/src/commands/engine.ts`), the budget planner and the MCP server all call this one
function, so a file is never written for an item the gateway serves, and the gateway never hides an item the agent
already has.

---

## 5. Search, catalog and process management

### 5.1 One search index for registry items

`find_skill`, `find_rule` and `find_agent` reuse `registry_fts` and its matching rules from
`packages/db/src/registry/search.ts`: NFKD with combining marks removed, `đ` folded to `d`, `[a-z0-9]+` keywords,
prefix terms (`"term"*`), `ORDER BY rank`, `snippet(..., 30)`.

Changes:

- `SearchDoc` gains `source` and `delivery` (stored `UNINDEXED`) and `kind` gains `agent`.
- `searchRegistryIndex(file, query, { kind?, limit? })` (**new** options) filters by kind in SQL
  (`AND kind = ?`), so `find_skill` does not scan rules.
- The index is no longer rebuilt per call. `searchContent` today calls `replaceRegistryIndex` before every search.
  A **new** `registry_fts_meta` table holds one fingerprint per scope key (`workspaceId` or `global`), computed from the
  same inputs `fingerprintOf` in `packages/cli/src/budget/service.ts` uses for registry content: the `stamp()` of
  `registry/`, `acc.config.yaml` and `<ACC_HOME>/project/<id>`, plus the artifact switches, project-only setting and load
  overrides. The rebuild runs only when it differs. `stamp()` moves from `@acc/cli` to `@acc/core/fs` so `@acc/mcp` can
  use it without a dependency cycle (`pnpm check:cycles`).
- The index holds every item once per scope key (column `scope_key`), so two workspaces open at the same time do not
  rebuild each other's index.

### 5.2 Downstream tool catalog

Starting every gateway server on every search (today's `searchGatewayTools`) costs seconds per call and fails when a
server needs sign-in. The gateway keeps a catalog instead.

**New** tables in `acc.db`:

```sql
CREATE TABLE IF NOT EXISTS gateway_servers (
  server_id TEXT PRIMARY KEY,         -- registry tool id or library server id
  source TEXT NOT NULL,               -- 'tool' | 'library'
  config_hash TEXT NOT NULL,          -- sha256 of command, args, url and env NAMES (never values)
  server_version TEXT,                -- serverInfo.version from initialize
  listed_at TEXT,                     -- last successful tools/list
  last_error TEXT,                    -- redacted, at most 300 characters
  tool_count INTEGER NOT NULL DEFAULT 0,
  descriptor_tokens INTEGER NOT NULL DEFAULT 0  -- what the tool list would cost natively (§7.1)
);

CREATE TABLE IF NOT EXISTS gateway_tools (
  server_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  title TEXT,
  description TEXT NOT NULL,
  input_schema_json TEXT NOT NULL,
  annotations_json TEXT,              -- readOnlyHint, destructiveHint, idempotentHint, openWorldHint
  tokens INTEGER NOT NULL,            -- heuristicEstimator of JSON.stringify({ name, description, inputSchema })
  PRIMARY KEY (server_id, tool)
);

CREATE VIRTUAL TABLE IF NOT EXISTS gateway_tools_fts USING fts5(
  server_id, tool, title, description, tokenize = 'unicode61 remove_diacritics 2'
);
```

Refresh rules:

- **On demand.** `find_mcp` reads the catalog. A server with no rows, or whose `config_hash` changed, is listed once
  (through the pool, so it stays warm for the `call_tool` that usually follows).
- **TTL.** A catalog older than 24 hours is listed again in the background after the answer is sent; the stale rows
  answer the current call.
- **Change notification.** When a pooled server sends `notifications/tools/list_changed`, its rows are refreshed.
- **Manual.** `acc gateway catalog refresh [server]` and a **Refresh** button on the dashboard.
- **Failure.** A server that fails keeps its last good rows, `last_error` is set, and `find_mcp` reports it in
  `errors` without failing the call.

Matching uses the same keyword folding as §5.1, so `find_mcp` and `find_skill` behave the same for the agent.

### 5.3 Warm pool

```ts
// packages/mcp/src/gateway/pool.ts (new)
export interface PoolOptions {
  /** Live downstream servers at once. Default 4. */
  maxLive: number;
  /** Close a server after this long without a call. Default 5 minutes. */
  idleMs: number;
  /** Servers started when the pool is created, from pins and usage (§4.2). Default none. */
  prewarm: string[];
  callTimeoutMs: number; // default 60_000, as CALL_TIMEOUT_MS today
  startTimeoutMs: number; // default 20_000
}

export interface Pool {
  /** A connected client for one server, started if needed. Concurrent callers share one start. */
  acquire(def: GatewayServerDef): Promise<PooledClient>;
  /** Close every server. Called on MCP connection close and on SIGINT / SIGTERM. */
  close(): Promise<void>;
  stats(): { live: { server: string; startedAt: number; lastUsedAt: number; calls: number }[] };
}
```

- Least-recently-used servers are closed when `maxLive` is reached.
- A server that crashes is removed from the pool; the next call starts it again once, then reports the error.
- **Phase 1 to 5:** one pool per ACC MCP process (one per agent connection). The process already keeps per-connection
  state (`runEnv`, `childEnv` in `createServer`), so the pool follows the same lazy pattern and touches no process
  signals until the first gateway call.
- **Phase 6:** with `ACC_MCP_MODE=server`, the pool lives in `@acc/server` behind **new** routes
  `POST /api/v1/gateway/list` and `POST /api/v1/gateway/call`, authenticated like `/api/v1/mcp/db-op`. Several agents
  share one warm server. On any server failure the MCP process falls back to its own pool, the same rule the db-op
  path follows.

Batching: `find_*` accept `queries` (up to 5) and `get_skill` accepts `ids` (up to 5), so a typical "find, then load"
flow is two round trips. `call_tool` is not batched: each call has its own policy decision and audit row.

### 5.4 Result size

A downstream result can be very large (a Figma node tree). `call_tool` caps the text it returns at 24 KB by default
(`gateway.maxResultBytes`, **new** machine setting), using `capBytes` from `@acc/db`, and sets `truncated: true` with
the original size. Images and resources pass through unchanged up to the same cap; above it they are replaced by a
note. Without a cap, one call could cost more context than the gateway saved.

---

## 6. Making agents use the gateway

### 6.1 The always-on rule

`registry/bootstrap/acc-bootstrap.md` (locked, `activation: always`) gets one more line. The whole rule must stay
under 120 tokens by `heuristicEstimator`; a test checks it.

```md
- Skills, MCP tools, agent roles and rules that are not loaded here are served by ACC. Before you say something is
  missing, call `find_skill`, `find_mcp`, `find_agent` or `find_rule`, then `get_skill`, `call_tool` or `get_agent`.
```

The line is added only when gateway mode is on for the workspace or at least one item is served through the gateway.
The renderer already varies the rule per workspace for on-demand rules, so the existing locked-rule restore in the
session-start hook keeps working.

### 6.2 Tool description wording

The descriptions in §3 follow three rules, checked in review:

1. Say when to call the tool ("before starting a task type you have no skill for", "before saying no skill exists").
2. Name the follow-up tool, so the agent knows the second step without reading another description.
3. No examples longer than a few words. Every word is paid for in every session.

### 6.3 Native stubs

For a skill that moves to the gateway, the agent no longer sees its name at all, so it cannot know to search for it.
The rule in §6.1 covers the general case. For high-value skills, a workspace can keep a **stub**: the skill's name and
one line, written into the session-start block as a single list.

```text
[ACC gateway · 14 skills, 6 MCP servers] archify, turborepo, next-browser, … (find_skill for the rest)
```

The list is built by the session-start hook from the same delivery resolution (§4.4), limited to 200 tokens, and is
counted under `skills` in the budget. It is on by default in gateway mode and can be turned off with
`acc gateway stubs off --workspace <id>`.

### 6.4 Detecting misses

ACC cannot see what an agent failed to search for, but it can see two signals, both shown on the workspace page:

- **Searched, not found.** `find_*` calls with zero hits, with the query words kept only when the content switch is on
  for the workspace (`acc content on|off`), the same rule as session content.
- **Never searched.** Sessions in gateway mode with no `find_*` or `get_*` call. A high share suggests the rule or the
  stubs are not working for that agent.

---

## 7. Measurement

### 7.1 Real sizes for downstream servers

`planAgentBudgets` (`packages/cli/src/budget/plan.ts`) charges `UNKNOWN_SERVER_TOKENS = 800` for any server it cannot
list. With the catalog (§5.2), it reads `gateway_servers.descriptor_tokens` instead and drops the `estimated` flag. A
server never listed keeps the 800 estimate and the flag.

### 7.2 What an agent is charged in gateway mode

| Item | Native | Gateway |
| --- | --- | --- |
| Skill | name + description | 0, or its stub line (§6.3) |
| Non-always rule | name + description | 0 |
| MCP server | its full tool list | 0 |
| Role preset as subagent | the rendered file's frontmatter and body | 0 |
| ACC server | its tool list (already measured by `accToolDescriptors`) | its tool list including the gateway tools |
| Bootstrap rule | its text | its text including the gateway line |

### 7.3 The report

`BudgetReport` in `packages/cli/src/budget/service.ts` gains:

```ts
interface GatewaySavings {
  mode: 'on' | 'off';
  /** Per agent: total if every gateway item were native, total as planned, and the difference. */
  agents: { agentId: string; nativeTokens: number; plannedTokens: number; savedTokens: number }[];
  /** Items served through the gateway, heaviest first, with what each would cost natively. */
  items: { kind: 'rule' | 'skill' | 'mcp' | 'agent'; id: string; nativeTokens: number }[];
  /** Runtime cost over the last 14 days: tokens of find_* and get_* results and call_tool results, per session (median). */
  runtime: { sessions: number; medianFetchTokens: number } | null;
}
```

`nativeTokens` comes from a second dry-run plan with every gateway item treated as native. `measureBudget` already
supports hypothetical plans (`loadOverrides`, `assumeOff`, `projectOnly`); a **new** `assumeDelivery: 'native'`
option follows the same pattern and is never cached.

`runtime` needs the size of each answer. `mcp_calls` gains one **new** nullable column `result_tokens INTEGER`, filled
by `recordCallRow` with `heuristicEstimator.estimate(resultText)`. It holds a number only, never content, so it
follows the same privacy rule as the rest of the row. The report shows the honest number: saved at session start minus
the median fetched per session.

`fingerprintOf` adds `gateway_mode`, the new override rows and `MAX(listed_at)` of `gateway_servers`, so the cached
report is recomputed when any of them change.

### 7.4 Thresholds

No new threshold. A workspace in gateway mode whose `runtime.medianFetchTokens` exceeds its `savedTokens` gets a
warning row with code `gateway` (**new** `BudgetWarning['code']` value): the gateway costs more than it saves there,
and the likely fix is to pin the hot items.

---

## 8. Approval and audit for `call_tool`

An agent that calls a downstream tool natively gets its own per-tool approval prompt (Cursor, Claude Code and Kiro all
ask before an MCP tool that is not allowed). Behind `call_tool`, the agent sees one tool, so "always allow call_tool"
would allow everything. ACC therefore makes the decision per downstream tool.

### 8.1 Classification

Each catalog tool gets an `access` class:

1. A policy entry for the exact tool (§8.2) wins.
2. Else the MCP tool annotations from `tools/list`: `readOnlyHint: true` → `read`; `destructiveHint: true` →
   `destructive`; otherwise `write`. The annotations are hints from the server, so a `read` from annotations is only
   trusted for servers the person marked `trustAnnotations: true`; for others it becomes `write`.
3. Else `write`.

The default is the cautious one: an unknown tool is a write.

### 8.2 Policy

**New** file `<ACC_HOME>/gateway/policy.yaml` (machine-private, next to `machine.yaml`, never in the registry):

```yaml
defaults:
  read: allow
  write: ask
  destructive: ask
servers:
  figma:
    trustAnnotations: true
    tools:
      get_design_context: allow
      '*': ask
  github:
    tools:
      delete_repository: deny
workspaces:
  shop-web:
    servers:
      github: { tools: { create_pull_request: allow } }
```

- Precedence: workspace tool → workspace server `*` → machine tool → machine server `*` → `defaults[access]`.
- `deny` is final; the result tells the agent not to retry.
- The file is validated with a zod schema in `packages/core/src/gateway/policy.ts` (**new**). A file that does not
  parse makes every decision `ask`, and `acc doctor` reports it. A broken policy must not silently allow writes.
- `acc lint` warns about policy entries for servers or tools that no longer exist.

### 8.3 Asking the person

When the decision is `ask`, ACC tries in this order:

1. **MCP elicitation.** When the client declared the `elicitation` capability in `initialize` (SDK `1.32.2`, protocol
   `2025-11-25`), the server sends `elicitation/create` with the server, tool, access class and a redacted one-line
   summary of the arguments, and three choices: allow once, allow for this session, reject. The answer stays in the
   MCP process.
2. **Dashboard card.** When the dashboard is running (`readBrokerBeat` returns a beat), a card is created with the
   same `createPermission` / `getPermission` flow as `approve()` in `packages/mcp/src/children.ts`, `kind: 'gateway'`.
   "Always allow in this session" is remembered per connection, like `env.remembered` there.
3. **Neither.** The call is refused with `{ refused: true, approval: 'ask', reason }`, where `reason` names the exact
   command that allows it: `acc gateway policy set <server>/<tool> allow [--workspace <id>]`. The agent can show that
   to the person.

The card times out after 5 minutes, like child-session cards. A timeout is a refusal.

### 8.4 Argument summaries

The approval text and the audit row need a summary of the arguments that is useful but holds no secrets. The summary is
built by `redactValue` from `packages/hooks-runtime/src/hot/redact.ts` (already used for session content), then cut to
300 characters. Values of keys that look like credentials (`token`, `key`, `secret`, `password`, `authorization`) are
replaced whatever their content.

### 8.5 Audit

**New** table:

```sql
CREATE TABLE IF NOT EXISTS gateway_calls (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  workspace_id TEXT,
  session_id TEXT,            -- ACC_SESSION_ID, else latestActiveSession() for the client's tool
  client_name TEXT,
  server_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  access TEXT NOT NULL,       -- read | write | destructive
  decision TEXT NOT NULL,     -- allow | ask | deny
  decided_by TEXT NOT NULL,   -- policy | session | elicitation | card | timeout | no-approver
  permission_id TEXT,         -- acp_permissions.id when a card was used
  args_summary TEXT,          -- §8.4, only when the content switch is on for the workspace
  duration_ms INTEGER,
  is_error INTEGER NOT NULL DEFAULT 0,
  result_tokens INTEGER
);
CREATE INDEX IF NOT EXISTS gateway_calls_session ON gateway_calls (session_id, ts);
CREATE INDEX IF NOT EXISTS gateway_calls_server ON gateway_calls (server_id, tool, ts);
```

- Rows are written for every `call_tool`, including refusals, whatever the telemetry switch says: this is an audit of
  actions taken on the person's behalf, not usage telemetry. `args_summary` follows the content switch.
- The Sessions page shows them in the session timeline next to the agent's own tool calls, with access class and
  decision.
- Rows are pruned together with their session by the existing retention and purge passes
  (`packages/db/src/sessions/content.ts`, `archive.ts`); rows without a session are kept for 90 days.
- The table is listed in `packages/db/src/registry/merge.ts` with the other per-workspace tables, so a workspace merge
  moves its rows.

---

## 9. Secrets

### 9.1 Rules

1. A secret value is never written to a repo file, an agent MCP file, `registry/`, `<ACC_HOME>/library/`, `acc.db`,
   logs, a tool result or a prompt.
2. A secret is read only by the process that starts a downstream server, at start, and passed only in that child
   process's environment (or as an HTTP header for a URL server).
3. The agent never chooses which secret a server gets. The mapping lives in ACC config, not in `call_tool` arguments.

### 9.2 Store

```ts
// packages/core/src/secrets/index.ts (new)
export interface SecretStore {
  id: 'keychain' | 'secret-service' | 'dpapi' | 'file';
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
  list(): Promise<string[]>; // names only
}
export function secretStore(): SecretStore;
```

ACC ships no native modules (`check:pack` fails on native binaries), so each backend uses the system's own command,
with the value passed on stdin, never in argv:

| OS | Backend | Command |
| --- | --- | --- |
| macOS | Keychain | `security -i`, with the `add-generic-password -U -s acc -a <name> -w <value>` line written to its stdin (so the value is not in argv), and `security find-generic-password -s acc -a <name> -w` to read |
| Linux | Secret Service | `secret-tool store --label=acc service acc name <name>` and `secret-tool lookup service acc name <name>` |
| Windows | DPAPI | PowerShell `ConvertFrom-SecureString` / `ConvertTo-SecureString` (current user scope), the cipher text kept in `<ACC_HOME>/secrets/<name>.dpapi` |
| Any, when the above is missing | File | `<ACC_HOME>/secrets/<name>` with mode 600, `acc doctor` warns |

Names are kebab-case (`kebabId`). `acc secret set <name>` reads the value from a hidden prompt or stdin.

### 9.3 References

Server config refers to secrets by name:

```yaml
# <ACC_HOME>/library/mcp/servers.yaml
servers:
  github:
    command: npx
    args: ['-y', '@modelcontextprotocol/server-github']
    env:
      GITHUB_PERSONAL_ACCESS_TOKEN: '${secret:github-token}'
    gateway: true
```

- `McpServer` in `packages/core/src/config/load.ts` gains `gateway?: boolean` and `headers?: Record<string, string>`
  (URL servers). A value of the form `${secret:<name>}` is resolved by the pool only.
- `parseMcpInput` (`packages/core/src/install/mcp.ts`) keeps accepting plain `env` values. On install, every value
  whose key looks like a credential, or whose content matches the redaction patterns, is moved into the store and
  replaced by a reference. The install summary lists what was moved.
- A server written natively into an agent MCP file (pinned) cannot hide its secret from that file, because the agent
  starts it. The dashboard and `acc gateway pin` warn: "Pinning `github` writes its token into `.cursor/mcp.json`
  (excluded from git)". The person confirms or keeps it behind the gateway.

### 9.4 Output redaction

Before a downstream result is returned, every resolved secret value of that server (at least 8 characters) is
replaced by `[secret:<name>]` in text content. A server that echoes its token cannot leak it to the agent's context.

### 9.5 OAuth servers

Hosted servers that sign in with OAuth (Figma today) keep working as in `registry/tools/figma.yaml`: "ACC stores no
token; sign in through the agent when it asks". Behind the gateway the agent cannot run the browser flow for ACC's
client. Phase 4 adds the SDK's OAuth client provider with tokens kept in the secret store under
`oauth-<server>`, started by `acc gateway login <server>` (opens the browser). Until then an OAuth server that needs
sign-in is reported by `find_mcp` in `errors` with that command.

### 9.6 As built in phase 4

- `SecretStore` also has `getSync`, because `acc sync` and `acc sync --user` render config files synchronously. `ACC_SECRET_BACKEND=file|keychain|secret-service|dpapi` forces a backend (tests and CI use `file`). A value is one line of at most 16,384 characters; the OAuth state of a server (client, tokens, verifier) is one JSON line under `oauth-<server>`.
- Windows DPAPI moves the value as base64 on stdin and back, so non-ASCII text survives the console code page.
- A server marked `gateway: true` in `<ACC_HOME>/library/mcp/servers.yaml` is served by `find_mcp` and `call_tool` for a workspace and is not written to agent files. Per-workspace switches, pins and `acc gateway on|off` stay in phase 5.
- A server the agent starts itself keeps working after its credentials moved into the store: `delivery: local` files and the user-level files get the value at render time (§9.3 exception, reported by `acc doctor`), a committed file keeps the `${secret:<name>}` reference.
- The pool opens a URL server with the stored tokens only when `oauth-<server>` has tokens and no `Authorization` header is configured. A 401 from any other URL server is reported as `<server> needs sign-in. Run: acc gateway login <server>`.
---

## 10. CLI and dashboard

### 10.1 CLI

All commands follow the existing shape (`acc tools enable <id...> --workspace <id>`, `acc handoff inject on|off
--workspace <id>`). Every write prints what changed and supports `--dry-run` where a sync follows.

```sh
acc gateway status [--workspace <id>]                 # mode, pins, servers, catalog age, savings
acc gateway on|off --workspace <id> [--dry-run]       # sets gateway_mode, then runs the sync
acc gateway pin <kind> <id> --workspace <id>          # kind: rule | skill | mcp | agent
acc gateway unpin <kind> <id> --workspace <id>
acc gateway catalog list [--server <id>]
acc gateway catalog refresh [<server>]
acc gateway policy list [--workspace <id>]
acc gateway policy set <server>/<tool|*> allow|ask|deny [--workspace <id>]
acc gateway import [<repo>] [--from cursor|kiro|claude|codex|all] [--dry-run] [--remove-originals]
acc gateway login <server>                            # OAuth servers, phase 4
acc gateway calls [--workspace <id>] [--since 7d]     # audit rows
acc secret set|list|rm <name>
```

`acc doctor` gains checks: policy file parses, secret references resolve, the secret backend works, catalog errors per
server, and pinned servers whose MCP file holds a plain secret.

### 10.2 Dashboard

The design follows `docs/design/design-system.md`: state first, every write behind a confirm dialog that shows the
`acc ...` command (§15 there).

| Where | What |
| --- | --- |
| Workspace page, **AI tools** tab | A **Gateway** section: mode switch, the delivery of each item (native, gateway, pinned) with the pin action, and the pin suggestions of §4.2. Turning the mode on opens the preview dialog the project-only switch already uses: tokens per agent before and after, files the sync removes. |
| Workspace page, **Context budget** tab | A **Gateway savings** block (§7.3): saved per agent, runtime fetch cost, and the `gateway` warning. |
| Library › MCP | Catalog per server: tool count, native token cost, last listed, last error, **Refresh**. Policy per tool with the access class. |
| Settings › Gateway (**new** page) | Machine defaults of the policy, pool limits, result cap, secret backend status. Secret names only, never values. |
| Sessions › session timeline | `call_tool` rows from `gateway_calls` with access class, decision and who decided. |

Copy goes into `docs/design/source/shell.js` and both languages, like the rest of the shell strings.

---

## 11. Migration of existing repos

### 11.1 Nothing changes until the person opts in

`gateway_mode` defaults to `off` and `defaults.gateway` to `off`. A sync after upgrading writes the same files as
before. The only visible changes in phase 1 are the new tool names (with aliases) and better gateway latency.

### 11.2 Opting in

`acc gateway on --workspace <id>`:

1. Plans a dry-run sync with the new delivery and shows the preview (tokens before and after, files removed, files
   kept because they were edited).
2. On confirm, stores the mode and runs `acc sync`. The sync removes only files ACC wrote and nobody edited (the
   existing `kept-modified` rule), and removes only MCP entries ACC wrote (the existing `pruneToolServers`).
   Hand-written servers stay.
3. Turning it off writes the files back.

`acc gateway import` adopts servers the person wrote by hand:

1. Reads the repo and user MCP files of the chosen agents (the same paths `acc doctor` checks today).
2. Parses each entry with `parseMcpInput`, moves credential values to the secret store and adds the server to
   `<ACC_HOME>/library/mcp/servers.yaml` with `gateway: true`.
3. Leaves the original entries in place unless `--remove-originals` is passed, which removes only those entries,
   keeps every other key, and refuses files tracked by git (`tracked-skipped`).

### 11.3 Compatibility

- Clients that do not support elicitation get the dashboard card or a refusal with the exact allow command.
- Codex reads `.codex/config.toml` and Hermes reads its own `config.yaml`. Both get the same ACC entry; nothing in the
  gateway depends on the client beyond MCP tools and the optional elicitation capability.
- `delivery: commit` workspaces get the same behavior; the bare `acc mcp serve` entry already needs `acc` on PATH, and
  no secret is ever written in a committed file.

---

## 12. Security review

| Threat | Mitigation |
| --- | --- |
| Agent calls a destructive tool without the person knowing | Per-tool access class, cautious defaults (§8.1), `ask` for writes, audit rows for every call (§8.5). |
| Prompt injection in a downstream result tells the agent to call more tools | Each call is decided on its own; "always allow" is per connection and per tool, never for the whole gateway. Results are returned as data, unchanged apart from size cap and secret redaction. |
| Agent reaches a server that is off for the workspace | `call_tool` refuses servers not in the resolved gateway set, as `callGatewayTool` does today. |
| Secret leaks into context or files | §9.1 rules, references instead of values, output redaction (§9.4), leak test (§13.4). |
| Malicious server config (shell injection through `command`) | Library input is parsed by `parseMcpInput`, which rejects shell operators; servers start with `StdioClientTransport` (no shell). |
| Downstream server hangs or floods | Start and call timeouts, result cap, `maxLive`, idle close. |
| A downstream server reads the person's environment | The child gets the SDK's safe base environment, the tool's `privacy.env` and its resolved secrets only, as in `connect()` today. |
| Policy file edited to allow everything | It is a file in the person's own `ACC_HOME`, the same trust level as `machine.yaml`. `acc doctor` shows a summary of `allow` entries for `write` and `destructive` tools. |

---

## 13. Test plan

Tests use vitest with the temp `ACC_HOME` from `vitest.setup.ts`, so no test touches the real `~/.acc`.

### 13.1 Unit

| Module | Cases |
| --- | --- |
| `packages/core/src/gateway/delivery.ts` | Every row of §4.1 and §4.2; precedence of §4.4; locked rule cannot be moved; project-only mode still hides global items. |
| `packages/core/src/gateway/policy.ts` | Precedence of §8.2; `deny` final; broken file → `ask`; `trustAnnotations` off turns `read` into `write`. |
| `packages/core/src/secrets/` | Each backend behind a fake command runner; value only on stdin (assert argv); file backend mode 600; names validated. |
| `packages/db/src/registry/search.ts` | Kind filter; `queries` merge and de-duplicate; accent and `đ` folding unchanged; no rebuild when the fingerprint is the same (count `replaceRegistryIndex` calls). |
| `packages/db` gateway tables | Create on open, idempotent; `workspace_load_overrides` old rows keep their meaning; schema fingerprint test updated. |
| `packages/cli/src/budget/plan.ts` | Catalog sizes replace the 800 estimate; gateway items charged 0; stub line counted; savings equal native minus planned. |

### 13.2 Integration (MCP)

Extend `packages/mcp/src/fixtures/gateway-server.mjs` with tool annotations, a `list_changed` notification, a slow
start, a crash after N calls, an echo of its environment and a large result.

- `find_mcp` reads the catalog without starting servers after the first listing.
- `call_tool` after `find_mcp` reuses the warm process (fixture counts its starts).
- Idle close and LRU eviction with fake timers.
- Crash restarts once, then reports.
- `ask` with an elicitation-capable in-memory client, with a dashboard card (fake broker beat), and with neither.
- Every `call_tool` writes one `gateway_calls` row, including refusals; `args_summary` empty while content is off.
- Aliases `acc_search_tool` and `acc_call_tool` return their old shapes (the existing `gateway.test.ts` stays green).
- `descriptors.test.ts`: the ACC tool list stays under the token target of §1.3.

### 13.3 Sync and migration

- `acc gateway on` dry run lists the files a real run removes, and a real run removes only those.
- Edited files are kept and reported; hand-written MCP servers stay.
- `acc gateway off` restores the same file hashes as before `on`.
- `acc gateway import --remove-originals` refuses tracked files and keeps unrelated keys.
- Windows: copies instead of links (`EPERM`), CRLF normalized before hashing (the line-endings rule).

### 13.4 Secret leak test

One test sets a secret with a unique value, installs a server that references it and echoes it, turns the gateway on,
syncs, runs `find_mcp` and `call_tool`, pins and unpins, and then scans: every file under the repo, every file under
`ACC_HOME` except the secret backend, every column of every table in `acc.db`, and every tool result. The value must
appear only in the backend. CI runs it on macOS, Linux and Windows with the file backend.

### 13.5 Performance

A bench script (**new**, `packages/mcp/scripts/gateway-bench.mjs`) runs 200 `find_skill`, `find_mcp` and `call_tool`
calls against the fixture with a 300-item registry and reports p50 and p95. CI runs it without enforcing at first, then
with `--enforce` against the targets of §1.3 from phase 5, like the hook hot path bench.

---

## 14. Rollout

Each phase is one pull request into `develop`, small enough to review alone, and each one leaves `gateway_mode = off`
behaving exactly as before.

| Phase | PR | Contents | Done when |
| --- | --- | --- | --- |
| 0 | `docs: Add tool gateway spec` | This document. | Reviewed. |
| 1 | `feat(mcp): Cache the gateway catalog and keep servers warm` | `gateway_servers`, `gateway_tools`, `gateway_tools_fts`; `pool.ts`; `find_mcp` and `call_tool` with aliases; result cap; `plan.ts` reads catalog sizes. Split `gateway.ts` into `packages/mcp/src/gateway/{catalog,pool,tools}.ts`. | §13.2 catalog and pool cases pass; old `gateway.test.ts` green. |
| 2 | `feat(mcp): Add find_skill, find_rule, find_agent and get_agent` | Search index fingerprint and kind filter; `stamp()` moved to `@acc/core`; `get_skill` `ids`; `artifactIdsOf` for new tools; `search` deprecated. | Index rebuild count test; descriptor token test. |
| 3 | `feat(mcp): Decide call_tool per downstream tool` | `policy.ts`, `<ACC_HOME>/gateway/policy.yaml`, classification, elicitation, dashboard card, `gateway_calls`, `acc gateway policy`, `acc gateway calls`, Sessions timeline rows. | §13.2 approval cases; audit row on every call. |
| 4 | `feat(core): Keep MCP server secrets out of config files` | `SecretStore` and backends, `${secret:…}` references, install-time move, output redaction, `acc secret`, `acc gateway login`, doctor checks. | Leak test (§13.4) on three OSes. |
| 5 | `feat: Add per-workspace gateway mode and pins` | `gateway_mode` column, override kinds and `pinned` mode, `resolveDelivery` in sync, budget and MCP; bootstrap line; stubs; `acc gateway on|off|pin|unpin|status|import`; savings report; dashboard sections. | §13.3 passes; savings report matches a hand count on a fixture workspace. |
| 6 | `feat(server): Share the gateway pool across agents` | Pool in `@acc/server` behind `/api/v1/gateway/*` with fallback; bench enforced; decide whether `defaults.gateway` becomes `on` for new workspaces from measured savings and miss rates (§6.4). | Bench targets met; a measured decision recorded in this file. |

Docs: `docs/features/en/mcp.md` and `docs/features/vi/mcp.md` are updated in phase 1 (and their tool count fixed),
`library.md` and `workspaces.md` in phase 5, `privacy.md` in phase 4.

---

### Phase 6 decision (2026-12-20)

Keep `defaults.gateway: off` for new workspaces and keep skill stubs enabled for opted-in workspaces.
On Windows with Node 22.24, `node packages/mcp/scripts/gateway-bench.mjs --enforce` measured 200 warm
requests per operation against 300 skills and one shared stdio fixture.

| Operation | p50 (ms) | p95 (ms) | Failed or missing results |
| --- | ---: | ---: | ---: |
| find_skill | 25.54 | 29.47 | 0/200 |
| find_mcp | 4.22 | 4.89 | 0/200 |
| call_tool including the echo | 15.44 | 18.17 | 0/200 |

Moving the fixture behind the gateway removes 193 native descriptor tokens per agent before shared
gateway and stub costs. The 400 known-match searches had zero misses. The benchmark always searches,
so it cannot estimate how often agents skip discovery (?6.4). Neither the net savings target for five
servers nor the effect of removing stubs is established by this sample. Revisit both defaults with
representative workspace budgets and session miss rates.

The local server owns one pool through the MCP service hook. Clients send workspace and server ids
and a configuration hash. The server resolves the definition locally. Approval and audit stay on the
agent connection. Local fallback covers unavailable services and safe retries. A lost response after
dispatch reports an unknown outcome because repeating a write could apply it twice.

## 15. Open questions

1. **Stub default.** Is the one-line stub list (§6.3) worth its tokens for every agent, or only for agents that showed
   misses? Phase 5 ships it on and phase 6 decides from §6.4 data.
2. **Elicitation support per client.** Which of Cursor, Kiro, Claude Code, Codex and Hermes answer
   `elicitation/create` today has to be probed in phase 3, the same way `.agents/tasks/acc-hub-probe/` probed symlink
   support. The fallback order of §8.3 works without it.
3. **Cursor subagents behind the gateway.** Cursor loads subagents from files only. Whether `get_agent` plus
   `start_session` is an acceptable replacement there is a product call; until then roles stay pinned for Cursor.
4. **Prompts.** Registry prompts are registered as MCP prompts at server start (`createServer`). They cost nothing in
   the tool list but some clients list them in the UI. They are left as they are.
