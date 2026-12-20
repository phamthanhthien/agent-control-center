import path from 'node:path';
import { ACC_REGISTRY_ENV, loadConfig, loadMcpServers } from '@acc/core';
import { buildRuleBrief } from '@acc/core';
import {
  databaseBackup,
  databaseMigrate,
  databasePath,
  databaseReset,
  lintAfterScaffold,
  lintAll,
  printSpeckit,
  printTargets,
  releaseRegistry,
  scaffoldAgent,
  scaffoldRule,
  scaffoldSkill,
  setTargetEnabled,
  speckitInstall,
} from './commands/commands.js';
import {
  SwitchValidationError,
  doctorReport,
  applySwitchChanges,
  formatArtifactList,
  lintStoredSwitches,
  loadSwitchCatalog,
  readAllSwitches,
  reconcilePromotedDrafts,
} from './commands/switches.js';
import { archifyCommand } from './archify/command.js';
import { dashboardCommand } from './commands/dashboard.js';
import { serverCommand } from './commands/server-command.js';
import { accBinPath } from './accBin.js';
import { experimentalCommand, runCommand } from './acp/run.js';
import { syncUser } from './commands/userInstall.js';
import { configCommand } from './commands/config-restore.js';
import { initAcc, resolveAccRoot, restoreRepo, setKiroCliAgent, statusRepo, syncRepo } from './commands/engine.js';
import { doctorChecks } from './doctor/doctorChecks.js';
import { validKiroAgentName } from '@acc/adapters-kiro';
import { flagValues, parseArgs } from './args.js';
import { chooseTargets, describeChoice, detectInstalledTools } from './commands/tool-detect.js';
import { chooseWithMenu, shouldShowMenu, summarize } from './commands/init-menu.js';
import { budgetCommand } from './budget/command.js';
import { installCommand, trashCommand, uninstallCommand } from './install/command.js';
import { formatMigrate, formatScan, rulesMigrate, rulesScan, workspacePath } from './commands/rulesScan.js';
import { rulesAuditCommand } from './commands/rules-audit.js';
import { rulesCorrectionsCommand } from './commands/rules-corrections.js';
import { speckitRepoStatusVia } from './commands/speckit.js';
import { describePlan, formatStatus, hooksStatus, installHooks, listWorkspaces, probeCommand, selectWorkspaces, uninstallHooks } from './hooks/hooks.js';
import { formatIngest, ingestNow, pruneNow } from './sessions/sessions.js';
import { sessionsArchiveCommand } from './sessions/sessions-archive.js';
import { backupContent, contentStatus, formatContentStatus, parseBefore, purgeNow, refreshContentRoots, setWorkspaceContent } from './sessions/content.js';
import { IMPORT_USAGE, sessionsImportCommand } from './sessions/sessionsImport.js';
import { backfillFailureText, sessionsBackfillCommand } from './sessions/sessionsBackfill.js';
import { sessionsActionsCommand, sessionsAlertsCommand, sessionsWatchCommand } from './sessions/session-watchdog.js';
import { sessionsCommand } from './sessions/sessionsView.js';
import { ensureHandoff, handoffCommand, HANDOFF_USAGE } from './hooks/handoff.js';
import { formatLoopGuardStatus, loopGuardStatus, resetLoopState, setLoopGuard } from './hooks/guard.js';
import { describeHermesHooks, hermesHooksInstalled, installHermesHooks, uninstallHermesHooks } from './hooks/hermesHooks.js';
import { MEMORY_USAGE, memoryCommand } from './memory/memory.js';
import { disabledWorkspaceAt } from './commands/workspace.js';
import { workflowCommand } from './commands/workflow.js';
import { formatToolOutcomes, promptTools, speckitFollowUp, toolsCommand } from './commands/toolsCommand.js';
import { loadTools } from '@acc/core';
import { gatewayDiagnostics, gatewayRun } from './commands/gateway.js';
import { secretCommand } from './commands/secret.js';
import { secretDiagnostics } from './commands/secret-doctor.js';
import { homeCommand } from './commands/home-command.js';
import { manifestToolsFor } from './commands/home-match.js';
import { workspaceCommand } from './commands/workspaceCommand.js';
import { agentCommand } from './commands/agent-command.js';
import { teamCommand } from './commands/team-command.js';
import { readTelemetryConfig, setTelemetry } from './hooks/telemetry.js';

