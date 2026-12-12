import { Skeleton } from '@/components/ui/skeleton';

/** Loading placeholder: a title line and a few cards or rows. */
export function PageSkeleton({ cards = 3, rows = 0 }: { cards?: number; rows?: number }) {
  return (
    <div className="space-y-4" aria-busy="true">
      <Skeleton className="h-8 w-56" />
      {cards ? (
        <div className="grid grid-cols-3 gap-4">
          {Array.from({ length: cards }, (_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : null}
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10" />
      ))}
    </div>
  );
}
