import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { StreamRow } from '@acc/server-client/browser';
import type { LiveState } from '@/components/common/LiveBadge';
import { acpLive } from '@/services/live/acp-live-client';
import type { LiveStatus } from '@/services/live/acp-live';
import { acpKeys } from '@/services/queries/acp/query-keys';
import { useAcpStateQuery } from '@/services/queries/acp/useAcpStateQuery';
import { foldThread } from '../lib/thread';

/**
 * One session of the Agents page, live: its state (first read over HTTP, then pushed by the ACP stream into the query cache),
 * its chat thread (rows pushed by the same stream, folded into turns) and whether the stream is up.
 */
export function useAcpSession(id: string | null) {
  const queryClient = useQueryClient();
  const state = useAcpStateQuery(id);
  const [rows, setRows] = useState<{ id: string | null; rows: StreamRow[] }>({ id: null, rows: [] });
  const [status, setStatus] = useState<LiveStatus>('connecting');
  useEffect(() => {
    if (!id) return;
    return acpLive.subscribe({
      session: id,
      state: (data) => queryClient.setQueryData(acpKeys.state(id), data),
      rows: (next) => setRows({ id, rows: next }),
      status: setStatus,
    });
  }, [id, queryClient]);

  // The list on the left says hosted, ended or resumable: read it again when this session moves between them.
  const data = state.data;
  const phase = data ? `${data.status}:${data.hosted ? 1 : 0}:${data.resumable ? 1 : 0}` : '';
  const lastPhase = useRef(phase);
  useEffect(() => {
    if (lastPhase.current === phase) return;
    const before = lastPhase.current;
    lastPhase.current = phase;
    if (before) void queryClient.invalidateQueries({ queryKey: acpKeys.page() });
  }, [phase, queryClient]);

  const turns = useMemo(() => foldThread(rows.id === id ? rows.rows : []), [rows, id]);
  const live: LiveState = !id ? 'off' : status === 'down' ? 'reconnecting' : 'live';
  return { state, turns, live };
}
