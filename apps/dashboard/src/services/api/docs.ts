import type { DocsResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/docs: the markdown files of docs/features, in both languages. */
export function getDocs(signal?: AbortSignal): Promise<DocsResponse> {
  return unwrap<DocsResponse>(api().api.v1.docs.$get(undefined, { init: { signal } }));
}
