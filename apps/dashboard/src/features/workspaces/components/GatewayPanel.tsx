import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useLocale } from '@/hooks/usePrefs';
import { gatewayRequest } from '@/services/api/writes';

interface View {
  mode: 'on' | 'off';
  choices: Record<string, string>;
  locked: string[];
  suggestions: string[];
  warning?: string;
  inventory: { kind: string; id: string; delivery: string }[];
  files: { path: string; status: string }[];
  before: { agentId: string; tokens: number }[];
  savings: { agents: { agentId: string; savedTokens: number; plannedTokens: number }[]; runtime: { medianFetchTokens: number } | null };
}
export function GatewayPanel({ id, budget = false }: { id: string; budget?: boolean }) {
  const vi = useLocale() === 'vi';
  const [view, setView] = useState<View>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    gatewayRequest<View>(id, ['status'])
      .then((v) => {
        if (active) setView(v);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);
  async function change(args: string[]) {
    setBusy(true);
    setError('');
    try {
      const preview = await gatewayRequest<View>(id, args);
      const lines = preview.savings.agents.map((a) => a.agentId + ' ' + preview.before.find((b) => b.agentId === a.agentId)?.tokens + ' → ' + a.plannedTokens);
      if (
        window.confirm(
          ['acc gateway ' + args.join(' ') + ' --workspace ' + id, preview.warning, ...lines, ...preview.files.map((f) => f.status + ' ' + f.path)]
            .filter(Boolean)
            .join('\n')
        )
      )
        setView(await gatewayRequest<View>(id, args, true));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!view) return <p role="status">{error}</p>;
  const runtime = view.savings.runtime?.medianFetchTokens;
  return (
    <section className="mb-4 space-y-2 text-sm">
      <h3 className="font-semibold">{budget ? (vi ? 'Token tiết kiệm qua Gateway' : 'Gateway savings') : 'Gateway · ' + view.mode}</h3>
      {error && <p role="alert">{error}</p>}
      {budget ? (
        <>
          <p>
            {vi ? 'Chi phí trung vị mỗi phiên' : 'Median fetch tokens per session'} · {runtime ?? '—'}
          </p>
          {view.mode === 'on' && runtime !== undefined && view.savings.agents.some((a) => a.savedTokens < runtime) && (
            <p className="text-drift">
              {vi
                ? 'Chi phí truy xuất vượt mức tiết kiệm. Hãy ghim mục thường dùng.'
                : 'Fetch costs exceed savings for some agents. Pin frequently used items.'}
            </p>
          )}
          {view.savings.agents.map((a) => (
            <p key={a.agentId}>
              {a.agentId} · {a.savedTokens} {vi ? 'khi bắt đầu' : 'at start'}{' '}
              {runtime !== undefined && <strong>{' · ' + (a.savedTokens - runtime) + (vi ? ' sau truy xuất' : ' net')}</strong>}
            </p>
          ))}
        </>
      ) : (
        <>
          <Button disabled={busy} onClick={() => void change([view.mode === 'on' ? 'off' : 'on'])}>
            {view.mode === 'on' ? (vi ? 'Tắt' : 'Turn off') : vi ? 'Bật' : 'Turn on'}
          </Button>
          <details>
            <summary>
              {vi ? 'Phân phối và ghim' : 'Delivery and pins'} ({view.inventory.length})
            </summary>
            {view.inventory.map(({ id, kind, delivery }) => {
              const key = kind + ':' + id;
              const pinned = view.choices[key] === 'pinned';
              const fixed = (kind === 'rule' && view.locked.includes(id)) || (kind === 'mcp' && ['agent-control-center', 'acc'].includes(id));
              return (
                <div key={key} className="flex items-center justify-between gap-2 border-b py-1">
                  <span>
                    {key} · {pinned ? (vi ? 'đã ghim' : 'pinned') : delivery}{' '}
                    {kind === 'mcp' && delivery === 'gateway' && view.suggestions.includes(id) && (vi ? '· Nên ghim' : '· Suggested pin')}
                  </span>
                  {!fixed && (
                    <Button disabled={busy} variant="outline" onClick={() => void change([pinned ? 'unpin' : 'pin', kind, id])}>
                      {pinned ? (vi ? 'Bỏ ghim' : 'Unpin') : vi ? 'Ghim' : 'Pin'}
                    </Button>
                  )}
                </div>
              );
            })}
          </details>
        </>
      )}
    </section>
  );
}
