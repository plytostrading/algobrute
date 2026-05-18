'use client';

import { useState, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardAction } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LineSeries } from '@/components/v3/charts';
import type { BacktestResult } from '@/types';
import type { BenchmarkComparison } from '@/types/api';

interface PortfolioChartProps {
  equityCurve: BacktestResult['equityCurve'];
  /** Optional benchmark summary — renders the SPY β/α/IR strip when present. */
  benchmarkData?: BenchmarkComparison;
}

type TimeRange = '90D' | '1Y' | '3Y' | 'ALL';

const DAYS_BY_RANGE: Record<Exclude<TimeRange, 'ALL'>, number> = {
  '90D': 90,
  '1Y': 365,
  '3Y': 1095,
};

/**
 * PortfolioChart — v3 port. Hand-rolled SVG via LineSeries primitive
 * (replaces Recharts AreaChart). Single mint equity curve with regime
 * background bands. Total-return micro caption + range selector + SPY
 * stats strip when benchmark data is present.
 */
export default function PortfolioChart({
  equityCurve,
  benchmarkData,
}: PortfolioChartProps) {
  const [range, setRange] = useState<TimeRange>('ALL');

  const ranged = useMemo(() => {
    if (range === 'ALL') return equityCurve;
    return equityCurve.slice(-DAYS_BY_RANGE[range]);
  }, [equityCurve, range]);

  const startValue = ranged[0]?.value ?? 0;
  const endValue = ranged[ranged.length - 1]?.value ?? 0;
  const totalReturn = startValue > 0 ? ((endValue - startValue) / startValue) * 100 : 0;
  const returnTone = totalReturn >= 0 ? 'mint' : 'alert';

  const lineData = useMemo(
    () =>
      ranged.map((p) => ({
        date: p.time,
        value: Math.round(p.value * 100) / 100,
        regime: p.regime,
      })),
    [ranged],
  );

  const showBenchmark =
    !!benchmarkData &&
    Number.isFinite(benchmarkData.beta) &&
    Number.isFinite(benchmarkData.alpha) &&
    Number.isFinite(benchmarkData.information_ratio);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Portfolio Equity</CardTitle>
        <CardAction>
          <Tabs value={range} onValueChange={(v) => setRange(v as TimeRange)}>
            <TabsList className="h-8">
              <TabsTrigger value="90D" className="text-xs px-2.5">90D</TabsTrigger>
              <TabsTrigger value="1Y" className="text-xs px-2.5">1Y</TabsTrigger>
              <TabsTrigger value="3Y" className="text-xs px-2.5">3Y</TabsTrigger>
              <TabsTrigger value="ALL" className="text-xs px-2.5">All</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="mb-3 flex items-baseline gap-3">
          <span
            className={`v3-value sm ${returnTone}`}
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {totalReturn >= 0 ? '+' : ''}
            {totalReturn.toFixed(1)}%
          </span>
          <span className="v3-stat-label">total return · {range.toLowerCase()}</span>
        </div>

        {showBenchmark && (
          <p className="font-mono text-[11px] text-text-3 mb-3">
            SPY β {benchmarkData!.beta.toFixed(2)}
            {' · '}α {benchmarkData!.alpha >= 0 ? '+' : ''}
            {benchmarkData!.alpha.toFixed(1)}%
            {' · '}IR {benchmarkData!.information_ratio.toFixed(2)}
          </p>
        )}

        <LineSeries data={lineData} height={300} />
      </CardContent>
    </Card>
  );
}
