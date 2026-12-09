/** Spec Kit stages in flow order. Safe to import from client components. */
export const STAGES = ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge', 'done'] as const;
export type Stage = (typeof STAGES)[number];
