export { hookCommand } from './command.js';
export { normalizeClaude, normalizeCodex } from './hot/claude.js';
export { normalizeCursor } from './hot/cursor.js';
export { normalizeKiro } from './hot/kiro.js';
export { NORMALIZERS, runHook, stdoutFor, type StdinLike } from './hot/run.js';
export { accHomeDir, spoolFile } from './hot/spool.js';
export { parseShell, relPath } from './hot/util.js';
export { SHIM_NAME, builtShimSource, installShim, resyncScriptPath, shimCommand, shimExec, shimPath } from './shim.js';
