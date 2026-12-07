export { closeDatabase, openDatabase, type AccDatabase } from './client.js';
export { plainRow, plainRows, toPlain } from './plain.js';
export {
  DATA_MIGRATIONS,
  GHOST_MAX_MS,
  GHOST_PREDICATE,
  backupBeforeRewrite,
  runDataMigrations,
  tightenPermissions,
  type DataMigrationResult,
} from './migrations.js';
export { replaceRegistryIndex, searchRegistryIndex, type SearchDoc, type SearchHit } from './registry/search.js';
export { driftEvents, managedFiles, syncRuns, workspaces } from './schema.js';
export { agentEvents, agentSessionFiles, agentSessions, hookHealth, mcpCalls, specFeatures } from './schema.js';
export { artifactSwitchChanges, artifactSwitches, speckitInstalls, speckitSkills } from './schema.js';
export {
  readSpeckitIndex,
  readSpeckitInstalls,
  readWorkspaceSpeckitSkills,
  replaceSpeckitIndex,
  type IndexedSpeckitInstall,
  type IndexedSpeckitSkill,
} from './registry/speckit.js';
export {
  applySwitchBatch,
  listSwitchChanges,
  readSwitches,
  removeSwitch,
  setSwitch,
  type SwitchChange,
  type SwitchChangeRow,
  type SwitchChoiceOrInherit,
  type SwitchContext,
} from './registry/switches.js';
export { readAllWorkspaceTools, readWorkspaceTools, setWorkspaceTools } from './registry/tools.js';
export { workspaceTools } from './schema.js';
export {
  clearFlowOverride,
  listSpecSessionFacts,
  readFlowAssignments,
  readFlowDefaults,
  readFlowOverrides,
  setFlowAssignment,
  setFlowDefault,
  setFlowOverride,
  type FlowSwitchValue,
  type SpecSessionFact,
} from './speckit/flow.js';
export { speckitFlowAssignments, speckitFlowDefaults, speckitFlowOverrides } from './schema.js';
export { ulid } from './ids.js';
export { ACC_MCP_SERVER_NAMES, ensureWorkspace, isGitRepo, repoRootOf } from './sessions/workspaceAuto.js';
export { agentContent, workspaceContent } from './schema.js';
export {
  CONTENT_DIR,
  CONTENT_SPOOL_DIR,
  contentExpired,
  contentIndex,
  contentOffWorkspaces,
  contentStateOf,
  contentSummary,
  editDiff,
  ingestContent,
  lastAssistantText,
  pruneContent,
  purgeContent,
  readSessionContent,
  setContentState,
  storeSessionContent,
  toStored,
  writeContentRoots,
  type ContentIndexRow,
  type ContentItem,
  type ContentIngestOptions,
  type ContentIngestResult,
  type ContentSummary,
  type PurgeOptions,
  type PurgeResult,
} from './sessions/content.js';
export {
  IDLE_AFTER_MS,
  END_AFTER_IDLE_MS,
  END_AFTER_BY_TARGET,
  NO_STOP_REASON,
  INFER_GAP_MS,
  SPOOL_MAX_BYTES,
  ingestSpool,
  mapWorkspace,
  type IngestOptions,
  type IngestResult,
} from './sessions/ingest.js';
export { backfillSessionFiles, formatBackfill, type FilesBackfillOptions, type FilesBackfillResult } from './sessions/backfillFiles.js';
export {
  ACP_SOURCE,
  AcpRecorder,
  cancelAcpPermissions,
  createAcpPermission,
  decideAcpPermission,
  getAcpPermission,
  listAcpPermissions,
  listOpenAcpSessions,
  getSessionWorktree,
  listSessionWorktrees,
  setWorktreeState,
  getResumableAcpSession,
  RESUMABLE_END,
  normalizeDiff,
  pendingAcpPermissionCount,
  toolPending,
  type AcpDecision,
  type AcpPermissionOption,
  type AcpPermissionRow,
  type AcpSessionInit,
  type AcpTarget,
  type AcpToolStep,
  type SessionWorktree,
  type WorktreeState,
  type NewAcpPermission,
} from './sessions/acp.js';
export { backfillMemorySources, type SourcesBackfillResult } from './memory/sourcesBackfill.js';
export { MATCH_WINDOW_MS, attributeMcpRecalls, logMcpCall, matchMcpCalls, type McpCallInput } from './sessions/mcp.js';
export { DEFAULT_RETENTION_DAYS, pruneTelemetry, type PruneOptions, type PruneResult } from './sessions/prune.js';
export {
  countSessions,
  getParentSession,
  getSession,
  listHookHealth,
  listSubagentSessions,
  listMcpCalls,
  listSessionEvents,
  listSessionEventsAfter,
  listSessionEventsBySeq,
  listSessionFiles,
  listSessions,
  sessionFacets,
  sessionKpis,
  sessionMaxSeq,
  sessionsWatermark,
  type AgentEventRow,
  type SessionFacets,
  type SessionFilter,
  type SessionKpis,
} from './sessions/sessions.js';
export {
  HANDOFF_DIR,
  HANDOFF_RETENTION_DAYS,
  INTERRUPT_AFTER_MS,
  cleanNarrative,
  clearHandoffs,
  computeHandoffs,
  getHandoff,
  gitFacts,
  handoffOfSession,
  handoffRoot,
  handoffSettings,
  listHandoffSettings,
  listHandoffs,
  renderHandoff,
  renderInject,
  renderResumePrompt,
  renderSummary,
  resumeContext,
  saveNarrative,
  setHandoffSetting,
  setHandoffSummarizeTool,
  DEFAULT_SUMMARIZE_TOOL,
  SUMMARIZE_TOOLS,
  threadToolsLabel,
  toolLabel,
  writeHandoffFiles,
  type ComputeOptions,
  type ComputeResult,
  type GitFacts,
  type GitProbe,
  type HandoffAuto,
  type HandoffNarrative,
  type HandoffRow,
  type HandoffSettings,
  type HandoffStatus,
  type ResumeContext,
  type SummarizeTool,
} from './sessions/handoff.js';
export {
  buildSummaryPrompt,
  parseNarrative,
  summarizeHandoff,
  type SummarizeOptions,
  type SummarizeResult,
  type SummarizeStatus,
} from './sessions/handoffSummarize.js';
export { handoffSessions, handoffSettings as handoffSettingsTable, handoffs } from './schema.js';
export * from './memory/index.js';
export * from './import/index.js';
export {
  memories,
  memoryConflicts,
  memoryEdges,
  memoryEntities as memoryEntitiesTable,
  memoryEntityLinks,
  memoryExtractRuns,
  memoryRecalls,
  memorySettings as memorySettingsTable,
  memorySources,
  memoryVersions,
  projectProfiles,
} from './schema.js';
export {
  TRASH_DAYS,
  archiveWorkspace,
  isWorkspaceDisabled,
  purgeTrash,
  readTrash,
  setWorkspaceDisabled,
  trashDir,
  trashedAt,
  undeleteWorkspace,
  type TrashEntry,
} from './registry/trash.js';
