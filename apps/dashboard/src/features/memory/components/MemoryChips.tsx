import type { MemoryRow } from '@acc/server-client/browser';
import { Icon } from '@/components/common/Icon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Badge } from '@/components/ui/badge';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { memoryStatusKind } from '../lib/memory-format';

/** 	ype is one of the five memory types; an unknown one shows as its own text. */
export function MemoryTypeChip({ type }: { type: string }) {
  const { t } = useI18n();
  return <Badge variant="tag">{t(`d.mem.type.${type}` as MessageKey)}</Badge>;
}

export function MemoryStatusChip({ status }: { status: MemoryRow['status'] }) {
  const { t } = useI18n();
  return <StatusBadge kind={memoryStatusKind(status)}>{t(`d.mem.status.${status}` as MessageKey)}</StatusBadge>;
}

/** Small marks next to a memory's text: pinned, a file or package it names is gone, it contradicts another, an agent asked to delete it. */
export function MemoryFlags({ row }: { row: Pick<MemoryRow, 'pinned' | 'stale' | 'conflict' | 'deleteProposedAt'> }) {
  const { t } = useI18n();
  return (
    <>
      {row.pinned ? (
        <Badge variant="primary" className="ml-1.5">
          <Icon n="pointer" />
          {t('d.mem.flag.pinned')}
        </Badge>
      ) : null}
      {row.stale ? (
        <Badge variant="drift" className="ml-1.5" title={t('d.mem.flag.stale_h')}>
          {t('d.mem.flag.stale')}
        </Badge>
      ) : null}
      {row.conflict ? (
        <Badge variant="error" className="ml-1.5" title={t('d.mem.flag.conflict_h')}>
          {t('d.mem.flag.conflict')}
        </Badge>
      ) : null}
      {row.deleteProposedAt ? (
        <Badge variant="error" className="ml-1.5" title={t('d.mem.flag.delete_h')}>
          {t('d.mem.flag.delete')}
        </Badge>
      ) : null}
    </>
  );
}
