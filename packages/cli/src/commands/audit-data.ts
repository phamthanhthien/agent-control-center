import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { workspacePath } from './rulesScan.js';
import { scanWorkspace, auditRules, loadProjectRules, parseRule, projectRuleFiles, rankFindings, removeStatement, summarizeFindings } from '@acc/core';
import { FindingNotFoundError, closeDatabase, dismissFinding, listFindings, openDatabase, readLoadOverrides, type AccDatabase } from '@acc/db';
import type { AuditQuery, AuditRow, AuditServices, AuditView, CorrectionsQuery, CorrectionsView, ShortenView } from '@acc/server/audit';
import { applyBudgetChange } from '../budget/service.js';
import { accHome, resolveAccRoot } from './engine.js';
import { rulesAudit } from './rules-audit.js';
import { rulesCorrections } from './rules-corrections.js';

/*
 * The services behind the Audit tab of Library > Rules (docs/design/rules-audit.md A6): the findings `acc rules audit` stored,
 * a run of the audit, dismissing a finding, the corrections list and the two actions the view offers on a finding that is
 * enforced (load the rule on demand, cut the statement out of a project rule). Each call opens its own connection to
 * `<home>/acc.db` and closes it, like the CLI commands they share code with.
 */

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function withDb<T>(home: string, work: (db: AccDatabase) => T): T | null {
  const file = path.join(home, 'acc.db');
  if (!existsSync(file)) return null;
  const db = openDatabase(file);
  try {
    return work(db);
  } finally {
    closeDatabase(db);
  }
}

/** A path with the home folder written as `~`, forward slashes. */
function shown(file: string): string {
  const home = homedir();
  const relative = path.relative(home, file);
  const inside = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  return (inside ? `~/${relative}` : file).split(path.sep).join('/');
}

function projectRuleIds(start: string, workspace: string | null): string[] {
  try {
    return loadProjectRules(resolveAccRoot(start))
      .filter((rule) => !workspace || rule.workspaceId === workspace)
      .map((rule) => rule.id);
  } catch {
    return [];
  }
}

/** The stored findings of a workspace (or the global audit), ranked, with the data the view needs around them. */
export function readAuditView(query: AuditQuery, home: string = accHome(), start: string = process.cwd()): AuditView {
  const stored = withDb(home, (db) => ({
    rows: listFindings(db, { workspaceId: query.workspace, ...(query.rule ? { ruleId: query.rule } : {}) }),
    workspaces: (db.$sqlite.prepare('SELECT id FROM workspaces ORDER BY id').all() as { id: string }[]).map((row) => row.id),
    onDemand: query.workspace ? readLoadOverrides(db, query.workspace).flatMap((entry) => (entry.kind === 'rule' ? [entry.artifactId] : [])) : [],
  }));
  const status = new Map((stored?.rows ?? []).map((row) => [row.finding.statementId, row.status] as const));
  const findings: AuditRow[] = rankFindings((stored?.rows ?? []).map((row) => row.finding)).map((finding) => ({
    ...finding,
    status: status.get(finding.statementId) ?? 'open',
  }));
  return {
    workspace: query.workspace,
    workspaces: stored?.workspaces ?? [],
    findings,
    summary: summarizeFindings(findings),
    checkedAt: (stored?.rows ?? []).reduce<string | null>((latest, row) => (latest === null || row.updatedAt > latest ? row.updatedAt : latest), null),
    stored: stored !== null,
    projectRules: projectRuleIds(start, query.workspace),
    onDemand: stored?.onDemand ?? [],
  };
}

export interface ProjectRuleTarget {
  file: string;
  display: string;
  source: string;
}

/** The file of a project rule of a workspace, or why there is none. Rules of the old `registry/project/` folder are not written. */
export function findProjectRule(root: string, ruleId: string, workspace: string): ProjectRuleTarget | string {
  let sawOther = false;
  for (const item of projectRuleFiles(root)) {
    let source: string;
    try {
      source = readFileSync(item.file, 'utf8');
    } catch {
      continue;
    }
    let id: string;
    try {
      id = parseRule(source, item.display).id;
    } catch {
      continue;
    }
    if (id !== ruleId) continue;
    if (item.workspaceId !== workspace) {
      sawOther = true;
      continue;
    }
    if (item.legacy) return `${ruleId} is in the old registry/project folder: run acc rules migrate first.`;
    return { file: item.file, display: shown(item.file), source };
  }
  return sawOther
    ? `${ruleId} is a project rule of another workspace.`
    : `${ruleId} is not a project rule of ${workspace}. Registry and library rules are edited in their own files.`;
}

