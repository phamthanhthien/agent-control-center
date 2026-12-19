import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  CORRECTION_WINDOW_DAYS,
  auditRules,
  rankFindings,
  heuristicEstimator,
  factsHash,
  loadRegistry,
  scanWorkspace,
  splitStatements,
  summarizeFindings,
  type AuditSummary,
  type CanonicalRule,
  type Finding,
  type FindingStatus,
  type Verdict,
} from '@acc/core';
import {
  attributeCorrections,
  reviewProvider,
  runProvider,
  readLoadOverrides,
  closeDatabase,
  dismissFinding,
  listCorrections,
  listFindings,
  openDatabase,
  saveFindings,
  type AccDatabase,
  type SaveFindingsResult,
  type StatementRef,
} from '@acc/db';
import { flagValues, type ParsedArgs } from '../args.js';
import { accHome, resolveAccRoot, syncRepo } from './engine.js';
import { resolveLint, reviewUnmatched } from './audit-options.js';
import { workspacePath } from './rulesScan.js';

/*
 * `acc rules audit` (docs/design/rules-audit.md §4.1): each statement of the rules a workspace receives gets a verdict
 * (enforced, enforceable, partly, prose, conflict) and, where a tool could hold it, a suggestion with the exact file and
 * snippet. ACC never writes those files. Results are stored in `rule_audit_findings` when the ACC database exists.
 * Agent review and repository code execution each require explicit opt-in.
 */

export interface AuditOptions {
  /** Workspace id. Left out: the global audit of registry and library rules, with no repo facts. */
  workspace?: string;
  /** Audit this rule only. */
  rule?: string;
  /** Folder to look for the ACC root and the workspace from. Default: the current folder. */
  start?: string;
  now?: number;
  llm?: boolean;
  resolve?: boolean;
}

export interface ReportedFinding extends Finding {
  status: FindingStatus;
}

export interface AuditReport {
  workspaceId: string | null;
  /** Hash of the repo facts the verdicts were computed from. */
  factsHash: string;
  rules: number;
  onDemandSuggestions: string[];
  summary: AuditSummary;
  /** Ranked: conflicts first, then the most corrected, then by verdict and token cost. */
  findings: ReportedFinding[];
  /** What was written to acc.db. All zero when the database does not exist yet. */
  saved: SaveFindingsResult;
  stored: boolean;
}

const NOTHING_SAVED: SaveFindingsResult = { added: 0, updated: 0, keptDismissed: 0, done: 0, removed: 0 };
const DAY = 86_400_000;

function withDatabase<T>(home: string, work: (db: AccDatabase) => T): T | null {
  const file = path.join(home, 'acc.db');
  if (!existsSync(file)) return null;
  const db = openDatabase(file);
  try {
    return work(db);
  } finally {
    closeDatabase(db);
  }
}

/** The rules a workspace receives, read the way `acc sync` selects them. Without a workspace: the registry and library rules. */
async function rulesOf(options: AuditOptions, root: string): Promise<{ rules: CanonicalRule[]; repo: string | null }> {
  if (!options.workspace) return { rules: loadRegistry(root).rules.filter((rule) => !rule.workspaceId), repo: null };
  const repo = workspacePath(options.start ?? process.cwd(), options.workspace);
  const plan = await syncRepo(repo, { dryRun: true, detail: true, accRoot: root, installTools: false, skipTools: true });
  return { rules: plan.selectedRules ?? [], repo };
}

/** Run the audit, store the findings and return them with their status. */
export async function rulesAudit(options: AuditOptions = {}, home: string = accHome()): Promise<AuditReport> {
  const now = options.now ?? Date.now();
  const start = options.start ?? process.cwd();
  const root = resolveAccRoot(start);
  const { rules: all, repo } = await rulesOf({ ...options, start }, root);
  const rules = options.rule ? all.filter((rule) => rule.id === options.rule) : all;
  if (options.rule && rules.length === 0)
    throw new Error(
      `Rule ${options.rule} is not one of the ${all.length} rules ${options.workspace ? `${options.workspace} receives` : 'in the registry and library'}.`
    );
  const facts = repo && options.workspace ? scanWorkspace(repo, options.workspace) : null;
  if (options.resolve) {
    if (!facts || !repo) throw new Error('--resolve requires a workspace and runs repository code.');
    resolveLint(repo, facts);
  }
  const workspaceId = options.workspace ?? null;
  const statements = new Map<string, StatementRef[]>(rules.map((rule) => [rule.id, splitStatements(rule.id, rule.body)]));

  const prepared = withDatabase(home, (db) => {
    const since = new Date(now - CORRECTION_WINDOW_DAYS * DAY).toISOString();
    const corrections = listCorrections(db, { ...(workspaceId ? { workspaceId } : {}), since, limit: 1000 });
    return attributeCorrections(corrections, statements);
  });
  let findings = auditRules({
    rules: rules.map((rule) => ({ id: rule.id, body: rule.body })),
    facts,
    workspaceId,
    corrections: prepared ?? [],
    now,
  });
  if (options.llm) {
    findings = reviewUnmatched(findings, facts, (prompt) => {
      const provider = existsSync(path.join(home, 'acc.db')) ? withDatabase(home, (db) => reviewProvider(db, workspaceId)) : 'kiro';
      if (!provider) throw new Error('LLM provider disabled.');
      const result = runProvider(provider, prompt);
      if (!result.ok) throw new Error('Audit review failed with ' + provider);
      return result.stdout;
    });
    findings = rankFindings(findings, new Map(rules.map((rule) => [rule.id, heuristicEstimator.estimate(rule.body)])));
  }
  const loaded = new Set(
    workspaceId
      ? withDatabase(home, (db) =>
          readLoadOverrides(db, workspaceId)
            .filter((row) => row.kind === 'rule')
            .map((row) => row.artifactId)
        )
      : []
  );
  const hash = factsHash(facts);
  const saved = withDatabase(home, (db) => {
    const result = saveFindings(db, { workspaceId, findings, factsHash: hash, scope: options.rule ? [options.rule] : 'all', now });
    const status = new Map(listFindings(db, { workspaceId }).map((item) => [item.finding.statementId, item.status] as const));
    return { result, status };
  });
  return {
    workspaceId,
    factsHash: hash,
    rules: rules.length,
    onDemandSuggestions: workspaceId
      ? rules.flatMap(({ id }) => {
          const rows = findings.filter((item) => item.ruleId === id);
          return !loaded.has(id) && rows.length && rows.every((item) => item.verdict === 'enforced') ? [id] : [];
        })
      : [],
    summary: summarizeFindings(findings),
    findings: findings.map((finding) => ({ ...finding, status: saved?.status.get(finding.statementId) ?? 'open' })),
    saved: saved?.result ?? NOTHING_SAVED,
    stored: saved !== null,
  };
}

