import type { AccDatabase } from '../client.js';
import { listMemories, type MemoryFilter } from './query.js';
import { listSources, listVersions, memoryEntities } from './store.js';
import { MEMORY_TYPES, type MemoryRow, type MemorySourceRow, type MemoryType, type MemoryVersionRow } from './types.js';

export const EXPORT_FORMAT = 'acc-memory';
export const EXPORT_VERSION = 1;

export interface ExportedEntity {
  id: string;
  kind: string;
  name: string;
  workspace: string;
  meta?: Record<string, unknown>;
}

export interface ExportedMemory extends MemoryRow {
  versions: MemoryVersionRow[];
  sources: Omit<MemorySourceRow, 'session'>[];
  entities: ExportedEntity[];
}

export interface MemoryExport {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  count: number;
  memories: ExportedMemory[];
}

export interface ExportFilter extends Omit<MemoryFilter, 'limit' | 'offset' | 'q' | 'sort'> {
  /** Also export archived and superseded memories. Forgotten ones are never exported. */
  includeInactive?: boolean;
}

function exportRows(db: AccDatabase, filter: ExportFilter): MemoryRow[] {
  const status = filter.status ?? (filter.includeInactive ? ['active', 'pending', 'archived', 'superseded'] : ['active', 'pending']);
  const wanted = (Array.isArray(status) ? status : [status]).filter((item) => item !== 'forgotten');
  const rows: MemoryRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = listMemories(db, { includeUnassigned: true, ...filter, status: wanted, sort: 'created', limit: 500, offset });
    rows.push(...page.rows);
    if (offset + 500 >= page.total) break;
  }
  // Oldest first, so an import replays them in the order they were made.
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Full JSON export: text, type, scope, scores, versions, sources and entities. Forgotten memories are left out. */
export function exportJson(db: AccDatabase, filter: ExportFilter = {}, now: number = Date.now()): MemoryExport {
  const memories = exportRows(db, filter).map((memory) => ({
    ...memory,
    versions: listVersions(db, memory.id).sort((a, b) => a.version - b.version),
    // A source whose session is gone keeps its row but not its link (spec §9), so the file is the same on every machine.
    sources: listSources(db, memory.id).map((source) => ({
      id: source.id,
      memoryId: source.memoryId,
      sessionId: source.expired ? null : source.sessionId,
      turnIndex: source.turnIndex,
      eventId: source.eventId,
      method: source.method,
      expired: source.expired,
      createdAt: source.createdAt,
    })),
    entities: memoryEntities(db, memory.id).map((entity) => {
      const meta = (db.$sqlite.prepare('SELECT meta_json FROM memory_entities WHERE id = ?').get(entity.id) as { meta_json: string | null } | undefined)
        ?.meta_json;
      return { ...entity, ...(meta ? { meta: JSON.parse(meta) as Record<string, unknown> } : {}) };
    }),
  }));
  return { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date(now).toISOString(), count: memories.length, memories };
}

const TYPE_TITLES: Record<MemoryType, string> = { decision: 'Decisions', fix: 'Fixes', convention: 'Conventions', lesson: 'Lessons', fact: 'Facts' };

/**
 * Markdown export: one section per repo (global memories first), one bullet list per type. The headings are the ones the
 * markdown importer reads back, so an export can be imported again.
 */
export function exportMarkdown(db: AccDatabase, filter: ExportFilter = {}, now: number = Date.now()): string {
  const rows = exportRows(db, filter);
  const groups = new Map<string, MemoryRow[]>();
  for (const row of rows) {
    const key = row.scope === 'global' ? '' : (row.originWorkspace ?? '');
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const lines = [`# ACC memory`, '', `Exported ${new Date(now).toISOString()} · ${rows.length} memories`, ''];
  const keys = [...groups.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
  for (const key of keys) {
    lines.push(`## ${key === '' ? 'Global' : key}`, '');
    const items = groups.get(key) ?? [];
    for (const type of MEMORY_TYPES) {
      const ofType = items.filter((item) => item.type === type);
      if (ofType.length === 0) continue;
      lines.push(`### ${TYPE_TITLES[type]}`, '');
      for (const item of ofType) lines.push(`- ${item.text}`);
      lines.push('');
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
