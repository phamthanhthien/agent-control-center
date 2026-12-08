import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { listWorkspaces } from '@acc/cli';
import { AGENTS } from '@acc/acp';
import { readSpecFlow, specChatContext, FLOW_AGENTS, type SpecFlow } from '@acc/core';
import { closeDatabase, listSpecSessionFacts, openDatabase, readFlowAssignments, readFlowDefaults, readFlowOverrides, type AccDatabase } from '@acc/db';

/* Reads for the spec screen (/library/speckit/specs/<workspace>/<feature>). Only acc.db and the workspace files are read. */

const dbFile = () => path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');

export function withFlowDb<T>(fn: (db: AccDatabase) => T, fallback: T): T {
  if (!existsSync(dbFile())) return fallback;
  const db = openDatabase(dbFile());
  try {
    return fn(db);
  } catch {
    return fallback;
  } finally {
    closeDatabase(db);
  }
}

export interface SpecFlowPageData {
  workspaceId: string;
  featureId: string;
  flow: SpecFlow;
  /** The first message the chat sends with the reader's own text. */
  context: string;
  agents: readonly string[];
  /** Flow agents whose ACP adapter is marked untested in the registry; the picker badges them. */
  untestedAgents: readonly string[];
}

/** Null when the workspace is not registered or has no such folder under `specs/`. */
export async function readSpecFlowPage(workspaceId: string, featureId: string): Promise<SpecFlowPageData | null> {
  const workspace = (await listWorkspaces()).find((item) => item.id === workspaceId);
  if (!workspace || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(featureId)) return null;
  if (!existsSync(path.join(workspace.path, 'specs', featureId))) return null;
  const stored = withFlowDb(
    (db) => ({
      defaults: readFlowDefaults(db),
      overrides: readFlowOverrides(db, workspaceId, featureId),
      assignments: readFlowAssignments(db, workspaceId, featureId),
      sessions: listSpecSessionFacts(db, workspaceId).map((session) => ({
        id: session.id,
        tool: session.tool,
        specFeature: session.specFeature,
        files: session.files,
      })),
    }),
    { defaults: {}, overrides: {}, assignments: {}, sessions: [] }
  );
  const flow = readSpecFlow({ repoPath: workspace.path, featureId, ...stored });
  return {
    workspaceId,
    featureId,
    flow,
    context: specChatContext({ workspaceId, featureId, flow }),
    agents: FLOW_AGENTS,
    untestedAgents: FLOW_AGENTS.filter((id) => Boolean(AGENTS[id]?.untested)),
  };
}

/** The ACC defaults of the six core steps for Settings. A step with no stored default is on. */
export function readCoreDefaults(): Record<string, 'on' | 'off'> {
  return withFlowDb((db) => readFlowDefaults(db), {});
}
