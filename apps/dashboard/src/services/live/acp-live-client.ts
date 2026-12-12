import { getAcpApprovals, getAcpState } from '@/services/api/acp';
import { createAcpLive, type EventSourceLike } from './acp-live';

/** The tab's one ACP stream. Same origin: the dev proxy (or the server serving the page) adds the credential. */
export const acpLive = createAcpLive({
  open: (url) => (typeof EventSource === 'undefined' ? null : (new EventSource(url) as unknown as EventSourceLike)),
  poll: async (sessions) => {
    const approvals = await getAcpApprovals().catch(() => null);
    const states = await Promise.all(sessions.map((id) => getAcpState(id).catch(() => null)));
    return { approvals, states: states.filter((s) => s !== null) };
  },
});
