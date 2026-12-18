import { z } from 'zod';
import { kebabId } from './schema.js';

/**
 * `acc.home.yaml`, the file at the root of a home repo (docs/design/home-repo.md §2.1). Strict: a misspelled key is an
 * error, so a shared setup never silently loses a setting. The workspace manifest schema comes with the matching phase.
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
