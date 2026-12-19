import { z } from 'zod';

/**
 * Schema pieces of a role preset (an agent profile with a model, an effort and a read-only flag).
 * Kept free of other config modules so `schema.ts` can import it without a cycle.
 */

export const ROLE_TYPES = ['planner', 'worker', 'explorer', 'researcher', 'advisor', 'reviewer', 'custom'] as const;
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export const MODEL_TIERS = ['fast', 'balanced', 'strong'] as const;
/** Team positions: who may delegate to whom, and the default model tier and effort of a role. */
export const POSITIONS = ['chief', 'director', 'specialist'] as const;
/** Tools a role can be rendered or resolved for. `acp` is the ACC host (`acc run`, the Agents page). */
export const ROLE_TOOLS = ['claude-code', 'kiro', 'codex', 'cursor', 'acp'] as const;
/** Tools that have a command line. `acp` has none. */
export const LAUNCH_TOOLS = ['claude-code', 'kiro', 'codex', 'cursor'] as const;
export const CANONICAL_TOOLS = ['read', 'grep', 'glob', 'edit', 'write', 'shell', 'web-fetch', 'web-search', 'task'] as const;

export type RoleType = (typeof ROLE_TYPES)[number];
export type EffortLevel = (typeof EFFORT_LEVELS)[number];
export type ModelTier = (typeof MODEL_TIERS)[number];
export type Position = (typeof POSITIONS)[number];
export type RoleTool = (typeof ROLE_TOOLS)[number];
export type LaunchTool = (typeof LAUNCH_TOOLS)[number];
export type CanonicalTool = (typeof CANONICAL_TOOLS)[number];

/** Literal model id: letters, digits and `. _ : / - [ ]` (for `opus[1m]`), 1 to 128 characters, no spaces or shell characters. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,127}$/;
export const modelRefSchema = z.union([z.enum(['inherit', ...MODEL_TIERS]), z.string().regex(MODEL_ID, 'not a model id')]);
export const effortRefSchema = z.enum(['inherit', ...EFFORT_LEVELS]);
export const advisorRefSchema = z.union([modelRefSchema, z.literal('none')]);
export type ModelRef = z.infer<typeof modelRefSchema>;
export type EffortRef = z.infer<typeof effortRefSchema>;
export type AdvisorRef = z.infer<typeof advisorRefSchema>;

export const canonicalToolSchema = z.union([z.enum(CANONICAL_TOOLS), z.string().regex(/^mcp:[a-z0-9][a-z0-9_-]{0,63}$/, 'not a tool name')]);

/** Windows device names, also with an extension: a file named like one cannot be created there. */
export const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Role id: lowercase kebab-case, at most 64 characters, not a Windows device name. It is also the exported file name. */
export const roleNameSchema = z
  .string()
  .regex(KEBAB, 'id must be lowercase kebab-case')
  .max(64, 'at most 64 characters')
  .refine((name) => !WINDOWS_DEVICE.test(name), 'reserved name on Windows');
/** A tool's own agent name (Claude's `Explore`): letters, digits, `-` and `_`. */
const toolAgentNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'not an agent name')
  .refine((name) => !WINDOWS_DEVICE.test(name), 'reserved name on Windows');

/** Per-tool override: the same fields, written in that tool's own vocabulary (tool names verbatim). */
export const roleToolOverrideSchema = z
  .object({
    enabled: z.boolean(),
    name: toolAgentNameSchema,
    model: modelRefSchema,
    effort: effortRefSchema,
    advisorModel: advisorRefSchema,
    tools: z.array(z.string().min(1).max(200)).max(64),
    disallowedTools: z.array(z.string().min(1).max(200)).max(64),
    readOnly: z.boolean(),
  })
  .partial()
  .strict();
export type RoleToolOverride = z.infer<typeof roleToolOverrideSchema>;

export const roleOverridesSchema = z.object(Object.fromEntries(ROLE_TOOLS.map((tool) => [tool, roleToolOverrideSchema.optional()]))).strict();
export type RoleOverrides = Partial<Record<RoleTool, RoleToolOverride>>;

/** Tool names that write files, as each tool spells them (lowercase). Used for the read-only check. */
const WRITE_TOOL_NAMES = new Set(['edit', 'write', 'notebookedit', 'fs_write', 'multiedit']);
const SHELL_TOOL_NAMES = new Set(['shell', 'bash', 'execute_bash']);

export function writesFiles(tools: readonly string[]): boolean {
  return tools.some((tool) => WRITE_TOOL_NAMES.has(tool.toLowerCase()));
}

export function usesShell(tools: readonly string[]): boolean {
  return tools.some((tool) => SHELL_TOOL_NAMES.has(tool.toLowerCase().replace(/\(.*$/, '')));
}

const SHELL_PROGRAM = /^(?:bash|sh|dash|ash|zsh|fish|ksh|csh|tcsh|pwsh|powershell|cmd|nu|busybox|wsl|env|command|exec)(?:\.|$)/i;
export const roleCommandsSchema = z
  .array(
    z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i, 'expected a program name')
      .refine((name) => !SHELL_PROGRAM.test(name), 'shells and shell launchers are not allowed')
  )
  .max(64);

