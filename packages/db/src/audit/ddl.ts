/**
 * Results of the rules audit (docs/design/rules-audit.md §3.6): one row per statement and workspace. `workspace_id` is the
 * empty string for the global audit, so it can be part of the key. `finding_json` is a `Finding` of `@acc/core`.
 * The rows are derived data: a re-run rebuilds them, so a workspace merge leaves them behind (`MERGE_DROPPED`).
 */
export const AUDIT_DDL = `
CREATE TABLE IF NOT EXISTS rule_audit_findings (
  statement_id text NOT NULL,
  workspace_id text NOT NULL,
  rule_id text NOT NULL,
  verdict text NOT NULL,
  finding_json text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'dismissed', 'done')),
  facts_hash text NOT NULL,
  updated_at text NOT NULL,
  PRIMARY KEY (statement_id, workspace_id)
);
CREATE INDEX IF NOT EXISTS rule_audit_findings_rule ON rule_audit_findings (workspace_id, rule_id);
`;