/** The audit services of the dashboard server for an ACC home. */
export function createAuditServices(home: string = accHome(), start: () => string = () => process.cwd()): AuditServices {
  return {
    read: async (query) => readAuditView(query, home, start()),
    run: async (query) => {
      try {
        await rulesAudit(
          { resolve: query.resolve, ...(query.workspace ? { workspace: query.workspace } : {}), ...(query.rule ? { rule: query.rule } : {}), start: start() },
          home
        );
        return { ok: true, view: readAuditView(query, home, start()) };
      } catch (error) {
        return { ok: false, message: message(error, 'The audit failed.') };
      }
    },
    dismiss: async (statementId, workspace) => {
      try {
        const done = withDb(home, (db) => dismissFinding(db, statementId, workspace));
        if (done === null) return { ok: false, message: 'No ACC database yet: nothing to dismiss. Run the audit first.' };
        return { ok: true };
      } catch (error) {
        if (error instanceof FindingNotFoundError) return { ok: false, message: error.message };
        throw error;
      }
    },
    corrections: async (query: CorrectionsQuery): Promise<CorrectionsView> => {
      const report = rulesCorrections({ workspace: query.workspace, rule: query.rule, since: query.since, limit: 200 }, home);
      return { corrections: report.corrections, byRule: report.byRule };
    },
    onDemand: async (rule, workspace) => {
      try {
        const applied = await applyBudgetChange(workspace, { action: 'on-demand', kind: 'rule', id: rule }, { accRoot: resolveAccRoot(start()) });
        return { ok: true, message: applied.message };
      } catch (error) {
        return { ok: false, message: message(error, 'The change failed.') };
      }
    },
    shorten: async ({ rule, statementId, workspace, apply }) => {
      try {
        const target = findProjectRule(resolveAccRoot(start()), rule, workspace);
        if (typeof target === 'string') return { ok: false, message: target };
        const cut = removeStatement(target.source, rule, statementId);
        if (!cut) return { ok: false, message: `${statementId} cannot be cut out automatically. Edit ${target.display} by hand.` };
        const parsed = parseRule(target.source, target.display);
        const facts = scanWorkspace(workspacePath(start(), workspace), workspace);
        const current = auditRules({ rules: [parsed], workspaceId: workspace, facts }).find((item) => item.statementId === statementId);
        const stored = readAuditView({ workspace, rule }, home, start()).findings.find((item) => item.statementId === statementId);
        // A flat config was resolved during an earlier opt-in run. Never execute it while previewing a cut.
        const finding = current?.verdict === 'partly' && current.basis.includes('flat config not read') ? stored : current;
        if (finding?.verdict !== 'enforced' || !finding.enforcedBy?.length)
          return { ok: false, message: 'Run the audit and confirm enforcement before shortening.' };
        const refs = [...(parsed.enforcedBy ?? [])];
        for (const ref of finding.enforcedBy) if (!refs.some((item) => item.kind === ref.kind && item.ref === ref.ref)) refs.push(ref);
        const added = 'enforcedBy: ' + JSON.stringify(refs);
        const updated = cut.text.replace(/^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/, (_match, open: string, header: string, close: string) => {
          const doc = parseDocument(header);
          doc.set('enforcedBy', refs);
          return (
            open +
            doc
              .toString()
              .trimEnd()
              .replace(/\n/g, open.includes('\r') ? '\r\n' : '\n') +
            close
          );
        });
        if (!parseRule(updated, target.display).enforcedBy?.length) throw new Error('Cannot update enforcedBy.');
        if (apply) {
          writeFileSync(target.file, updated);
          // The stored finding is for a statement that no longer exists: look at the rule again.
          await rulesAudit({ workspace, rule, start: start() }, home).catch(() => undefined);
        }
        const shorten: ShortenView = { ruleId: rule, statementId, path: target.display, startLine: cut.startLine, added, removed: cut.removed, applied: apply };
        return { ok: true, shorten };
      } catch (error) {
        return { ok: false, message: message(error, 'The rule could not be shortened.') };
      }
    },
  };
}
