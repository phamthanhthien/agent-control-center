import type { MemoryListData } from '@/services/api/types';

/** The Memory list when there is no database yet (503 unavailable): what apps/web reads when ~/.acc/acc.db is missing. */
export function emptyMemoryList(tab: MemoryListData['tab'] = 'all'): MemoryListData {
  return {
    nowMs: Date.now(),
    tab,
    rows: [],
    total: 0,
    page: 1,
    pageSize: 50,
    counts: { all: 0, active: 0, pending: 0, archived: 0, superseded: 0, forgotten: 0, review: 0, pairs: 0 },
    repos: [],
    allRepos: [],
    tools: [],
    filters: { repo: '', scope: '', type: '', status: '', method: '', tool: '', pinned: '', unassigned: '', since: '', q: '' },
    graph: null,
    recalls: [],
    usage: {},
    used: { recalled: [], neverRecalled: [] },
    proposedDeletes: 0,
    conflicts: [],
    stale: [],
    promotions: [],
    promoted: [],
    review: { byId: {}, counts: { keep: 0, merge: 0, rewrite: 0, reject: 0, none: 0 }, unreviewed: 0, usage: [], tag: '' },
  } as MemoryListData;
}
