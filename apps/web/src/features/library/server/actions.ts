'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { archifyBinPath, archifyRunner, buildArchify, listWorkspaces, resolveAccRoot } from '@acc/cli';
import { FLOW_AGENTS, readSpecFlow } from '@acc/core';
import { clearFlowOverride, closeDatabase, openDatabase, setFlowAssignment, setFlowOverride } from '@acc/db';
import { homedir } from 'node:os';
import path from 'node:path';
import { assertLocalRequest } from '@/lib/server/local';
import { writeViaServer } from '@/lib/server/write-mode';

export interface FlowActionResult {
  ok: boolean;
  message: string;
}

const idSchema = z.string().min(1).max(120);
const featureSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/);
const keySchema = z.string().max(400);

const home = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');

/** Checks that the workspace is registered, the spec folder exists, and the node key is one of the spec's nodes (or `''`). */
async function checked(
  workspaceId: unknown,
  featureId: unknown,
  nodeKey: unknown,
  allowFlow: boolean
): Promise<{ workspaceId: string; featureId: string; nodeKey: string } | string> {
  const ws = idSchema.safeParse(workspaceId);
  const feature = featureSchema.safeParse(featureId);
  const key = keySchema.safeParse(nodeKey);
  if (!ws.success || !feature.success || !key.success) return 'The request is not valid';
  const workspace = (await listWorkspaces()).find((item) => item.id === ws.data);
  if (!workspace) return 'Unknown workspace';
  if (key.data === '' && allowFlow) return { workspaceId: ws.data, featureId: feature.data, nodeKey: '' };
  const flow = readSpecFlow({ repoPath: workspace.path, featureId: feature.data, defaults: {}, overrides: {}, assignments: {}, sessions: [] });
  const node = flow.rows.find((row) => row.key === key.data);
  if (!node || node.kind === 'gate') return 'Unknown step';
  return { workspaceId: ws.data, featureId: feature.data, nodeKey: key.data };
}

function stored<T>(fn: (db: ReturnType<typeof openDatabase>) => T): T {
  const db = openDatabase(path.join(home(), 'acc.db'));
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

function refresh(workspaceId: string, featureId: string): void {
  revalidatePath(`/library/speckit/specs/${workspaceId}/${featureId}`);
  revalidatePath('/library/speckit/preset');
}

/** Switch a node on or off for one spec. Stores ACC's choice only; Spec Kit files are not touched. */
export async function setSpecNodeSwitch(input: { workspaceId: string; featureId: string; nodeKey: string; enabled: boolean }): Promise<FlowActionResult> {
  try {
    await assertLocalRequest();
    const target = await checked(input.workspaceId, input.featureId, input.nodeKey, false);
    if (typeof target === 'string') return { ok: false, message: target };
    const value = input.enabled ? 'on' : 'off';
    const served = await writeViaServer((client) => client.api.v1['spec-flow'].$post({ json: { op: 'switch', ...target, value } }));
    if (!served) stored((db) => setFlowOverride(db, target.workspaceId, target.featureId, target.nodeKey, value));
    refresh(target.workspaceId, target.featureId);
    return { ok: true, message: input.enabled ? 'On for this spec' : 'Off for this spec' };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not save' };
  }
}

/** "Use default": removes this spec's own choice for a node. */
export async function resetSpecNodeSwitch(input: { workspaceId: string; featureId: string; nodeKey: string }): Promise<FlowActionResult> {
  try {
    await assertLocalRequest();
    const target = await checked(input.workspaceId, input.featureId, input.nodeKey, false);
    if (typeof target === 'string') return { ok: false, message: target };
    const served = await writeViaServer((client) => client.api.v1['spec-flow'].$post({ json: { op: 'switch', ...target, value: null } }));
    if (!served) stored((db) => clearFlowOverride(db, target.workspaceId, target.featureId, target.nodeKey));
    refresh(target.workspaceId, target.featureId);
    return { ok: true, message: 'Back to the default' };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not save' };
  }
}

/** Assign an agent to the whole flow (`nodeKey` empty) or to one node. `agent: null` removes the assignment. Nothing is started. */
export async function assignSpecAgent(input: { workspaceId: string; featureId: string; nodeKey: string; agent: string | null }): Promise<FlowActionResult> {
  try {
    await assertLocalRequest();
    const target = await checked(input.workspaceId, input.featureId, input.nodeKey, true);
    if (typeof target === 'string') return { ok: false, message: target };
    if (input.agent !== null && !(FLOW_AGENTS as readonly string[]).includes(input.agent)) return { ok: false, message: 'Unknown agent' };
    const served = await writeViaServer((client) => client.api.v1['spec-flow'].$post({ json: { op: 'assign', ...target, agent: input.agent } }));
    if (!served) stored((db) => setFlowAssignment(db, target.workspaceId, target.featureId, target.nodeKey, input.agent));
    refresh(target.workspaceId, target.featureId);
    return { ok: true, message: input.agent ? `Assigned to ${input.agent}` : 'Not assigned' };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not save' };
  }
}

/** Build the Archify diagrams: one workspace, or all of them and the overview. Runs the vendored Archify, writes into ACC_HOME only. */
export async function buildArchifyDiagrams(workspaceId?: string): Promise<FlowActionResult> {
  try {
    await assertLocalRequest();
    const only = workspaceId === undefined ? undefined : idSchema.safeParse(workspaceId);
    if (only && !only.success) return { ok: false, message: 'The request is not valid' };
    const workspaces = (await listWorkspaces()).map((item) => ({ id: item.id, path: item.path }));
    if (only?.success && !workspaces.some((item) => item.id === only.data)) return { ok: false, message: 'Unknown workspace' };
    const result = await buildArchify(workspaces, {
      home: home(),
      runner: archifyRunner(archifyBinPath(resolveAccRoot(process.cwd()))),
      ...(only?.success ? { only: [only.data] } : {}),
    });
    revalidatePath('/library/archify');
    const failed = result.repos.filter((repo) => !repo.ok);
    const lines = failed.map((repo) => `${repo.id}: ${repo.message}`);
    if (!result.overview.ok) lines.push(`overview: ${result.overview.message}`);
    return lines.length === 0
      ? { ok: true, message: `Built ${result.repos.length} diagram${result.repos.length === 1 ? '' : 's'} and the overview` }
      : { ok: false, message: `Built ${result.repos.length - failed.length} of ${result.repos.length}. ${lines.join('\n')}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not build the diagrams' };
  }
}
