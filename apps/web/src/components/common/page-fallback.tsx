import type { CSSProperties, HTMLAttributes } from 'react';
import { Skeleton } from '@acc/ui/components/skeleton';
import { cn } from '@acc/ui/lib/utils';

/** Loading block — re-exports shadcn Skeleton with the old `Skel` name. */
export function Skel({ className, style, ...props }: { className?: string; style?: CSSProperties } & HTMLAttributes<HTMLDivElement>) {
  return <Skeleton className={cn(className)} style={style} {...props} />;
}

export function SearchTriggerFallback() {
  return <Skel className="mx-auto h-8 w-full max-w-sm rounded-md" aria-hidden />;
}

export function CardGridFallback({ count = 3 }: { count?: number }) {
  return (
    <div className="grid gap-4 md:grid-cols-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="space-y-2 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
          <Skel className="h-3 w-24" />
          <Skel className="h-7 w-16" />
          <Skel className="h-3 w-32" />
        </div>
      ))}
    </div>
  );
}

export function ListFallback({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center justify-between rounded-lg border bg-card px-3 py-2">
          <Skel className="h-4" style={{ width: `${60 + ((index * 37) % 35)}%` }} />
          <Skel className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

export function DetailFallback() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
      <Skel className="h-7 w-48" />
      <Skel className="h-3 w-72" />
      <ListFallback rows={4} />
    </div>
  );
}
