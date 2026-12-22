import { spawn } from 'node:child_process';

/**
 * Opens a link in the default browser. The link is also printed by the caller, so a machine without a browser still
 * gets it. On Windows `rundll32` takes the link as one argument; `cmd /c start` would cut it at the first `&`.
 */
export function openUrl(url: string): void {
  const [command, args]: [string, string[]] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  try {
    const child = spawn(/* turbopackIgnore: true */ command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // No browser here: the printed link is the way.
  }
}
