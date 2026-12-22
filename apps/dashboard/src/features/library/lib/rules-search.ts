import { z } from 'zod';

/*
 * The Rules URL (/library/rules?tab=audit): `audit` opens the Audit tab, anything else (or nothing) the list of rules.
 * A bad value falls back to the list instead of failing the route.
 */

export const rulesSearchSchema = z.object({
  tab: z.literal('audit').optional().catch(undefined),
});

export type RulesSearch = z.output<typeof rulesSearchSchema>;
