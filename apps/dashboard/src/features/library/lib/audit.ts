import type { AuditRow, AuditView, CorrectionRow, Suggestion, Verdict } from '@acc/server-client/browser';

/* Pure helpers of the rules audit view (Library > Rules > Audit and the Audit section of a rule page). */

export const VERDICTS: readonly Verdict[] = ['conflict', 'enforceable', 'partly', 'enforced', 'prose'];

/** Status colors of design-system.md A2.4 and an icon for each verdict, so color is never the only signal. */
export const VERDICT_CHIP: Record<Verdict, { kind: 'error' | 'primary' | 'drift' | 'synced' | 'disabled'; icon: 'x' | 'wand' | 'alert' | 'check' | 'minus' }> =
  {
    conflict: { kind: 'error', icon: 'x' },
    enforceable: { kind: 'primary', icon: 'wand' },
    partly: { kind: 'drift', icon: 'alert' },
    enforced: { kind: 'synced', icon: 'check' },
    prose: { kind: 'disabled', icon: 'minus' },
  };

/** `acc rules audit dismiss <id>`, the CLI twin of the Dismiss action. */
export function dismissCommand(statementId: string, workspace: string | null): string {
  return `acc rules audit dismiss ${statementId}${workspace ? ` --workspace ${workspace}` : ''}`;
}

/** `acc budget on-demand rule <id> --workspace <ws>`, the CLI twin of Load on demand. */
export function onDemandCommand(rule: string, workspace: string): string {
  return `acc budget on-demand rule ${rule} --workspace ${workspace}`;
}

/** The findings a person still has to look at: dismissed ones are counted, not listed. */
export function splitDismissed(findings: AuditRow[]): { shown: AuditRow[]; dismissed: AuditRow[] } {
  return { shown: findings.filter((row) => row.status !== 'dismissed'), dismissed: findings.filter((row) => row.status === 'dismissed') };
}

/** Findings that go with a verdict filter (`null`: all of them). */
export function byVerdict(findings: AuditRow[], verdict: Verdict | null): AuditRow[] {
  return verdict ? findings.filter((row) => row.verdict === verdict) : findings;
}

/** Whether "Shorten rule" applies: the repo enforces the statement and the rule is a project rule the view can write. */
export function canShorten(view: AuditView, row: AuditRow): boolean {
  return view.workspace !== null && row.verdict === 'enforced' && row.status !== 'dismissed' && view.projectRules.includes(row.ruleId);
}

/**
 * Whether "Load on demand" applies to a rule: a workspace is picked, every statement of the rule that the audit found is
 * enforced, and the rule does not load on demand there already.
 */
export function canLoadOnDemand(view: AuditView, ruleId: string): boolean {
  if (view.workspace === null || view.onDemand.includes(ruleId)) return false;
  const statements = view.findings.filter((row) => row.ruleId === ruleId);
  return statements.length > 0 && statements.every((row) => row.verdict === 'enforced');
}

/** The prompt "Hand to agent" starts a session with: the exact file, snippet and command of the suggestion. */
export function handoffPrompt(row: Pick<AuditRow, 'ruleId' | 'text' | 'verdict'>, suggestion: Suggestion): string {
  const lines = [
    'Add a check to this repo so one rule no longer depends on an agent remembering it.',
    '',
    `Rule: ${row.ruleId}`,
    `Statement: ${row.text}`,
    `Check: ${suggestion.title} (${suggestion.kind})`,
    `File: ${suggestion.file}`,
    '',
    'Add this to the file, in its own syntax, and keep what is already there:',
    '',
    suggestion.snippet,
  ];
  if (suggestion.needs?.length) lines.push('', `Packages it needs: ${suggestion.needs.join(', ')}`);
  lines.push(
    '',
    suggestion.verify ? `Then run \`${suggestion.verify}\` and report the result.` : 'Then run the repo checks that cover the change and report the result.',
    `Change only ${suggestion.file}${suggestion.needs?.length ? ' and the package manifest for the packages above' : ''}. Do not edit the rule text.`
  );
  return lines.join('\n');
}

/** Branch of the worktree a handed-over finding is worked on: "acc/audit-<rule>-<hash of the statement>", safe for git. */
export function handoffBranch(row: Pick<AuditRow, 'ruleId' | 'statementId'>): string {
  const slug =
    row.ruleId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'rule';
  const hash = row.statementId
    .slice(row.statementId.indexOf('#') + 1)
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase()
    .slice(0, 10);
  return `acc/audit-${slug}${hash ? `-${hash}` : ''}`;
}

/** The suggestion a finding is handed to an agent with: the first one that names a file. */
export function handoffSuggestion(row: Pick<AuditRow, 'suggestions'>): Suggestion | null {
  return row.suggestions.find((item) => item.file.trim() !== '' && item.snippet.trim() !== '') ?? null;
}

/** The Sessions detail page of a correction's session, or null when it has none. */
export function sessionHref(correction: Pick<CorrectionRow, 'sessionId'>): string | null {
  return correction.sessionId ? `/sessions/${encodeURIComponent(correction.sessionId)}` : null;
}

/** Lines of a diff for the confirm dialog: the removed lines with `-`, from the line of the file they are on. */
export function removedDiff(removed: string[], startLine: number): { line: number; text: string }[] {
  return removed.map((text, index) => ({ line: startLine + index, text: `- ${text}` }));
}
