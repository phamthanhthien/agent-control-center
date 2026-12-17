import { AppLink as Link } from '@/components/common/AppLink';
import { useLocale, usePrefsState } from '@/hooks/usePrefs';

/* Used by the Memory pages and by the recall list on the session page, so it lives outside features/memory. */

const HIDDEN = { en: 'Hidden while Redact names is on', vi: 'Đã ẩn khi bật Che tên' };

/** Memory text. Hidden while Redact names is on, because a memory can quote prompts, paths and names. */
export function MemoryText({ children }: { children: React.ReactNode }) {
  const [{ redact }] = usePrefsState();
  const lang = useLocale();
  if (!redact) return <>{children}</>;
  return (
    <span className="text-muted-foreground" title={HIDDEN[lang] ?? HIDDEN.en}>
      •••
    </span>
  );
}

export function MemoryLink({ id, children, className = '' }: { id: string; children: React.ReactNode; className?: string }) {
  return (
    <Link className={`hover:underline ${className}`.trim()} href={`/memory/${encodeURIComponent(id)}`}>
      {children}
    </Link>
  );
}
