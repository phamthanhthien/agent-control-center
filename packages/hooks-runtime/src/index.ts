export { accBinFor, hookCommand } from './command.js';
export { HOT_MODULES, bundleHook, hotDir } from './bundle.js';
export { normalizeClaude, normalizeCodex } from './hot/claude.js';
export { normalizeCursor } from './hot/cursor.js';
export { normalizeKiro } from './hot/kiro.js';
export { normalizeHermes } from './hot/hermes.js';
export {
  HERMES_HOOK_EVENTS,
  HERMES_HOOKS_REGION_LABEL,
  hermesHookCommand,
  hermesToken,
  isHermesAccCommand,
  renderHermesHooksBody,
  type HermesHookEvent,
} from './hermesHooks.js';
export { GUARD_TIMEOUT_MS, NORMALIZERS, isGuardDecision, runGuardDecision, runHook, stdoutFor, type StdinLike } from './hot/run.js';
export { canonicalInput, failureSignature, normalizeErrorText, sigHash, type FailureSignature } from './hot/signature.js';
export {
  GUARD_DEFAULT_THRESHOLD,
  GUARD_DEFAULT_TTL_MINUTES,
  decideLoop,
  guardAllowOutput,
  guardBlockOutput,
  guardStateDir,
  guardStatePath,
  readGuardConfig,
  readLoopState,
  recordLoopEvent,
  sweepGuardState,
  writeLoopState,
  type GuardConfig,
  type GuardOutcome,
  type LoopState,
} from './hot/guard.js';
export { accHomeDir, appendContent, contentEnabledFor, contentSpoolFile, readContentRoots, spoolFile } from './hot/spool.js';
export { buildContent, outputText, splitPatch } from './hot/content.js';
export { REDACTED_FILE_NOTE, capText, commandTouchesSensitive, inputPaths, isSensitivePath, redactJson, redactText, redactValue } from './hot/redact.js';
export { parseShell, firstShell, relPath, splitCommandChain } from './hot/util.js';
export { SHIM_NAME, builtShimSource, installShim, resyncScriptPath, shimCommand, shimExec, shimPath } from './shim.js';
export {
  INJECT_HEADER,
  INTERRUPT_AFTER_MS as HOT_INTERRUPT_AFTER_MS,
  TICK_STALE_MS,
  requestTick,
  INJECT_MAX_AGE_MS,
  INJECT_MAX_BYTES,
  HANDOFF_MAX_BYTES,
  MEMORY_FILE_HEADER,
  MEMORY_HEADER,
  MEMORY_MAX_BYTES,
  MEMORY_MAX_ITEMS,
  PROFILE_HEADER,
  PROFILE_MAX_BYTES as PROFILE_INJECT_MAX_BYTES,
  branchSlug,
  claimInject,
  cutBytes,
  handoffStdout,
  handoffText,
  hasInjectClaim,
  memoryIdsIn,
  memoryInjectFile,
  memoryParts,
  noteRecall,
  recallSpoolFile,
  splitMemoryFile,
} from './hot/handoff.js';
