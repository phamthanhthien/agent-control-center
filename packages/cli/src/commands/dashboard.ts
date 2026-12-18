import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startWebHost } from '@acc/server/web';
import { serverStatus } from '@acc/server/control';
import { accHome } from './engine.js';
import { DEFAULT_IDLE_EXIT_MINUTES, startBackground } from './server-command.js';

/** Default port of the dashboard (the earlier Next.js dashboard used it too). */
export const DEFAULT_DASHBOARD_PORT = 3456;

/** The dashboard only ever listens here; its sync and restore actions only accept requests to this host. */
export const DASHBOARD_HOST = '127.0.0.1';

/** Folder of the packaged dashboard (a Next standalone server), next to `dist/` in the npm package. */
export const DASHBOARD_DIR = 'dashboard';

export const DASHBOARD_HELP = `acc dashboard - open the web dashboard

Usage:
  acc dashboard [--port 3456] [--no-open]

Options:
  --port <n>   port to listen on (default ${DEFAULT_DASHBOARD_PORT}); the dashboard binds ${DASHBOARD_HOST} only
  --no-open    do not open the browser
  --registry <dir>   use this folder (acc.config.yaml and registry/) as the ACC root

It serves the built SPA (dashboard/ in the npm package, apps/dashboard/dist in a clone) and starts the local ACC server\nif it is not running. From a clone, build it first: pnpm --filter @acc/dashboard build
`;

/**
 * Folder of the built SPA (the one holding `index.html`): `<package>/dashboard/` in the npm package, and
 * `apps/dashboard/dist/` in a clone. It is located from the module URL (`dist/` once bundled, `src/commands/` in a
 * clone), never from the current directory. Null when there is no build.
 */
export function dashboardDistPath(from: string = import.meta.url): string | null {
  let moduleDir: string;
  try {
    moduleDir = path.dirname(from.startsWith('file:') ? fileURLToPath(from) : from);
  } catch {
    return null;
  }
  // Up to four levels: dist/ and src/commands/ both reach their package root (and a clone's repository root) within that.
  const candidates: string[] = [];
  for (let base = moduleDir, depth = 0; depth < 5; base = path.dirname(base), depth += 1) {
    candidates.push(path.join(base, DASHBOARD_DIR), path.join(base, 'apps', 'dashboard', 'dist'));
  }
  return candidates.find((candidate) => existsSync(path.join(candidate, 'index.html'))) ?? null;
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

export interface DashboardOptions {
  /** Module URL the built SPA is located from. Tests pass a fake tree. */
  from?: string;
  /** ACC home (default: the user's). */
  home?: string;
  /** Do not start the local server (tests). */
  skipServer?: boolean;
}

/** `acc dashboard`. Resolves when the host stops (Ctrl+C); sets the exit code on failure. */
export async function dashboardCommand(args: string[], options: DashboardOptions = {}): Promise<void> {
  const { port, open, help } = parseDashboardArgs(args);
  if (help) {
    process.stdout.write(DASHBOARD_HELP);
    return;
  }
  const dist = dashboardDistPath(options.from);
  if (!dist) {
    process.stderr.write(
      `The dashboard is not part of this install (no ${DASHBOARD_DIR}/ folder next to dist/).\n` +
        'From a clone of the repository run:\n  pnpm install\n  pnpm --filter @acc/dashboard build\n  acc dashboard\nor, for development with hot reload:\n  pnpm --filter @acc/dashboard dev      (http://127.0.0.1:3456)\n'
    );
    process.exitCode = 1;
    return;
  }
  if (await portInUse(port)) {
    process.stderr.write(`Port ${port} is already in use. Stop what listens there, or pick another port: acc dashboard --port <n>\n`);
    process.exitCode = 1;
    return;
  }
  const home = options.home ?? accHome();
  // The pages read from the local server; start it when it is not running (it exits by itself when idle).
  if (!options.skipServer && !(await serverStatus(home)).running) await startBackground(DEFAULT_IDLE_EXIT_MINUTES);
  const server = await startWebHost({ dist, home, port, hostname: DASHBOARD_HOST });
  const url = `http://${DASHBOARD_HOST}:${port}`;
  process.stdout.write(`ACC dashboard: ${url} (Ctrl+C to stop)\n`);
  if (open) openBrowser(url);
  await new Promise<void>((resolve) => {
    const stop = () => {
      server.closeAllConnections();
      server.close(() => resolve());
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    server.once('close', () => resolve());
  });
}
