/**
 * The `workspace_id` of a Global session (no repository). The same value as `GLOBAL_WORKSPACE_ID` of `@acc/acp`, kept here so a
 * client component can use it without loading the server package; a test checks that the two agree.
 */
export const GLOBAL_WORKSPACE = 'acc:global';

export const isGlobal = (id: string | null | undefined): boolean => id === GLOBAL_WORKSPACE;
