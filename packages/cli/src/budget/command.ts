import { existsSync } from 'node:fs';
import path from 'node:path';
import { BUDGET_PARTS, DEFAULT_THRESHOLDS, THRESHOLD_KEYS, type BudgetThresholds } from '@acc/core';
import { closeDatabase, openDatabase, readBudgetThresholds, resetBudgetThresholds, setBudgetThreshold } from '@acc/db';
import { flagValues, parseArgs } from '../args.js';
import { accHome } from '../commands/engine.js';
import { readWorkspace } from '../commands/workspace.js';
import { askYesNo } from '../commands/toolsCommand.js';
import { applyBudgetChange, budgetReport, previewBudgetChange, type BudgetAction, type BudgetChange, type BudgetReport } from './service.js';

export const BUDGET_USAGE = `Usage:
  acc budget [workspace] [--agent <id>] [--json] [--fresh]   tokens ACC puts into each agent's context, by part, and the heaviest items
  acc budget on-demand <rule|skill> <id> [--workspace <id>] [--yes]   stop writing the file; the agent loads it through the ACC MCP server
  acc budget restore <rule|skill> <id> [--workspace <id>] [--yes]     write the file again
  acc budget disable <rule|skill> <id> [--workspace <id>] [--yes]     switch it off for this workspace
  acc budget thresholds [--set rules=5000 --set total=15000] [--reset]   show or edit the limits (0 switches one off)
`;

const PART_LABEL: Record<(typeof BUDGET_PARTS)[number], string> = {
  rules: 'rules',
  skills: 'skills',
  mcp: 'mcp',
  memory: 'memory',
  handoff: 'handoff',
};

function resolveWorkspaceId(flag: string | undefined): string {
  const target = flag ?? process.cwd();
  const byId = readWorkspace(target);
  if (byId) return byId.id;
  const full = path.resolve(/*turbopackIgnore: true*/ target);
  const file = path.join(accHome(), 'acc.db');
  if (existsSync(file)) {
    const db = openDatabase(file);
    try {
      const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[];
      const row = rows.find((item) => path.resolve(item.path) === full);
      if (row) return row.id;
    } finally {
      closeDatabase(db);
    }
  }
  throw new Error(`Unknown workspace: ${target}. Register it first with acc sync <repo>.`);
}

const n = (value: number): string => value.toLocaleString('en-US');

export function formatBudget(report: BudgetReport, agentFilter?: string): string {
  const lines = [`Context budget of ${report.workspaceId} (${report.contentMode}, ${report.estimator}, estimated tokens)`];
  for (const agent of report.agents.filter((entry) => !agentFilter || entry.agentId === agentFilter)) {
    lines.push('', `${agent.agentId}  total ${n(agent.total)}${agent.levels.total === 'ok' ? '' : `  [${agent.levels.total}]`}`);
    lines.push(`  ${BUDGET_PARTS.map((part) => `${PART_LABEL[part]} ${n(agent.parts[part])}`).join('  ')}`);
    for (const warning of agent.warnings)
      lines.push(
        warning.code === 'bundle'
          ? `  warn ${warning.bundle} gives ${warning.count} skills (limit ${warning.limit})`
          : `  warn ${warning.code} ${n(warning.tokens)} of ${n(warning.limit)} (${warning.level})`
      );
    for (const item of agent.items.slice(0, 10)) {
      const used =
        item.kind === 'rule' || item.kind === 'skill'
          ? item.lastUsedAt
            ? `used ${item.lastUsedAt.slice(0, 10)}`
            : item.neverUsed
              ? 'never used'
              : 'no use recorded'
          : '';
      lines.push(`  ${String(n(item.tokens)).padStart(7)}  ${item.kind.padEnd(10)} ${item.id}${item.estimated ? ' (estimate)' : ''}${used ? `  ${used}` : ''}`);
    }
  }
  if (report.onDemand.length > 0) lines.push('', `On demand here: ${report.onDemand.map((item) => `${item.kind} ${item.id}`).join(', ')}`);
  if (!report.hasCalls) lines.push('', 'No MCP call is recorded for this workspace (turn telemetry on): "never used" cannot be known.');
  return `${lines.join('\n')}\n`;
}

function formatThresholds(values: BudgetThresholds): string {
  return `${THRESHOLD_KEYS.map((key) => `${key} ${values[key]}${values[key] === DEFAULT_THRESHOLDS[key] ? '' : ` (default ${DEFAULT_THRESHOLDS[key]})`}`).join('\n')}\n`;
}

export async function budgetCommand(args: string[], options: { yes: boolean }): Promise<string> {
  const parsed = parseArgs(args, ['workspace', 'agent', 'set']);
  const [first, ...rest] = parsed.positional;
  if (first === 'help') return BUDGET_USAGE;

  if (first === 'thresholds') {
    const file = path.join(accHome(), 'acc.db');
    const db = openDatabase(file);
    try {
      if (parsed.flags.reset === true) resetBudgetThresholds(db);
      for (const pair of flagValues(parsed, 'set')) {
        const [key, value] = pair.split('=');
        if (!(THRESHOLD_KEYS as readonly string[]).includes(key ?? '')) throw new Error(`Unknown limit "${key}". Use ${THRESHOLD_KEYS.join(', ')}.`);
        setBudgetThreshold(db, key as keyof BudgetThresholds, Number(value));
      }
      return formatThresholds(readBudgetThresholds(db));
    } finally {
      closeDatabase(db);
    }
  }

  if (first === 'on-demand' || first === 'restore' || first === 'disable') {
    const [kind, id] = rest;
    if ((kind !== 'rule' && kind !== 'skill') || !id) return BUDGET_USAGE;
    const workspaceId = resolveWorkspaceId(flagValues(parsed, 'workspace')[0]);
    const change: BudgetChange = { action: first as BudgetAction, kind, id };
    const preview = await previewBudgetChange(workspaceId, change);
    const lines = [`${first} ${kind} ${id} in ${workspaceId}:`];
    for (const agent of preview.agents) lines.push(`  ${agent.agentId}: ${n(agent.before)} -> ${n(agent.after)} tokens`);
    for (const file of preview.files) lines.push(`  ${file.status} ${file.path}`);
    const ok = options.yes || (await askYesNo('Apply this and sync the workspace?'));
    if (!ok) return `${lines.join('\n')}\nNot applied${process.stdin.isTTY ? '' : ' (pass --yes to apply)'}.\n`;
    const applied = await applyBudgetChange(workspaceId, change);
    return `${lines.join('\n')}\n${applied.message}\n`;
  }

  const workspaceId = resolveWorkspaceId(parsed.positional[0] ?? flagValues(parsed, 'workspace')[0]);
  const report = await budgetReport(workspaceId, { fresh: parsed.flags.fresh === true });
  return parsed.flags.json === true ? `${JSON.stringify(report, null, 2)}\n` : formatBudget(report, flagValues(parsed, 'agent')[0]);
}
