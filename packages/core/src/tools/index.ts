import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { kebabId } from '../config/schema.js';
import { joinInside } from '../fs/safe-path.js';

/** One entry of `registry/tools/<id>.yaml`: a third-party tool ACC can set up in a repo. */
export const toolSchema = z
  .object({
    id: kebabId,
    name: z.string().min(1),
    description: z.string().min(1),
    /** Pinned version. ACC installs exactly this and `acc doctor` reports a different one. */
    version: z.string().min(1),
    /** On for a workspace that has no choice of its own. */
    default: z.boolean(),
    kinds: z.array(z.enum(['mcp', 'skill', 'cli'])).min(1),
    prereqs: z.array(z.enum(['node', 'uv'])).default([]),
    install: z.object({
      method: z.enum(['npm', 'uv', 'vendored', 'none']),
      /** npm: package name. uv: package or `--from` source. */
      package: z.string().optional(),
      /** Executable the install provides. */
      bin: z.string().optional(),
      /** How to read the installed version: arguments passed to `bin`. */
      versionArgs: z.array(z.string()).default(['--version']),
    }),
    /** Variables and flags that keep the tool from phoning home. Applied to every process ACC starts for it. */
    privacy: z.object({ env: z.record(z.string(), z.string()).default({}), flags: z.array(z.string()).default([]) }).default({ env: {}, flags: [] }),
    mcp: z
      .object({
        /** A local server: started with `command` and `args`. */
        command: z.string().min(1).optional(),
        args: z.array(z.string()).default([]),
        /** A hosted server (streamable HTTP). */
        url: z.string().url().optional(),
        /** Served through `acc_search_tool` / `acc_call_tool` instead of being declared in each agent's MCP file. */
        gateway: z.boolean().default(false),
      })
      .optional(),
    /** Skills vendored in this registry (folder under `registry/tools/vendor/`). */
    skills: z.array(z.object({ name: kebabId, source: z.string().min(1), enabled: z.boolean().default(true) })).default([]),
    /** Per-repo data: `path` lives in `.acc/`; `link` is where the tool expects it (a symlink to it). */
    data: z.array(z.object({ path: z.string().min(1), link: z.string().optional() })).default([]),
    /** Commands to run in the repo when the tool is switched on (after install), e.g. build the index. */
    setup: z.array(z.array(z.string())).default([]),
    /** Repo paths deleted when the tool is switched off and the owner confirms. */
    cleanup: z.array(z.string()).default([]),
    notes: z.string().optional(),
  })
  .superRefine((tool, context) => {
    if (tool.kinds.includes('mcp') && !tool.mcp) context.addIssue({ code: 'custom', path: ['mcp'], message: 'kind mcp needs an mcp block' });
    if (tool.mcp && !tool.mcp.command === !tool.mcp.url)
      context.addIssue({ code: 'custom', path: ['mcp'], message: 'mcp needs exactly one of command or url' });
    if (tool.kinds.includes('skill') && tool.skills.length === 0) context.addIssue({ code: 'custom', path: ['skills'], message: 'kind skill needs skills' });
    if ((tool.install.method === 'npm' || tool.install.method === 'uv') && !tool.install.package)
      context.addIssue({ code: 'custom', path: ['install', 'package'], message: 'npm and uv installs need a package' });
    for (const item of [...tool.data.map((entry) => entry.path), ...tool.data.flatMap((entry) => (entry.link ? [entry.link] : [])), ...tool.cleanup])
      if (path.isAbsolute(item) || item.split('/').includes('..'))
        context.addIssue({ code: 'custom', path: ['data'], message: `path must stay inside the repo: ${item}` });
  });

export type ToolDef = z.infer<typeof toolSchema>;

export class ToolRegistryError extends Error {}

/** All tools of `<root>/registry/tools/*.yaml`, sorted by id. A bad file is an error: a half-read registry would install the wrong thing. */
export function loadTools(root: string): ToolDef[] {
  const dir = path.join(root, 'registry', 'tools');
  if (!existsSync(dir)) return [];
  const tools: ToolDef[] = [];
  for (const name of readdirSync(dir)
    .filter((item) => item.endsWith('.yaml'))
    .sort()) {
    const parsed = toolSchema.safeParse(parseYaml(readFileSync(path.join(dir, name), 'utf8')));
    if (!parsed.success)
      throw new ToolRegistryError(`registry/tools/${name}: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
    if (parsed.data.id !== name.replace(/\.yaml$/, '')) throw new ToolRegistryError(`registry/tools/${name}: id must match the file name`);
    tools.push(parsed.data);
  }
  return tools;
}

/** Whether a tool is on for a workspace: the stored choice, else the registry default. */
export function toolEnabled(tool: Pick<ToolDef, 'id' | 'default'>, stored: Record<string, boolean>): boolean {
  return stored[tool.id] ?? tool.default;
}

/** Folder of the vendored skill a registry tool ships. */
export function vendoredSkillDir(root: string, source: string): string {
  return joinInside(path.join(root, 'registry', 'tools', 'vendor'), source);
}

/** The MCP entry a tool adds to a repo's MCP files. Privacy flags go after the registry args; `command` is resolved by the caller. */
export function toolMcpArgs(tool: ToolDef): string[] {
  if (!tool.mcp) return [];
  return [...tool.mcp.args, ...tool.privacy.flags.filter((flag) => !tool.mcp?.args.includes(flag))];
}

/** What ACC remembers about the tools it installed on this machine (`<ACC_HOME>/tools/state.json`). */
export interface ToolRecord {
  version: string;
  /** Absolute path of the executable (npm and uv installs). */
  bin?: string;
  /** Absolute folder of the installed skills (vendored installs). */
  skillsDir?: string;
  installedAt: string;
}

export const toolsRoot = (home: string): string => path.join(home, 'tools');

export function readToolState(home: string): { tools: Record<string, ToolRecord> } {
  try {
    const parsed = JSON.parse(readFileSync(path.join(toolsRoot(home), 'state.json'), 'utf8')) as { tools?: Record<string, ToolRecord> };
    if (parsed.tools && typeof parsed.tools === 'object') return { tools: parsed.tools };
  } catch {
    // Missing or unreadable: nothing is installed as far as ACC knows.
  }
  return { tools: {} };
}

/** Executable to start for a tool: the one ACC installed, else the bare name on PATH. */
export function resolveToolBin(def: ToolDef, home: string): string | null {
  const record = readToolState(home).tools[def.id];
  const name = def.install.bin ?? def.id;
  const installed = def.install.method === 'npm' ? path.join(toolsRoot(home), def.id, 'node_modules', '.bin', name) : null;
  const uvBin = def.install.method === 'uv' ? path.join(homedir(), '.local', 'bin', name) : null;
  for (const candidate of [installed, record?.bin, uvBin]) {
    if (!candidate) continue;
    const base = process.platform === 'win32' ? candidate.replace(/\.(cmd|exe)$/i, '') : candidate;
    const paths = process.platform === 'win32' ? [`${base}.cmd`, `${base}.exe`, base] : [candidate];
    for (const file of paths) if (existsSync(file)) return file;
  }
  return def.install.bin ?? null;
}

/** Command of a tool's MCP server. `mcp.command` names the tool's executable, which resolves to the installed path. */
export function toolMcpCommand(def: ToolDef, home: string): string | undefined {
  if (!def.mcp?.command) return undefined;
  return def.mcp.command === def.install.bin ? (resolveToolBin(def, home) ?? def.mcp.command) : def.mcp.command;
}