export { assertLocalHost, assertManagedRoot, assertWorkspaceId } from './commands/guard.js';
export {
  ACP_HOSTS_DEFAULT,
  ACP_HOSTS_MAX,
  ACP_HOSTS_MIN,
  acpEnabled,
  acpMaxHosts,
  setAcpMaxHosts,
  acpAutoArchiveDays,
  setAcpAutoArchiveDays,
  findAccRoot,
  initAcc,
  readMachine,
  resolveAccRoot,
  restoreRepo,
  setAcpEnabled,
  syncRepo,
} from './commands/engine.js';
export {
  OFF_MESSAGE as ACP_OFF_MESSAGE,
  acpMcpServers,
  dashboardUp,
  dashboardUrl,
  experimentalCommand,
  prepareAcpSession,
  runCommand,
  sessionLink,
  type PreparedSession,
} from './acp/run.js';
export {
  ARCHIFY_ENV,
  OVERVIEW_FILE,
  archifyBinPath,
  archifyCacheDir,
  archifyRunner,
  buildArchify,
  listArchify,
  repoDiagramFile,
  resolveArchifyFile,
  type ArchifyBuildResult,
  type ArchifyListing,
} from './archify/build.js';
export { archifyCommand, formatArchifyBuild, runArchifyBuild } from './archify/command.js';
export { deleteWorkspace, readWorkspace, setDisabled, type DeleteResult } from './commands/workspace.js';
export {
  applyProjectOnly,
  keepOptions,
  parseKeepTokens,
  previewProjectOnly,
  readWorkspaceProjectOnly,
  type KeepOption,
  type ProjectOnlyApplied,
  type ProjectOnlyFile,
  type ProjectOnlyPreview,
} from './project-only/service.js';
export {
  applyMerge,
  listMergeTargets,
  mergeBackupFolder,
  readMergePlan,
  type MergeOutcome,
  type MergeRequest,
  type MergeTarget,
} from './commands/workspace-merge.js';
export { applyWorkspaceTools, workspaceToolRows, type WorkspaceToolRow } from './commands/toolsCommand.js';
export {
  addWorkspace,
  accDbFile,
  readAddOptions,
  readRegistered,
  type AddDelivery,
  type AddFailure,
  type AddInput,
  type AddOptions,
  type AddResult,
  type SyncResult,
} from './workspace-add/add.js';
export {
  browseHome,
  checkRepo,
  listFolder,
  resolveInHome,
  type BrowseResult,
  type FolderListing,
  type FolderProblem,
  type RegisteredWorkspace,
} from './workspace-add/browse.js';
export {
  SwitchValidationError,
  applySwitchChanges,
  artifactRows,
  doctorReport,
  formatArtifactList,
  lintStoredSwitches,
  loadSwitchCatalog,
  readAllSwitches,
  readSpeckitState,
  reconcilePromotedDrafts,
  stateOf,
  storedWorkspaces,
  switchHistory,
  validateSwitchChanges,
  type ApplyResult,
  type ArtifactRow,
  type SwitchCatalog,
  type SwitchChange,
  type SwitchChangeRow,
  type WorkspaceSync,
} from './commands/switches.js';
export { listTargets, setTargetEnabled, type TargetState } from './commands/targets.js';
export {
  lookupResult,
  pageSwitchData,
  readSwitchDataCore,
  readSwitchDataForServer,
  shapeSwitchData,
  tableKeyOf,
  type ResolveTable,
  type SpeckitInput,
  type SpeckitRepoState,
  type SpeckitSkillInfo,
  type SwitchChoice,
  type SwitchData,
  type SwitchDataPage,
  type SwitchHistoryItem,
  type SwitchRowBase,
  type SwitchRule,
  type SwitchSkill,
} from './commands/switch-data.js';
export {
  ago,
  readMcpDataCore,
  readSpeckitDataCore,
  readSpeckitExtensionsCore,
  readTargetsDataCore,
  type HookAdapterRow,
  type HookRow,
  type IntegrationsInput,
  type MatrixCell,
  type McpAdapterCol,
  type McpData,
  type McpReadCounts,
  type McpServerRow,
  type Row,
  type SpecInfo,
  type SpeckitConstitution,
  type SpeckitData,
  type SpeckitExtension,
  type SpeckitReadCounts,
  type SpeckitSpecRow,
  type SpeckitWorkspace,
  type TargetCard,
  type TargetsData,
  type TargetsReadCounts,
} from './commands/integrations-data.js';
export { speckitInstall, speckitRepoStatus, speckitStatus, type SpeckitRepoStatus } from './commands/speckit.js';
export { formatMigrate, formatScan, rulesMigrate, rulesScan, workspacePath, type ScanResult } from './commands/rulesScan.js';
export { lintAll } from './commands/commands.js';
export { draftId, promoteMemory, type PromoteResult } from './memory/memoryPromote.js';
export {
  describeHermesHooks,
  hermesHooksSnippet,
  installHermesHooks,
  readHermesHooksStatus,
  uninstallHermesHooks,
  type HermesHooksResult,
} from './hooks/hermesHooks.js';
export { installHooks, planInstall, uninstallHooks, hooksStatus, selectWorkspaces, listWorkspaces, type WorkspaceRef } from './hooks/hooks.js';
export { ingestNow, pruneNow, lockedPredicate } from './sessions/sessions.js';
export { contentStatus, purgeNow, refreshContentRoots, setWorkspaceContent, type ContentStatusRow } from './sessions/content.js';
export {
  formatSessionDetail,
  formatSessions,
  parseSince,
  sessionDetail,
  sessionsCommand,
  sessionsList,
  type SessionDetail,
  type SessionsListOptions,
} from './sessions/sessionsView.js';
export { formatWorkflow, workflowCommand, workflowStatus, type WorkflowWorkspace } from './commands/workflow.js';
export { readTelemetryConfig, setTelemetry, spoolDir } from './hooks/telemetry.js';
export {
  agentStatus,
  copyToClipboard,
  ensureHandoff,
  formatHandoffList,
  handoffCommand,
  installIngestAgent,
  renderAgentPlist,
  uninstallIngestAgent,
} from './hooks/handoff.js';

