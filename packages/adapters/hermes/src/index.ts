import type { McpServer, OutputFile } from '@acc/core';

export const adapterId = 'hermes' as const;

/**
 * Hermes Agent reads project instructions from `.hermes.md`, `AGENTS.override.md`, `AGENTS.md`, `CLAUDE.md` or
 * `.cursorrules` (the first it finds, in that order, walking up to the git root) and nothing ACC could add next to them
 * without hiding the user's own file. So this target writes no rule files: turn the `agents-md` target on and Hermes reads
 * the `AGENTS.md` it writes. Skills are not delivered either: Hermes reads `~/.hermes/skills/` and the folders listed in
 * `skills.external_dirs`, a setting ACC does not edit.
 * Source: https://hermes-agent.nousresearch.com/docs/user-guide/features/context-files
 */
export function renderHermes(): OutputFile[] {
  return [];
}

/** One YAML scalar. JSON strings are valid double-quoted YAML scalars. */
const scalar = (value: string): string => JSON.stringify(value);

/**
 * The ACC MCP server as entries of `mcp_servers:` in the Hermes `config.yaml` (stdio `command` + `args` + `env`, or `url`).
 * Hermes has no per-repo MCP file, so this is a user-level file only: `acc init` and `acc sync --user` write it, into a marked
 * region that keeps the rest of the file as it is. `path` is relative to the Hermes home, which the caller resolves
 * (`HERMES_HOME`, else `~/.hermes`).
 * Source: https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp
 */
export function renderHermesMcp(servers: McpServer[]): OutputFile[] {
  const body = servers
    .map((server) => {
      const lines = [`${server.id}:`];
      if (server.url) lines.push(`  url: ${scalar(server.url)}`);
      else {
        lines.push(`  command: ${scalar(server.command ?? '')}`);
        lines.push(`  args: [${(server.args ?? []).map(scalar).join(', ')}]`);
      }
      const env = Object.entries(server.env ?? {});
      if (env.length > 0) {
        lines.push('  env:');
        for (const [key, value] of env) lines.push(`    ${scalar(key)}: ${scalar(value)}`);
      }
      return lines.join('\n');
    })
    .join('\n');
  return [{ path: 'config.yaml', scope: 'user', targetId: adapterId, format: 'yaml-region', mergeKey: 'mcp_servers', content: body }];
}
