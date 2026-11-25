import { connection } from 'next/server';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { hints } from '@/lib/i18n';
import { readDashboard } from '@/lib/dashboard';

export default async function OverviewPage() {
  await connection();
  const data = await readDashboard();
  const drift = data.repos.reduce((sum, repo) => sum + repo.drift, 0);
  const managed = data.repos.reduce((sum, repo) => sum + repo.managed, 0);
  return (
    <main className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Overview</h1>
      <p className="text-sm text-muted-foreground" title={hints.en.synced}>
        {hints.en.synced}
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Repos</CardTitle>
            <CardDescription>Workspaces recorded by acc sync</CardDescription>
          </CardHeader>
          <CardContent className="text-2xl font-semibold tabular-nums">{data.repos.length}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Managed</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold text-synced tabular-nums">{managed}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Drift</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold text-drift tabular-nums">{drift}</CardContent>
        </Card>
      </div>
    </main>
  );
}
