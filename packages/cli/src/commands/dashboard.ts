import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACC_ROOT_ENV, resolveAccRoot } from '@acc/core';

/** Same port as `next dev` in apps/web. */
export const DEFAULT_DASHBOARD_PORT = 3456;

/** The dashboard only ever listens here; its sync and restore actions only accept requests to this host. */
export const DASHBOARD_HOST = '127.0.0.1';

/** Folder of the packaged dashboard (a Next standalone server), next to `dist/` in the npm package. */
export const DASHBOARD_DIR = 'dashboard';

export const DASHBOARD_HELP = `acc dashboard — open the web dashboard

Usage:
  acc dashboard [--port 3456] [--no-open]

Options:
  --port <n>   port to listen on (default ${DEFAULT_DASHBOARD_PORT}); the dashboard binds ${DASHBOARD_HOST} only
  --no-open    do not open the browser
  --registry <dir>   use this folder (acc.config.yaml and registry/) as the ACC root

The server runs from the npm package (dashboard/). From a clone, run: pnpm --filter @acc/web dev
`;

/**
 * Path of the packaged standalone `server.js`: `<package>/dashboard/apps/web/server.js`. It is located from the module
 * URL (`dist/` once bundled, `src/` in a clone), never from the current directory. Null when the package has no dashboard.
 */
export function dashboardServerPath(from: string = import.meta.url): string | null {
  let moduleDir: string;
  try {
    moduleDir = path.dirname(from.startsWith('file:') ? fileURLToPath(from) : from);
  } catch {
    return null;
  }
  for (const base of [moduleDir, path.dirname(moduleDir), path.dirname(path.dirname(moduleDir))]) {
    const candidate = path.join(base, DASHBOARD_DIR, 'apps', 'web', 'server.js');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** True when something already accepts connections on the port, on IPv4 or IPv6 loopback (`next dev` listens on `*`). */
export async function portInUse(port: number): Promise<boolean> {
  const probe = (host: string) =>
    new Promise<boolean>((resolve) => {
      const socket = net.connect({ port, host });
      const done = (used: boolean) => {
        socket.destroy();
        resolve(used);
      };
      socket.setTimeout(1000, () => done(false));
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
    });
  return (await Promise.all([probe(DASHBOARD_HOST), probe('::1')])).some(Boolean);
}

export function parseDashboardArgs(args: string[]): { port: number; open: boolean; help: boolean } {
  let port = DEFAULT_DASHBOARD_PORT;
  let open = true;
  let help = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--no-open') open = false;
    else if (arg === '--port' || arg.startsWith('--port=')) {
      const raw = arg === '--port' ? args[++i] : arg.slice('--port='.length);
      const value = Number(raw);
      if (!raw || !Number.isInteger(value) || value < 1 || value > 65535) throw new Error(`--port needs a number from 1 to 65535, got ${raw ?? 'nothing'}`);
      port = value;
    } else throw new Error(`Unknown option for acc dashboard: ${arg}\n\n${DASHBOARD_HELP}`);
  }
  return { port, open, help };
}

function openBrowser(url: string): void {
  const [command, args]: [string, string[]] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    const child = spawn(/* turbopackIgnore: true */ command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => process.stdout.write(`Open ${url} in your browser.\n`));
    child.unref();
  } catch {
    process.stdout.write(`Open ${url} in your browser.\n`);
  }
}

async function waitUntilListening(port: number, child: ChildProcess): Promise<boolean> {
  for (let i = 0; i < 150; i += 1) {
    if (child.exitCode !== null) return false;
    if (await portInUse(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

export interface DashboardOptions {
  /** Module URL the packaged server is located from. Tests pass a fake tree. */
  from?: string;
  env?: NodeJS.ProcessEnv;
}

/** `acc dashboard`. Resolves when the server stops; sets the exit code on failure. */
export async function dashboardCommand(args: string[], options: DashboardOptions = {}): Promise<void> {
  const env = options.env ?? process.env;
  const { port, open, help } = parseDashboardArgs(args);
  if (help) {
    process.stdout.write(DASHBOARD_HELP);
    return;
  }
  const server = dashboardServerPath(options.from);
  if (!server) {
    process.stderr.write(
      `The dashboard is not part of this install (no ${DASHBOARD_DIR}/ folder next to dist/).\n` +
        'From a clone of the repository run:\n  pnpm install\n  pnpm --filter @acc/web dev      (http://127.0.0.1:3456)\nor, for a production server:\n  pnpm --filter @acc/web build && pnpm --filter @acc/web start\n'
    );
    process.exitCode = 1;
    return;
  }
  // The server is started in its own folder, so it cannot find the registry from the current directory.
  const root = resolveAccRoot(process.cwd(), { env });
  if (await portInUse(port)) {
    process.stderr.write(`Port ${port} is already in use. Stop what listens there, or pick another port: acc dashboard --port <n>\n`);
    process.exitCode = 1;
    return;
  }
  const child = spawn(process.execPath, [server], {
    stdio: 'inherit',
    env: { ...env, PORT: String(port), HOSTNAME: DASHBOARD_HOST, [ACC_ROOT_ENV]: root, NODE_ENV: 'production' },
  });
  const stop = () => {
    if (child.exitCode === null) child.kill('SIGTERM');
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const exited = new Promise<number>((resolve) => {
    child.once('error', (error) => {
      process.stderr.write(`Could not start the dashboard: ${error.message}\n`);
      resolve(1);
    });
    child.once('exit', (code, signal) => resolve(code ?? (signal ? 0 : 1)));
  });
  const url = `http://${DASHBOARD_HOST}:${port}`;
  if (await waitUntilListening(port, child)) {
    process.stdout.write(`ACC dashboard: ${url} (Ctrl+C to stop)\n`);
    if (open) openBrowser(url);
  }
  process.exitCode = await exited;
}
