import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  path: text('path').notNull(),
  profileId: text('profile_id'),
  delivery: text('delivery').notNull(),
  contentMode: text('content_mode').notNull(),
  updatedAt: text('updated_at').notNull(),
  /** Set while the owner has turned the workspace off: sync skips it, files on disk stay. */
  disabledAt: text('disabled_at'),
  /** 1 while project-only mode is on: agents get this repo's rules, skills and memory without the global ones. */
  projectOnly: integer('project_only').notNull().default(0),
  /** JSON array of `kind:id` strings: the global items kept in project-only mode. */
  projectKeep: text('project_keep'),
  gatewayMode: text('gateway_mode').notNull().default('off'),
  gatewayStubs: integer('gateway_stubs').notNull().default(1),
  gatewayLine: text('gateway_line'),
  gatewayEntries: text('gateway_entries'),
  /** `off` (default) or `on`: when on, `start_session` requires a role. */
  teamMode: text('team_mode').notNull().default('off'),
  /** Id of the team file in use for this workspace, when recorded in the database. */
  teamId: text('team_id'),
  /** 'off' (default), 'nudge' or 'nudge-then-stop': what the watchdog may do to a flagged session ACC hosts. */
  watchdogActions: text('watchdog_actions').notNull().default('off'),
});

export const syncRuns = sqliteTable('sync_runs', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  machineId: text('machine_id').notNull(),
  rulesVersion: text('rules_version').notNull(),
  contentMode: text('content_mode').notNull(),
  result: text('result').notNull(),
  startedAt: text('started_at').notNull(),
  finishedAt: text('finished_at'),
});

export const driftEvents = sqliteTable('drift_events', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  machineId: text('machine_id').notNull(),
  path: text('path').notNull(),
  expectedHash: text('expected_hash').notNull(),
  actualHash: text('actual_hash'),
  /** detected | restored | agent-session */
  detectedBy: text('detected_by').notNull(),
  resolvedAt: text('resolved_at'),
  /** Set when detected_by is 'agent-session'. */
  sessionId: text('session_id'),
});

export const managedFiles = sqliteTable(
  'managed_files',
  {
    workspaceId: text('workspace_id').notNull(),
    path: text('path').notNull(),
    targetId: text('target_id').notNull(),
    syncRunId: text('sync_run_id').notNull(),
    scope: text('scope').notNull(),
    hash: text('hash').notNull(),
    status: text('status').notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.path] })]
);

// ---- Phase 1 telemetry. Everything here stays on the machine and is pruned after 180 days.

