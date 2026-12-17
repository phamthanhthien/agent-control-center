import type { SearchEntry } from '@/services/api/types';

/** One row of the /search list (apps/web's SearchDoc). */
export interface SearchDoc {
  kind: 'rule' | 'skill' | 'prompt' | 'agent' | 'workspace';
  icon: 'book' | 'wand' | 'term' | 'bot' | 'folder';
  id: string;
  desc: string;
  href: string;
  tags: string[];
}

const KIND_OF: Partial<Record<SearchEntry['group'], SearchDoc['kind']>> = {
  k_rule: 'rule',
  k_skill: 'skill',
  k_prompt: 'prompt',
  k_agent: 'agent',
  k_ws: 'workspace',
};

const ICON_OF: Record<SearchDoc['kind'], SearchDoc['icon']> = { rule: 'book', skill: 'wand', prompt: 'term', agent: 'bot', workspace: 'folder' };

/**
 * The search list from GET /api/v1/search. The endpoint returns the palette entries (label, meta, href), so the row's
 * description is the entry's meta and the tags are its parts; apps/web read the registry directly for a longer text.
 */
export function toSearchDocs(entries: readonly SearchEntry[]): SearchDoc[] {
  const docs: SearchDoc[] = [];
  for (const entry of entries) {
    const kind = KIND_OF[entry.group];
    if (!kind) continue;
    const tags = entry.meta
      .split(' · ')
      .map((part) => part.trim())
      .filter(Boolean);
    docs.push({ kind, icon: ICON_OF[kind], id: entry.label, desc: entry.meta, href: entry.href, tags });
  }
  return docs;
}
