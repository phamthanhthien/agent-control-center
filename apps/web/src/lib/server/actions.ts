'use server';

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  ingestNow,
  SwitchValidationError,
  applySwitchChanges as applySwitchBatchToDb,
  assertManagedRoot,
  assertWorkspaceId,
  initAcc,
  restoreRepo,
  setAcpEnabled,
  setAcpMaxHosts,
  setAcpAutoArchiveDays,
  setTelemetry,
  setTargetEnabled,
  setWorkspaceContent,
  speckitInstall,
  syncRepo,
  type WorkspaceSync,
} from '@acc/cli';
import { FLOW_CORE_STEPS, kebabId } from '@acc/core';
import { closeDatabase, openDatabase, setFlowDefault, setHandoffSetting, setHandoffSummarizeTool } from '@acc/db';
import { assertLocalRequest } from './local';
import { readHealth, type HealthData } from './health';
import { readDashboard } from './dashboard';
import { writeViaServer } from './write-mode';

export interface ActionResult {
  ok: boolean;
  message: string;
}

async function run(id: string, kind: 'sync' | 'restore'): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    const workspaceId = assertWorkspaceId(id);
    const data = await readDashboard();
    const repo = data.repos.find((item) => item.id === workspaceId);
    if (!repo) return { ok: false, message: 'Unknown workspace' };
    const root = assertManagedRoot(repo.path);
    const result = kind === 'sync' ? await syncRepo(root) : await restoreRepo(root);
    revalidatePath('/');
    revalidatePath('/workspaces');
    revalidatePath(`/workspaces/${workspaceId}`);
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
    await assertLocalRequest();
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
    await assertLocalRequest();
    assertWorkspaceId(id);
    setTargetEnabled(process.cwd(), id, enabled);
    revalidatePath('/library/agents');
    revalidatePath('/settings/ai-tools');
    return { ok: true, message: `${enabled ? 'Enabled' : 'Disabled'} ${id} in acc.config.yaml.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not update the target' };
  }
}

export async function saveSettings(formData: FormData): Promise<void> {
  await assertLocalRequest();
  const port = Number(formData.get('port'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) return;
  const home = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, 'settings.yaml'), `port: ${port}\n`);
  revalidatePath('/settings');
}

export async function runInit(): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    const machine = initAcc(process.cwd());
    revalidatePath('/settings/machines');
    return { ok: true, message: `Initialized machine ${machine.machineId} (${machine.platform}).` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'init failed' };
  }
}

const switchChangeSchema = z.object({
  kind: z.enum(['rule', 'skill']),
  id: kebabId,
  workspaceId: z.string().nullable(),
  state: z.enum(['on', 'off', 'inherit']),
});
const switchBatchSchema = z.array(switchChangeSchema).min(1, 'No changes to apply').max(500, 'Too many changes in one batch');

export type SwitchChangeInput = z.input<typeof switchChangeSchema>;

export interface ApplySwitchResult extends ActionResult {
  syncs: WorkspaceSync[];
}

/**
 * Apply a staged batch: validate all of it, write it to acc.db in one transaction, then sync the affected workspaces.
 * A rejected batch writes nothing. Resolution and validation rules live in @acc/cli and @acc/core.
 */
export async function applySwitchChanges(changes: SwitchChangeInput[]): Promise<ApplySwitchResult> {
  try {
    await assertLocalRequest();
    const parsed = switchBatchSchema.safeParse(changes);
    if (!parsed.success) return { ok: false, message: parsed.error.issues.map((issue) => issue.message).join('; '), syncs: [] };
    const batch = parsed.data.map((change) => ({ ...change, workspaceId: change.workspaceId === null ? null : assertWorkspaceId(change.workspaceId) }));
    const result = await applySwitchBatchToDb(batch, { source: 'api', start: process.cwd() });
    for (const path of ['/', '/library', '/workspaces']) revalidatePath(path, 'layout');
    const failed = result.syncs.filter((item) => !item.ok);
    const message =
      result.applied.length === 0
        ? 'Nothing changed.'
        : `Saved ${result.applied.length} change${result.applied.length === 1 ? '' : 's'} and synced ${result.syncs.length - failed.length} workspace${result.syncs.length - failed.length === 1 ? '' : 's'}${failed.length ? `, ${failed.length} failed` : ''}.`;
    return { ok: failed.length === 0, message, syncs: result.syncs };
  } catch (error) {
    if (error instanceof SwitchValidationError) return { ok: false, message: error.errors.join(' '), syncs: [] };
    return { ok: false, message: error instanceof Error ? error.message : 'Could not apply the changes', syncs: [] };
  }
}

export interface DoctorResult extends ActionResult {
  health: HealthData | null;
}

/** Re-run the system checks behind Settings > Health. */
export async function runDoctor(): Promise<DoctorResult> {
  try {
    await assertLocalRequest();
    const health = await readHealth();
    revalidatePath('/settings/health');
    return { ok: health.counts.fail === 0, message: `${health.counts.ok} ok, ${health.counts.warn} warnings, ${health.counts.fail} failed.`, health };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Doctor failed', health: null };
  }
}

/** Turns session content recording on or off for one repo. Off keeps only metadata from now on; stored content stays until purged. */
export async function setContentRecording(workspaceId: string, on: boolean): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    assertWorkspaceId(workspaceId);
    setWorkspaceContent(workspaceId, on ? 'on' : 'off');
    revalidatePath('/settings/privacy');
    revalidatePath('/sessions');
    return { ok: true, message: `Session content is ${on ? 'on' : 'off'} for ${workspaceId}.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the content switch' };
  }
}

