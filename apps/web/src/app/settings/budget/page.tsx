import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { BudgetSettingsView } from '@/features/budget/components/budget-settings';
import { DEFAULT_THRESHOLDS } from '@acc/core';
import { readThresholds } from '@/features/budget/server/budget';

export default function SettingsBudgetPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SettingsBudgetContent />
    </Suspense>
  );
}

async function SettingsBudgetContent() {
  await connection();
  return <BudgetSettingsView limits={await readThresholds()} defaults={DEFAULT_THRESHOLDS} />;
}
