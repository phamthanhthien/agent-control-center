import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/common/page-fallback';
import { HashRedirect } from '@/components/layout/hash-redirect';
import { RulesList } from '@/features/library/components/switch-list';
import { readSwitchData } from '@/lib/server/switches';

export default function LibraryRulesPage() {
  return (
    <Suspense fallback={<ListFallback rows={8} />}>
      <HashRedirect map={{ '#skills': '/library/skills' }} />
      <RulesData />
    </Suspense>
  );
}

async function RulesData() {
  await connection();
  return <RulesList data={await readSwitchData()} />;
}
