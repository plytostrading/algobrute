'use client';

/**
 * OHLCVChart — Slice C.2 v2 Task 6.2.
 *
 * Per-ticker close-price line chart consuming ``useGetOhlcvQuery`` (Task
 * 3.1).  Renders four data states:
 *
 *   - loading   → animated skeleton placeholder
 *   - error     → terse error + Retry button (triggers Tanstack refetch)
 *   - empty     → "No history for {ticker}" copy
 *   - populated → recharts ``<LineChart>`` of close price over time
 *
 * Chart library choice: **recharts**.
 *
 *   - ``RegimeBandedChart`` (the canonical v3 chart primitive per
 *     ``memory/project_v3_chart_family.md``) is rejected here because
 *     it requires a per-point ``regime`` key; raw OHLCV from Slice B
 *     does not carry regime labels.  Forcing every point into a single
 *     "no-regime" segment would defeat the primitive's purpose and
 *     baked-in regime-ribbon / dashed-band visuals.
 *   - ``recharts@^2.15.4`` is already a workspace dep used by 10+
 *     existing surfaces (RiskSnapshotCard, BacktestResultsTabs, etc.).
 *     Reusing it keeps bundle weight flat.
 *
 * The widget renders inside the placeholder slot ``ohlcv-slot`` exposed
 * by ``TickerPanel`` (Task 6.1).  A follow-up "wire widgets" commit will
 * swap the slot for ``<OHLCVChart ticker={ticker} />``.  Task 6.2 is
 * scoped to building the widget; placement integration is deferred.
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - bg-surface-2, border-hairline, text-text, text-text-2, text-text-3
 *
 * Hard-coded ``period`` default of ``'18m'`` matches Slice B's Tiingo
 * 24 h cache TTL + the 18-month default OHLCVHistory window agreed in
 * the engine repo (`src/algobrute/contracts/market.py`).
 */

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { useGetOhlcvQuery, type OHLCVBar } from '@/lib/marketApi';

interface Props {
  ticker: string;
  /** OHLCV history window.  Defaults to ``'18m'`` (matches Slice B). */
  period?: string;
}

function fmtTick(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 7);
  return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
}

function fmtPrice(v: number): string {
  // Two decimals are sufficient for sub-$1000 equities; the chart will
  // recompute domain so very large or small values still display
  // reasonably.
  return `$${v.toFixed(2)}`;
}

export function OHLCVChart({ ticker, period = '18m' }: Props) {
  const { data, isLoading, isError, refetch } = useGetOhlcvQuery({
    ticker,
    period,
  });

  if (isLoading) {
    return (
      <div
        className="h-[180px] bg-surface-2 rounded border border-hairline animate-pulse"
        data-testid="ohlcv-skeleton"
      />
    );
  }

  if (isError || !data) {
    return (
      <div
        className="h-[180px] bg-surface-2 rounded border border-hairline flex items-center justify-center text-xs text-text-2 gap-2"
        data-testid="ohlcv-error"
      >
        <span>Could not load OHLCV</span>
        <button
          type="button"
          onClick={() => refetch()}
          className="underline hover:text-text"
        >
          Retry
        </button>
      </div>
    );
  }

  if (data.bars.length === 0) {
    return (
      <div
        className="h-[180px] bg-surface-2 rounded border border-hairline flex items-center justify-center text-xs text-text-3"
        data-testid="ohlcv-empty"
      >
        No history for {ticker}
      </div>
    );
  }

  // ─── Populated state ────────────────────────────────────────────────
  // recharts wants a plain array; project the (date, close) tuple it
  // actually plots.  Keep ``OHLCVBar`` available for tooltip formatting
  // should the chart later add OHLC candle/wick rendering.
  const series = data.bars.map((b: OHLCVBar) => ({
    date: b.date,
    close: b.close,
  }));

  return (
    <div
      className="bg-surface-2 rounded border border-hairline p-2 space-y-1"
      data-testid="ohlcv-chart"
    >
      <header className="flex items-baseline justify-between text-xs text-text-2 px-1">
        <span className="font-semibold text-text">{ticker}</span>
        <span className="text-text-3">{period}</span>
      </header>
      <div className="h-[150px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={series}
            margin={{ top: 4, right: 8, bottom: 4, left: 8 }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="var(--hairline)"
              vertical={false}
            />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 9, fill: 'var(--text-3)' }}
              tickFormatter={fmtTick}
              minTickGap={24}
              stroke="var(--hairline)"
            />
            <YAxis
              tick={{ fontSize: 9, fill: 'var(--text-3)' }}
              tickFormatter={fmtPrice}
              width={48}
              domain={['auto', 'auto']}
              stroke="var(--hairline)"
            />
            <Tooltip
              contentStyle={{
                background: 'var(--surface)',
                border: '1px solid var(--hairline)',
                fontSize: 11,
              }}
              formatter={(v: number) => [fmtPrice(v), 'Close']}
              labelFormatter={fmtTick}
            />
            <Line
              type="monotone"
              dataKey="close"
              stroke="var(--mint)"
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
