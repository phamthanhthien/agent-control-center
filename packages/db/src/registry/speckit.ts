import type { SpeckitInstall, SpeckitSkill } from '@acc/core';
import type { AccDatabase } from '../client.js';

export interface IndexedSpeckitSkill extends SpeckitSkill {
  workspaceId: string;
  version: string | null;
  indexedAt: string;
}

export interface IndexedSpeckitInstall {
  workspaceId: string;
  version: string | null;
  integrations: string[];
  defaultIntegration: string | null;
  extensions: string[];
  indexedAt: string;
}

/** Replace one workspace's index. `null` means the repo has no Spec Kit, so its rows are removed. One transaction. */
export function replaceSpeckitIndex(db: AccDatabase, workspaceId: string, install: SpeckitInstall | null, now = new Date()): void {
  const sqlite = db.$sqlite;
  const stamp = now.toISOString();
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    sqlite.prepare('DELETE FROM speckit_skills WHERE workspace_id = ?').run(workspaceId);
    sqlite.prepare('DELETE FROM speckit_installs WHERE workspace_id = ?').run(workspaceId);
    if (install) {
      sqlite
        .prepare(
          'INSERT INTO speckit_installs (workspace_id, version, integrations_json, default_integration, extensions_json, indexed_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(workspaceId, install.version, JSON.stringify(install.integrations), install.defaultIntegration, JSON.stringify(install.extensions), stamp);
      const insert = sqlite.prepare(
        'INSERT INTO speckit_skills (workspace_id, name, description, source, version, source_path, content_hash, integration, format, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const skill of install.skills) {
        insert.run(
          workspaceId,
          skill.name,
          skill.description,
          skill.source,
          install.version,
          skill.sourcePath,
          skill.contentHash,
          skill.integration,
          skill.format,
          stamp
        );
      }
    }
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

interface SkillRow {
  workspace_id: string;
  name: string;
  description: string;
  source: string;
  version: string | null;
  source_path: string;
  content_hash: string;
  integration: string;
  format: string;
  indexed_at: string;
}

function skillOf(row: SkillRow): IndexedSpeckitSkill {
  return {
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    source: row.source,
    version: row.version,
    sourcePath: row.source_path,
    contentHash: row.content_hash,
    integration: row.integration,
    format: row.format === 'command' ? 'command' : 'skill',
    indexedAt: row.indexed_at,
  };
}

export function readSpeckitIndex(db: AccDatabase): IndexedSpeckitSkill[] {
  return (db.$sqlite.prepare('SELECT * FROM speckit_skills ORDER BY name, workspace_id').all() as unknown as SkillRow[]).map(skillOf);
}

export function readWorkspaceSpeckitSkills(db: AccDatabase, workspaceId: string): IndexedSpeckitSkill[] {
  return (db.$sqlite.prepare('SELECT * FROM speckit_skills WHERE workspace_id = ? ORDER BY name').all(workspaceId) as unknown as SkillRow[]).map(skillOf);
}

export function readSpeckitInstalls(db: AccDatabase): IndexedSpeckitInstall[] {
  const rows = db.$sqlite.prepare('SELECT * FROM speckit_installs ORDER BY workspace_id').all() as unknown as {
    workspace_id: string;
    version: string | null;
    integrations_json: string;
    default_integration: string | null;
    extensions_json: string;
    indexed_at: string;
  }[];
  return rows.map((row) => ({
    workspaceId: row.workspace_id,
    version: row.version,
    integrations: JSON.parse(row.integrations_json) as string[],
    defaultIntegration: row.default_integration,
    extensions: JSON.parse(row.extensions_json) as string[],
    indexedAt: row.indexed_at,
  }));
}
