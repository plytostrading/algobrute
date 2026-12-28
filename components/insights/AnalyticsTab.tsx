'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { useBacktestExport, useBacktestTrades, useBacktestRegimeLabels } from '@/hooks/useBacktestWorkflow';
import { Skeleton } from '@/components/ui/skeleton';
import RegimeTimelineChart from '@/components/portfolio/RegimeTimelineChart';
import RegimeBreakdown from '@/components/portfolio/RegimeBreakdown';
import SectionInsightCard from '@/components/insights/SectionInsightCard';
import { LineSeries } from '@/components/v3/charts';

interface AnalyticsTabProps {
  jobId: string | null;
}

/**
 * AnalyticsTab — v3 port (partial).
 *
 * KPI cards + distribution metrics rebuilt as v3-stat blocks (mono
 * uppercase label + italic display value). Cumulative Returns line
 * chart replaced with v3 LineSeries primitive. Monthly Returns bar
 * chart still uses Recharts (queued for MonthlyBars primitive).
 */
export default function AnalyticsTab({ jobId }: AnalyticsTabProps) {
  const {
    data: report,
    isLoading: reportLoading,
    isError: reportError,
    error: reportErrorObj,
  } = useBacktestExport(jobId, !!jobId);
  const {
    data: trades = [],
    isLoading: tradesLoading,
    isError: tradesError,
    error: tradesErrorObj,
  } = useBacktestTrades(jobId, !!jobId);
  const { data: regimeLabels } = useBacktestRegimeLabels(jobId, !!jobId);

  const monthlyReturns = useMemo(() => {
    const pathMaps = new Map<number, Map<string, number>>();
    for (const t of trades) {
      if (!t.exit_date || t.realized_pnl_pct == null) continue;
      const pid = t.backtest_path_id ?? -1;
      if (!pathMaps.has(pid)) pathMaps.set(pid, new Map());
      const monthMap = pathMaps.get(pid)!;
      const key = t.exit_date.slice(0, 7);
      monthMap.set(key, (monthMap.get(key) ?? 0) + t.realized_pnl_pct);
    }
    if (pathMaps.size === 0) return [];

    const allMonths = new Set<string>();
    for (const monthMap of pathMaps.values()) {
      for (const k of monthMap.keys()) allMonths.add(k);
    }

    return Array.from(allMonths)
      .sort()
      .map((month) => {
        const vals: number[] = [];
        for (const monthMap of pathMaps.values()) {
          const v = monthMap.get(month);
          if (v != null) vals.push(v);
        }
        const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
        return { month: month.slice(5), value: parseFloat(avg.toFixed(2)) };
      });
  }, [trades]);

  const cumulativeReturns = useMemo(() => {
    let acc = 0;
    return monthlyReturns.map((r) => {
      acc += r.value;
      return { month: r.month, value: parseFloat(acc.toFixed(2)) };
    });
  }, [monthlyReturns]);

  if (!jobId) {
    return (
      <div className="v3-card">
        <div className="v3-card-body flex flex-col items-center justify-center gap-3 py-16">
          <span className="font-mono text-[10px] uppercase tracking-wider text-text-3">
            No backtest selected
          </span>
          <p className="font-mono text-[13px] text-text-2">
            Select a completed backtest above to view analytics.
          </p>
          <Link
            href="/workbench"
            className="font-mono text-[11px] text-mint underline-offset-4 hover:underline"
          >
            Run a backtest in the Workbench →
          </Link>
        </div>
      </div>
    );
  }

  if (reportError || tradesError) {
    const detail =
      reportErrorObj?.message ?? tradesErrorObj?.message ?? 'Failed to load analytics.';
    return (
      <div className="v3-card border-l-2 border-l-alert">
        <div className="v3-card-body flex flex-col items-center justify-center gap-3 py-12 text-center">
          <span className="font-mono text-[10px] uppercase tracking-wider text-alert">
            Analytics unavailable
          </span>
          <p className="text-[13px] text-text">{detail}</p>
          <p className="text-[12px] text-text-2">
            Select another completed backtest from the selector, or rerun this backtest.
          </p>
          <Link
            href="/workbench"
            className="font-mono text-[11px] text-mint underline-offset-4 hover:underline"
          >
            Open Workbench →
          </Link>
        </div>
      </div>
    );
  }

  const s = report?.executive_summary;
  const ta = report?.trade_analytics;
  const dist = ta?.returns_distribution;
  const loading = reportLoading || tradesLoading;

  const fmtPct = (v: number, signed = true) =>
    `${signed && v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
  const toneFor = (v: number | null | undefined, threshold = 0) =>
    v == null ? '' : v >= threshold ? 'mint' : 'alert';

  const perfRow1 = [
    {
      label: 'Total Return',
      value: s?.total_return_pct != null ? fmtPct(s.total_return_pct) : '—',
      tone: toneFor(s?.total_return_pct),
    },
    {
      label: 'CAGR',
      value: s?.cagr_pct != null ? fmtPct(s.cagr_pct) : '—',
      tone: toneFor(s?.cagr_pct),
    },
    {
      label: 'Max Drawdown',
      value: s?.max_drawdown_pct != null ? `${s.max_drawdown_pct.toFixed(1)}%` : '—',
      tone: 'alert' as const,
    },
    {
      label: 'Win Rate',
      value: ta?.win_rate != null ? `${(ta.win_rate * 100).toFixed(1)}%` : '—',
      tone: toneFor(ta?.win_rate, 0.5),
    },
    {
      label: 'P. Factor',
      value: ta?.profit_factor != null ? ta.profit_factor.toFixed(2) : '—',
      tone: toneFor(ta?.profit_factor, 1),
    },
  ];

  const perfRow2 = [
    {
      label: 'Sharpe',
      value: s?.sharpe_ratio != null ? s.sharpe_ratio.toFixed(2) : '—',
      tone: toneFor(s?.sharpe_ratio, 1),
    },
    {
      label: 'Sortino',
      value: s?.sortino_ratio != null ? s.sortino_ratio.toFixed(2) : '—',
      tone: toneFor(s?.sortino_ratio, 1),
    },
    {
      label: 'Calmar',
      value: s?.calmar_ratio != null ? s.calmar_ratio.toFixed(2) : '—',
      tone: toneFor(s?.calmar_ratio, 0.5),
    },
    {
      label: 'Omega',
      value: s?.omega_ratio != null ? s.omega_ratio.toFixed(2) : '—',
      tone: toneFor(s?.omega_ratio, 1),
    },
    {
      label: 'Expectancy',
      value: s?.expectancy_pct != null ? `${s.expectancy_pct >= 0 ? '+' : ''}${s.expectancy_pct.toFixed(3)}%` : '—',
      tone: toneFor(s?.expectancy_pct),
    },
  ];

  const iqr = dist != null ? dist.pct_75 - dist.pct_25 : null;
  const tailRatio = dist != null && dist.pct_5 < 0 ? dist.pct_95 / Math.abs(dist.pct_5) : null;
  const distMetrics = [
    { label: 'Expectancy / Trade', value: s?.expectancy_pct != null ? `${s.expectancy_pct >= 0 ? '+' : ''}${s.expectancy_pct.toFixed(3)}%` : (ta?.avg_return_pct != null ? `${ta.avg_return_pct >= 0 ? '+' : ''}${ta.avg_return_pct.toFixed(3)}%` : '—') },
    { label: 'VaR-95 (5th pct)', value: dist?.pct_5 != null ? `${dist.pct_5.toFixed(2)}%` : (s?.var_95_pct != null ? `${s.var_95_pct.toFixed(2)}%` : '—') },
    { label: 'CVaR-95', value: s?.cvar_95_pct != null ? `${s.cvar_95_pct.toFixed(2)}%` : '—' },
    { label: 'P95 Return', value: dist?.pct_95 != null ? `${dist.pct_95 >= 0 ? '+' : ''}${dist.pct_95.toFixed(2)}%` : '—' },
    { label: 'IQR', value: iqr != null ? `${iqr.toFixed(2)}%` : '—' },
    { label: 'Tail Ratio', value: tailRatio != null ? tailRatio.toFixed(2) : '—' },
    { label: 'Skewness', value: dist?.skewness != null ? dist.skewness.toFixed(2) : '—' },
    { label: 'Kurtosis (excess)', value: dist?.kurtosis != null ? dist.kurtosis.toFixed(2) : '—' },
    { label: 'MFE (avg)', value: ta?.avg_mfe_pct != null ? `${ta.avg_mfe_pct.toFixed(2)}%` : '—' },
    { label: 'MAE (avg)', value: ta?.avg_mae_pct != null ? `${ta.avg_mae_pct.toFixed(2)}%` : '—' },
  ];

  // LineSeries data shape — assign synthetic dates so the X-axis is deterministic
  const cumulativeLineData = cumulativeReturns.map((r) => ({
    date: r.month,
    value: r.value,
  }));

  return (
    <div className="flex flex-col gap-6">
      <SectionInsightCard jobId={jobId} sectionKey="kpi_overview" />

      {/* KPI Row 1: v3-stat blocks across 5 columns */}
      <div className="grid gap-4 rounded-md border border-hairline bg-surface p-5 sm:grid-cols-5">
        {perfRow1.map((m) => (
          <div key={m.label} className="v3-stat">
            <span className="v3-stat-label">{m.label}</span>
            {loading ? (
              <Skeleton className="h-6 w-20" />
            ) : (
              <span className={`v3-value sm ${m.tone}`}>{m.value}</span>
            )}
          </div>
        ))}
      </div>

      {/* KPI Row 2: risk-adjusted ratios */}
      <div className="grid gap-4 rounded-md border border-hairline bg-surface p-5 sm:grid-cols-5">
        {perfRow2.map((m) => (
          <div key={m.label} className="v3-stat">
            <span className="v3-stat-label">{m.label}</span>
            {loading ? (
              <Skeleton className="h-6 w-20" />
            ) : (
              <span className={`v3-value sm ${m.tone}`}>{m.value}</span>
            )}
          </div>
        ))}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Monthly Returns</CardTitle>
            <CardDescription>P&L % grouped by exit month</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[240px]">
              {monthlyReturns.length === 0 ? (
                <div className="text-center pt-10">
                  <p className="text-[12px] text-text-2">No closed trades found for this backtest yet.</p>
                  <Link
                    href="/workbench"
                    className="font-mono text-[11px] text-mint underline-offset-4 hover:underline"
                  >
                    Rerun backtest with a wider date range →
                  </Link>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlyReturns}>
                    <CartesianGrid
                      strokeDasharray="2 4"
                      stroke="var(--hairline)"
                      strokeOpacity={0.5}
                    />
                    <XAxis
                      dataKey="month"
                      tick={{ fontSize: 10, fill: 'var(--text-3)', fontFamily: 'var(--f-mono)' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'var(--text-3)', fontFamily: 'var(--f-mono)' }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) => `${v}%`}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--bg-2)',
                        border: '1px solid var(--hairline)',
                        borderRadius: '2px',
                        fontFamily: 'var(--f-mono)',
                        fontSize: '11px',
                      }}
                      formatter={(v: number) => [`${v > 0 ? '+' : ''}${v}%`, 'Return']}
                    />
                    <Bar dataKey="value" radius={[2, 2, 0, 0]}>
                      {monthlyReturns.map((entry, i) => (
                        <Cell
                          key={i}
                          fill={entry.value >= 0 ? 'var(--mint)' : 'var(--alert)'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Cumulative Returns</CardTitle>
            <CardDescription>Running total P&L %</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[240px]">
              {cumulativeLineData.length === 0 ? (
                <div className="text-center pt-10">
                  <p className="text-[12px] text-text-2">No cumulative series available yet.</p>
                  <Link
                    href="/workbench"
                    className="font-mono text-[11px] text-mint underline-offset-4 hover:underline"
                  >
                    Run or rerun backtest →
                  </Link>
                </div>
              ) : (
                <LineSeries
                  data={cumulativeLineData}
                  height={240}
                  width={520}
                  formatY={(v) => `${v.toFixed(0)}%`}
                />
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {trades.length >= 2 && (
        <Card>
          <CardHeader>
            <CardTitle>Regime Timeline</CardTitle>
            <CardDescription>Regime at trade entry — continuous view across the backtest</CardDescription>
          </CardHeader>
          <CardContent>
            <RegimeTimelineChart trades={trades} regimeLabels={regimeLabels} />
            <RegimeBreakdown trades={trades} regimeLabels={regimeLabels} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Return Distribution</CardTitle>
          <CardDescription>
            Full distribution profile: edge, tail risk, and dispersion.
            Tail Ratio = P95 / |P5| (&gt;1 → right-skewed wins outpace left-tail losses).
            Kurtosis &gt;0 indicates fat tails vs. normal.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SectionInsightCard jobId={jobId} sectionKey="return_distribution" className="mb-4" />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            {distMetrics.map((m) => (
              <div key={m.label} className="v3-stat">
                <span className="v3-stat-label">{m.label}</span>
                {loading ? (
                  <Skeleton className="h-5 w-16" />
                ) : (
                  <span className="v3-value sm">{m.value}</span>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