export const agentSessions = sqliteTable(
  'agent_sessions',
  {
    id: text('id').primaryKey(),
    targetId: text('target_id').notNull(),
    nativeId: text('native_id'),
    inferred: integer('inferred', { mode: 'boolean' }).notNull().default(false),
    surface: text('surface').notNull().default('unknown'),
    workspaceId: text('workspace_id').notNull(),
    machineId: text('machine_id').notNull(),
    memberId: text('member_id').notNull().default('me'),
    mode: text('mode'),
    model: text('model'),
    gitBranch: text('git_branch'),
    rulesVersion: text('rules_version'),
    startedAt: text('started_at').notNull(),
    lastEventAt: text('last_event_at').notNull(),
    endedAt: text('ended_at'),
    endReason: text('end_reason'),
    status: text('status').notNull(),
    turns: integer('turns').notNull().default(0),
    toolCalls: integer('tool_calls').notNull().default(0),
    toolFailures: integer('tool_failures').notNull().default(0),
    fileEdits: integer('file_edits').notNull().default(0),
    mcpCalls: integer('mcp_calls').notNull().default(0),
    rulesSource: text('rules_source').notNull().default('none'),
    lockedEdits: integer('locked_edits').notNull().default(0),
    managedEdits: integer('managed_edits').notNull().default(0),
    subagents: integer('subagents').notNull().default(0),
    contextPeakPct: integer('context_peak_pct'),
    specFeature: text('spec_feature'),
    /** `import` for a conversation read from an agent's own history (acc sessions import); null for hook-captured sessions. */
    source: text('source'),
    /** Folder the conversation ran in, kept for imported sessions that map to no registered workspace. */
    originPath: text('origin_path'),
    title: text('title'),
    /** When the import wrote the session. Retention for imported sessions counts from here, not from the old last event. */
    importedAt: text('imported_at'),
    /** Imported sub-agent runs: the native id of the parent session (same tool, same machine). Null for a top-level session. */
    parentNativeId: text('parent_native_id'),
    /** Imported sub-agent runs: what the run is called (agent type, nickname, `review`). Non-null marks a sub-agent session. */
    subagentLabel: text('subagent_label'),
    /** Token usage read from the agent's own history. Null means the source holds no usage; zero is never filled in. */
    tokensInput: integer('tokens_input'),
    tokensOutput: integer('tokens_output'),
    tokensCacheRead: integer('tokens_cache_read'),
    tokensCacheWrite: integer('tokens_cache_write'),
    /** Reasoning tokens (a part of the output tokens for Codex). */
    tokensReasoning: integer('tokens_reasoning'),
    /** When the importer last looked for usage in the source. Null: not looked at yet (an import from before usage was read). */
    usageCheckedAt: text('usage_checked_at'),
    /** Running cost of the session as the agent reported it in an ACP `usage_update`. Null means never reported; zero is not filled in. */
    costAmount: real('cost_amount'),
    /** ISO 4217 code of `costAmount` (`USD`). */
    costCurrency: text('cost_currency'),
    /** Folder of the git worktree an ACP session runs in; null when it runs in the checkout itself. */
    worktreePath: text('worktree_path'),
    /** The branch or commit the worktree started from, as the person gave it. */
    baseRef: text('base_ref'),
    /** The commit the worktree started from. */
    baseSha: text('base_sha'),
    /** HEAD of the folder when an ACP session started, for the Changes panel of a session with no worktree. Null when unknown. */
    startSha: text('start_sha'),
    /** JSON array of the paths that already had uncommitted changes when an ACP session started. Null when unknown. */
    startDirtyJson: text('start_dirty_json'),
    /** `active`, then `merged`, `discarded` or `kept` once the person decided. Null without a worktree. */
    worktreeState: text('worktree_state'),
    /** The ACC session a side chat (or, later, a child session) belongs to. Null for a main session. */
    parentSessionId: text('parent_session_id'),
    /** `main` (default), `side` (a read-only helper chat next to a session) or `child` (a session an agent started for another). */
    kind: text('kind').notNull().default('main'),
    /** Nested sessions: how many parents the session has. A main session is 0, a child of a main session 1. */
    depth: integer('depth').notNull().default(0),
    /** When the person archived an ACP session: the Agents list hides it, the Sessions page and Insights still show it. Null: not archived. */
    archivedAt: text('archived_at'),
    /** Role id the session was started with (team mode). Null when no role was passed. */
    teamRole: text('team_role'),
    /** Team position of the session: `chief`, `director` or `specialist`. Null when no role was passed. */
    teamPosition: text('team_position'),
  },
  (t) => [uniqueIndex('agent_sessions_native').on(t.targetId, t.machineId, t.nativeId), index('agent_sessions_ws_started').on(t.workspaceId, t.startedAt)]
);

export const agentEvents = sqliteTable(
  'agent_events',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull(),
    seq: integer('seq').notNull(),
    ts: text('ts').notNull(),
    type: text('type').notNull(),
    native: text('native').notNull(),
    tool: text('tool'),
    category: text('category'),
    path: text('path'),
    ok: integer('ok', { mode: 'boolean' }),
    durationMs: integer('duration_ms'),
    metaJson: text('meta_json'),
    /** The agent that produced the event in a multi-agent session. Null: the session's own agent (`target_id`). */
    agentId: text('agent_id'),
  },
  (t) => [index('agent_events_session').on(t.sessionId, t.seq)]
);

