import { Link } from '@tanstack/react-router';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/hooks/useI18n';
import { useSkillQuery } from '@/services/queries/library/useSkillQuery';

/** The body of a skill, read from the server only when the row is opened. */
export function SkillPreview({ name }: { name: string }) {
  const { t } = useI18n();
  const query = useSkillQuery(name);
  if (query.isPending) return <Skeleton className="mt-2 h-24" />;
  if (query.isError) return <p className="mt-2 text-xs text-error">{query.error.message}</p>;
  return (
    <div className="mt-2 space-y-2 rounded-md border bg-muted/40 p-3">
      <pre className="mono max-h-64 overflow-auto text-xs whitespace-pre-wrap">{query.data.body}</pre>
      <p className="text-xs text-muted-foreground">
        {t('d.lib.skill.files_n', { n: query.data.files.length })} ·{' '}
        <Link className="underline" to="/library/skills/$id" params={{ id: name }}>
          {t('d.lib.open')}
        </Link>
      </p>
    </div>
  );
}
