import { scrollToFragment } from '@/lib/scroll-to-fragment';
import type { AcpDecision, AcpPermissionCard } from '@acc/server-client/browser';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { AgentBadge } from './AgentBadge';

const KIND_LABEL: Record<string, MessageKey> = {
  edit: 'v.acp_kind_edit',
  delete: 'v.acp_kind_delete',
  move: 'v.acp_kind_move',
  execute: 'v.acp_kind_execute',
  gateway: 'v.acp_kind_gateway',
  delegate: 'v.acp_kind_delegate',
  fetch: 'v.acp_kind_fetch',
  read: 'v.acp_kind_read',
  other: 'v.acp_kind_other',
};

/** An approval card: what the agent asks to do, and Allow once, Allow for this session or Reject. An answered card is one line. */
export function PermissionCard({ card, onAnswer, busy }: { card: AcpPermissionCard; onAnswer: (id: string, decision: AcpDecision) => void; busy: boolean }) {
  const { t } = useI18n();
  const kind = card.kind ?? 'other';
  if (card.status !== 'pending') {
    const text = t(
      card.status === 'cancelled'
        ? 'v.acp_card_cancelled'
        : card.status === 'rejected'
          ? 'v.acp_card_rejected'
          : card.decision === 'allow_session'
            ? 'v.acp_card_always'
            : 'v.acp_card_once'
    );
    return (
      <li className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-1.5 text-xs text-muted-foreground" data-permission={card.status}>
        <Icon n={card.status === 'allowed' ? 'check' : 'minus'} />
        <span className="font-medium text-foreground">{text}</span>
        <span className="min-w-0 truncate">
          <R>{card.title}</R>
        </span>
        {card.agentId ? <AgentBadge agent={card.agentId} /> : null}
        {card.decidedBy ? <span className="ml-auto">{card.decidedBy}</span> : null}
      </li>
    );
  }
  return (
    <li
      ref={scrollToFragment}
      id={'permission-' + card.id}
      className="rounded-lg border border-primary/40 bg-primary/5 p-3"
      data-permission="pending"
      aria-label={t('v.acp_card_aria', { title: card.title })}
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge kind="drift">
          <Icon n="shield" />
          {t('v.acp_card_needed')}
        </StatusBadge>
        <span className="text-xs text-muted-foreground">{KIND_LABEL[kind] ? t(KIND_LABEL[kind]) : kind}</span>
        {card.agentId ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-permission-agent={card.agentId}>
            {t('v.acp_asked_by')}
            <AgentBadge agent={card.agentId} />
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-[13px] font-medium">
        <R>{card.title}</R>
      </p>
      {card.detail ? (
        <pre className="mono mt-1.5 overflow-x-auto rounded-md bg-muted px-2.5 py-1.5 text-xs whitespace-pre-wrap">
          <R>{card.detail}</R>
        </pre>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="compact" disabled={busy} onClick={() => onAnswer(card.id, 'allow_once')} data-answer="allow_once">
          {t('v.acp_allow_once')}
        </Button>
        <Button
          size="compact"
          variant="secondary"
          disabled={busy}
          onClick={() => onAnswer(card.id, 'allow_session')}
          title={t('v.acp_allow_session_hint')}
          data-answer="allow_session"
        >
          {t('v.acp_allow_session')}
        </Button>
        <Button size="compact" variant="outline" disabled={busy} onClick={() => onAnswer(card.id, 'reject')} data-answer="reject">
          {t('v.acp_reject')}
        </Button>
      </div>
    </li>
  );
}