/** Turns the machine telemetry switch on or off: creates or removes `<ACC_HOME>/telemetry.on`, which hooks and the MCP server read. Same as `acc telemetry on|off`. */
export async function setTelemetryEnabled(on: boolean): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    setTelemetry(on === true);
    revalidatePath('/settings/privacy');
    revalidatePath('/sessions');
    return { ok: true, message: `Telemetry is ${on ? 'on' : 'off'}.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the telemetry switch' };
  }
}

/** Turns `experimental.acp` on or off. Off hides the Agents page and the approval badge; running sessions are not stopped. */
export async function setExperimentalAcp(on: boolean): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    setAcpEnabled(on === true);
    // The sidebar belongs to the layout, so it is refreshed too.
    revalidatePath('/', 'layout');
    return { ok: true, message: `Agent sessions over ACP are ${on ? 'on' : 'off'}.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the setting' };
  }
}

/** The most agent processes ACC runs at once, child sessions counted. A whole number from 1 to 20. */
export async function setAgentLimit(value: number): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    setAcpMaxHosts(value);
    revalidatePath('/settings', 'layout');
    return { ok: true, message: `ACC runs at most ${value} agents at once.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the limit' };
  }
}

/** Archive ended Agents-page sessions after this many days; 0 turns it off. */
export async function setAutoArchiveDays(value: number): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    setAcpAutoArchiveDays(value);
    revalidatePath('/settings', 'layout');
    revalidatePath('/console');
    return { ok: true, message: value === 0 ? 'Sessions are no longer archived by themselves.' : `Ended sessions are archived after ${value} days.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the setting' };
  }
}

/**
 * Handoff switches (Settings > Privacy). `workspaceId` is a repo id, or `*` for every repo. Off for a repo stops new handoffs
 * and removes the stored one; the global inject switch off stops printing it into new sessions everywhere.
 */
export async function setHandoffSwitch(workspaceId: string, key: 'enabled' | 'inject', on: boolean): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    const global = workspaceId === '*';
    if (!global) assertWorkspaceId(workspaceId);
    // The global switch on means "back to the defaults", not "on for every repo".
    const value = global ? (on ? 'inherit' : 'off') : on ? 'on' : 'off';
    if (!(await writeViaServer((client) => client.api.v1.settings.$post({ json: { op: 'handoff-switch', workspaceId, key, value } })))) {
      const db = openDatabase(path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db'));
      try {
        setHandoffSetting(db, workspaceId, key, value);
      } finally {
        closeDatabase(db);
      }
    }
    ingestNow({ autoPrune: false, handoff: 'always' });
    revalidatePath('/settings/privacy');
    revalidatePath('/threads');
    revalidatePath('/sessions');
    return { ok: true, message: `Handoff ${key === 'inject' ? 'inject ' : ''}is ${on ? 'on' : 'off'} for ${global ? 'every repo' : workspaceId}.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the handoff switch' };
  }
}

/** Tool that writes the handoff narrative for `acc handoff write --summarize` (Settings > Privacy). Every repo; Kiro is the default. */
export async function setHandoffSummarizer(tool: string): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    if (tool !== 'kiro' && tool !== 'cursor' && tool !== 'off') throw new Error('Pick kiro, cursor or off.');
    // Kiro is the default, so choosing it removes the override.
    const stored = tool === 'kiro' ? 'inherit' : tool;
    if (!(await writeViaServer((client) => client.api.v1.settings.$post({ json: { op: 'handoff-summarizer', value: stored } })))) {
      const db = openDatabase(path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db'));
      try {
        setHandoffSummarizeTool(db, '*', stored);
      } finally {
        closeDatabase(db);
      }
    }
    revalidatePath('/settings/privacy');
    return { ok: true, message: tool === 'off' ? 'Handoff summaries by an LLM are off.' : `Handoff summaries are written by ${tool}.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the summary tool' };
  }
}

const flowDefaultSchema = z.object({ step: z.enum(FLOW_CORE_STEPS), enabled: z.boolean() });

/**
 * Change ACC's default for one core Spec Kit step. Specs with their own choice keep it; every other spec follows the new
 * default. Stored in acc.db only: nothing is written to Spec Kit.
 */
export async function setFlowDefaultSwitch(input: { step: string; enabled: boolean }): Promise<{ ok: boolean; message: string }> {
  try {
    await assertLocalRequest();
    const parsed = flowDefaultSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    const value = parsed.data.enabled ? 'on' : 'off';
    if (!(await writeViaServer((client) => client.api.v1.settings.$post({ json: { op: 'flow-default', step: parsed.data.step, value } })))) {
      const db = openDatabase(path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db'));
      try {
        setFlowDefault(db, parsed.data.step, value);
      } finally {
        closeDatabase(db);
      }
    }
    revalidatePath('/settings/speckit');
    revalidatePath('/library/speckit/specs/[workspace]/[feature]', 'page');
    return { ok: true, message: parsed.data.enabled ? `${parsed.data.step} is on by default` : `${parsed.data.step} is off by default` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not save' };
  }
}
