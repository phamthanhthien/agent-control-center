export {
  ACC_REGISTRY_ENV,
  ACC_ROOT_ENV,
  PACKAGED_ROOT_DIR,
  describeAccRoot,
  findAccRoot,
  hasAccConfig,
  machineAccPath,
  packagedAccRoot,
  resolveAccRoot,
  runsFromInstalledPackage,
  type AccRootSource,
  type ResolveRootOptions,
  type ResolvedAccRoot,
  configInjectDefault,
} from './config/root.js';
export {
  loadProfiles,
  machineFilePath,
  machineGatewaySettings,
  machineProfiles,
  mergeProfiles,
  unknownProfileWarnings,
  type MachineGatewaySettings,
  type ProfileMap,
} from './config/profiles.js';
export { lintRegistry, type LintIssue, type LintOptions } from './registry/lint.js';
export { homeRemoteClashes, lintHome, lintHomes } from './registry/lint-home.js';
export {
  inspectHome,
  homeLayers,
  machineHomes,
  parseHomeEntries,
  readHomeConfig,
  type HomeConfigResult,
  type HomeCounts,
  type HomeEntry,
  type HomeSummary,
} from './config/home.js';
export { HOME_FILE, HOME_FORBIDDEN_DIRS, homeSourcePath, scanHome, type HomeScan } from './config/home-files.js';
export { homeOfSourcePath, homeSourceFile, loadRegistryWithHomes } from './config/home-catalog.js';
export { homeConfigSchema, homeWorkspaceSchema, type HomeConfig, type HomeWorkspace } from './config/home-schema.js';
export {
  HOME_MEMORY_DIR,
  HOME_MEMORY_GLOBAL,
  HOME_MEMORY_MAX_BYTES,
  readHomeMemoryFiles,
  type HomeMemoryFile,
  type HomeMemoryFiles,
} from './config/home-memory-files.js';
export { normalizeRemote, sameFolderName } from './config/remote.js';
export {
  HOME_MANIFEST_DIR,
  manifestDefaults,
  manifestMatchesFolder,
  manifestMatchesRemote,
  manifestSwitches,
  matchManifest,
  readHomeManifests,
  repoIdentity,
  type ManifestCandidate,
  type HomeManifestError,
  type HomeManifestFile,
  type HomeManifests,
  type ManifestDefaults,
  type MatchOutcome,
  type RepoIdentity,
} from './config/home-manifest.js';
export {
  CONSTITUTION_PATH,
  constitutionOverlaps,
  markdownHeadings,
  readConstitution,
  type ConstitutionHeading,
  type ConstitutionOverlap,
} from './registry/constitution.js';
export {
  scanWorkspace,
  redactCommand,
  parseJsonc,
  enabledEslintRules,
  type RepoFacts,
  type GuidanceFacts,
  type PackageFacts,
  type TsconfigFacts,
  type ToolConfigFacts,
} from './registry/scan.js';
export {
  PROJECT_ONLY_OFF,
  hiddenByProjectOnly,
  keepKey,
  keptMemoryIds,
  parseStoredKeep,
  resolveKeep,
  serializeKeep,
  type KeepCatalog,
  type KeepItem,
  type KeepKind,
  type ProjectOnlySetting,
  type ScopedArtifact,
} from './registry/project-only.js';
export { buildRuleBrief, RULE_TEMPLATE, RULE_WRITING_INSTRUCTIONS, type RuleBrief } from './registry/rulegen.js';
export {
  lintSwitches,
  resolveArtifactState,
  ruleSubject,
  type ArtifactKind,
  type ArtifactState,
  type ArtifactSwitch,
  type SwitchChoice,
  type SwitchSubject,
} from './registry/switches.js';
export {
  ACC_DIR,
  ACC_EXCLUDE_ENTRY,
  linkSourceFor,
  linkTargetFor,
  linkifyRules,
  skillLinkFiles,
  skillSourceContent,
  skillSourceFiles,
  unionRuleContent,
} from './config/links.js';
export { contentHash, normalizeNewlines } from './config/hash.js';
export {
  CANONICAL_TOOLS,
  EFFORT_LEVELS,
  LAUNCH_TOOLS,
  MODEL_TIERS,
  ROLE_TOOLS,
  POSITIONS,
  ROLE_TYPES,
  WINDOWS_DEVICE,
  advisorRefSchema,
  effortRefSchema,
  modelRefSchema,
  roleLayerSchema,
  roleNameSchema,
  rolesFileSchema,
  type CanonicalTool,
  type EffortLevel,
  type Position,
  roleCommandsSchema,
} from './config/role-schema.js';
export {
  STARTABLE_POSITIONS,
  TEAM_MAX_LIVE_CEILING,
  TEAM_MAX_LIVE_FLOOR,
  TEAM_STUCK_MINUTES_MAX,
  TEAM_STUCK_MINUTES_MIN,
  teamFileSchema,
  type TeamFile,
} from './config/team-schema.js';
export {
  MAX_TEAM_FILE_BYTES,
  activeTeamId,
  installTeamText,
  listTeams,
  loadActiveTeam,
  loadTeam,
  loadTeamFile,
  parseTeamText,
  setActiveTeam,
  teamFilePath,
  teamsDir,
  type ActiveTeam,
  type InstalledTeam,
  type TeamLoad,
} from './config/team-file.js';
export {
  DEFAULT_TIERS,
  MANAGED_AGENT_MARKER,
  POSITION_DEFAULTS,
  ROLE_TYPE_DEFAULTS,
  agentFileName,
  buildLaunchFlags,
  claudeAgentName,
  claudeExportOn,
  exportedRoles,
  formatArgv,
  hasManagedMarker,
  mapTools,
  mergeTiers,
  renderClaudeAgent,
  resolveEffort,
  resolveModel,
  resolveRole,
  resolveRoles,
  type LaunchContext,
  type LaunchFlags,
  type LaunchTool,
  type ResolvedRole,
  type RoleLayerName,
  type RoleType,
  type RoleTool,
  type RoleWarning,
  type RolesFile,
  type RoleLayer,
  type TierMap,
} from './config/roles.js';
export {
  editRolesFile,
  loadRoleOverrides,
  rolesFilePath,
  setRoleFields,
  setWorkspaceExport,
  unsetRoleFields,
  type EditResult,
  type RolesLoad,
} from './config/roles-file.js';
export { sameLinkTarget, toPosix } from './config/paths.js';
export { hermesHome } from './config/hermes.js';
export { splitFrontmatter } from './config/frontmatter.js';
export {
  accConfigSchema,
  activationSchema,
  agentFrontmatterSchema,
  kebabId,
  promptFrontmatterSchema,
  ruleFrontmatterSchema,
  skillFrontmatterSchema,
  type AccConfig,
  type AgentFrontmatter,
  type CanonicalAgent,
  type CanonicalPrompt,
  type CanonicalRule,
  type CanonicalSkill,
  type ContentMode,
  type RuleFrontmatter,
  type SkillFrontmatter,
} from './config/schema.js';
export {
  loadConfig,
  loadHooks,
  loadMcpServers,
  libraryDir,
  loadProjectRules,
  migrateProjectRules,
  projectRulesDir,
  type ProjectRuleFile,
  type ProjectRulesMigration,
  loadRegistry,
  lockedRuleIds,
  projectRuleFiles,
  parseAgent,
  parsePrompt,
  parseRule,
  parseSkill,
  ruleAppliesTo,
  rulesForMode,
  skillsForMode,
  RegistryError,
  type HookPolicy,
  type LoadedRegistry,
  type McpServer,
  type RegistryLayers,
} from './config/load.js';
export {
  EXCLUDE_BEGIN,
  EXCLUDE_END,
  classifyDisk,
  hashOutput,
  materialize,
  mergeJsonRecords,
  mergeMarkedRegion,
  mergeYamlRegion,
  removeYamlRegion,
  yamlEntryNames,
  YAML_REGION_LABEL,
  updateExcludeBlock,
  YamlRegionConflict,
  type ManagedRecord,
  type OutputFile,
} from './config/delivery.js';
export { ConfigMergeError, editConfigJson, jsonObject, parseConfigJson } from './config/json-config.js';
export { checkTopLevelKeys, ownedMcpFields, validateMcpJson, type OwnedFields } from './config/mcp-file-schema.js';
export { resolveGitExcludePath } from './config/git-path.js';
export type {
  AgentEvent,
  AgentEventType,
  GuardHookOptions,
  HookEventMapping,
  HooksCapability,
  HooksFormat,
  TelemetryHookOptions,
  ToolCategory,
} from './registry/events.js';
export { CONTENT_RETENTION_DAYS, type ContentEdit, type ContentKind, type ContentRecord, type StoredContent } from './registry/content.js';
export { hooksFileEntryCount, isAccHookCommand, mergeHooksFile, removeAccHooks, type HookKind, type HooksFragment } from './registry/hookfiles.js';
export * from './speckit/index.js';
export {
  ToolRegistryError,
  loadTools,
  readToolState,
  resolveToolBin,
  toolEnabled,
  toolMcpArgs,
  toolMcpCommand,
  toolSchema,
  toolsRoot,
  vendoredSkillDir,
  type ToolDef,
  type ToolRecord,
} from './tools/index.js';
export {
  PROFILE_MAX_BYTES,
  buildProfile,
  linkRepos,
  matchEntities,
  renderProfile,
  scanRepo,
  type BuildProfileOptions,
  type EdgeKind,
  type EntityKind,
  type GraphEdge,
  type GraphEntity,
  type ProjectProfileAuto,
  type RepoGraph,
} from './memory/graph/index.js';
export * from './budget/index.js';
export * from './audit/index.js';

