import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { DASHBOARD_HELP, DEFAULT_DASHBOARD_PORT, dashboardCommand, dashboardServerPath, parseDashboardArgs, portInUse } from './dashboard.js';

const made: string[] = [];
const servers: net.Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  process.exitCode = undefined;
});

function fakePackage(withDashboard: boolean): { from: string; server: string } {
  const pkg = mkdtempSync(path.join(tmpdir(), 'acc-dashboard-'));
  made.push(pkg);
  mkdirSync(path.join(pkg, 'dist'));
  writeFileSync(path.join(pkg, 'dist', 'index.js'), '');
  const server = path.join(pkg, 'dashboard', 'apps', 'web', 'server.js');
  if (withDashboard) {
    mkdirSync(path.dirname(server), { recursive: true });
    writeFileSync(server, '');
  }
  return { from: pathToFileURL(path.join(pkg, 'dist', 'index.js')).href, server };
}

describe('acc dashboard', () => {
  it('uses the port of next dev by default and accepts --port', () => {
    expect(parseDashboardArgs([])).toEqual({ port: DEFAULT_DASHBOARD_PORT, open: true, help: false });
    expect(parseDashboardArgs(['--port', '3999', '--no-open'])).toEqual({ port: 3999, open: false, help: false });
    expect(parseDashboardArgs(['--port=4001']).port).toBe(4001);
    expect(parseDashboardArgs(['--help']).help).toBe(true);
  });

  it('rejects a bad port and unknown options', () => {
    expect(() => parseDashboardArgs(['--port', 'abc'])).toThrow(/--port/);
    expect(() => parseDashboardArgs(['--port'])).toThrow(/--port/);
    expect(() => parseDashboardArgs(['--port', '70000'])).toThrow(/--port/);
    expect(() => parseDashboardArgs(['--bind', '0.0.0.0'])).toThrow(/Unknown option/);
  });

  it('finds the packaged server from the module URL, not the current directory', () => {
    const withIt = fakePackage(true);
    expect(dashboardServerPath(withIt.from)).toBe(withIt.server);
    expect(dashboardServerPath(fakePackage(false).from)).toBeNull();
  });

  it('detects a port that is already taken', async () => {
    const server = net.createServer();
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    expect(await portInUse(port)).toBe(true);
    await new Promise((resolve) => server.close(resolve));
    expect(await portInUse(port)).toBe(false);
  });

  it('prints the help text', async () => {
    const chunks: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string) => (chunks.push(String(chunk)), true)) as typeof process.stdout.write;
    try {
      await dashboardCommand(['--help']);
    } finally {
      process.stdout.write = write;
    }
    expect(chunks.join('')).toBe(DASHBOARD_HELP);
  });

  it('explains how to run from a clone when the package has no dashboard', async () => {
    const chunks: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string) => (chunks.push(String(chunk)), true)) as typeof process.stderr.write;
    try {
      await dashboardCommand([], { from: fakePackage(false).from });
    } finally {
      process.stderr.write = write;
    }
    expect(chunks.join('')).toContain('pnpm --filter @acc/web dev');
    expect(process.exitCode).toBe(1);
  });
});
