import 'server-only';
import { readSwitchDataCore, resolveAccRoot, type SwitchData, type SwitchDataPage } from '@acc/cli';
import { readDashboard } from './dashboard';
import { readViaServer } from './read-mode';

/*
 * Read side of the rule and skill switches. Resolution and shaping live in @acc/cli (`switch-data.ts`) so the
 * local server and this process produce the same slim payload. This file only chooses where it comes from.
 */

export {
  lookupResult,
  shapeSwitchData,
  type ResolveTable,
  type SpeckitInput,
  type SpeckitRepoState,
  type SpeckitSkillInfo,
  type SwitchData,
  type SwitchHistoryItem,
  type SwitchRowBase,
  type SwitchRule,
  type SwitchSkill,
} from '@acc/cli';

export interface RuleMeta {
  activation: string;
  globs: string[];
}

/** Skills fetched per request to the server. The server caps one page at 500. */
const SERVER_PAGE = 200;

/** From the server in ACC_READ_MODE=server (paged, then joined), else read in this process. Falls back to direct. */
async function readViaServerPages(): Promise<SwitchData | null> {
  const first = await readViaServer<SwitchDataPage>((client) => client.api.v1.library.switches.$get({ query: { offset: '0', limit: String(SERVER_PAGE) } }));
  if (!first || !Array.isArray(first.skills)) return null;
  const skills = [...first.skills];
  while (skills.length < first.skillsTotal) {
    const next = await readViaServer<SwitchDataPage>((client) =>
      client.api.v1.library.switches.$get({ query: { offset: String(skills.length), limit: String(SERVER_PAGE) } })
    );
    // A page that fails or comes back empty ends the loop; the whole read then falls back to direct.
    if (!next || next.skills.length === 0) return null;
    skills.push(...next.skills);
  }
  return { workspaces: first.workspaces, rules: first.rules, skills, history: first.history, tables: first.tables, speckit: first.speckit };
}

export async function readSwitchData(): Promise<SwitchData> {
  const served = await readViaServerPages();
  if (served) return served;
  // Only repos that were synced on this machine can be shown and synced; acc.config.yaml may name more.
  const dash = await readDashboard();
  return readSwitchDataCore(
    resolveAccRoot(process.cwd()),
    dash.repos.map((repo) => repo.id)
  );
}
