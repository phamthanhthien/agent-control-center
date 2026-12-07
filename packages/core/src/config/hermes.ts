import { homedir } from 'node:os';
import path from 'node:path';

/**
 * The Hermes Agent home: `$HERMES_HOME`, else `%LOCALAPPDATA%\hermes` on Windows, else `~/.hermes`. It holds `config.yaml`
 * (MCP servers, hooks), `state.db` (sessions) and `skills/`; a named profile has its own under `profiles/<name>/`.
 * Source: hermes-agent.nousresearch.com/docs/developer-guide/session-storage ("Hermes home and profile isolation").
 *
 * With an explicit `home` (tests, an injected home folder) neither the environment nor the platform is read: the answer is
 * always `<home>/.hermes`, so a test never sees the real machine.
 */
export function hermesHome(options: { home?: string; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {}): string {
  if (options.home !== undefined) return path.join(options.home, '.hermes');
  const env = options.env ?? process.env;
  if (env.HERMES_HOME) return env.HERMES_HOME;
  const home = homedir();
  if ((options.platform ?? process.platform) === 'win32') return path.join(env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'hermes');
  return path.join(home, '.hermes');
}
