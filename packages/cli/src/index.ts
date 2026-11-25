import { lintRegistry, loadMcpServers } from '@acc/core';
import {
  databaseBackup,
  databaseMigrate,
  databasePath,
  databaseReset,
  lintAfterScaffold,
  printSpeckit,
  printTargets,
  releaseRegistry,
  scaffoldAgent,
  scaffoldRule,
  scaffoldSkill,
  setTargetEnabled,
  speckitInstall,
} from './commands.js';
import { doctor, findAccRoot, initAcc, restoreRepo, statusRepo, syncRepo } from './engine.js';

export { assertLocalHost, assertManagedRoot, assertWorkspaceId } from './guard.js';
export { findAccRoot, initAcc, restoreRepo, syncRepo } from './engine.js';
export { listTargets, setTargetEnabled, type TargetState } from './targets.js';
export { speckitInstall, speckitStatus } from './speckit.js';

export const CLI_HELP = `acc — Agent Control Center

Usage:
  acc init
  acc sync [repo] [--dry-run] [--quiet]
  acc status [repo]
  acc restore [repo]
  acc doctor
  acc lint
  acc mcp serve
  acc mcp list
  acc db path|migrate|backup|reset [--yes]
  acc rule new <id>
  acc skill new <id>
  acc agent new <id>
  acc target list|enable <id>|disable <id>
  acc speckit status|install [repo]
  acc release patch|minor|major
  acc --help
`;

export async function run(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(CLI_HELP);
    return;
  }
  const positional = rest.filter((arg) => !arg.startsWith('--'));
  const repo = positional[0] ?? process.cwd();
  const dryRun = rest.includes('--dry-run');
  const quiet = rest.includes('--quiet');
  const yes = rest.includes('--yes');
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
      process.stdout.write(`backup ${databaseBackup()}\n`);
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
  if (command === 'rule' || command === 'skill' || command === 'agent') {
    if (positional[0] !== 'new') {
      process.stderr.write(`Usage: acc ${command} new <id>\n`);
      process.exitCode = 1;
      return;
    }
    const created =
      command === 'rule'
        ? scaffoldRule(process.cwd(), positional[1] ?? '')
        : command === 'skill'
          ? scaffoldSkill(process.cwd(), positional[1] ?? '')
          : scaffoldAgent(process.cwd(), positional[1] ?? '');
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
      return;
    }
    if (sub === 'install') {
      const workspace = positional[1] ?? process.cwd();
      process.stdout.write(`${speckitInstall(workspace, process.cwd())}\n`);
      return;
    }
    process.stderr.write('Usage: acc speckit status|install [repo]\n');
    process.exitCode = 1;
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
    const machine = initAcc(process.cwd());
    process.stdout.write(`machine ${machine.machineId} (${machine.platform}, ${machine.hostname})\n`);
    return;
  }
  if (command === 'sync') {
    try {
      const result = await syncRepo(repo, { dryRun });
      if (quiet) return;
      process.stdout.write(`${result.dryRun ? 'dry-run' : 'synced'} ${result.workspaceId} (${result.files.length} files)\n`);
      for (const file of result.files) process.stdout.write(`  ${file.status} ${file.path}\n`);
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
    const result = await restoreRepo(repo);
    process.stdout.write(`restored ${result.workspaceId} (${result.files.length} files)\n`);
    return;
  }
  if (command === 'lint') {
    const issues = lintRegistry(findAccRoot(process.cwd()));
    if (issues.length === 0) {
      process.stdout.write('ok registry\n');
      return;
    }
    for (const issue of issues) process.stdout.write(`${issue.file}: ${issue.message}\n`);
    process.exitCode = 1;
    return;
  }
  if (command === 'mcp') {
    const sub = rest.find((arg) => !arg.startsWith('--')) ?? 'serve';
    if (sub === 'list') {
      const servers = loadMcpServers(findAccRoot(process.cwd()));
      for (const server of servers) process.stdout.write(`${server.id} ${server.command ?? server.url ?? ''}\n`);
      return;
    }
    if (sub === 'serve') {
      const { serveStdio } = await import('@acc/mcp');
      await serveStdio(process.cwd());
      return;
    }
    process.stderr.write(`Unknown mcp command: ${sub}\n`);
    process.exitCode = 1;
    return;
  }
  if (command === 'doctor') {
    process.stdout.write(`${doctor(process.cwd()).join('\n')}\n`);
    return;
  }
  process.stderr.write(`Unknown command: ${command}\n\n${CLI_HELP}`);
  process.exitCode = 1;
}
