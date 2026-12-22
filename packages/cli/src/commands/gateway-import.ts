import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { editConfigJson, parseConfigJson, joinInside, parseMcpInput, secretStore, writeFileSafeOrThrow } from '@acc/core';
import { moveServerSecrets } from '../install/secrets.js';
import { readInstalledServers, writeInstalledServers } from '../install/ledger.js';
import { parseArgs, flagValues } from '../args.js';
import { accHome, trackedPaths } from './engine.js';

export async function importGateway(args: string[], userHome = homedir()) {
  const parsed = parseArgs(args, ['from']);
  const from = flagValues(parsed, 'from')[0] ?? 'all';
  const files = [
    ['cursor', '.cursor/mcp.json'],
    ['kiro', '.kiro/settings/mcp.json'],
    ['claude', '.mcp.json'],
    ['codex', '.codex/config.toml'],
  ] as const;
  if (
    parsed.positional.length > 1 ||
    (from !== 'all' && !files.some(([agent]) => agent === from)) ||
    Object.keys(parsed.flags).some((k) => !['from', 'dry-run', 'remove-originals'].includes(k))
  )
    throw new Error('Invalid gateway import options');
  const home = accHome();
  const installed = readInstalledServers(home);
  const messages: string[] = [];
  const dry = !!parsed.flags['dry-run'];
  for (const root of new Set([path.resolve(parsed.positional[0] ?? '.'), userHome]))
    for (const [agent, relative] of files) {
      if (from !== 'all' && agent !== from) continue;
      const name = agent === 'claude' && root === userHome ? '.claude.json' : relative;
      const file = joinInside(root, name);
      if (!existsSync(file)) continue;
      const original = readFileSync(file, 'utf8');
      const remove = !!parsed.flags['remove-originals'];
      if (remove && trackedPaths(root, [name]).has(name)) {
        messages.push(file + ' tracked-skipped');
        continue;
      }
      const toml = agent === 'codex';
      const doc = toml ? { mcpServers: {} } : (parseConfigJson(original) as { mcpServers?: Record<string, unknown> });
      const entries: Record<string, unknown> = doc.mcpServers ?? {};
      const sections = new Map<string, string[]>();
      if (toml)
        for (const section of original.split(/(?=^\[)/m)) {
          const match = /^\[mcp_servers\.([a-z0-9-]+)\]\s*$/m.exec(section);
          if (!match?.[1]) continue;
          const id = match[1];
          const children = original.split(/(?=^\[)/m).filter((block) => block.startsWith('[mcp_servers.' + id + '.'));
          if (children.some((block) => !block.startsWith('[mcp_servers.' + id + '.env]') && !block.startsWith('[mcp_servers.' + id + '.http_headers]'))) {
            messages.push(id + ' unsupported-skipped');
            continue;
          }
          const entry: Record<string, unknown> = {};
          try {
            for (const line of section.split(/\r?\n/).slice(1)) {
              if (!line.trim()) continue;
              const pair = /^(command|args|url)\s*=\s*(.+)$/.exec(line.trim());
              if (!pair?.[1] || !pair[2]) throw new Error();
              entry[pair[1]] = JSON.parse(pair[2]);
            }
            for (const child of children) {
              const map: Record<string, string> = {};
              for (const line of child.split(/\r?\n/).slice(1)) {
                if (!line.trim()) continue;
                const pair = /^([\w-]+)\s*=\s*(.+)$/.exec(line.trim());
                if (!pair?.[1] || !pair[2]) throw new Error();
                const value: unknown = JSON.parse(pair[2]);
                if (typeof value !== 'string') throw new Error();
                map[pair[1]] = value;
              }
              entry[child.startsWith('[mcp_servers.' + id + '.env]') ? 'env' : 'headers'] = map;
            }
          } catch {
            messages.push(id + ' unsupported-skipped');
            continue;
          }
          entries[id] = entry;
          sections.set(id, [section, ...children]);
        }
      let next = original;
      let changed = false;
      for (const [id, entry] of Object.entries(entries)) {
        if (['acc', 'agent-control-center'].includes(id) || Object.hasOwn(installed, id)) continue;
        const result = parseMcpInput({ type: 'mcp-json', json: JSON.stringify({ mcpServers: { [id]: entry } }) });
        if (!result.ok || !result.servers[0]) {
          messages.push(id + ' invalid-skipped');
          continue;
        }
        const server = result.servers[0];
        const safe = dry ? server : (await moveServerSecrets(server, secretStore({ home }))).server;
        const { id: key, ...config } = safe;
        installed[key] = { ...config, gateway: true };
        messages.push(key + (dry ? ' planned' : ' imported') + (remove ? ' (remove original)' : ''));
        if (!toml) next = editConfigJson(next, ['mcpServers', id], undefined);
        if (toml) for (const section of sections.get(id) ?? []) next = next.replace(section, '');
        changed = true;
      }
      if (changed && !dry) {
        writeInstalledServers(home, installed);
        if (remove) writeFileSafeOrThrow(file, next, { expected: original, format: toml ? 'text' : 'jsonc' });
      }
    }
  return messages.join('\n') + '\n';
}
