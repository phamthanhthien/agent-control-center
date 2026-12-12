import type { IngestOnceResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** POST /api/v1/ingest/once: one locked spool pass, so new hook events show up now instead of on the next timer tick. */
export function ingestOnce(): Promise<IngestOnceResponse> {
  return unwrap<IngestOnceResponse>(api().api.v1.ingest.once.$post());
}
