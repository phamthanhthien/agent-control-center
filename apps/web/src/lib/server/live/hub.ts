import 'server-only';
import { createLiveHub, type LiveHub, type LiveSource } from './stream';
import { ingestForLive, readListWatermark, readSessionMark, readStreamRows, readStreamRowsBySeq } from '@/lib/server/sessions';

/** The real data source: indexed lookups against `~/.acc/acc.db` plus an ingest of the spool per tick. */
export const sessionsLiveSource: LiveSource = {
  ingest: ingestForLive,
  listMark: readListWatermark,
  sessionMark: readSessionMark,
  rows: readStreamRows,
  rowsBySeq: readStreamRowsBySeq,
};

const KEY = Symbol.for('acc.live.hub');
type Holder = { [KEY]?: LiveHub };

/** One hub per server process, kept across dev hot reloads. */
export function liveHub(): LiveHub {
  const holder = globalThis as unknown as Holder;
  return (holder[KEY] ??= createLiveHub(sessionsLiveSource));
}
