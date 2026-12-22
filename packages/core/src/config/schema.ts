import { z } from 'zod';
import { agentFrontmatterSchema } from './role-schema.js';

export const activationSchema = z.enum(['always', 'glob', 'auto', 'manual']);
export const scopeSchema = z.enum(['workspace', 'user']);
export const kebabId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'id must be lowercase kebab-case');

export const ruleFrontmatterSchema = z
  .object({
    id: kebabId,
    title: z.string().min(1),
    description: z.string().optional(),
    activation: activationSchema,
    enforcedBy: z
      .array(z.object({ kind: z.enum(['lint', 'types', 'test', 'format', 'git', 'hook', 'ci', 'acc-guard']), ref: z.string().trim().min(1) }))
      .optional(),
    globs: z.array(z.string()).optional(),
    tags: z.array(z.string()).default([]),
    scope: scopeSchema.default('workspace'),
    critical: z.boolean().default(false),
    locked: z.boolean().default(false),
    /** Default state when no switch says otherwise. Repo-specific rules ship with `enabled: false`. */
    enabled: z.boolean().default(true),
    targets: z
      .object({
        include: z.array(z.string()).default(['*']),
        exclude: z.array(z.string()).default([]),
      })
      .default({ include: ['*'], exclude: [] }),
    priority: z.number().int().default(50),
    owner: z.string().optional(),
    since: z.string().optional(),
  })
  .superRefine((rule, context) => {
    if (rule.activation === 'auto' && !rule.description?.trim()) {
      context.addIssue({ code: 'custom', path: ['description'], message: 'auto rules require a description' });
    }
    if (rule.activation === 'glob' && (!rule.globs || rule.globs.length === 0)) {
      context.addIssue({ code: 'custom', path: ['globs'], message: 'glob rules require globs' });
    }
  });

export const promptFrontmatterSchema = z
  .object({
    id: kebabId,
    title: z.string().min(1),
    description: z.string().default(''),
  })
  .strict();

export { agentFrontmatterSchema };

export const skillFrontmatterSchema = z
  .object({
    name: kebabId,
    description: z.string().min(1),
    tags: z.array(z.string()).default([]),
    scope: scopeSchema.default('workspace'),
    invocation: z.enum(['auto', 'manual']).default('auto'),
    enabled: z.boolean().default(true),
    targets: z
      .object({
        include: z.array(z.string()).default(['*']),
        exclude: z.array(z.string()).default([]),
      })
      .default({ include: ['*'], exclude: [] }),
  })
  .strict();

export const accConfigSchema = z.object({
  schemaVersion: z.literal(1),
  rulesVersion: z.string().min(1),
  owner: z.string().min(1),
  source: z.object({
    type: z.enum(['local', 'center']),
    path: z.string().optional(),
    url: z.string().optional(),
  }),
  defaults: z
    .object({
      delivery: z.enum(['local', 'commit']).default('local'),
      scope: scopeSchema.default('workspace'),
      contentMode: z.enum(['files', 'hybrid', 'mcp-only']).default('hybrid'),
      gateway: z.enum(['on', 'off']).optional(),
      /** Whether a repo with no handoff/memory inject setting of its own injects into new sessions. */
      inject: z.enum(['on', 'off']).default('off'),
      /** `auto`: per-tool files are symlinks into `.acc/`, copies where a link cannot be made. `copy`: always copies. */
      link: z.enum(['auto', 'copy']).default('auto'),
    })
    .default({ delivery: 'local', scope: 'workspace', contentMode: 'hybrid', inject: 'off', link: 'auto' }),
  targets: z
    .array(
      z.object({
        id: z.string().min(1),
        use: z.string().min(1),
        enabled: z.boolean().default(true),
        options: z.record(z.string(), z.unknown()).optional(),
      })
    )
    .default([]),
  profiles: z.record(z.string(), z.unknown()).optional(),
  workspaces: z
    .array(
      z.object({
        id: z.string().min(1),
        profile: z.string().optional(),
        delivery: z.enum(['local', 'commit']).optional(),
      })
    )
    .default([]),
  sync: z
    .object({
      trackedFiles: z.enum(['skip', 'adopt']).default('skip'),
    })
    .optional(),
  speckit: z.unknown().optional(),
});

export type RuleFrontmatter = z.infer<typeof ruleFrontmatterSchema>;
export type SkillFrontmatter = z.infer<typeof skillFrontmatterSchema>;
export type AccConfig = z.infer<typeof accConfigSchema>;
export type ContentMode = AccConfig['defaults']['contentMode'];

export interface CanonicalRule extends RuleFrontmatter {
  /** Set for project rules (`<ACC_HOME>/project/<workspace-id>/*.md`): the rule applies to this workspace only. */
  workspaceId?: string;
  body: string;
  sourcePath: string;
  contentHash: string;
}

export interface CanonicalSkill extends SkillFrontmatter {
  body: string;
  sourcePath: string;
  contentHash: string;
}

export type PromptFrontmatter = z.infer<typeof promptFrontmatterSchema>;
export type AgentFrontmatter = z.infer<typeof agentFrontmatterSchema>;

export interface CanonicalPrompt extends PromptFrontmatter {
  body: string;
  sourcePath: string;
}

export interface CanonicalAgent extends AgentFrontmatter {
  body: string;
  sourcePath: string;
}
