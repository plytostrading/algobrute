'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { EquityReportShell } from '@/components/equity-report/EquityReportShell';

function EquityReportRouteInner() {
  const searchParams = useSearchParams();
  const forceFixture = searchParams.get('source') === 'ab413';
  const initialStrategyId = searchParams.get('strategy') ?? undefined;
  return (
    <EquityReportShell
      forceFixture={forceFixture}
      initialStrategyId={initialStrategyId}
    />
  );
}

export default function EquityReportPage() {
  return (
    <Suspense fallback={null}>
      <EquityReportRouteInner />
    </Suspense>
  );
}
