import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureRegistryIndex, registryIndexInfo, replaceRegistryIndex, searchRegistryIndex, type SearchDoc } from './search.js';

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-fts-index-'));
  file = path.join(dir, 'acc.db');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const docs: SearchDoc[] = [
  {
    id: 'daily-report',
    kind: 'skill',
    title: 'daily-report',
    description: 'Write the daily report',
    body: 'Summarize the day.',
    source: 'registry',
    delivery: 'native',
  },
  {
    id: 'report-rule',
    kind: 'rule',
    title: 'Report rule',
    description: 'Reports are short',
    body: 'Keep every report short.',
    source: 'project',
    delivery: 'gateway',
  },
  {
    id: 'planner',
    kind: 'agent',
    title: 'Planner',
    description: 'Plans a report before work starts',
    body: 'planner planner',
    source: 'registry',
    delivery: 'native',
  },
  { id: 'plan-review', kind: 'prompt', title: 'Plan review', description: 'Review the report plan', body: 'Review it.' },
];

describe('search index: kind filter', () => {
  it('filters by one kind or a list of kinds in SQL', () => {
    replaceRegistryIndex(file, docs);
    expect(
      searchRegistryIndex(file, 'report')
        .map((hit) => hit.id)
        .sort()
    ).toEqual(['daily-report', 'plan-review', 'planner', 'report-rule']);
    expect(searchRegistryIndex(file, 'report', { kind: 'skill' }).map((hit) => hit.id)).toEqual(['daily-report']);
    expect(searchRegistryIndex(file, 'report', { kind: 'agent' }).map((hit) => hit.id)).toEqual(['planner']);
    expect(
      searchRegistryIndex(file, 'report', { kind: ['rule', 'prompt'] })
        .map((hit) => hit.id)
        .sort()
    ).toEqual(['plan-review', 'report-rule']);
    expect(searchRegistryIndex(file, 'report', { kind: 'nothing' })).toEqual([]);
  });

  it('returns source and delivery only for items that had them', () => {
    replaceRegistryIndex(file, docs);
    const [skill] = searchRegistryIndex(file, 'daily', { kind: 'skill' });
    expect(skill).toMatchObject({ id: 'daily-report', source: 'registry', delivery: 'native' });
    const [prompt] = searchRegistryIndex(file, 'plan', { kind: 'prompt' });
    expect(prompt).toBeDefined();
    expect(prompt).not.toHaveProperty('source');
    expect(prompt).not.toHaveProperty('delivery');
  });

  it('takes a limit from 1 up', () => {
    replaceRegistryIndex(file, docs);
    expect(searchRegistryIndex(file, 'report', { limit: 2 })).toHaveLength(2);
    expect(searchRegistryIndex(file, 'report', { limit: 0 })).toHaveLength(4);
  });

  it('lists items by title for an empty query only when asked to', () => {
    replaceRegistryIndex(file, docs);
    expect(searchRegistryIndex(file, '', { kind: 'skill' })).toEqual([]);
    const listed = searchRegistryIndex(file, '  ', { listWhenEmpty: true, kind: ['skill', 'rule', 'agent'] });
    expect(listed.map((hit) => hit.title)).toEqual(['daily-report', 'Planner', 'Report rule']);
    expect(listed.every((hit) => hit.snippet === '')).toBe(true);
  });
});

describe('search index: scopes', () => {
  it('keeps one index per scope key in the same table', () => {
    replaceRegistryIndex(file, [docs[0] as SearchDoc], 'workspace:a');
    replaceRegistryIndex(file, [docs[1] as SearchDoc], 'workspace:b');
    expect(searchRegistryIndex(file, 'report', { scopeKey: 'workspace:a' }).map((hit) => hit.id)).toEqual(['daily-report']);
    expect(searchRegistryIndex(file, 'report', { scopeKey: 'workspace:b' }).map((hit) => hit.id)).toEqual(['report-rule']);
    expect(searchRegistryIndex(file, 'report')).toEqual([]);
    replaceRegistryIndex(file, [], 'workspace:a');
    expect(searchRegistryIndex(file, 'report', { scopeKey: 'workspace:a' })).toEqual([]);
    expect(searchRegistryIndex(file, 'report', { scopeKey: 'workspace:b' })).toHaveLength(1);
  });
});

describe('search index: rebuild only when the fingerprint changes', () => {
  it('builds once for one fingerprint and again for a new one', () => {
    let builds = 0;
    const build = (): SearchDoc[] => {
      builds += 1;
      return docs;
    };
    expect(ensureRegistryIndex(file, 'workspace:a', 'one', build)).toBe(true);
    expect(ensureRegistryIndex(file, 'workspace:a', 'one', build)).toBe(false);
    expect(ensureRegistryIndex(file, 'workspace:a', 'one', build)).toBe(false);
    expect(builds).toBe(1);
    expect(registryIndexInfo(file, 'workspace:a')).toMatchObject({ fingerprint: 'one', builds: 1 });
    expect(searchRegistryIndex(file, 'daily', { scopeKey: 'workspace:a' })).toHaveLength(1);
    expect(ensureRegistryIndex(file, 'workspace:a', 'two', build)).toBe(true);
    expect(builds).toBe(2);
    expect(registryIndexInfo(file, 'workspace:a')).toMatchObject({ fingerprint: 'two', builds: 2 });
  });

  it('does not rebuild the index of another scope', () => {
    let builds = 0;
    const build = (): SearchDoc[] => {
      builds += 1;
      return docs;
    };
    ensureRegistryIndex(file, 'workspace:a', 'x', build);
    ensureRegistryIndex(file, 'workspace:b', 'x', build);
    ensureRegistryIndex(file, 'workspace:a', 'x', build);
    ensureRegistryIndex(file, 'workspace:b', 'x', build);
    expect(builds).toBe(2);
    ensureRegistryIndex(file, 'workspace:b', 'y', build);
    expect(registryIndexInfo(file, 'workspace:a')?.builds).toBe(1);
    expect(registryIndexInfo(file, 'workspace:b')?.builds).toBe(2);
  });

  it('reports nothing for a scope that was never built', () => {
    expect(registryIndexInfo(file, 'workspace:none')).toBeNull();
  });
});

describe('search index: older table', () => {
  it('replaces an index made before scope keys existed, and its stale fingerprints', () => {
    const old = new DatabaseSync(file);
    old.exec(
      "CREATE VIRTUAL TABLE registry_fts USING fts5(id, kind, title, description, body, title_raw UNINDEXED, description_raw UNINDEXED, tokenize = 'unicode61 remove_diacritics 2')"
    );
    old.exec(
      "INSERT INTO registry_fts (id, kind, title, description, body, title_raw, description_raw) VALUES ('old', 'rule', 'old', '', 'legacy report', 'old', '')"
    );
    old.close();
    expect(searchRegistryIndex(file, 'legacy')).toEqual([]);
    expect(ensureRegistryIndex(file, 'global', 'f', () => docs)).toBe(true);
    expect(searchRegistryIndex(file, 'legacy', { scopeKey: 'global' })).toEqual([]);
    expect(searchRegistryIndex(file, 'daily', { scopeKey: 'global' }).map((hit) => hit.id)).toEqual(['daily-report']);
  });

  it('answers with no hits while nothing was indexed', () => {
    expect(searchRegistryIndex(file, 'anything')).toEqual([]);
  });
});
