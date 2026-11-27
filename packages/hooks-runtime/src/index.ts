export { hookCommand } from './command.js';
export { normalizeClaude, normalizeCodex } from './hot/claude.js';
export { normalizeCursor } from './hot/cursor.js';
export { normalizeKiro } from './hot/kiro.js';
export { NORMALIZERS, runHook, stdoutFor, type StdinLike } from './hot/run.js';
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
  branchSlug,
  claimInject,
  cutBytes,
  handoffStdout,
  handoffText,
  hasInjectClaim,
} from './hot/handoff.js';
