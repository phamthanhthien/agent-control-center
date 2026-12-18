import { z } from 'zod';

/*
 * The Agents URL (/console?session=<id>&archived=1), the same parameters as apps/web's /console. A bad value falls back to
 * none instead of failing the route.
 */

export const agentsSearchSchema = z.object({
  session: z
    .string()
    .regex(/^[\w-]{1,64}$/)
    .optional()
    .catch(undefined),
  archived: z.literal(1).optional().catch(undefined),
  // "Reply" on a child card opens the child with the message box focused.
  reply: z.literal(1).optional().catch(undefined),
});

export type AgentsSearch = z.output<typeof agentsSearchSchema>;
