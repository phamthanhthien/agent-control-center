import { primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  path: text('path').notNull(),
  profileId: text('profile_id'),
  delivery: text('delivery').notNull(),
  contentMode: text('content_mode').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const syncRuns = sqliteTable('sync_runs', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  machineId: text('machine_id').notNull(),
  rulesVersion: text('rules_version').notNull(),
  contentMode: text('content_mode').notNull(),
  result: text('result').notNull(),
  startedAt: text('started_at').notNull(),
  finishedAt: text('finished_at'),
});

export const managedFiles = sqliteTable(
  'managed_files',
  {
    workspaceId: text('workspace_id').notNull(),
    path: text('path').notNull(),
    targetId: text('target_id').notNull(),
    syncRunId: text('sync_run_id').notNull(),
    scope: text('scope').notNull(),
    hash: text('hash').notNull(),
    status: text('status').notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.path] })]
);