export const CLI_HELP = `acc — Agent Control Center

Usage:
  acc init [--no-user] [--target t] [--no-menu] [--yes]
  acc config backups [<path>] [--json] [--rescan]
  acc config restore <path> [--id <id>] [--yes]
  acc config diff <path> [--id <id>]
  acc sync [repo] [--dry-run] [--quiet] [--if-registered] [--tools codegraph,archify] [--skip-tools]
  acc sync --user [--dry-run]   one install in the home folder for every repo (Cursor and Kiro)
  acc status [repo]
  acc restore [repo] [--force-agents]
  acc workspace disable|enable <id>
  acc workspace delete <id> [--yes]
  acc workspace undelete <id> | deleted
  acc workspace set <id> --project-only on|off [--keep <item,...>] [--yes]
  acc workspace merge <from> <to> [--only <cats>] [--dry-run] [--json] [--keep-source]
  acc home add <path|git-url> [--ref r] [--yes] | list [--json] | pull [<id>] [--yes] | remove <id> [--delete]
                                          shared setup of a group of repos
  acc home status [<workspace>] | attach <workspace> <home> | detach <workspace> | reset <workspace> | init <dir>
  acc tools list|install|enable|disable   (acc tools help)
  acc budget [workspace] | on-demand|restore|disable <rule|skill> <id> | thresholds   (acc budget help)
  acc install <url|npx command|MCP JSON|path> [--workspace <id>] [--on-demand] [--dry-run]   (acc install help)
  acc uninstall <kind:id> | acc trash list|restore <id>|purge   installed items go to a 30-day trash
  acc archify build [--workspace <id>]   architecture diagrams of the registered workspaces, in ~/.acc/archify
  acc doctor [--fix]   --fix removes temp files an interrupted write left next to config files
  acc lint
  acc gateway status [--workspace <id>]
  acc gateway on|off --workspace <id> [--dry-run] [--yes]
  acc gateway pin|unpin <kind> <id> --workspace <id> [--dry-run] [--yes]
  acc gateway stubs on|off --workspace <id> [--dry-run]
  acc gateway import [repo] [--from cursor|kiro|claude|codex|all] [--dry-run] [--remove-originals]
  acc gateway policy list [--workspace <id>]
  acc gateway policy set <server>/<tool|*> allow|ask|deny [--workspace <id>]
  acc gateway calls [--workspace <id>] [--since 7d]
  acc gateway login <server>   sign in to an OAuth MCP server in the browser; tokens go to the secret store
  acc secret set|list|rm <name>   MCP server secrets in the system store; the value comes from stdin or a prompt
  acc dashboard [--port 3456] [--no-open]
  acc server start|stop|status|run   the local ACC server (acc server help)
  acc mcp serve [--workspace <id>]
  acc run <kiro|cursor|claude|codex|hermes> "<prompt>" [--workspace <path>]   run an agent over ACP (needs experimental.acp)
  acc experimental acp on|off|status
  acc mcp list
  acc db path|migrate|backup [--with-content]|reset [--yes]
  acc rule new <id>
  acc rule on|off|inherit <id> [--workspace <id>]
  acc rule list [--workspace <id>]
  acc skill new <id>
  acc skill on|off|inherit <id> [--workspace <id>]
  acc skill list [--workspace <id>]
  acc agent list [--workspace <id>] [--json]
  acc agent show <name> [--workspace <id>] [--tool <tool>] [--json]
  acc agent new <id> [--role <roleType>]
  acc agent set <name> [--model <m>] [--effort <e>] [--advisor <m>|--no-advisor] [--read-only|--no-read-only] [--tool <tool>] [--workspace <id>]
  acc agent unset <name> [<field>...] [--tool <tool>] [--workspace <id>]
  acc agent flags <name> --tool <claude-code|kiro|codex|cursor> [--workspace <id>] [--model <m>] [--effort <e>] [--shell posix|powershell|cmd] [--json]
  acc agent export <name>|--all --tool claude-code [--out <dir>] [--dry-run]
  acc agent enable|disable [--workspace <id>] [--tool claude-code] [--only <a,b>] [--no-sync]
  acc agent sync [repo] [--dry-run] [--force-agents]
  acc team list [--json]
  acc team use <id|file|url> [--workspace <id>] [--yes] [--dry-run]
  acc team show [--workspace <id>] [--tool <tool>] [--json]
  acc target list|enable <id>|disable <id>
  acc speckit status [repo] [--all]\n  acc speckit install [repo]\n  acc rules scan <workspace> [--json]\n  acc rules brief <workspace>\n  acc rules corrections [--workspace <id>] [--rule <id>] [--since 30d] [--limit n] [--json]\n  acc rules audit [<workspace>] [--rule <id>] [--llm] [--resolve] [--json] (resolve runs repo code)\n  acc rules audit dismiss <statement-id> [--workspace <id>]
  acc hooks install [ws...|--all] [--target t] [--scope workspace|user] [--kiro-agent name] [--no-loop-guard] [--dry-run]
  acc hooks install --target hermes [--hermes-home dir] [--dry-run]   (opt-in, user level, untested with real Hermes)
  acc hooks uninstall [ws...|--all] [--target t]
  acc hooks uninstall --target hermes [--hermes-home dir]
  acc hooks status [--json]
  acc hooks probe on|off
  acc guard status [--json]
  acc guard loop on|off [--threshold n] [--ttl minutes]
  acc guard reset
  acc hook <target> <native>
  acc sessions [--ws id] [--target t] [--since 7d] [--status s] [--no-rules] [--locked] [--subagents] [--limit n] [--json]
  acc sessions show <id> [--json]
  acc sessions ingest|prune [--all --yes]
  acc sessions alerts [--open] [--workspace <id>] [--json]
  acc sessions watch [--interval 30s]
  acc sessions actions [off|nudge|nudge-then-stop] [--workspace <id>] [--json]
  acc sessions backfill-files [--session <id>] [--since <date|30d>] [--dry-run]   fill Files touched of old sessions from events and git
  acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|claude|codex|hermes|all] [--since <date|30d>] [--dry-run] [--with-thinking] [--json] [--extract [--no-llm] [--llm-cap kiro=10,cursor=5]]
  acc workflow status [workspace] [--json]
  acc handoff show|copy|list|write|clear|status [--workspace <id>] [--branch <name>]
  acc handoff on|off|inject on|inject off [--workspace <id> | --all]
  acc handoff agent on|off|status
  acc memory list|search|show|add|edit|approve|pin|forget|merge|import|export|on|off|graph|profile|promote|unassigned|doctor|status ...   (acc memory help)
  acc telemetry on|off|status
  acc content on|off [--workspace <id>]
  acc content status [--json]
  acc content purge [--workspace <id>] [--before <date>] [--yes]
  acc release patch|minor|major
  acc --help

Global option:
  --registry <dir>   use this folder (acc.config.yaml and registry/) as the ACC root; same as ACC_ROOT or ACC_REGISTRY
`;

/** Already in acc.db, or listed in a local acc.config.yaml `workspaces`. Folders such as a scratch dir or a git worktree are not. */
export async function isRegisteredRepo(repo: string): Promise<boolean> {
  const full = path.resolve(repo);
  try {
    if (loadConfig(path.join(resolveAccRoot(process.cwd()), 'acc.config.yaml')).workspaces.some((item) => item.id === path.basename(full))) return true;
  } catch {
    // No ACC checkout found: fall back to the database.
  }
  return (await listWorkspaces().catch(() => [])).some((item) => path.resolve(item.path) === full);
}