export const agentSessionFiles = sqliteTable(
  'agent_session_files',
  {
    sessionId: text('session_id').notNull(),
    path: text('path').notNull(),
    edits: integer('edits').notNull(),
    added: integer('added'),
    removed: integer('removed'),
    managed: integer('managed', { mode: 'boolean' }).notNull().default(false),
    locked: integer('locked', { mode: 'boolean' }).notNull().default(false),
    firstAt: text('first_at').notNull(),
    lastAt: text('last_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.path] })]
);

export const mcpCalls = sqliteTable('mcp_calls', {
  resultTokens: integer('result_tokens'),
  id: text('id').primaryKey(),
  ts: text('ts').notNull(),
  tool: text('tool').notNull(),
  argKeysJson: text('arg_keys_json'),
  artifactIdsJson: text('artifact_ids_json'),
  clientName: text('client_name'),
  clientVersion: text('client_version'),
  workspaceId: text('workspace_id'),
  sessionId: text('session_id'),
  durationMs: integer('duration_ms'),
});

export const hookHealth = sqliteTable(
  'hook_health',
  {
    targetId: text('target_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    native: text('native').notNull(),
    lastSeenAt: text('last_seen_at'),
    count: integer('count').notNull().default(0),
    p95Ms: integer('p95_ms'),
    lastProblem: text('last_problem'),
  },
  (t) => [primaryKey({ columns: [t.targetId, t.workspaceId, t.native] })]
);

export const specFeatures = sqliteTable(
  'spec_features',
  {
    workspaceId: text('workspace_id').notNull(),
    featureId: text('feature_id').notNull(),
    stage: text('stage').notNull(),
    tasksTotal: integer('tasks_total').notNull().default(0),
    tasksDone: integer('tasks_done').notNull().default(0),
    artifactsJson: text('artifacts_json').notNull(),
    lastSessionId: text('last_session_id'),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.featureId] })]
);

// ---- Rule and skill switches. "Inherit" is the absence of a row; history is append-only.

export const artifactSwitches = sqliteTable(
  'artifact_switches',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** rule | skill */
    kind: text('kind').notNull(),
    artifactId: text('artifact_id').notNull(),
    /** NULL is the global switch. SQLite treats NULLs as distinct, so the global row has its own partial unique index. */
    workspaceId: text('workspace_id'),
    /** on | off */
    state: text('state').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('artifact_switches_workspace').on(table.kind, table.artifactId, table.workspaceId),
    uniqueIndex('artifact_switches_global')
      .on(table.kind, table.artifactId)
      .where(sql`${table.workspaceId} IS NULL`),
  ]
);

export const artifactSwitchChanges = sqliteTable(
  'artifact_switch_changes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    kind: text('kind').notNull(),
    artifactId: text('artifact_id').notNull(),
    workspaceId: text('workspace_id'),
    /** on | off | inherit */
    fromState: text('from_state').notNull(),
    toState: text('to_state').notNull(),
    /** cli | api */
    source: text('source').notNull(),
    machineId: text('machine_id').notNull(),
    at: text('at').notNull(),
  },
  (table) => [index('artifact_switch_changes_at').on(table.at)]
);

// ---- Spec Kit index. Spec Kit owns the source files; these rows only describe them.

export const speckitInstalls = sqliteTable('speckit_installs', {
  workspaceId: text('workspace_id').primaryKey(),
  version: text('version'),
  integrationsJson: text('integrations_json').notNull(),
  defaultIntegration: text('default_integration'),
  extensionsJson: text('extensions_json').notNull(),
  indexedAt: text('indexed_at').notNull(),
});

