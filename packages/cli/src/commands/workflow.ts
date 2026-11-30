import path from 'node:path';
import { readSpecFeatures, type SpecFeature } from '@acc/core';
import { listWorkspaces, type WorkspaceRef } from '../hooks/hooks.js';
import { parseArgs } from '../args.js';

export interface WorkflowWorkspace {
  workspaceId: string;
  path: string;
  features: SpecFeature[];
}

function inside(base: string, target: string): boolean {
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Spec Kit features per workspace. `name` is a workspace id or a path; without it, the workspace around `cwd`, else every registered one. */
export async function workflowStatus(name: string | undefined, cwd: string = process.cwd()): Promise<WorkflowWorkspace[]> {
  const known = await listWorkspaces();
  let picked: WorkspaceRef[];
  if (name) {
    const resolved = path.resolve(cwd, name);
    const match = known.find((item) => item.id === name) ?? known.find((item) => path.resolve(item.path) === resolved);
    picked = match ? [match] : [{ id: path.basename(resolved), path: resolved, delivery: 'local' }];
  } else {
    const around = known.filter((item) => inside(item.path, cwd)).sort((a, b) => b.path.length - a.path.length)[0];
    picked = around ? [around] : known;
  }
  return picked.map((item) => ({ workspaceId: item.id, path: item.path, features: readSpecFeatures(item.path) }));
}

export function formatWorkflow(rows: WorkflowWorkspace[]): string {
  if (rows.length === 0) return 'no workspaces';
  const lines: string[] = [];
  for (const row of rows) {
    lines.push(row.workspaceId);
    if (row.features.length === 0) lines.push('  no Spec Kit features (specs/ is empty or missing)');
    for (const feature of row.features) {
      const tasks = feature.tasksTotal > 0 ? `${feature.tasksDone}/${feature.tasksTotal} tasks` : 'no tasks';
      lines.push(`  ${feature.featureId.padEnd(28)} ${feature.stage.padEnd(10)} ${tasks.padEnd(14)} ${feature.name}`);
    }
  }
  return lines.join('\n');
}

/** `acc workflow status [workspace] [--json]` */
export async function workflowCommand(args: string[]): Promise<string> {
  const parsed = parseArgs(args);
  if ((parsed.positional[0] ?? 'status') !== 'status') throw new Error('Usage: acc workflow status [workspace] [--json]');
  const rows = await workflowStatus(parsed.positional[1]);
  return parsed.flags.json === true ? JSON.stringify(rows, null, 2) : formatWorkflow(rows);
}
