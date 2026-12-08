import net from 'node:net';

/** The dashboard (3456), the other dev runs (3457, 3458, 3459): a run never gets these. */
export const EXCLUDED_PORTS: ReadonlySet<number> = new Set([3456, 3457, 3458, 3459]);
export const FIRST_PORT = 3460;
const LAST_PORT = 65_000;

function bindable(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', (error: NodeJS.ErrnoException) => {
      // A machine without IPv6 cannot bind `::1`, which says nothing about the port.
      resolve(error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT');
    });
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/** A port is free when nothing listens on it over IPv4 or IPv6 loopback. */
export async function portIsFree(port: number): Promise<boolean> {
  return (await bindable(port, '127.0.0.1')) && (await bindable(port, '::1'));
}

export interface PickPortOptions {
  from?: number;
  isFree?: (port: number) => Promise<boolean>;
  /** Ports other runs of this process were given and may not listen yet. */
  reserved?: ReadonlySet<number>;
  attempts?: number;
}

/** The first free port from 3460 upward. 3456-3459 are never returned, whatever `from` is. */
export async function pickPort(options: PickPortOptions = {}): Promise<number> {
  const isFree = options.isFree ?? portIsFree;
  const attempts = options.attempts ?? 200;
  let port = Math.max(options.from ?? FIRST_PORT, FIRST_PORT);
  for (let tried = 0; tried < attempts && port <= LAST_PORT; port += 1) {
    if (EXCLUDED_PORTS.has(port) || options.reserved?.has(port)) continue;
    tried += 1;
    if (await isFree(port)) return port;
  }
  throw new Error(`No free port found from ${options.from ?? FIRST_PORT} upward`);
}