export const speckitSkills = sqliteTable(
  'speckit_skills',
  {
    workspaceId: text('workspace_id').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    source: text('source').notNull(),
    version: text('version'),
    sourcePath: text('source_path').notNull(),
    contentHash: text('content_hash').notNull(),
    integration: text('integration').notNull(),
    format: text('format').notNull(),
    indexedAt: text('indexed_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.name] })]
);

/**
 * Index of session content. The content itself lives in `~/.acc/content/<yyyy-mm>/<session>/`
 * as gzip members of NDJSON; this table only says where each record is. PRIVACY: content never leaves the machine.
 */
export const agentContent = sqliteTable(
  'agent_content',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull(),
    eventId: text('event_id'),
    ts: text('ts').notNull(),
    kind: text('kind').notNull(),
    /** Path relative to the content root, POSIX. */
    file: text('file').notNull(),
    memberOffset: integer('member_offset').notNull(),
    memberLength: integer('member_length').notNull(),
    line: integer('line').notNull(),
    /** Uncompressed bytes of the record. */
    size: integer('size').notNull(),
    tool: text('tool'),
    useId: text('use_id'),
  },
  (t) => [index('agent_content_session').on(t.sessionId, t.ts), index('agent_content_event').on(t.eventId)]
);

/** Per-workspace content switch. No row means on (owner decision 2, 26/11/2026). */
export const workspaceContent = sqliteTable('workspace_content', {
  workspaceId: text('workspace_id').primaryKey(),
  state: text('state').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// ---- Session handoff. A thread is one repo plus one branch (plus the active spec on main/develop).

export const handoffs = sqliteTable(
  'handoffs',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    branch: text('branch').notNull(),
    /** Empty unless the branch is main, master or develop and a spec is active. */
    spec: text('spec').notNull().default(''),
    /** running | turn_done | interrupted | ended */
    status: text('status').notNull(),
    autoJson: text('auto_json').notNull(),
    narrativeJson: text('narrative_json'),
    narrativeAt: text('narrative_at'),
    updatedAt: text('updated_at').notNull(),
    lastSessionId: text('last_session_id'),
    lastTool: text('last_tool'),
    lastSurface: text('last_surface'),
  },
  (t) => [uniqueIndex('handoffs_thread').on(t.workspaceId, t.branch, t.spec)]
);

export const handoffSessions = sqliteTable(
  'handoff_sessions',
  {
    handoffId: text('handoff_id').notNull(),
    sessionId: text('session_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.handoffId, t.sessionId] })]
);

/** `workspace_id = '*'` is the global switch. A null column inherits from the global row, then from the built-in default. */
export const handoffSettings = sqliteTable('handoff_settings', {
  workspaceId: text('workspace_id').primaryKey(),
  enabled: text('enabled'),
  inject: text('inject'),
  /** Tool that writes the narrative for `acc handoff write --summarize`: `kiro`, `cursor` or `off`. Null means Kiro. */
  summarizeTool: text('summarize_tool'),
  updatedAt: text('updated_at').notNull(),
});

/** `acc handoff clear` leaves a mark so the same sessions do not bring the handoff back. `branch = '*'` is the whole workspace. */
export const handoffCleared = sqliteTable(
  'handoff_cleared',
  {
    workspaceId: text('workspace_id').notNull(),
    branch: text('branch').notNull(),
    clearedAt: text('cleared_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.branch] })]
);

/**
 * Permission requests of ACP sessions (`agent_sessions.source = 'acp'`). The agent process that asked can live in the web
 * server or in an `acc run` process; the row is how the other process (or a later page load) sees and answers it.
 */
export const acpPermissions = sqliteTable(
  'acp_permissions',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull(),
    toolCallId: text('tool_call_id').notNull(),
    title: text('title').notNull(),
    kind: text('kind'),
    /** Redacted one-line summary of what the tool wants to do: the command, the path or the URL. */
    detail: text('detail'),
    optionsJson: text('options_json').notNull(),
    status: text('status').notNull(),
    decision: text('decision'),
    /** `policy` (auto-allowed), `session` (an earlier Always), `web`, `cli`, or `stop` (the session ended first). */
    decidedBy: text('decided_by'),
    requestedAt: text('requested_at').notNull(),
    decidedAt: text('decided_at'),
    /** The agent that asked, when the session has more than one. Null: the session's own agent. */
    agentId: text('agent_id'),
  },
  (t) => [index('acp_permissions_session').on(t.sessionId, t.requestedAt), index('acp_permissions_status').on(t.status, t.requestedAt)]
);

/**
 * The agents that take part in one ACP session (`agent_sessions` stays the user-facing session). Each has its own agent process and
 * ACP session (`native_id`), all in the same folder. `last_turn_seq` is the event seq at the end of the agent's latest turn: the
 * turns after it are the ones the agent has not seen.
 */
export const sessionParticipants = sqliteTable(
  'session_participants',
  {
    sessionId: text('session_id').notNull(),
    agentId: text('agent_id').notNull(),
    model: text('model'),
    /** The ACC session id while an agent process serves this participant; null when it is not running. */
    hostSessionId: text('host_session_id'),
    nativeId: text('native_id'),
    joinedAt: text('joined_at').notNull(),
    lastTurnSeq: integer('last_turn_seq').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.agentId] }), index('session_participants_native').on(t.nativeId)]
);

/** Commands a session runs from the Agents page (Smart Run). The pid and the log path let any process show or stop a run. */
export const sessionRuns = sqliteTable(
  'session_runs',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull(),
    commandId: text('command_id').notNull(),
    cmd: text('cmd').notNull(),
    cwd: text('cwd').notNull(),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
    exitCode: integer('exit_code'),
    logPath: text('log_path').notNull(),
    /** running | passed | failed | stopped | timeout */
    status: text('status').notNull(),
    pid: integer('pid'),
    /** The process that started the run and watches it: the web server or an MCP server. */
    ownerPid: integer('owner_pid'),
    port: integer('port'),
    url: text('url'),
    signal: text('signal'),
    /** user | agent */
    requestedBy: text('requested_by').notNull(),
  },
  (t) => [index('session_runs_session').on(t.sessionId, t.startedAt)]
);

/**
 * What an agent asks of ACC for a child session through the MCP server: start one, or send it a message. The MCP server runs in
 * another process than the dashboard that owns the agents, so the request is a row the dashboard picks up and answers.
 */
export const sessionRequests = sqliteTable(
  'session_requests',
  {
    id: text('id').primaryKey(),
    /** `start` or `send` */
    kind: text('kind').notNull(),
    parentSessionId: text('parent_session_id').notNull(),
    /** The child a `send` goes to; for a `start` it is filled in when the child exists. */
    targetSessionId: text('target_session_id'),
    payloadJson: text('payload_json').notNull(),
    /** The approval card the person allowed for this request (`acp_permissions.id`). */
    permissionId: text('permission_id'),
    /** queued | handling | done | error | cancelled */
    status: text('status').notNull(),
    resultJson: text('result_json'),
    requestedAt: text('requested_at').notNull(),
    handledAt: text('handled_at'),
  },
  (t) => [index('session_requests_status').on(t.status, t.requestedAt), index('session_requests_parent').on(t.parentSessionId, t.requestedAt)]
);

/** One row: the dashboard process that answers session requests, so the MCP server knows someone is there and the limits in force. */
export const childBroker = sqliteTable('child_broker', {
  id: integer('id').primaryKey(),
  beatAt: integer('beat_at').notNull(),
  maxHosts: integer('max_hosts').notNull(),
  liveHosts: integer('live_hosts').notNull(),
  pid: integer('pid').notNull(),
});

/* ---------------------------------------------------------------- memory layer (docs/spec-memory.md §9) */

export const memories = sqliteTable(
  'memories',
  {
    id: text('id').primaryKey(),
    text: text('text').notNull(),
    /** Folded text (lowercase, no diacritics) used for exact duplicate checks. */
    textNorm: text('text_norm').notNull(),
    /** decision | fix | convention | lesson | fact */
    type: text('type').notNull(),
    /** global | repo */
    scope: text('scope').notNull(),
    originWorkspace: text('origin_workspace'),
    /** active | pending | archived | superseded | forgotten */
    status: text('status').notNull(),
    confidence: real('confidence').notNull(),
    strength: real('strength').notNull().default(1),
    count: integer('count').notNull().default(1),
    pinned: integer('pinned').notNull().default(0),
    stale: integer('stale').notNull().default(0),
    conflict: integer('conflict').notNull().default(0),
    version: integer('version').notNull().default(1),
    /** user | agent | auto-rule | llm | import */
    originMethod: text('origin_method').notNull(),
    lastUsedAt: text('last_used_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    supersededBy: text('superseded_by'),
    forgottenAt: text('forgotten_at'),
    deleteProposedAt: text('delete_proposed_at'),
    /** When a person confirmed a stale memory is still true; the daily check leaves it alone until it is edited. */
    staleAckAt: text('stale_ack_at'),
  },
  (t) => [
    index('memories_status_updated').on(t.status, t.updatedAt),
    index('memories_workspace').on(t.originWorkspace, t.status),
    index('memories_norm').on(t.textNorm, t.type),
  ]
);

export const memoryVersions = sqliteTable(
  'memory_versions',
  {
    memoryId: text('memory_id').notNull(),
    version: integer('version').notNull(),
    text: text('text').notNull(),
    type: text('type').notNull(),
    scope: text('scope').notNull(),
    changedBy: text('changed_by').notNull(),
    reason: text('reason'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.memoryId, t.version] })]
);

