import { USAGE_CSV_KINDS, usageCsv, type UsageCsvKind } from '@acc/db';
import { rejectNonLocal } from '@/lib/server/local';
import { readInsightsCsv } from '@/lib/server/usage';

/**
 * One table of the Insights page as a CSV download: `?by=agent|repo|day|tool|slow|file` and the same `range`, `from` and
 * `to` the page uses. Local requests only. An empty database gives a header-only file.
 */
export async function GET(request: Request) {
  const rejected = await rejectNonLocal(request);
  if (rejected) return rejected;
  const params = new URL(request.url).searchParams;
  const by = params.get('by') ?? 'agent';
  if (!USAGE_CSV_KINDS.includes(by as UsageCsvKind)) return Response.json({ message: 'Unknown table' }, { status: 400 });
  const range = { range: params.get('range') ?? undefined, from: params.get('from') ?? undefined, to: params.get('to') ?? undefined };
  const body = usageCsv(await readInsightsCsv(range), by as UsageCsvKind);
  return new Response(body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="acc-usage-${by}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
