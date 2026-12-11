import 'server-only';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  readMcpDataCore,
  readSpeckitDataCore,
  readSpeckitExtensionsCore,
  readTargetsDataCore,
  resolveAccRoot,
  type McpData,
  type SpeckitData,
  type SpeckitExtension,
  type TargetsData,
} from '@acc/cli';
import { loadRegistry } from '@acc/core';
import { readDashboard } from './dashboard';
import { measureMcpRead } from './mcp-read-measurement';
import { readViaServer } from './read-mode';
import { measureSpeckitRead } from './speckit-read-measurement';
import { measureTargetsRead } from './targets-read-measurement';

/*
 * Read helpers for the Targets, MCP & Hooks, Spec Kit, Workflow and Agent console pages. Server only.
 * Shaping lives in @acc/cli (`integrations-data.ts`) so the local server answers with the same payload.
 * In ACC_READ_MODE=server each read asks the server first and falls back to a direct read.
 */

export {
  ago,
  type HookAdapterRow,
  type HookRow,
  type MatrixCell,
  type McpAdapterCol,
  type McpData,
  type McpServerRow,
  type Row,
  type SpecInfo,
  type SpeckitConstitution,
  type SpeckitData,
  type SpeckitExtension,
  type SpeckitSpecRow,
  type SpeckitWorkspace,
  type TargetCard,
  type TargetsData,
} from '@acc/cli';

function accRoot() {
  return resolveAccRoot(process.cwd());
}

function accHome() {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

/** "today 09:12", "yesterday 15:40", "3 days ago" (workflow.html / speckit.html wording). */
export function when(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const startToday = new Date(now);
  startToday.setHours(0, 0, 0, 0);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const days = Math.floor((startToday.getTime() - ms) / 86_400_000) + 1;
  if (ms >= startToday.getTime()) return `today ${hm}`;
  if (days <= 1) return `yesterday ${hm}`;
  return `${days} days ago`;
}

export async function readTargetsData(): Promise<TargetsData> {
  const served = await readViaServer<TargetsData>((client) => client.api.v1.integrations.targets.$get());
  if (served) return served;
  return measureTargetsRead(async (count) => readTargetsDataCore({ root: accRoot(), home: accHome(), dash: await readDashboard() }, count));
}

export async function readMcpData(): Promise<McpData> {
  const served = await readViaServer<McpData>((client) => client.api.v1.integrations.mcp.$get());
  if (served) return served;
  return measureMcpRead(async (count) => readMcpDataCore({ root: accRoot(), home: accHome(), dash: await readDashboard() }, count));
}

export async function readSpeckitData(): Promise<SpeckitData> {
  const served = await readViaServer<SpeckitData>((client) => client.api.v1.speckit.$get());
  if (served) return served;
  return measureSpeckitRead(async (count) => readSpeckitDataCore({ root: accRoot(), home: accHome(), dash: await readDashboard() }, count));
}

/** Spec Kit extensions kept in registry/speckit/extensions/<id>/. */
export async function readSpeckitExtensions(): Promise<SpeckitExtension[]> {
  const served = await readViaServer<SpeckitExtension[]>((client) => client.api.v1.speckit.extensions.$get());
  if (served) return served;
  return readSpeckitExtensionsCore(accRoot());
}

/* ---------------------------------------------------------------- console */

export interface ConsoleData {
  repos: string[];
  prompts: { id: string; body: string }[];
}

export async function readConsoleData(): Promise<ConsoleData> {
  const dash = await readDashboard();
  let prompts: ConsoleData['prompts'] = [];
  const served = await readViaServer<{ prompts: { id: string; body: string }[] }>((client) => client.api.v1.library.prompts.$get());
  if (served) return { repos: dash.repos.map((repo) => repo.id), prompts: served.prompts.map((prompt) => ({ id: prompt.id, body: prompt.body.trim() })) };
  try {
    prompts = loadRegistry(accRoot()).prompts.map((prompt) => ({ id: prompt.id, body: prompt.body.trim() }));
  } catch {
    prompts = [];
  }
  return { repos: dash.repos.map((repo) => repo.id), prompts };
}