export const memorySources = sqliteTable(
  'memory_sources',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    memoryId: text('memory_id').notNull(),
    sessionId: text('session_id'),
    turnIndex: integer('turn_index'),
    eventId: text('event_id'),
    method: text('method').notNull(),
    /** 1 once the session is gone (content kept 30 days, the memory outlives it). */
    expired: integer('expired').notNull().default(0),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('memory_sources_memory').on(t.memoryId), index('memory_sources_session').on(t.sessionId)]
);

export const memoryRecalls = sqliteTable(
  'memory_recalls',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    memoryId: text('memory_id').notNull(),
    sessionId: text('session_id'),
    /** hook-start | hook-prompt | mcp-search | resume_context */
    path: text('path').notNull(),
    rank: integer('rank'),
    score: real('score'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('memory_recalls_memory').on(t.memoryId, t.createdAt), index('memory_recalls_created').on(t.createdAt)]
);

export const memoryEntities = sqliteTable(
  'memory_entities',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    workspace: text('workspace').notNull(),
    metaJson: text('meta_json'),
  },
  (t) => [index('memory_entities_workspace').on(t.workspace, t.kind)]
);

export const memoryEdges = sqliteTable(
  'memory_edges',
  {
    src: text('src').notNull(),
    dst: text('dst').notNull(),
    kind: text('kind').notNull(),
  },
  (t) => [primaryKey({ columns: [t.src, t.dst, t.kind] })]
);