/**
 * Global option `--registry <dir>` (or `--registry=<dir>`): an ACC root, same as `ACC_ROOT`. It is removed from the
 * arguments and stored in `ACC_REGISTRY`, which `resolveAccRoot` reads, so child processes and every command see it.
 */
export function takeRegistryFlag(argv: string[], env: NodeJS.ProcessEnv = process.env): string[] {
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--registry') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error('--registry needs a folder with acc.config.yaml and registry/');
      env[ACC_REGISTRY_ENV] = path.resolve(value);
      i += 1;
    } else if (arg.startsWith('--registry=')) {
      const value = arg.slice('--registry='.length);
      if (!value) throw new Error('--registry needs a folder with acc.config.yaml and registry/');
      env[ACC_REGISTRY_ENV] = path.resolve(value);
    } else rest.push(arg);
  }
  return rest;
}

export async function run(args: string[]): Promise<void> {
  const [command, ...rest] = takeRegistryFlag(args);
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(CLI_HELP);
    return;
  }
  const positional = rest.filter((arg) => !arg.startsWith('--'));
  const repo = positional[0] ?? process.cwd();
  const dryRun = rest.includes('--dry-run');
  const quiet = rest.includes('--quiet');
  const yes = rest.includes('--yes');
  if (command === 'config') {
    process.stdout.write(await configCommand(rest));
    return;
  }
  if (command === 'db') {
    const sub = positional[0] ?? 'path';
    if (sub === 'path') {
      process.stdout.write(`${databasePath()}\n`);
      return;
    }
    if (sub === 'migrate') {
      process.stdout.write(`migrated ${databaseMigrate()}\n`);
      return;
    }
    if (sub === 'backup') {
      const file = databaseBackup();
      process.stdout.write(`backup ${file}\n`);
      // Session content is not copied unless asked (owner decision 7).
      if (rest.includes('--with-content')) process.stdout.write(`content ${backupContent(file) ?? 'none'}\n`);
      return;
    }
    if (sub === 'reset') {
      const removed = await databaseReset(yes);
      process.stdout.write(removed ? 'database reset\n' : 'database kept\n');
      if (!removed) process.exitCode = 1;
      return;
    }
    process.stderr.write(`Unknown db command: ${sub}\n`);
    process.exitCode = 1;
    return;
  }
  if ((command === 'rule' || command === 'skill') && ['on', 'off', 'inherit', 'list'].includes(positional[0] ?? '')) {
    const parsed = parseArgs(rest, ['workspace']);
    const sub = parsed.positional[0] ?? 'list';
    const workspaceId = flagValues(parsed, 'workspace')[0] ?? null;
    const kind = command;
    if (sub === 'list') {
      process.stdout.write(`${formatArtifactList(kind, loadSwitchCatalog(process.cwd()), readAllSwitches(), workspaceId)}\n`);
      return;
    }
    const id = parsed.positional[1];
    if (!id) {
      process.stderr.write(`Usage: acc ${kind} ${sub} <id> [--workspace <id>]\n`);
      process.exitCode = 1;
      return;
    }
    try {
      const result = await applySwitchChanges([{ kind, id, workspaceId, state: sub as 'on' | 'off' | 'inherit' }], { source: 'cli', sync: false });
      const where = workspaceId ? `in ${workspaceId}` : 'globally';
      process.stdout.write(`${result.applied.length === 0 ? 'unchanged' : sub} ${kind} ${id} ${where}\n`);
      if (result.applied.length > 0) process.stdout.write(`run acc sync <repo> to apply${workspaceId ? '' : ' (for each repo)'}\n`);
    } catch (error) {
      if (!(error instanceof SwitchValidationError)) throw error;
      for (const message of error.errors) process.stderr.write(`${message}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'team') {
    const output = await teamCommand(rest);
    if (output.stdout) process.stdout.write(output.stdout);
    if (output.stderr) process.stderr.write(output.stderr);
    if (output.code !== 0) process.exitCode = output.code;
    return;
  }
  if (command === 'agent' && positional[0] !== 'new') {
    const output = await agentCommand(rest);
    if (output.stdout) process.stdout.write(output.stdout);
    if (output.stderr) process.stderr.write(output.stderr);
    if (output.code !== 0) process.exitCode = output.code;
    return;
  }
  if (command === 'rule' || command === 'skill' || command === 'agent') {
    if (positional[0] !== 'new') {
      process.stderr.write(
        `Usage: acc ${command} new <id>${command === 'agent' ? '' : ' | on|off|inherit <id> [--workspace <id>] | list [--workspace <id>]'}\n`
      );
      process.exitCode = 1;
      return;
    }
    const created =
      command === 'rule'
        ? scaffoldRule(process.cwd(), positional[1] ?? '')
        : command === 'skill'
          ? scaffoldSkill(process.cwd(), positional[1] ?? '')
          : scaffoldAgent(process.cwd(), positional[1] ?? '', flagValues(parseArgs(rest, ['role']), 'role')[0]);
    const issues = lintAfterScaffold(process.cwd());
    process.stdout.write(`created ${created}\n`);
    if (issues.length === 0) {
      process.stdout.write('ok registry\n');
      return;
    }
    for (const issue of issues) process.stdout.write(`${issue.file}: ${issue.message}\n`);
    process.exitCode = 1;
    return;
  }
  if (command === 'target') {
    const sub = positional[0] ?? 'list';
    if (sub === 'list') {
      printTargets(process.cwd());
      return;
    }
    if (sub === 'enable' || sub === 'disable') {
      setTargetEnabled(process.cwd(), positional[1] ?? '', sub === 'enable');
      process.stdout.write(`${sub}d ${positional[1]}\n`);
      return;
    }
    process.stderr.write('Usage: acc target list|enable <id>|disable <id>\n');
    process.exitCode = 1;
    return;
  }
  if (command === 'speckit') {
    const sub = positional[0] ?? 'status';
    if (sub === 'status') {
      printSpeckit(process.cwd());
      const parsed = parseArgs(rest);
      const targets =
        parsed.flags.all === true
          ? await listWorkspaces()
          : [
              {
                id: path.basename(path.resolve(/* turbopackIgnore: true */ positional[1] ?? process.cwd())),
                path: path.resolve(/* turbopackIgnore: true */ positional[1] ?? process.cwd()),
              },
            ];
      for (const target of targets) process.stdout.write(`${(await speckitRepoStatusVia(target.path, target.id)).message}\n`);
      return;
    }
    if (sub === 'install') {
      const workspace = positional[1] ?? process.cwd();
      process.stdout.write(`${speckitInstall(workspace, process.cwd())}\n`);
      return;
    }
    process.stderr.write('Usage: acc speckit status [repo] [--all] | install [repo]\n');
    process.exitCode = 1;
    return;
  }
  if (command === 'rules') {
    const parsed = parseArgs(rest, ['workspace', 'rule', 'since', 'limit']);
    if (parsed.positional[0] === 'audit') {
      process.stdout.write(`${await rulesAuditCommand(parsed)}\n`);
      return;
    }
    if (parsed.positional[0] === 'corrections') {
      process.stdout.write(`${rulesCorrectionsCommand(parsed)}\n`);
      return;
    }
    if (parsed.positional[0] === 'scan' && parsed.positional[1]) {
      const result = rulesScan(process.cwd(), parsed.positional[1]);
      process.stdout.write(parsed.flags.json === true ? `${JSON.stringify(result.facts, null, 2)}\n` : `${formatScan(result)}\n`);
      return;
    }
    if (parsed.positional[0] === 'migrate') {
      process.stdout.write(`${formatMigrate(rulesMigrate(process.cwd()))}\n`);
      return;
    }
    if (parsed.positional[0] === 'brief' && parsed.positional[1]) {
      // Same brief as the MCP tool `generate_repo_rules`, for reading it without an agent.
      process.stdout.write(
        `${JSON.stringify(buildRuleBrief(resolveAccRoot(process.cwd()), parsed.positional[1], workspacePath(process.cwd(), parsed.positional[1])), null, 2)}\n`
      );
      return;
    }
    process.stderr.write('Usage: acc rules scan <workspace> [--json] | brief <workspace> | migrate | corrections | audit\n');
    process.exitCode = 1;
    return;
  }
  if (command === 'hooks') {
    const parsed = parseArgs(rest, ['target', 'scope', 'kiro-agent', 'hermes-home']);
    const sub = parsed.positional[0] ?? 'status';
    const names = parsed.positional.slice(1);
    const allTargets = flagValues(parsed, 'target');
    // Hermes hooks are user level and opt-in: only an explicit `--target hermes` reaches them, never `--all` or a default.
    const hermesWanted = allTargets.includes('hermes');
    const targets = allTargets.filter((target) => target !== 'hermes');
    const onlyHermes = hermesWanted && targets.length === 0;
    const hermesHomeFlag = flagValues(parsed, 'hermes-home')[0];
    const all = parsed.flags.all === true;
    if (sub === 'install') {
      const scope = flagValues(parsed, 'scope')[0];
      if (scope !== undefined && scope !== 'workspace' && scope !== 'user') throw new Error('--scope must be workspace or user');
      const kiroAgent = flagValues(parsed, 'kiro-agent')[0];
      if (kiroAgent !== undefined && !validKiroAgentName(kiroAgent)) throw new Error('--kiro-agent must be a plain agent name and cannot start with kirocrew-');
      const dryRun = parsed.flags['dry-run'] === true;
      // The loop guard adds one hook that can block a tool call, so the install says so and `--no-loop-guard` leaves it out.
      if (!onlyHermes && parsed.flags['no-loop-guard'] === true && !dryRun) setLoopGuard({ enabled: false });
      if (!onlyHermes) {
        const result = installHooks({ workspaces: await selectWorkspaces(names, all, process.cwd()), targets, scope, dryRun, kiroAgent });
        if (kiroAgent && !dryRun) setKiroCliAgent(kiroAgent);
        if (!dryRun) {
          refreshContentRoots();
          ensureHandoff();
        }
        process.stdout.write(`${describePlan(result)}\n`);
      }
      if (hermesWanted) {
        const result = installHermesHooks({ dryRun, hermesHome: hermesHomeFlag });
        if (!dryRun && result.status === 'written') {
          refreshContentRoots();
          ensureHandoff();
        }
        process.stdout.write(`${describeHermesHooks(result, 'install')}\n`);
      }
      return;
    }
    if (sub === 'uninstall') {
      if (!onlyHermes) {
        const actions = uninstallHooks({ workspaces: all ? [] : await selectWorkspaces(names, false, process.cwd()), all, targets });
        for (const action of actions) process.stdout.write(`${action.result} ${action.target} ${action.dest}\n`);
        if (actions.length === 0) process.stdout.write('nothing to uninstall\n');
        // Hermes hooks are only removed when asked for by name.
        if (!hermesWanted && hermesHooksInstalled()) process.stdout.write('hermes hooks are still installed: acc hooks uninstall --target hermes\n');
      }
      if (hermesWanted)
        process.stdout.write(
          `${describeHermesHooks(uninstallHermesHooks({ hermesHome: hermesHomeFlag, dryRun: parsed.flags['dry-run'] === true }), 'uninstall')}\n`
        );
      return;
    }
    if (sub === 'status') {
      const workspaces =
        names.length > 0 || !all ? await selectWorkspaces(names, false, process.cwd()).catch(async () => listWorkspaces()) : await listWorkspaces();
      const status = await hooksStatus({ workspaces: all ? await listWorkspaces() : workspaces });
      process.stdout.write(parsed.flags.json === true ? `${JSON.stringify(status, null, 2)}\n` : `${formatStatus(status)}\n`);
      return;
    }
    if (sub === 'probe') {
      const mode = names[0];
      process.stdout.write(`${await probeCommand(mode === 'on' || mode === 'off' ? mode : 'status')}\n`);
      return;
    }
    process.stderr.write('Usage: acc hooks install|uninstall|status|probe\n');
    process.exitCode = 1;
    return;
  }
  if (command === 'guard') {
    const parsed = parseArgs(rest, ['threshold', 'ttl']);
    const sub = parsed.positional[0] ?? 'status';
    if (sub === 'status') {
      const status = loopGuardStatus();
      process.stdout.write(parsed.flags.json === true ? `${JSON.stringify(status, null, 2)}\n` : `${formatLoopGuardStatus(status)}\n`);
      return;
    }
    if (sub === 'loop' && (parsed.positional[1] === 'on' || parsed.positional[1] === 'off')) {
      const threshold = flagValues(parsed, 'threshold')[0];
      const ttl = flagValues(parsed, 'ttl')[0];
      const enabled = parsed.positional[1] === 'on';
      process.stdout.write(
        `${setLoopGuard({ enabled, threshold: threshold === undefined ? undefined : Number(threshold), ttlMinutes: ttl === undefined ? undefined : Number(ttl) })}\n`
      );
      if (enabled) process.stdout.write('Run acc hooks install to add the hook entries if they are missing.\n');
      return;
    }
    if (sub === 'reset') {
      const count = resetLoopState();
      process.stdout.write(`removed ${count} loop state file${count === 1 ? '' : 's'}\n`);
      return;
    }
    process.stderr.write('Usage: acc guard status [--json] | loop on|off [--threshold n] [--ttl minutes] | reset\n');
    process.exitCode = 1;
    return;
  }
  if (command === 'hook') {
    // Same logic as the shim, through the full CLI, for trying a payload by hand. Never fails the caller.
    const { runHook, stdoutFor } = await import('@acc/hooks-runtime');
    const target = positional[0] ?? '';
    const native = positional[1] ?? '';
    await runHook([target, native], process.env, process.stdin);
    process.stdout.write(stdoutFor(target, native));
    return;
  }
  if (command === 'telemetry') {
    const sub = positional[0];
    if (sub === 'on' || sub === 'off') {
      setTelemetry(sub === 'on');
      process.stdout.write(`telemetry ${sub}\n`);
      return;
    }
    if (sub !== undefined && sub !== 'status') throw new Error(`Unknown telemetry argument "${sub}". Use on, off or status.`);
    process.stdout.write(`telemetry ${readTelemetryConfig().enabled ? 'on' : 'off'}\n`);
    return;
  }
  if (command === 'content') {
    // PRIVACY: session content stays on this machine.
    const parsed = parseArgs(rest, ['workspace', 'before']);
    const sub = parsed.positional[0] ?? 'status';
    const workspace = flagValues(parsed, 'workspace')[0];
    if (sub === 'on' || sub === 'off') {
      const id = workspace ?? (await selectWorkspaces([], false, process.cwd()))[0]?.id;
      if (!id) throw new Error('Pass --workspace <id>');
      setWorkspaceContent(id, sub);
      process.stdout.write(
        `content ${sub} for ${id}${sub === 'off' ? ' (only metadata is recorded from now on; run acc content purge to delete what is stored)' : ''}\n`
      );
      return;
    }
    if (sub === 'status') {
      refreshContentRoots();
      const rows = contentStatus();
      process.stdout.write(parsed.flags.json === true ? `${JSON.stringify(rows, null, 2)}\n` : `${formatContentStatus(rows)}\n`);
      return;
    }
    if (sub === 'purge') {
      const before = parseBefore(flagValues(parsed, 'before')[0]);
      const scope = `${workspace ? `workspace ${workspace}` : 'every workspace'}${before ? ` before ${before.slice(0, 10)}` : ''}`;
      if (!yes) {
        process.stderr.write(
          `This deletes stored session content (prompts, replies, tool output, diffs) for ${scope}. Metadata stays. Re-run with --yes to confirm.\n`
        );
        process.exitCode = 1;
        return;
      }
      const result = purgeNow({ workspaceId: workspace, before });
      process.stdout.write(`purged content of ${result.sessions} sessions (${result.records} records) for ${scope}\n`);
      return;
    }
    process.stderr.write('Usage: acc content on|off [--workspace <id>] | status [--json] | purge [--workspace <id>] [--before <date>] --yes\n');
    process.exitCode = 1;
    return;
  }
  if (command === 'sessions') {
    const sub = positional[0];
    if (sub === 'alerts' || sub === 'watch' || sub === 'actions') {
      const args = rest.slice(rest.indexOf(sub) + 1);
      if (sub === 'alerts') process.stdout.write(sessionsAlertsCommand(args) + '\n');
      else if (sub === 'actions') process.stdout.write(sessionsActionsCommand(args) + '\n');
      else await sessionsWatchCommand(args);
      return;
    }
    if (sub === 'ingest') {
      process.stdout.write(`${formatIngest(ingestNow())}\n`);
      return;
    }
    if (sub === 'import') {
      try {
        process.stdout.write(`${await sessionsImportCommand(rest.slice(rest.indexOf('import') + 1))}\n`);
      } catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${IMPORT_USAGE}\n`);
        process.exitCode = 1;
      }
      return;
    }
    if (sub === 'backfill-files') {
      try {
        process.stdout.write(`${sessionsBackfillCommand(rest.slice(rest.indexOf('backfill-files') + 1))}\n`);
      } catch (error) {
        process.stderr.write(backfillFailureText(error));
        process.exitCode = 1;
      }
      return;
    }
    if (sub === 'archive' || sub === 'unarchive' || sub === 'delete') {
      try {
        process.stdout.write(`${await sessionsArchiveCommand(sub, rest.slice(rest.indexOf(sub) + 1))}\n`);
      } catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
      }
      return;
    }
    if (sub === 'prune') {
      const everything = rest.includes('--all');
      if (everything && !yes) {
        process.stderr.write('This deletes every recorded session, event, MCP call and all stored session content. Re-run with --yes to confirm.\n');
        process.exitCode = 1;
        return;
      }
      const pruned = pruneNow({ all: everything });
      process.stdout.write(
        `pruned ${pruned.sessions} sessions, ${pruned.events} events, ${pruned.files} files, ${pruned.mcpCalls} MCP calls, ${pruned.driftEvents} drift rows, content of ${pruned.content.sessions} sessions (${pruned.content.records} records)\n`
      );
      return;
    }
    process.stdout.write(`${await sessionsCommand(rest)}\n`);
    return;
  }
  if (command === 'handoff') {
    try {
      const out = await handoffCommand(rest);
      if (out) process.stdout.write(`${out}\n`);
      if (out === HANDOFF_USAGE) process.exitCode = 1;
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'memory') {
    try {
      const out = await memoryCommand(rest);
      if (out) process.stdout.write(`${out}\n`);
      if (out === MEMORY_USAGE) process.exitCode = 1;
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'workflow') {
    process.stdout.write(`${await workflowCommand(rest)}\n`);
    return;
  }
  if (command === 'release') {
    const level = positional[0];
    if (level !== 'patch' && level !== 'minor' && level !== 'major') {
      process.stderr.write('Usage: acc release patch|minor|major\n');
      process.exitCode = 1;
      return;
    }
    const released = releaseRegistry(process.cwd(), level);
    process.stdout.write(`rules@${released.version}${released.tagged ? ' tagged' : ''}\n`);
    return;
  }
  if (command === 'init') {
    // Only the tools found on this machine are set up. `--target a,b` names them explicitly, installed or not.
    const detections = detectInstalledTools();
    const explicitTargets = flagValues(parseArgs(rest, ['target']), 'target');
    let choice = chooseTargets(detections, explicitTargets);
    // At a terminal, a checkbox menu replaces the detection default. Esc or Ctrl+C writes nothing.
    if (
      shouldShowMenu({
        explicitTargets: explicitTargets.length > 0,
        yes,
        json: rest.includes('--json'),
        noMenu: rest.includes('--no-menu'),
        stdinTTY: Boolean(process.stdin.isTTY),
        stdoutTTY: Boolean(process.stdout.isTTY),
        ci: Boolean(process.env.CI),
      })
    ) {
      const outcome = await chooseWithMenu({ input: process.stdin, output: process.stdout }, detections);
      if (outcome.cancelled) {
        process.stdout.write('Cancelled. Nothing was written.\n');
        process.exitCode = 1;
        return;
      }
      choice = outcome.choice;
      for (const line of summarize(choice, !rest.includes('--no-user'))) process.stdout.write(`${line}\n`);
    }
    const machine = initAcc(process.cwd(), { targets: choice.chosen });
    process.stdout.write(`machine ${machine.machineId} (${machine.platform}, ${machine.hostname})\n`);
    for (const line of describeChoice(choice, detections)) process.stdout.write(`${line}\n`);
    // New installs are user-level: one MCP entry, hooks and the handoff rule in the home folder (opt out with --no-user).
    if (!rest.includes('--no-user')) {
      try {
        for (const action of syncUser({ dryRun, by: 'acc init' }))
          if (action.status !== 'unchanged') process.stdout.write(`${action.status} ${action.path}${action.note ? ` (${action.note})` : ''}\n`);
      } catch (error) {
        process.stderr.write(`user install skipped: ${error instanceof Error ? error.message : String(error)}\n`);
      }
    }
    return;
  }
  if (command === 'sync' && rest.includes('--user')) {
    const actions = syncUser({ dryRun });
    if (!quiet)
      for (const action of actions)
        process.stdout.write(`${dryRun ? 'dry-run ' : ''}${action.status} ${action.path}${action.note ? ` (${action.note})` : ''}\n`);
    return;
  }
  if (command === 'workspace') {
    try {
      const parsed = parseArgs(rest, ['only', 'use-source', 'project-only', 'keep']);
      process.stdout.write(await workspaceCommand(parsed.positional, { yes, raw: rest, flags: parsed.flags }));
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'home' || command === 'gateway') {
    try {
      process.stdout.write(command === 'gateway' ? await gatewayRun(rest) : await homeCommand(rest, { yes }));
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'secret') {
    try {
      process.stdout.write(await secretCommand(rest));
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'archify') {
    try {
      process.stdout.write(await archifyCommand(rest));
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'tools') {
    process.stdout.write(await toolsCommand(rest, { yes }));
    return;
  }
  if (command === 'budget') {
    try {
      process.stdout.write(await budgetCommand(rest, { yes }));
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'install' || command === 'uninstall' || command === 'trash') {
    try {
      const handler = command === 'install' ? installCommand : command === 'uninstall' ? uninstallCommand : trashCommand;
      process.stdout.write(await handler(rest, { yes }));
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'sync') {
    if (rest.includes('--if-registered') && !(await isRegisteredRepo(repo))) {
      if (!quiet) process.stdout.write(`skipped ${repo}: not a registered workspace\n`);
      return;
    }
    // A disabled workspace is skipped quietly by the re-sync hook; an explicit sync explains why.
    if (rest.includes('--if-registered') && disabledWorkspaceAt(repo)) {
      if (!quiet) process.stdout.write(`skipped ${repo}: the workspace is disabled\n`);
      return;
    }
    try {
      // `--tools a,b` (or `--tools=a,b`) picks the tools of a workspace; `--skip-tools` leaves the tool layer alone. A new
      // workspace on a terminal is asked, with the registry defaults.
      const parsed = parseArgs(rest, ['tools']);
      const target = parsed.positional[0] ?? process.cwd();
      let tools = parsed.flags.tools !== undefined ? flagValues(parsed, 'tools') : undefined;
      const skipTools = parsed.flags['skip-tools'] === true;
      if (
        tools === undefined &&
        !skipTools &&
        !dryRun &&
        !quiet &&
        process.stdin.isTTY &&
        !(await isRegisteredRepo(target)) &&
        manifestToolsFor(target) === undefined
      ) {
        const defs = loadTools(resolveAccRoot(target));
        if (defs.length > 0) tools = await promptTools(defs);
      }
      const result = await syncRepo(target, { dryRun, ...(skipTools ? { skipTools } : {}), ...(tools ? { tools } : {}) });
      if (!dryRun) ensureHandoff();
      if (!dryRun) reconcilePromotedDrafts(target);
      if (quiet) return;
      process.stdout.write(`${result.dryRun ? 'dry-run' : 'synced'} ${result.workspaceId} (${result.files.length} files)\n`);
      for (const file of result.files) process.stdout.write(`  ${file.status} ${file.path}\n`);
      if (result.home) process.stdout.write(`  home ${result.home.homeId}/${result.home.manifestId} (matched by ${result.home.matchedBy})\n`);
      for (const warning of result.warnings ?? []) process.stdout.write(`  warn ${warning}\n`);
      for (const line of formatToolOutcomes(result)) process.stdout.write(`${line}\n`);
      const followUp = dryRun ? null : speckitFollowUp(result, path.resolve(/*turbopackIgnore: true*/ target), process.cwd());
      if (followUp) process.stdout.write(`${followUp}\n`);
    } catch (error) {
      if (quiet) return;
      throw error;
    }
    return;
  }
  if (command === 'status') {
    const rows = await statusRepo(repo);
    if (rows.length === 0) process.stdout.write('no managed files\n');
    for (const row of rows) process.stdout.write(`${row.status} ${row.path}\n`);
    return;
  }
  if (command === 'restore') {
    const result = await restoreRepo(repo, { forceAgents: rest.includes('--force-agents') });
    process.stdout.write(`restored ${result.workspaceId} (${result.files.length} files)\n`);
    return;
  }
  if (command === 'lint') {
    for (const message of gatewayDiagnostics(process.cwd(), true)) process.stdout.write('warn gateway/policy.yaml: ' + message + '\n');
    const issues = [...lintAll(process.cwd()), ...lintStoredSwitches(process.cwd())];
    const errors = issues.filter((issue) => issue.severity !== 'warn');
    for (const issue of issues) process.stdout.write(`${issue.severity === 'warn' ? 'warn ' : ''}${issue.file}: ${issue.message}\n`);
    if (errors.length === 0) process.stdout.write('ok registry\n');
    else process.exitCode = 1;
    return;
  }
  if (command === 'server') {
    await serverCommand(rest);
    return;
  }
  if (command === 'dashboard') {
    await dashboardCommand(rest);
    return;
  }
  if (command === 'mcp') {
    const sub = parseArgs(rest, ['workspace']).positional[0] ?? 'serve';
    if (sub === 'list') {
      const servers = loadMcpServers(resolveAccRoot(process.cwd()));
      for (const server of servers) process.stdout.write(`${server.id} ${server.command ?? server.url ?? ''}\n`);
      return;
    }
    if (sub === 'serve') {
      const { configureMcpServer, serveStdio } = await import('@acc/mcp');
      configureMcpServer({ accBin: accBinPath() });
      // Agents start this process in the workspace, which is rarely the ACC checkout: fall back to the path saved by `acc init`.
      const workspace = flagValues(parseArgs(rest, ['workspace']), 'workspace')[0];
      await serveStdio(resolveAccRoot(process.cwd()), workspace ? { workspaceId: workspace } : {});
      return;
    }
    process.stderr.write(`Unknown mcp command: ${sub}\n`);
    process.exitCode = 1;
    return;
  }
  if (command === 'run') {
    process.exitCode = await runCommand(rest);
    return;
  }
  if (command === 'experimental') {
    process.exitCode = experimentalCommand(rest);
    return;
  }
  if (command === 'doctor') {
    const extra = await doctorChecks({ fix: rest.includes('--fix') }).catch((error: unknown) => [
      `warn extra checks failed: ${error instanceof Error ? error.message : String(error)}`,
    ]);
    const secrets = await secretDiagnostics(process.cwd()).catch((error: unknown) => [
      `warn secrets: check failed: ${error instanceof Error ? error.message : String(error)}`,
    ]);
    process.stdout.write(`${[...doctorReport(process.cwd()), ...extra, ...gatewayDiagnostics(process.cwd(), false), ...secrets].join('\n')}\n`);
    return;
  }
  process.stderr.write(`Unknown command: ${command}\n\n${CLI_HELP}`);
  process.exitCode = 1;
}
export {
  applyBudgetChange,
  budgetReport,
  changeProblem,
  fingerprintOf,
  measureBudget,
  previewBudgetChange,
  type AgentReport,
  type BudgetAction,
  type BudgetApplied,
  type BudgetChange,
  type BudgetItemReport,
  type BudgetOptions,
  type BudgetPreview,
  type BudgetReport,
} from './budget/service.js';
export { UNKNOWN_SERVER_TOKENS, planAgentBudgets } from './budget/plan.js';
export { BUDGET_USAGE, budgetCommand, formatBudget } from './budget/command.js';
export { INSTALL_USAGE, formatPreview, installCommand, trashCommand, uninstallCommand } from './install/command.js';
export {
  applyUpdate,
  buildPreview,
  checkUpdates,
  installPrepared,
  installWorkspaces,
  listInstalled,
  planUpdate,
  prepareInstall,
  trashList,
  trashPurge,
  trashRestore,
  uninstall,
  type InstallContext,
  type InstallPreview,
  type InstallRequest,
  type InstallResult,
  type InstalledRow2,
  type PrepareInput,
  type Prepared,
  type PreviewItem,
  type UpdatePlan,
} from './install/service.js';
export { LIBRARY_TRASH_DAYS, type LedgerEntry, type SourceInfo, type TrashItem } from './install/ledger.js';
export { basesFromEnv } from './install/fetch.js';
