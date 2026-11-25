'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { assertLocalHost, assertManagedRoot, assertWorkspaceId, restoreRepo, setTargetEnabled, speckitInstall, syncRepo } from '@acc/cli';
import { readDashboard } from '@/lib/dashboard';

export interface ActionResult {
  ok: boolean;
  message: string;
}

async function run(id: string, kind: 'sync' | 'restore'): Promise<ActionResult> {
  try {
    assertLocalHost((await headers()).get('host'));
    const workspaceId = assertWorkspaceId(id);
    const data = await readDashboard();
    const repo = data.repos.find((item) => item.id === workspaceId);
    if (!repo) return { ok: false, message: 'Unknown workspace' };
    const root = assertManagedRoot(repo.path);
    const result = kind === 'sync' ? await syncRepo(root) : await restoreRepo(root);
    revalidatePath('/');
    revalidatePath('/workspaces');
    revalidatePath(`/workspaces/${workspaceId}`);
    revalidatePath('/activity');
    const drifted = result.files.filter((file) => file.status === 'drift').length;
    return {
      ok: true,
      message: `${kind === 'sync' ? 'Synced' : 'Restored'} ${result.workspaceId}: ${result.files.length} managed files${drifted ? `, ${drifted} still drifting` : ''}.`,
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Action failed' };
  }
}

export async function syncWorkspace(id: string): Promise<ActionResult> {
  return run(id, 'sync');
}

export async function restoreWorkspace(id: string): Promise<ActionResult> {
  return run(id, 'restore');
}

export async function installSpeckit(id: string): Promise<ActionResult> {
  try {
    assertLocalHost((await headers()).get('host'));
    const workspaceId = assertWorkspaceId(id);
    const data = await readDashboard();
    const repo = data.repos.find((item) => item.id === workspaceId);
    if (!repo) return { ok: false, message: 'Unknown workspace' };
    const root = assertManagedRoot(repo.path);
    const message = speckitInstall(root, process.cwd());
    return { ok: true, message };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Spec Kit install failed' };
  }
}

export async function toggleTarget(id: string, enabled: boolean): Promise<ActionResult> {
  try {
    assertLocalHost((await headers()).get('host'));
    assertWorkspaceId(id);
    setTargetEnabled(process.cwd(), id, enabled);
    revalidatePath('/registry/agents');
    revalidatePath('/integrations');
    return { ok: true, message: `${enabled ? 'Enabled' : 'Disabled'} ${id} in acc.config.yaml.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not update the target' };
  }
}
