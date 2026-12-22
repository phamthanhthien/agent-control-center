import { z } from 'zod';
import { normalizeRemote } from './remote.js';
import { kebabId } from './schema.js';

/**
 * `acc.home.yaml`, the file at the root of a home repo (docs/design/home-repo.md §2.1). Strict: a misspelled key is an
 * error, so a shared setup never silently loses a setting. A workspace manifest has its own schema below.
 */
export const homeConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    /** Unique on this machine. */
    id: kebabId,
    title: z.string().min(1).optional(),
    /** Names for sets of member repos (manifest ids). */
    groups: z.record(kebabId, z.array(kebabId)).optional(),
    /** Fills manifest fields that are unset. */
    defaults: z
      .object({
        targets: z.array(z.string().min(1)).optional(),
        tools: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
    memory: z
      .object({
        /** Which local memories `acc home memory propose` offers. */
        publish: z.enum(['off', 'confirmed']).default('off'),
      })
      .strict()
      .optional(),
  })
  .strict();

export type HomeConfig = z.infer<typeof homeConfigSchema>;

/** Ids to switch on and off for one workspace. The same id on both sides is a mistake. */
const switchLists = z
  .object({
    on: z.array(kebabId).default([]),
    off: z.array(kebabId).default([]),
  })
  .strict()
  .refine((lists) => !lists.on.some((id) => lists.off.includes(id)), { message: 'an id cannot be both on and off' });

/**
 * A workspace manifest, `workspaces/<id>.yaml` of a home repo (docs/design/home-repo.md §2.2). Which repo it is (by git
 * remote, or by folder name as a fallback) and what that repo should start with. Every field except `id` and `match`
 * is optional and means "leave this machine's choice as it is". Strict, like `acc.home.yaml`.
 */
export const homeWorkspaceSchema = z
  .object({
    /** The shared name of the repo across machines. The ACC workspace id stays the folder name. */
    id: kebabId,
    match: z
      .object({
        /** Any spelling of a git remote: `github.com/acme/shop`, `git@github.com:acme/shop.git`, `https://…`. */
        remotes: z
          .array(
            z
              .string()
              .min(1)
              .refine((value) => normalizeRemote(value) !== null, { message: 'not a git remote' })
          )
          .default([]),
        /** Folder name of the clone, tried when no remote matches. A name, not a path. */
        folder: z
          .string()
          .min(1)
          .refine((value) => !/[\\/]/.test(value), { message: 'folder is a folder name, not a path' })
          .optional(),
      })
      .strict()
      .refine((match) => match.remotes.length > 0 || match.folder !== undefined, { message: 'match needs remotes or folder' }),
    /** A name from `groups` of acc.home.yaml. */
    group: kebabId.optional(),
    /** A profile id (README "Personal profiles"). */
    profile: z.string().min(1).optional(),
    targets: z.array(z.string().min(1)).optional(),
    tools: z.array(z.string().min(1)).optional(),
    contentMode: z.enum(['files', 'hybrid', 'mcp-only']).optional(),
    /** Rule switches, same meaning as `artifact_switches`. */
    rules: switchLists.optional(),
    skills: switchLists.optional(),
    /** A team id (team-mode.md). Recorded and shown; team mode applies it. */
    team: kebabId.optional(),
  })
  .strict();

export type HomeWorkspace = z.infer<typeof homeWorkspaceSchema>;
