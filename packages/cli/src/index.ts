import { lintRegistry, loadMcpServers } from '@acc/core';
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
  acc --help
`;

export async function run(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(CLI_HELP);
    return;
  }
  const repo = rest.find((arg) => !arg.startsWith('--')) ?? process.cwd();
  const dryRun = rest.includes('--dry-run');
  const quiet = rest.includes('--quiet');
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