export const memoryEntityLinks = sqliteTable(
  'memory_entity_links',
  {
    memoryId: text('memory_id').notNull(),
    entityId: text('entity_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.memoryId, t.entityId] }), index('memory_entity_links_entity').on(t.entityId)]
);

export const projectProfiles = sqliteTable('project_profiles', {
  workspace: text('workspace').primaryKey(),
  autoJson: text('auto_json').notNull(),
  summary: text('summary').notNull(),
  manualSummary: text('manual_summary'),
  updatedAt: text('updated_at').notNull(),
});

export const memoryExtractRuns = sqliteTable(
  'memory_extract_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id').notNull(),
    lastEventId: text('last_event_id'),
    method: text('method').notNull(),
    status: text('status').notNull(),
    error: text('error'),
    createdAt: text('created_at').notNull(),
    tool: text('tool'),
    workspaceId: text('workspace_id'),
    items: integer('items'),
    inputBytes: integer('input_bytes'),
    durationMs: integer('duration_ms'),
    trigger: text('trigger'),
  },
  (t) => [index('memory_extract_runs_session').on(t.sessionId, t.id)]
);

export const memoryConflicts = sqliteTable(
  'memory_conflicts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    newId: text('new_id').notNull(),
    oldId: text('old_id').notNull(),
    kind: text('kind').notNull(),
    verdict: text('verdict'),
    status: text('status').notNull().default('open'),
    reason: text('reason'),
    createdAt: text('created_at').notNull(),
    resolvedAt: text('resolved_at'),
  },
  (t) => [uniqueIndex('memory_conflicts_pair').on(t.newId, t.oldId), index('memory_conflicts_status').on(t.status, t.createdAt)]
);

