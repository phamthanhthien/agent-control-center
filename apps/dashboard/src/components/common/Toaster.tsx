import { useEffect, useState } from 'react';
import { onUnhandledError } from '@/configs/query-client';
import { useI18n } from '@/hooks/useI18n';
import { Icon } from './Icon';

/** One line per error no query or mutation handled itself; each disappears after a few seconds. */
export function Toaster() {
  const { t } = useI18n();
  const [items, setItems] = useState<{ id: number; text: string }[]>([]);
  useEffect(() => {
    let next = 0;
    return onUnhandledError((error) => {
      const id = ++next;
      const text = error instanceof Error ? error.message : String(error);
      setItems((list) => [...list.slice(-2), { id, text }]);
      setTimeout(() => setItems((list) => list.filter((item) => item.id !== id)), 5000);
    });
  }, []);
  if (items.length === 0) return null;
  return (
    <div className="fixed right-4 bottom-4 z-50 flex w-80 flex-col gap-2" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className="flex items-start gap-2 rounded-lg border bg-popover px-3 py-2 text-[13px] text-popover-foreground shadow-md">
          <Icon n="alert" className="mt-0.5 text-error" />
          <p className="min-w-0 flex-1">
            <b>{t('d.err.title')}</b> {item.text}
          </p>
        </div>
      ))}
    </div>
  );
}
