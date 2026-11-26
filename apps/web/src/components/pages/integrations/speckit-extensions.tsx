'use client';

import { Icon } from '@/components/acc/icon';
import type { SpeckitExtension } from '@/lib/data/integrations';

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
        <div className="card px-4 py-12 text-center">
          <Icon n="layers" className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">No extensions yet</p>
          <p className="text-xs text-muted-foreground">Add a folder under registry/speckit/extensions/.</p>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th">Extension</th>
                <th className="th">Files</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="td">
                    <p className="font-medium">{item.title ?? item.id}</p>
                    <p className="mono text-xs text-muted-foreground">{item.id}</p>
                  </td>
                  <td className="td mono text-xs text-muted-foreground">{item.files.join(' · ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
