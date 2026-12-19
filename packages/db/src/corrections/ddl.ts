/**
 * Corrections (docs/design/rules-audit.md §2.3): a person told an agent "that was wrong, this is right". One row per
 * correction, tied to the rule it concerns when there is one. `statement_id` stays empty until the audit (phase 2) splits
 * rules into statements. Retention follows the session telemetry window (`pruneTelemetry`).
 */
export const CORRECTIONS_DDL = `
CREATE TABLE IF NOT EXISTS rule_corrections (
  id text PRIMARY KEY NOT NULL,
  workspace_id text,
  session_id text,
  rule_id text,
  statement_id text,
  wrong text NOT NULL,
  right text NOT NULL,
  paths_json text,
  method text NOT NULL CHECK (method IN ('tool', 'prompt', 'detected')),
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS rule_corrections_rule ON rule_corrections (rule_id, created_at);
`;