export const memorySettings = sqliteTable('memory_settings', {
  workspaceId: text('workspace_id').primaryKey(),
  enabled: text('enabled'),
  inject: text('inject'),
  llmProvider: text('llm_provider'),
  dailyLlmLimit: integer('daily_llm_limit'),
  confirmedOnly: text('confirmed_only'),
  autoReview: text('auto_review'),
  reviewDailyLimit: integer('review_daily_limit'),
  updatedAt: text('updated_at').notNull(),
});

/** Per-workspace choice of a registry tool (`registry/tools`). No row means the registry default. */
export const workspaceTools = sqliteTable(
  'workspace_tools',
  {
    workspaceId: text('workspace_id').notNull(),
    toolId: text('tool_id').notNull(),
    enabled: integer('enabled').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.toolId] })]
);

/** ACC's default for a Spec Kit flow node (`on` or `off`). No row means on. */
export const speckitFlowDefaults = sqliteTable('speckit_flow_defaults', {
  nodeKey: text('node_key').primaryKey(),
  enabled: text('enabled').notNull(),
  updatedAt: text('updated_at').notNull(),
});

/** One spec's own choice for a flow node. No row means the default. */
export const speckitFlowOverrides = sqliteTable(
  'speckit_flow_overrides',
  {
    workspaceId: text('workspace_id').notNull(),
    featureId: text('feature_id').notNull(),
    nodeKey: text('node_key').notNull(),
    enabled: text('enabled').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.featureId, t.nodeKey] })]
);

/** The agent assigned to a whole flow (`node_key` empty) or to one node of it. */
export const speckitFlowAssignments = sqliteTable(
  'speckit_flow_assignments',
  {
    workspaceId: text('workspace_id').notNull(),
    featureId: text('feature_id').notNull(),
    nodeKey: text('node_key').notNull(),
    agentId: text('agent_id').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.featureId, t.nodeKey] })]
);

/**
 * Token counts an agent reported, one row per turn (or one per session when only a total is known). A row exists only
 * when the source holds numbers: an adapter that reports nothing has no rows, and the dashboard reads that as "not reported".
 */
export const sessionUsage = sqliteTable(
  'session_usage',
  {
    sessionId: text('session_id').notNull(),
    /** The adapter (`target_id`) of the session. */
    agentId: text('agent_id').notNull(),
    model: text('model'),
    /** Turn number inside the session; null for a session-level row. */
    turnSeq: integer('turn_seq'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    /** Cache read + cache write. */
    cachedTokens: integer('cached_tokens'),
    ts: text('ts').notNull(),
    /** Which event produced the row: import:turn, import:remainder, import:session, backfill:session. */
    source: text('source').notNull(),
  },
  (t) => [index('session_usage_session').on(t.sessionId), index('session_usage_ts').on(t.ts)]
);
