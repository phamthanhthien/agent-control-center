import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/common/page-fallback';
import { SkillsList } from '@/features/library/components/switch-list';
import { readSwitchData } from '@/lib/server/switches';

export default function LibrarySkillsPage() {
  return (
    <Suspense fallback={<ListFallback rows={4} />}>
      <SkillsData />
    </Suspense>
  );
}

async function SkillsData() {
  await connection();
  return <SkillsList data={await readSwitchData()} />;
}
