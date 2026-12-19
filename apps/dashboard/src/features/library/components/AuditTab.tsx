import { SectionMotion } from '@/components/common/SectionMotion';
import { useAuditText } from '../hooks/useAuditText';
import { AuditPanel } from './AuditPanel';

/** The Audit tab of Library > Rules: the audit of one workspace (or the global one) for every rule. */
export function AuditTab({ workspaces }: { workspaces: string[] }) {
  const t = useAuditText();
  return (
    <div data-page="library-rules-audit" className="space-y-4">
      <SectionMotion index={0}>
        <h1 className="text-xl font-semibold">{t('au.title')}</h1>
        <p className="mt-1 max-w-3xl text-[13px] text-muted-foreground">{t('au.sub')}</p>
      </SectionMotion>
      <SectionMotion index={1}>
        <AuditPanel workspaces={workspaces} />
      </SectionMotion>
    </div>
  );
}
