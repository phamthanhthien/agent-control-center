import { z } from 'zod';
import { roleLayerSchema, roleNameSchema, tiersSchema, type Position } from './role-schema.js';

/**
 * Schema of a team file (`<ACC_HOME>/teams/<id>.yaml`): a set of roles that work together on one task. Data only, with
 * no hooks, MCP servers, rules or scripts, so applying it cannot run code. See `docs/design/team-mode.md` section 4.
 */

/** A team may lower the live children per session, never raise it above the built-in limit (`MAX_LIVE_CHILDREN`). */
export const TEAM_MAX_LIVE_CEILING = 3;
export const TEAM_MAX_LIVE_FLOOR = 1;
/** Bounds of `watchdog.stuckMinutes` (section 7.3 of the design). Values outside them are refused. */
export const TEAM_STUCK_MINUTES_MIN = 2;
export const TEAM_STUCK_MINUTES_MAX = 120;

export const teamFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: roleNameSchema,
    title: z.string().min(1).max(80).optional(),
    roles: z.record(roleNameSchema, roleLayerSchema).optional(),
    tiers: tiersSchema.optional(),
    limits: z
      .object({ maxLive: z.number().int().min(TEAM_MAX_LIVE_FLOOR).max(TEAM_MAX_LIVE_CEILING) })
      .partial()
      .strict()
      .optional(),
    watchdog: z
      .object({ stuckMinutes: z.number().int().min(TEAM_STUCK_MINUTES_MIN).max(TEAM_STUCK_MINUTES_MAX) })
      .partial()
      .strict()
      .optional(),
  })
  .strict();
export type TeamFile = z.infer<typeof teamFileSchema>;

/** Positions each position may start (design section 2.1). */
export const STARTABLE_POSITIONS: Record<Position, readonly Position[]> = {
  chief: ['director', 'specialist'],
  director: ['specialist'],
  specialist: [],
};