interface ReadOnlyShape {
  commands?: readonly string[] | undefined;
  readOnly?: boolean | undefined;
  tools?: readonly string[] | undefined;
  overrides?: RoleOverrides | undefined;
}

/** `readOnly: true` together with a tool that writes files is an error, at the top level and in a per-tool list. */
export function readOnlyChecks(role: ReadOnlyShape, context: z.RefinementCtx): void {
  if (role.commands?.length && (role.readOnly === false || (role.tools !== undefined && !usesShell(role.tools)))) {
    context.addIssue({ code: 'custom', path: ['commands'], message: 'commands requires readOnly: true and a shell tool' });
  }
  if (role.readOnly === true && writesFiles(role.tools ?? [])) {
    context.addIssue({ code: 'custom', path: ['tools'], message: 'readOnly: true cannot list edit or write' });
  }
  for (const [tool, override] of Object.entries(role.overrides ?? {})) {
    const readOnly = override.readOnly ?? role.readOnly;
    if (readOnly === true && writesFiles(override.tools ?? [])) {
      context.addIssue({ code: 'custom', path: ['overrides', tool, 'tools'], message: 'readOnly: true cannot list edit or write' });
    }
  }
}

/** Fields shared by a registry agent file and a layer of roles.yaml. */
export const roleFields = {
  description: z.string().min(1).max(300),
  title: z.string().min(1).max(80),
  roleType: z.enum(ROLE_TYPES),
  position: z.enum(POSITIONS),
  commands: roleCommandsSchema,
  tools: z.array(canonicalToolSchema),
  model: modelRefSchema,
  effort: effortRefSchema,
  readOnly: z.boolean(),
  disallowedTools: z.array(canonicalToolSchema),
  advisorModel: advisorRefSchema,
  enabled: z.boolean(),
  overrides: roleOverridesSchema,
};

export const agentFrontmatterSchema = z
  .object({
    name: roleNameSchema,
    description: roleFields.description,
    tools: roleFields.tools.default([]),
    model: roleFields.model.optional(),
    title: roleFields.title.optional(),
    roleType: roleFields.roleType.default('custom'),
    position: roleFields.position.optional(),
    commands: roleFields.commands.optional(),
    effort: roleFields.effort.optional(),
    readOnly: roleFields.readOnly.optional(),
    disallowedTools: roleFields.disallowedTools.optional(),
    advisorModel: roleFields.advisorModel.optional(),
    enabled: roleFields.enabled.default(true),
    overrides: roleFields.overrides.optional(),
  })
  .strict()
  .superRefine((role, context) => readOnlyChecks({ ...role, readOnly: role.readOnly ?? false }, context));

/** One role in `<ACC_HOME>/roles.yaml`: any field of a role, plus `prompt` (the body of a role defined there). */
export const roleLayerSchema = z
  .object({
    ...Object.fromEntries(Object.entries(roleFields).map(([key, value]) => [key, value.optional()])),
    prompt: z.string().max(20_000).optional(),
  } as { [K in keyof typeof roleFields]: z.ZodOptional<(typeof roleFields)[K]> } & { prompt: z.ZodOptional<z.ZodString> })
  .strict()
  .superRefine(readOnlyChecks);
export type RoleLayer = z.infer<typeof roleLayerSchema>;

const toolTierMap = z
  .object({ fast: z.string().regex(MODEL_ID), balanced: z.string().regex(MODEL_ID), strong: z.string().regex(MODEL_ID) })
  .partial()
  .strict();

/** Workspace ids are folder names; a `__proto__`-like key is refused. */
const workspaceKey = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/, 'not a workspace id')
  .refine((id) => id !== '__proto__' && id !== 'constructor' && id !== 'prototype');

/** `tiers:` block of `roles.yaml` and of a team file: model id per tool and tier. */
/** A partial record: a zod 4 `z.record` over an enum would demand every tool. */
export const tiersSchema = z.partialRecord(z.enum(ROLE_TOOLS), toolTierMap);

export const rolesFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    /** Id of the team file (`<ACC_HOME>/teams/<id>.yaml`) used by every workspace that does not name its own. */
    team: roleNameSchema.optional(),
    tiers: tiersSchema.optional(),
    roles: z.record(roleNameSchema, roleLayerSchema).optional(),
    workspaces: z
      .record(
        workspaceKey,
        z
          .object({
            export: z.object({ 'claude-code': z.boolean().optional() }).strict().optional(),
            only: z.array(roleNameSchema).max(100).optional(),
            team: roleNameSchema.optional(),
            roles: z.record(roleNameSchema, roleLayerSchema).optional(),
          })
          .strict()
      )
      .optional(),
  })
  .strict();
export type RolesFile = z.infer<typeof rolesFileSchema>;
