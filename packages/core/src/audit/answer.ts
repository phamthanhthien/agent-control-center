import { z } from 'zod';

export const auditAnswer = z.array(
  z.object({
    statementId: z.string(),
    verdict: z.enum(['enforceable', 'partly', 'prose', 'conflict']),
    confidence: z.number().min(0).max(1),
    basis: z.array(z.string()),
    suggestions: z.array(
      z.object({
        kind: z.enum(['lint', 'types', 'test', 'format', 'git', 'hook', 'ci', 'acc-guard']),
        title: z.string(),
        file: z.string(),
        snippet: z.string(),
        verify: z.string().optional(),
        needs: z.array(z.string()).optional(),
      })
    ),
  })
);
