import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { joinInside, readToolState, toolMcpArgs, toolMcpCommand, type McpServer, type OutputFile, type ToolDef } from '@acc/core';
import { toolSkillsDir } from './tools.js';

/** What the enabled tools add to one repo's sync: MCP entries, skill links and per-repo data links. Pure apart from reading the install state. */
export interface ToolPlan {
  /** Entries for the agents' MCP files (tools that are not served through the gateway). */
  servers: McpServer[];
  /** Links into `.acc/`: one per vendored skill, one per data folder that has a `link`. */
  files: OutputFile[];
  skillNames: string[];
  /** Folders to create under the repo before linking, e.g. `.acc/codegraph`. */
  dataDirs: string[];
}

export function planTools(defs: ToolDef[], options: { home: string; delivery: 'local' | 'commit' }): ToolPlan {
  const plan: ToolPlan = { servers: [], files: [], skillNames: [], dataDirs: [] };
  const linking = options.delivery === 'local';
  const state = readToolState(options.home);
  for (const def of defs) {
    if (def.mcp && !def.mcp.gateway) {
      if (def.mcp.url) plan.servers.push({ id: def.id, url: def.mcp.url });
      else {
        // The registry names the command (`codegraph`); an install ACC made gets its absolute path (committed files keep the bare name).
        plan.servers.push({
          id: def.id,
          command: linking ? toolMcpCommand(def, options.home) : def.mcp.command,
          args: toolMcpArgs(def),
          // The privacy switches travel with the entry, so the agent starts the server with telemetry off.
          ...(Object.keys(def.privacy.env).length > 0 ? { env: def.privacy.env } : {}),
        });
      }
    }
    if (!linking) continue;
    for (const skill of def.skills.filter((item) => item.enabled)) {
      const dir = state.tools[def.id]?.skillsDir ?? toolSkillsDir(def, options.home);
      const target = path.join(dir, skill.name);
      plan.skillNames.push(skill.name);
      plan.files.push({
        path: `.acc/skills/${skill.name}`,
        scope: 'workspace',
        targetId: 'acc',
        content: '',
        linkTo: target,
        linkKind: 'dir',
        linkAbsolute: true,
      });
    }
    for (const data of def.data) {
      plan.dataDirs.push(data.path);
      if (data.link) plan.files.push({ path: data.link, scope: 'workspace', targetId: 'acc', content: '', linkTo: data.path, linkKind: 'dir' });
    }
  }
  return plan;
}

/** Repo MCP files a tool entry can be in. */
export const MCP_JSON_FILES = ['.cursor/mcp.json', '.kiro/settings/mcp.json', '.mcp.json'];

/**
 * `text` without the MCP entries of `defs`, or null when none is there. An entry is removed only when it is the one ACC
 * writes for the tool (same arguments or URL): a server of the owner's with the same name stays.
 */
export function pruneToolServers(text: string, defs: ToolDef[]): string | null {
  let parsed: { mcpServers?: Record<string, { args?: unknown; url?: unknown }> };
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    return null;
  }
  const servers = parsed.mcpServers;
  if (!servers || typeof servers !== 'object') return null;
  let changed = false;
  for (const def of defs) {
    const entry = servers[def.id];
    if (!entry || !def.mcp) continue;
    const ours = def.mcp.url ? entry.url === def.mcp.url : JSON.stringify(entry.args ?? []) === JSON.stringify(toolMcpArgs(def));
    if (!ours) continue;
    delete servers[def.id];
    changed = true;
  }
  return changed ? `${JSON.stringify(parsed, null, 2)}\n` : null;
}

function isRealDir(file: string): boolean {
  try {
    const stat = lstatSync(file);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * A tool that kept its data in the repo before (a `.codegraph/` of its own) keeps it: the folder moves into `.acc/` and the
 * link takes its place. Only when the `.acc/` side is empty, so nothing is overwritten.
 */
export function adoptToolData(repo: string, defs: ToolDef[]): string[] {
  const adopted: string[] = [];
  for (const def of defs) {
    for (const data of def.data) {
      if (!data.link) continue;
      const from = joinInside(repo, data.link, { linkLeaf: true });
      const to = joinInside(repo, data.path, { linkLeaf: true });
      if (!isRealDir(from)) continue;
      const empty = (() => {
        try {
          return readdirSync(to).length === 0;
        } catch {
          return true;
        }
      })();
      if (!empty) continue;
      mkdirSync(path.dirname(to), { recursive: true });
      rmSync(to, { recursive: true, force: true });
      renameSync(from, to);
      adopted.push(data.link);
    }
  }
  return adopted;
}

/** Create the data folders of the enabled tools. */
export function ensureToolData(repo: string, plan: ToolPlan): void {
  for (const dir of plan.dataDirs) mkdirSync(joinInside(repo, dir, { linkLeaf: true }), { recursive: true });
}

/** Delete the `cleanup` paths of a tool (data such as `.acc/codegraph`). Never leaves the repo. */
export function purgeToolData(repo: string, def: ToolDef): string[] {
  const removed: string[] = [];
  for (const item of def.cleanup) {
    let target: string;
    try {
      target = joinInside(repo, item, { linkLeaf: true });
    } catch {
      continue;
    }
    if (target === path.resolve(repo)) continue;
    rmSync(target, { recursive: true, force: true });
    removed.push(item);
  }
  return removed;
}

/** True when the data folder of a tool has no files yet, so its setup (index build) still has to run. */
export function toolDataEmpty(repo: string, def: ToolDef): boolean {
  return def.data.every((data) => {
    try {
      return readdirSync(joinInside(repo, data.path, { linkLeaf: true })).length === 0;
    } catch {
      return true;
    }
  });
}
