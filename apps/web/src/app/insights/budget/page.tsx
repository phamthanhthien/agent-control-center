import { Suspense } from 'react';
import { connection } from 'next/server';
import { TABS } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { DetailFallback } from '@/components/common/page-fallback';
import { BudgetSettingsView } from '@/features/budget/components/budget-settings';
import { DEFAULT_THRESHOLDS } from '@acc/core';
import { readThresholds } from '@/features/budget/server/budget';

export default function InsightsBudgetPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <BudgetContent />
    </Suspense>
  );
}

async function BudgetContent() {
  await connection();
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageTabs tabs={TABS.insights} />
      <BudgetSettingsView limits={await readThresholds()} defaults={DEFAULT_THRESHOLDS} />
    </div>
  );
}
