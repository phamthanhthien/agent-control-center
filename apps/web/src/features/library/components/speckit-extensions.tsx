'use client';

import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { Icon } from '@/components/common/icon';
import type { SpeckitExtension } from '@/lib/server/integrations';
import { Card } from '@acc/ui/components/card';

/** Library › Spec Kit › Extensions: what lives in registry/speckit/extensions/. */
export function SpeckitExtensionsView({ items }: { items: SpeckitExtension[] }) {
  return (
    <div data-page="speckit-extensions" className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Extensions</h1>
        <p className="text-[13px] text-muted-foreground">
          Spec Kit extensions ACC ships to workspaces. Source: <span className="mono">registry/speckit/extensions/</span>
        </p>
      </div>
      {items.length === 0 ? (
        <Card size="flat" className="px-4 py-12 text-center">
          <Icon n="layers" className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">No extensions yet</p>
          <p className="text-xs text-muted-foreground">Add a folder under registry/speckit/extensions/.</p>
        </Card>
      ) : (
        <Card size="flat" className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Extension</TableHead>
                <TableHead>Files</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <p className="font-medium">{item.title ?? item.id}</p>
                    <p className="mono text-xs text-muted-foreground">{item.id}</p>
                  </TableCell>
                  <TableCell className="mono text-xs text-muted-foreground">{item.files.join(' · ') || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