const ORDER: Verdict[] = ['conflict', 'enforceable', 'partly', 'enforced', 'prose'];

function clip(text: string, max = 110): string {
  return text.length > max ? `${text.slice(0, max - 3).trimEnd()}...` : text;
}

function indent(text: string, pad: string): string {
  return text
    .split('\n')
    .map((line) => `${pad}${line}`)
    .join('\n');
}

/** Text for people: the summary, one block per finding with a suggestion, one line per prose statement. Dismissed findings are counted, not listed. */
export function formatAudit(report: AuditReport): string {
  const where = report.workspaceId ?? 'registry and library rules (no repo facts)';
  const visible = report.findings.filter((finding) => finding.status !== 'dismissed');
  const dismissed = report.findings.length - visible.length;
  if (report.findings.length === 0) return `audit ${where}: ${report.rules} rule${report.rules === 1 ? '' : 's'}, no statements to audit.`;
  const { byVerdict } = report.summary;
  const lines = [
    `audit ${where}: ${report.summary.total} statements in ${report.rules} rule${report.rules === 1 ? '' : 's'}`,
    `  ${ORDER.map((verdict) => `${verdict} ${byVerdict[verdict]}`).join(', ')}`,
  ];
  if (byVerdict.enforced > 0) lines.push(`  enforced statements still cost about ${report.summary.enforcedTokens} tokens in every session`);
  for (const id of report.onDemandSuggestions) lines.push('  suggest: acc budget on-demand rule ' + id + ' --workspace ' + report.workspaceId);
  const prose = visible.filter((finding) => finding.verdict === 'prose');
  const rest = visible.filter((finding) => finding.verdict !== 'prose');
  for (const finding of rest) {
    lines.push('');
    const corrected =
      finding.corrections > 0 ? `, corrected ${finding.corrections} time${finding.corrections === 1 ? '' : 's'} in ${CORRECTION_WINDOW_DAYS} days` : '';
    lines.push(`${finding.verdict.padEnd(12)} ${finding.statementId}${finding.status === 'open' ? '' : ` [${finding.status}]`}${corrected}`);
    lines.push(`  ${clip(finding.text)}`);
    if (finding.enforcedBy) lines.push('  shorten: enforcedBy: ' + JSON.stringify(finding.enforcedBy));
    if (finding.source === 'llm') lines.push('  LLM confidence: ' + finding.confidence);
    if (finding.basis.length > 0) lines.push(`  basis: ${finding.basis.join('; ')}`);
    for (const item of finding.suggestions) {
      lines.push(`  suggest [${item.kind}] ${item.title} -> ${item.file}`);
      lines.push(indent(item.snippet, '    '));
      if (item.needs?.length) lines.push(`    needs: ${item.needs.join(', ')}`);
      if (item.verify) lines.push(`    verify: ${item.verify}`);
    }
  }
  if (prose.length > 0) {
    lines.push('', `prose (${prose.length}): no check found, the rule text stays`);
    for (const finding of prose) lines.push(`  ${finding.statementId}  ${clip(finding.text, 90)}`);
  }
  if (dismissed > 0) lines.push('', `${dismissed} dismissed (shown with --json)`);
  if (!report.stored) lines.push('', 'Nothing was stored: acc.db does not exist yet (run acc init).');
  return lines.join('\n');
}

/** Text printed by `acc rules audit` for parsed arguments. `parsed.positional` is `['audit', ...]`. */
export async function rulesAuditCommand(parsed: ParsedArgs, home: string = accHome()): Promise<string> {
  const [, first, second] = parsed.positional;
  if (first === 'dismiss') {
    if (!second) throw new Error('Usage: acc rules audit dismiss <statement-id> [--workspace <id>]');
    const workspace = flagValues(parsed, 'workspace')[0];
    const key = withDatabase(home, (db) => dismissFinding(db, second, workspace));
    if (key === null) throw new Error('No ACC database yet: nothing to dismiss. Run acc rules audit first.');
    return `dismissed ${second}${key ? ` in ${key}` : ''}`;
  }
  const report = await rulesAudit(
    {
      llm: parsed.flags.llm === true,
      resolve: parsed.flags.resolve === true,
      workspace: first ?? flagValues(parsed, 'workspace')[0],
      rule: flagValues(parsed, 'rule')[0],
    },
    home
  );
  return parsed.flags.json === true ? JSON.stringify(report, null, 2) : formatAudit(report);
}