export { detectInput, type DetectedInput, type GithubRef } from './install/input.js';
export { parseMcpInput, serverIdFromPackage, splitCommand, type McpParse } from './install/mcp.js';
export {
  DEFAULT_ARCHIVE_LIMITS,
  InstallError,
  readArchive,
  readTar,
  readTarGz,
  readZip,
  safeArchivePath,
  stripCommonRoot,
  type Archive,
  type ArchiveFile,
  type ArchiveLimits,
  type InstallErrorCode,
} from './install/archive.js';
export { buildTar, buildTarGz, buildZip, type BuilderEntry } from './install/archive-builders.js';
export {
  DEFAULT_INSTALL_LIMITS,
  buildPrompt,
  buildRule,
  buildSkill,
  discover,
  reshape,
  toKebab,
  type Candidate,
  type CandidateFile,
  type InstallContentKind,
  type Discovery,
  type DiscoverOptions,
  type InstallKind,
  type InstallLimits,
  type LoadMode,
} from './install/discover.js';
export { analyzeSafety, commandLine, emptySafety, freeName, type Clash, type SafetyReport } from './install/safety.js';
export { INSTALL_CAPABILITIES, adaptersFor } from './install/capabilities.js';
export { unifiedDiff, type DiffResult } from './install/diff.js';
export {
  hasBetween,
  replaceBetween,
  replacePrivateBlocks,
  stripHtmlComments,
  trimChars,
  trimEndChars,
  trimStartChars,
  trimTrailingSeparators,
  trimTrailingSlashes,
  type ReplaceBetweenOptions,
} from './text/linear.js';
export {
  PathEscapeError,
  isInside as isPathInside,
  joinInside,
  resolveInside as resolvePathInside,
  type InsideOptions,
  type PathPlatform,
} from './fs/safe-path.js';
export { writeFileSafe, writeFileSafeOrThrow, type ConfigFormat, type WriteSafeIo, type WriteSafeOptions, type WriteSafeResult } from './fs/write-safe.js';
export { listConfigBackups, pruneConfigBackups, readConfigBackup, type BackupContext, type ConfigBackup } from './fs/config-backups.js';
export { stamp } from './fs/stamp.js';

export {
  DEFAULT_WATCHDOG_SETTINGS,
  NUDGE_STOP_AFTER_MS,
  WATCHDOG_ACTIONS,
  isWatchdogActionMode,
  loadWatchdogSettings,
  type WatchdogActionMode,
  type WatchdogSettings,
} from './config/watchdog.js';
export * from './gateway/policy.js';
export * from './secrets/index.js';
export * from './gateway/delivery.js';
