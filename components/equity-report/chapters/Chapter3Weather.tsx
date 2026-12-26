'use client';

import { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
  ReferenceLine,
  ComposedChart,
  Bar,
  ErrorBar,
  Cell,
} from 'recharts';
import { Eye, Table2, Activity } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { V3Card, V3CardBody, V3CardHead } from '@/components/v3/primitives/Card';
import {
  buildWeatherSeries,
  closedTradesByExit,
  computeLabelLag,
  computeRegimeMetrics,
  computeRegimeTransitions,
  REGIME_PALETTE,
  SERIES_PALETTE,
  type RegimeId,
} from '@/lib/equityReportAnalytics';
import {
  fmtNum,
  fmtPct,
  fmtUsd,
  renderChapter3Narrative,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import type {
  EquityReportBundle,
  Passport12CellEntry,
  ReportViewMode,
} from '@/types/equityReport';

interface Chapter3WeatherProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
}

type LensLevel = 'GREEN' | 'YELLOW' | 'AMBER';

function LensChip({
  lensId,
  label,
  level,
  lensOn,
  onInspect,
}: {
  lensId: string;
  label: string;
  level: LensLevel;
  lensOn: boolean;
  onInspect: (id: string) => void;
}) {
  if (!lensOn) return null;
  const toneClass =
    level === 'GREEN'
      ? 'border-mint-2/45 bg-mint/10 text-mint-2 hover:bg-mint/20'
      : level === 'AMBER'
        ? 'border-alert/45 bg-alert/10 text-alert hover:bg-alert/20'
        : 'border-warn/50 bg-warn/10 text-text hover:bg-warn/20';

  return (
    <button
      type="button"
      onClick={() => onInspect(lensId)}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider transition-colors ${toneClass}`}
    >
      <Eye className="h-2.5 w-2.5" aria-hidden="true" />
      {label}
    </button>
  );
}

interface ContiguousBand {
  startDate: string;
  endDate: string;
  regime: RegimeId;
  nBars: number;
  startClose: number | null;
  endClose: number | null;
  startEquity: number | null;
  endEquity: number | null;
}

const REGIME_IDS: readonly RegimeId[] = [0, 1, 2, 3];

const HATCHED_BG_STYLE = {
  backgroundImage:
    'repeating-linear-gradient(-45deg, transparent, transparent 5px, var(--hairline-strong) 5px, var(--hairline-strong) 6px)',
};

export function Chapter3Weather({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
}: Chapter3WeatherProps) {
  const [horizonTable, setHorizonTable] = useState(false);
  const [metricsTable, setMetricsTable] = useState(false);

  const p = bundle.passport;
  const bars = useMemo(() => buildWeatherSeries(bundle.chartData), [bundle.chartData]);
  const closedTrades = useMemo(() => closedTradesByExit(bundle.trades), [bundle.trades]);
  const regimeMetrics = useMemo(
    () => computeRegimeMetrics(bundle.trades, p, bars),
    [bundle.trades, p, bars],
  );
  const transitions = useMemo(() => computeRegimeTransitions(bars), [bars]);
  const labelLag = useMemo(() => computeLabelLag(bars), [bars]);
  const narrative = useMemo(
    () => renderChapter3Narrative(bundle, bars, regimeMetrics),
    [bundle, bars, regimeMetrics],
  );

  // Build exact contiguous regime runs anchored on plotted bar dates so ReferenceArea
  // endpoints always exist in the categorical Recharts XAxis data.
  const contiguousBands = useMemo<ContiguousBand[]>(() => {
    const runs: ContiguousBand[] = [];
    for (const bar of bars) {
      if (bar.regime == null) continue;
      const last = runs[runs.length - 1];
      if (last && last.regime === bar.regime) {
        last.endDate = bar.date;
        last.nBars += 1;
        if (bar.close != null) last.endClose = bar.close;
        if (bar.equity != null) last.endEquity = bar.equity;
      } else {
        runs.push({
          startDate: bar.date,
          endDate: bar.date,
          regime: bar.regime,
          nBars: 1,
          startClose: bar.close,
          endClose: bar.close,
          startEquity: bar.equity,
          endEquity: bar.equity,
        });
      }
    }
    return runs;
  }, [bars]);

  const headline = useMemo(() => {
    if (bars.length === 0) {
      return 'No historical price or regime series is attached to this run.';
    }
    const sorted = [...regimeMetrics].sort((a, b) => b.nTrades - a.nTrades);
    const dominant = sorted[0];
    const zeroNames = regimeMetrics.filter((r) => r.nTrades === 0).map((r) => r.name);
    const insuffCount = regimeMetrics.filter((r) => r.insufficient).length;

    if (zeroNames.length > 0 && dominant) {
      return `Most trades land in ${dominant.name} (n=${dominant.nTrades}), while ${zeroNames.join(', ')} recorded zero trades.`;
    }
    return `Trades span all four volatility states, but ${insuffCount} of 4 buckets lack 30-trade sample depth.`;
  }, [bars.length, regimeMetrics]);

  // Chart data for per-regime mean return with 95% CI ErrorBar
  const regimeReturnChartData = useMemo(
    () =>
      regimeMetrics.map((row) => {
        const pal = REGIME_PALETTE[row.regime];
        const halfWidth =
          row.meanReturnPct != null && row.meanReturnCi != null
            ? Math.max(0, row.meanReturnCi[1] - row.meanReturnPct)
            : 0;
        return {
          label: `${pal.code} · ${pal.name}`,
          regime: row.regime,
          color: pal.color,
          meanReturnPct: row.meanReturnPct,
          ciHalfWidth: halfWidth,
          nTrades: row.nTrades,
          winRate: row.winRate,
          insufficient: row.insufficient,
        };
      }),
    [regimeMetrics],
  );

  // Organize 12-cell matrix by market_regime × stress_level
  const matrixGrid = useMemo(() => {
    const m = bundle.matrix12;
    if (!m) return null;
    const cellMap = new Map<string, Passport12CellEntry>();
    for (const c of m.cells) {
      cellMap.set(`${c.market_regime}|${c.stress_level}`, c);
    }
    return {
      matrix: m,
      marketRegimes: m.market_regimes,
      stressLevels: m.stress_levels,
      cellMap,
    };
  }, [bundle.matrix12]);

  const anyCountMismatch = regimeMetrics.some((r) => r.nTrades !== r.passportCount);

  return (
    <div className="space-y-6" data-testid="chapter-3-weather">
      {/* Chapter Header — sole chapter eyebrow */}
      <section className="rounded-lg border border-hairline-strong bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="eyebrow !text-text-2 !mb-0">
            Chapter 03 · The Weather — When does it work, and when is the forecast late?
          </span>
          <Badge variant="outline" className="font-mono text-[10px] text-text-2">
            Regime model {p?.regime_model_version ?? '1.0.0'} · 4 states
          </Badge>
        </div>
        <h2 className="font-display text-3xl leading-tight font-normal text-text">
          {headline}
        </h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-text-2">{narrative}</p>
        {viewMode === 'evidence' && (
          <div className="mt-4 flex flex-wrap gap-3 border-t border-hairline pt-3 font-mono text-[11px] text-text-2">
            <span>sessions={bars.length}</span>
            <span>contiguous_bands={contiguousBands.length}</span>
            <span>transitions={transitions.nTransitions}</span>
            <span>shocks_3sigma={labelLag.events.length}</span>
            {p?.regime_labels_hash && (
              <span>labels_hash={p.regime_labels_hash.slice(0, 12)}</span>
            )}
          </div>
        )}
      </section>

      {/* Section 1: 12-col Horizon Strip — two stacked panels on shared x-axis (NOT dual axis) */}
      <V3Card>
        <V3CardHead className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="font-display text-2xl font-normal text-text">
              Underlying price and strategy equity across four market-stress regimes
            </h3>
            <p className="text-xs text-text-2">
              Two separate vertical scales sharing one trading-date axis. Bands come from regime
              model {p?.regime_model_version ?? '1.0.0'}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={horizonTable ? 'secondary' : 'outline'}
              onClick={() => setHorizonTable((v) => !v)}
              aria-pressed={horizonTable}
              className="h-7 px-2.5 text-xs font-mono"
            >
              <Table2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {horizonTable ? 'View chart' : 'View as table'}
            </Button>
            <LensChip
              lensId="ch3.regime_series"
              label="GREEN · T1"
              level="GREEN"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </div>
        </V3CardHead>

        <V3CardBody className="space-y-4">
          {/* Okabe-Ito regime legend with secondary code & pattern cues */}
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="font-mono text-[11px] text-text-2">Regime bands (16% fill):</span>
            {REGIME_IDS.map((rid) => {
              const pal = REGIME_PALETTE[rid];
              return (
                <span
                  key={rid}
                  className="inline-flex items-center gap-1.5 rounded border border-hairline-strong bg-surface-2/50 px-2 py-0.5 font-mono text-[11px] text-text"
                >
                  <span
                    className="inline-block h-2.5 w-3.5 rounded-xs border border-text-2/50"
                    style={{ backgroundColor: pal.color, opacity: 0.55 }}
                    aria-hidden="true"
                  />
                  <strong>{pal.code}</strong>
                  <span>{pal.name}</span>
                </span>
              );
            })}
          </div>

          {bars.length === 0 ? (
            <p className="py-10 text-center text-xs text-text-2">
              No market price or strategy equity series available.
            </p>
          ) : horizonTable ? (
            <div className="max-h-[380px] overflow-auto rounded-md border border-hairline">
              <table className="w-full border-collapse text-left font-mono text-[11px]">
                <thead className="sticky top-0 bg-surface-2 border-b border-hairline-strong text-text-2">
                  <tr>
                    <th className="px-3 py-2">Start Date</th>
                    <th className="px-3 py-2">End Date</th>
                    <th className="px-3 py-2">Regime</th>
                    <th className="px-3 py-2 text-right">Bars</th>
                    <th className="px-3 py-2 text-right">End Close (USD)</th>
                    <th className="px-3 py-2 text-right">End Equity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {contiguousBands.map((band, idx) => {
                    const pal = REGIME_PALETTE[band.regime];
                    return (
                      <tr key={`${band.startDate}-${idx}`}>
                        <td className="px-3 py-1.5 text-text">{band.startDate}</td>
                        <td className="px-3 py-1.5 text-text">{band.endDate}</td>
                        <td className="px-3 py-1.5 text-text">
                          {pal.code} · {pal.name}
                        </td>
                        <td className="px-3 py-1.5 text-right text-text-2">{band.nBars}</td>
                        <td className="px-3 py-1.5 text-right text-text">
                          {band.endClose != null ? fmtUsd(band.endClose) : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right text-text">
                          {band.endEquity != null ? band.endEquity.toFixed(4) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Top Panel: AAPL Close Price */}
              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-text-2">
                  <span>
                    {bundle.summary.ticker} Close Price — USD, pre-2020-split share basis
                  </span>
                  <span>
                    {bars[0]?.close != null ? fmtUsd(bars[0].close) : '—'} →{' '}
                    {bars[bars.length - 1]?.close != null
                      ? fmtUsd(bars[bars.length - 1].close)
                      : '—'}
                  </span>
                </div>
                <div className="h-[210px] w-full">
                  <ResponsiveContainer width="100%" height={210}>
                    <LineChart
                      data={bars}
                      syncId="ch3-horizon"
                      margin={{ top: 8, right: 16, left: 20, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                      {contiguousBands.map((band, idx) => (
                        <ReferenceArea
                          key={`p-${idx}`}
                          x1={band.startDate}
                          x2={band.endDate}
                          fill={REGIME_PALETTE[band.regime].color}
                          fillOpacity={0.16}
                          stroke="var(--text-2)"
                          strokeOpacity={0.18}
                          strokeWidth={0.5}
                          ifOverflow="extendDomain"
                        />
                      ))}
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        minTickGap={60}
                        tickFormatter={(d: string) => d.slice(0, 7)}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        tickFormatter={(v: number) => `$${Math.round(v)}`}
                        domain={['auto', 'auto']}
                        label={{
                          value: 'Close (USD, pre-2020-split)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: -8,
                          style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                        }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--surface)',
                          borderColor: 'var(--hairline-strong)',
                          fontSize: 11,
                        }}
                        formatter={(val: number) => [
                          fmtUsd(val),
                          `${bundle.summary.ticker} Close (pre-2020-split)`,
                        ]}
                      />
                      <Line
                        type="monotone"
                        dataKey="close"
                        stroke="var(--text)"
                        strokeWidth={1.6}
                        dot={false}
                        isAnimationActive={false}
                        connectNulls
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Bottom Panel: Strategy Equity Curve */}
              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-text-2">
                  <span>Strategy Equity — Start = 1.0 · ~10% capital deployed per trade</span>
                  <span>
                    End equity:{' '}
                    {bars[bars.length - 1]?.equity != null
                      ? bars[bars.length - 1].equity!.toFixed(4)
                      : '—'}
                  </span>
                </div>
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height={220}>
                    <LineChart
                      data={bars}
                      syncId="ch3-horizon"
                      margin={{ top: 8, right: 16, left: 20, bottom: 26 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                      {contiguousBands.map((band, idx) => (
                        <ReferenceArea
                          key={`e-${idx}`}
                          x1={band.startDate}
                          x2={band.endDate}
                          fill={REGIME_PALETTE[band.regime].color}
                          fillOpacity={0.16}
                          stroke="var(--text-2)"
                          strokeOpacity={0.18}
                          strokeWidth={0.5}
                          ifOverflow="extendDomain"
                        />
                      ))}
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        minTickGap={60}
                        tickFormatter={(d: string) => d.slice(0, 7)}
                        label={{
                          value: 'Trading Session Date (YYYY-MM)',
                          position: 'insideBottom',
                          offset: -16,
                          style: { fontSize: 10, fill: 'var(--text-2)' },
                        }}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        tickFormatter={(v: number) => v.toFixed(3)}
                        domain={['auto', 'auto']}
                        label={{
                          value: 'Equity (start = 1.0)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: -8,
                          style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                        }}
                      />
                      <ReferenceLine y={1.0} stroke="var(--text-2)" strokeDasharray="3 3" />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--surface)',
                          borderColor: 'var(--hairline-strong)',
                          fontSize: 11,
                        }}
                        formatter={(val: number) => [val.toFixed(4), 'Strategy Equity']}
                      />
                      <Line
                        type="monotone"
                        dataKey="equity"
                        stroke={SERIES_PALETTE.strategy}
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive={false}
                        connectNulls
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          <p className="text-[11px] text-text-2 leading-relaxed">
            n = {bars.length.toLocaleString()} sessions ({bars[0]?.date ?? '—'} to{' '}
            {bars[bars.length - 1]?.date ?? '—'}), {contiguousBands.length} contiguous regime runs.{' '}
            {bundle.summary.ticker} close is shown in USD, pre-2020-split share basis; strategy
            equity (path 0) starts at 1.0 with ~10% of capital deployed per trade, so curve moves
            appear modest beside unlevered {bundle.summary.ticker}. Observed series — confidence
            interval not applicable.
          </p>
        </V3CardBody>
      </V3Card>

      {/* Section 2: 7/5 Grid — Per-Regime Breakdown & Transition/Label-Lag Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 7 cols: Per-Regime Performance */}
        <V3Card className="lg:col-span-7">
          <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-2xl font-normal text-text">
                Win rate, mean return, and sample depth by entry regime
              </h3>
              <p className="text-xs text-text-2 mt-0.5">
                Grouped by closed-trade entry regime; buckets under 30 trades are flagged
                insufficient.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={metricsTable ? 'secondary' : 'outline'}
                onClick={() => setMetricsTable((v) => !v)}
                aria-pressed={metricsTable}
                className="h-7 px-2.5 text-xs font-mono"
              >
                <Table2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {metricsTable ? 'View chart' : 'View as table'}
              </Button>
              <LensChip
                lensId="ch3.regime_metrics"
                label="YELLOW · T1"
                level="YELLOW"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </div>
          </V3CardHead>

          <V3CardBody className="space-y-4">
            {!metricsTable && (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height={220}>
                  <ComposedChart
                    layout="vertical"
                    data={regimeReturnChartData}
                    margin={{ top: 8, right: 26, left: 26, bottom: 24 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                      label={{
                        value: 'Mean Trade Return % (with 95% CI when n ≥ 2)',
                        position: 'insideBottom',
                        offset: -15,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={96}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Entry Regime',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -14,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <ReferenceLine x={0} stroke="var(--text-2)" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                      }}
                      formatter={(val: number, _name, item) => {
                        const row = item?.payload as
                          | { nTrades?: number; ciHalfWidth?: number }
                          | undefined;
                        if (val == null || !Number.isFinite(val)) return ['—', 'Mean Return'];
                        const ciStr =
                          row && row.nTrades != null && row.nTrades >= 2 && row.ciHalfWidth
                            ? ` ± ${row.ciHalfWidth.toFixed(2)}%`
                            : ' (CI suppressed)';
                        return [`${val.toFixed(2)}%${ciStr} (n=${row?.nTrades ?? 0})`, 'Mean Return'];
                      }}
                    />
                    <Bar
                      dataKey="meanReturnPct"
                      barSize={18}
                      isAnimationActive={false}
                      radius={[2, 2, 2, 2]}
                    >
                      {regimeReturnChartData.map((entry) => (
                        <Cell
                          key={entry.label}
                          fill={entry.color}
                          fillOpacity={entry.insufficient ? 0.45 : 0.85}
                          stroke="var(--text-2)"
                          strokeWidth={0.75}
                        />
                      ))}
                      <ErrorBar
                        dataKey="ciHalfWidth"
                        width={5}
                        strokeWidth={1.6}
                        stroke="var(--text)"
                        direction="x"
                      />
                    </Bar>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}

            {/* Complete metric breakdown table (always visible in table mode, compact summary under chart) */}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                    <th className="py-2 pr-3">Regime</th>
                    <th className="py-2 pr-3 text-right">Trades</th>
                    <th className="py-2 pr-3 text-right">Win Rate (95% CI)</th>
                    <th className="py-2 pr-3 text-right">Mean Ret % (95% CI)</th>
                    <th className="py-2 pr-3 text-right">Net P&L</th>
                    <th className="py-2 text-right">Trades / 100b</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline font-mono text-[11px]">
                  {regimeMetrics.map((row) => {
                    const pal = REGIME_PALETTE[row.regime];
                    const mismatch = row.nTrades !== row.passportCount;
                    return (
                      <tr key={row.regime}>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="inline-block h-2.5 w-2.5 rounded-xs border border-text-2/50 shrink-0"
                              style={{ backgroundColor: pal.color, opacity: 0.7 }}
                              aria-hidden="true"
                            />
                            <span className="font-semibold text-text">
                              {pal.code} · {pal.name}
                            </span>
                            {row.insufficient && (
                              <Badge
                                variant="outline"
                                className="font-mono text-[9px] border-warn/50 bg-warn/10 text-text px-1.5 py-0"
                              >
                                insufficient
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-right text-text">
                          {row.nTrades}
                          {mismatch && (
                            <span className="block text-[10px] text-text-2">
                              passport: {row.passportCount}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-right text-text">
                          {row.winRate != null ? fmtPct(row.winRate * 100, 1, false) : '—'}
                          <span className="block text-[10px] text-text-2">
                            {row.winRateCi
                              ? `[${(row.winRateCi[0] * 100).toFixed(0)}%, ${(row.winRateCi[1] * 100).toFixed(0)}%]`
                              : '—'}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right text-text">
                          {row.meanReturnPct != null ? fmtPct(row.meanReturnPct, 2) : '—'}
                          <span className="block text-[10px] text-text-2">
                            {row.meanReturnCi
                              ? `[${row.meanReturnCi[0].toFixed(2)}%, ${row.meanReturnCi[1].toFixed(2)}%]`
                              : '—'}
                          </span>
                        </td>
                        <td
                          className={`py-2.5 pr-3 text-right font-medium ${
                            row.netPnlUsd > 0
                              ? 'text-mint-2'
                              : row.netPnlUsd < 0
                                ? 'text-alert'
                                : 'text-text-2'
                          }`}
                        >
                          {row.nTrades > 0 ? fmtUsd(row.netPnlUsd, true) : '—'}
                        </td>
                        <td className="py-2.5 text-right text-text-2">
                          {row.tradesPer100Bars != null ? fmtNum(row.tradesPer100Bars, 1) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {anyCountMismatch && (
              <p className="rounded border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-[11px] text-text">
                Closed-trade counts and passport <span className="font-mono">n_trades_per_regime</span>{' '}
                differ; both figures are shown above.
              </p>
            )}

            <p className="text-[11px] text-text-2 leading-relaxed">
              n = {closedTrades.length} closed trades across {bars.length.toLocaleString()} bars.
              Win rate intervals use Wilson 95% CI; mean return intervals use ±1.96·s/√n. Intervals
              are suppressed when n &lt; 2, and buckets with n &lt; 30 are marked insufficient.
              Missing passport keys represent zero trades.
            </p>
          </V3CardBody>
        </V3Card>

        {/* Right 5 cols: Transition Matrix + 3σ Shock Label-Lag */}
        <div className="lg:col-span-5 space-y-5">
          {/* Transition Matrix */}
          <V3Card>
            <V3CardHead>
              <div>
                <h3 className="font-display text-xl font-normal text-text">
                  Regime transition probabilities and mean dwell time
                </h3>
                <p className="text-xs text-text-2 mt-0.5">
                  Bar-to-bar empirical Markov transitions across expanded regime bands.
                </p>
              </div>
            </V3CardHead>
            <V3CardBody className="space-y-3">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse font-mono text-[11px]">
                  <thead>
                    <tr className="border-b border-hairline-strong text-text-2">
                      <th className="py-1.5 pr-2 text-left">From \ To</th>
                      {REGIME_IDS.map((rid) => (
                        <th key={rid} className="px-1.5 py-1.5 text-right">
                          {REGIME_PALETTE[rid].code}
                        </th>
                      ))}
                      <th className="pl-2 py-1.5 text-right">Dwell (b)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {REGIME_IDS.map((fromId) => (
                      <tr key={fromId}>
                        <th scope="row" className="py-2 pr-2 text-left font-semibold text-text">
                          {REGIME_PALETTE[fromId].code} · {REGIME_PALETTE[fromId].name}
                        </th>
                        {REGIME_IDS.map((toId) => {
                          const prob = transitions.probabilities[fromId]?.[toId] ?? null;
                          const count = transitions.counts[fromId]?.[toId] ?? 0;
                          const alpha = prob != null ? Math.min(0.35, prob * 0.35) : 0;
                          return (
                            <td
                              key={toId}
                              className="px-1.5 py-2 text-right text-text"
                              style={{
                                backgroundColor:
                                  alpha > 0
                                    ? `rgba(0, 114, 178, ${alpha.toFixed(3)})`
                                    : undefined,
                              }}
                            >
                              <div>{prob != null ? `${(prob * 100).toFixed(0)}%` : '—'}</div>
                              {viewMode === 'evidence' && (
                                <div className="text-[9px] text-text-2">c={count}</div>
                              )}
                            </td>
                          );
                        })}
                        <td className="pl-2 py-2 text-right text-text-2">
                          {transitions.meanDwellBars[fromId] != null
                            ? fmtNum(transitions.meanDwellBars[fromId], 1)
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-text-2">
                n = {transitions.nTransitions} state switches across {bars.length.toLocaleString()}{' '}
                bars. Point estimates; interval not available.
              </p>
            </V3CardBody>
          </V3Card>

          {/* 3σ Shock Label-Lag Diagnostic */}
          <V3Card>
            <V3CardHead className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-xl font-normal text-text">
                  How quickly regime labels react to 3σ price shocks
                </h3>
                <p className="text-xs text-text-2 mt-0.5">
                  Bars until stress regime escalates after a ≥3σ single-day log-return shock.
                </p>
              </div>
              <LensChip
                lensId="ch3.label_lag"
                label="YELLOW · T1"
                level="YELLOW"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </V3CardHead>
            <V3CardBody className="space-y-3">
              <div className="grid grid-cols-3 gap-2 font-mono">
                <div className="rounded border border-hairline bg-surface-2/50 p-2.5">
                  <div className="text-[10px] uppercase text-text-2">Median Lag</div>
                  <div className="mt-0.5 text-base font-semibold text-text">
                    {labelLag.medianLagBars != null
                      ? `${fmtNum(labelLag.medianLagBars, 1)} b`
                      : '—'}
                  </div>
                </div>
                <div className="rounded border border-hairline bg-surface-2/50 p-2.5">
                  <div className="text-[10px] uppercase text-text-2">Response Rate</div>
                  <div className="mt-0.5 text-base font-semibold text-text">
                    {labelLag.responseRate != null
                      ? fmtPct(labelLag.responseRate * 100, 0, false)
                      : '—'}
                  </div>
                </div>
                <div className="rounded border border-hairline bg-surface-2/50 p-2.5">
                  <div className="text-[10px] uppercase text-text-2">3σ Shocks</div>
                  <div className="mt-0.5 text-base font-semibold text-text">
                    n = {labelLag.events.length}
                  </div>
                </div>
              </div>

              {labelLag.events.length === 0 ? (
                <p className="text-xs text-text-2">
                  No ≥3σ price shocks detected after the 63-bar rolling volatility warmup.
                </p>
              ) : (
                <div className="max-h-[175px] overflow-auto rounded border border-hairline">
                  <table className="w-full border-collapse font-mono text-[11px]">
                    <thead className="sticky top-0 bg-surface-2 border-b border-hairline-strong text-text-2">
                      <tr>
                        <th className="px-2.5 py-1.5 text-left">Shock Date</th>
                        <th className="px-2.5 py-1.5 text-right">1d Return</th>
                        <th className="px-2.5 py-1.5 text-right">Label Lag</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {labelLag.events.map((ev) => (
                        <tr key={ev.date}>
                          <td className="px-2.5 py-1.5 text-text">{ev.date}</td>
                          <td
                            className={`px-2.5 py-1.5 text-right ${
                              ev.returnPct >= 0 ? 'text-mint-2' : 'text-alert'
                            }`}
                          >
                            {fmtPct(ev.returnPct, 2)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-text-2">
                            {ev.lagBars != null ? `${ev.lagBars} bars` : 'No response'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="text-[11px] text-text-2 leading-relaxed">
                n = {labelLag.events.length} deduplicated shocks (|ln(Cₜ/Cₜ₋₁)| ≥ 3σ using prior
                63-bar rolling σ excluding t; min 10-bar spacing; search window h = 0..10 bars).
                Descriptive lag — interval not available.
              </p>
            </V3CardBody>
          </V3Card>
        </div>
      </div>

      {/* Section 3: 8-col 12-Cell Composite Matrix (offset lg:col-start-5) + 4-col Hazard Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 8-col 12-Cell Composite Matrix */}
        <V3Card className="lg:col-span-8 lg:col-start-5 lg:row-start-1">
          <V3CardHead className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="eyebrow !text-text-2">Shadow Diagnostic Surface</div>
              <h3 className="font-display text-2xl font-normal text-text">
                12-Cell Composite Regime Matrix
              </h3>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Badge
                  variant="outline"
                  className="font-mono text-[10px] border-warn/50 bg-warn/10 text-text"
                >
                  {V8_RELABELS.regimeShadow}
                </Badge>
                {bundle.matrix12 && (
                  <span className="font-mono text-[11px] text-text-2">
                    {bundle.matrix12.insufficient_sample_count}/{bundle.matrix12.total_cells}{' '}
                    insufficient
                  </span>
                )}
              </div>
            </div>
            <LensChip
              lensId="ch3.matrix12"
              label="AMBER · T2"
              level="AMBER"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </V3CardHead>

          <V3CardBody className="space-y-4">
            {!matrixGrid ? (
              <p className="py-6 text-center text-xs text-text-2">
                12-cell composite regime matrix is not attached to this snapshot.
              </p>
            ) : (
              <>
                {/* Desktop 3×4 matrix */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full border-collapse font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-hairline-strong text-text-2">
                        <th className="py-2 pr-3 text-left uppercase">Market \ Stress</th>
                        {matrixGrid.stressLevels.map((stress) => (
                          <th key={stress} className="px-2 py-2 text-left uppercase">
                            {stress}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {matrixGrid.marketRegimes.map((mr) => (
                        <tr key={mr}>
                          <th
                            scope="row"
                            className="py-2.5 pr-3 text-left font-semibold uppercase text-text"
                          >
                            {mr}
                          </th>
                          {matrixGrid.stressLevels.map((stress) => {
                            const cell = matrixGrid.cellMap.get(`${mr}|${stress}`);
                            const isInsuff =
                              !cell ||
                              cell.n_trades === 0 ||
                              cell.status === 'insufficient_sample';
                            return (
                              <td key={stress} className="p-1.5 align-top">
                                <div
                                  className={`rounded border px-2.5 py-2 ${
                                    isInsuff
                                      ? 'border-hairline-strong bg-surface-2/40'
                                      : cell.qualified
                                        ? 'border-mint-2/50 bg-mint/10'
                                        : 'border-alert/40 bg-alert/10'
                                  }`}
                                  style={isInsuff ? HATCHED_BG_STYLE : undefined}
                                >
                                  {isInsuff ? (
                                    <>
                                      <div className="text-[10px] font-medium text-text-2">
                                        Insufficient (n={cell?.n_trades ?? 0})
                                      </div>
                                      <div className="mt-0.5 text-xs text-text-2">—</div>
                                    </>
                                  ) : (
                                    <>
                                      <div className="flex items-center justify-between text-[10px] text-text-2">
                                        <span>n={cell.n_trades}</span>
                                        <span>{cell.qualified ? 'Qual' : 'Unqual'}</span>
                                      </div>
                                      <div className="mt-0.5 text-xs font-semibold text-text">
                                        SR {fmtNum(cell.sharpe, 2)} ·{' '}
                                        {fmtPct(cell.win_rate * 100, 0, false)}
                                      </div>
                                    </>
                                  )}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile (<768px) grouped list per blueprint */}
                <div className="md:hidden space-y-3">
                  {matrixGrid.marketRegimes.map((mr) => (
                    <div
                      key={mr}
                      className="rounded-md border border-hairline bg-surface-2/30 p-3 space-y-2"
                    >
                      <div className="font-mono text-xs font-semibold uppercase text-text">
                        {mr}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {matrixGrid.stressLevels.map((stress) => {
                          const cell = matrixGrid.cellMap.get(`${mr}|${stress}`);
                          const isInsuff =
                            !cell ||
                            cell.n_trades === 0 ||
                            cell.status === 'insufficient_sample';
                          return (
                            <div
                              key={stress}
                              className="rounded border border-hairline-strong px-2.5 py-2 font-mono text-[11px]"
                              style={isInsuff ? HATCHED_BG_STYLE : undefined}
                            >
                              <div className="uppercase text-[10px] text-text-2">{stress}</div>
                              {isInsuff ? (
                                <div className="text-text-2 mt-0.5">
                                  Insufficient (n={cell?.n_trades ?? 0}) · —
                                </div>
                              ) : (
                                <div className="text-text font-semibold mt-0.5">
                                  SR {fmtNum(cell.sharpe, 2)} (n={cell.n_trades})
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>

                <p className="text-[11px] text-text-2 leading-relaxed">
                  n = {bundle.matrix12?.total_cells ?? 12} cells (3 market regimes × 4 stress
                  levels). Distinct from the 4-state bands above (regime model{' '}
                  {p?.regime_model_version ?? '1.0.0'}), this shadow surface is read-only and not
                  consumed by live bots. Stored placeholder zeros for Sharpe and win rate on
                  insufficient cells are intentionally hidden and shown as “—”.
                </p>
              </>
            )}
          </V3CardBody>
        </V3Card>

        {/* 4-col Hazard Panel (honest empty state, zero synthetic curves) */}
        <V3Card className="lg:col-span-4 lg:col-start-1 lg:row-start-1">
          <V3CardHead className="flex items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-xl font-normal text-text">
                {V8_RELABELS.hazardScore}
              </h3>
              <p className="text-xs text-text-2 mt-0.5">
                Transition hazard telemetry diagnostic.
              </p>
            </div>
            <LensChip
              lensId="ch3.hazard"
              label="AMBER · T2"
              level="AMBER"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </V3CardHead>
          <V3CardBody className="space-y-3">
            <div className="rounded-md border border-dashed border-hairline-strong bg-surface-2/40 p-4 text-center space-y-1.5">
              <Activity className="h-5 w-5 text-text-2 mx-auto" aria-hidden="true" />
              <div className="font-mono text-xs font-semibold text-text">
                Not captured in AB-413.
              </div>
              <p className="text-xs text-text-2 leading-relaxed">
                No calibrated or raw p01 transition hazard series is persisted in these artifacts.
                No synthetic curve is fabricated.
              </p>
            </div>

            {bundle.matrix12?.transition_phase_totals && (
              <div className="rounded border border-hairline bg-surface-2/30 p-2.5 space-y-1.5">
                <div className="font-mono text-[10px] uppercase text-text-2">
                  Persisted Transition Phase Totals
                </div>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-text-2">
                  {Object.entries(bundle.matrix12.transition_phase_totals).map(
                    ([phase, count]) => (
                      <div key={phase} className="flex justify-between">
                        <span>{phase}</span>
                        <span className="text-text">{count}</span>
                      </div>
                    ),
                  )}
                </div>
              </div>
            )}
          </V3CardBody>
        </V3Card>
      </div>
    </div>
  );
}
