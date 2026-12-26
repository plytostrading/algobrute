'use client';

import { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ComposedChart,
  Line,
} from 'recharts';
import { CheckCircle2, XCircle, MinusCircle, Eye } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { V3Card, V3CardBody, V3CardHead } from '@/components/v3/primitives/Card';
import {
  aggregateMonthlyPnl,
  buildCumulativeTradeWaterfall,
  buildGateRows,
  computeDropBestK,
  fmtPct,
  fmtUsd,
  renderChapter1Verdict,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import type { EquityReportBundle, ReportViewMode } from '@/types/equityReport';

interface Chapter1TakeProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
}

function LensChip({
  lensId,
  label,
  lensOn,
  onInspect,
}: {
  lensId: string;
  label: string;
  lensOn: boolean;
  onInspect: (id: string) => void;
}) {
  if (!lensOn) return null;
  return (
    <button
      type="button"
      onClick={() => onInspect(lensId)}
      className="inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-warn hover:bg-warn/20 transition-colors"
    >
      <Eye className="h-2.5 w-2.5" />
      {label}
    </button>
  );
}

export function Chapter1Take({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
}: Chapter1TakeProps) {
  const verdict = useMemo(() => renderChapter1Verdict(bundle), [bundle]);
  const dropRows = useMemo(() => computeDropBestK(bundle.trades, [0, 1, 3, 5]), [bundle.trades]);
  const monthlyData = useMemo(() => aggregateMonthlyPnl(bundle.trades), [bundle.trades]);
  const waterfallData = useMemo(
    () => buildCumulativeTradeWaterfall(bundle.trades),
    [bundle.trades],
  );
  const allGates = useMemo(() => buildGateRows(bundle), [bundle]);
  const evidenceChecks = allGates.filter((g) => g.group === 'evidence');
  const promotionGates = allGates.filter((g) => g.group === 'promotion');

  const toneBorder =
    verdict.tone === 'mint'
      ? 'border-l-mint'
      : verdict.tone === 'warn'
        ? 'border-l-warn'
        : 'border-l-alert';

  return (
    <div className="space-y-6" data-testid="chapter-1-take">
      {/* Verdict editorial lead */}
      <section
        className={`rounded-lg border border-hairline-strong border-l-4 ${toneBorder} bg-surface p-6`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="eyebrow">Chapter 01 · The Take — Should I trust this?</span>
          <LensChip
            lensId="ch1.verdict"
            label="YELLOW · T1"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        </div>
        <h2 className="font-display text-3xl leading-tight font-normal text-text">
          {verdict.headline}
        </h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-text-2">
          {verdict.body}
        </p>
        {viewMode === 'evidence' && bundle.passport && (
          <div className="mt-4 flex flex-wrap gap-3 font-mono text-[11px] text-text-2 border-t border-hairline pt-3">
            <span>sharpe_mean={bundle.passport.sharpe_mean.toFixed(4)}</span>
            <span>psr={bundle.passport.psr.toFixed(4)}</span>
            <span>dsr={bundle.passport.dsr.toFixed(4)}</span>
            <span>
              boot_ci95=[{bundle.passport.bootstrap_sharpe_ci_lower.toFixed(3)},{' '}
              {bundle.passport.bootstrap_sharpe_ci_upper.toFixed(3)}]
            </span>
            <span>
              min_trl={bundle.passport.actual_trl_observations}/
              {bundle.passport.min_trl_observations}
            </span>
          </div>
        )}
      </section>

      {/* Dual-column charts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Monthly P&L */}
        <V3Card className="xl:col-span-6">
          <V3CardHead className="flex items-center justify-between gap-2">
            <div>
              <div className="eyebrow">Profit Cadence</div>
              <h3 className="text-sm font-medium text-text">Monthly Net P&L (USD)</h3>
            </div>
            <LensChip
              lensId="ch1.monthly_pnl"
              label="GREEN · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </V3CardHead>
          <V3CardBody>
            {monthlyData.length === 0 ? (
              <p className="text-xs text-text-3 py-10 text-center">
                No closed trades available for monthly aggregation.
              </p>
            ) : (
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart
                    data={monthlyData}
                    margin={{ top: 10, right: 16, left: 14, bottom: 26 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      dataKey="month"
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      interval="preserveStartEnd"
                      label={{
                        value: 'Exit Month (YYYY-MM)',
                        position: 'insideBottom',
                        offset: -16,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => `$${Math.round(v)}`}
                      label={{
                        value: 'Net P&L (USD)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -4,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <ReferenceLine y={0} stroke="var(--text-3)" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                      }}
                      formatter={(val: number) => [fmtUsd(val, true), 'Net P&L']}
                    />
                    <Bar dataKey="pnlUsd" name="Monthly Net P&L">
                      {monthlyData.map((entry) => (
                        <Cell
                          key={entry.month}
                          fill={entry.pnlUsd >= 0 ? 'var(--mint)' : 'var(--alert)'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </V3CardBody>
        </V3Card>

        {/* Cumulative Trade P&L Waterfall */}
        <V3Card className="xl:col-span-6">
          <V3CardHead className="flex items-center justify-between gap-2">
            <div>
              <div className="eyebrow">Sequential Edge</div>
              <h3 className="text-sm font-medium text-text">
                Cumulative Trade P&L Waterfall
              </h3>
            </div>
            <LensChip
              lensId="ch1.trade_waterfall"
              label="GREEN · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </V3CardHead>
          <V3CardBody>
            {waterfallData.length === 0 ? (
              <p className="text-xs text-text-3 py-10 text-center">
                No closed trades available for waterfall chart.
              </p>
            ) : (
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height={260}>
                  <ComposedChart
                    data={waterfallData}
                    margin={{ top: 10, right: 16, left: 14, bottom: 26 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      dataKey="idx"
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Closed Trade # (Chronological)',
                        position: 'insideBottom',
                        offset: -16,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => `$${Math.round(v)}`}
                      label={{
                        value: 'Cumulative / Trade P&L (USD)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -4,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <ReferenceLine y={0} stroke="var(--text-3)" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                      }}
                      formatter={(val: number, name: string) => [
                        fmtUsd(val, true),
                        name === 'cumulativePnlUsd' ? 'Cumulative Net P&L' : 'Trade P&L',
                      ]}
                    />
                    <Bar dataKey="tradePnlUsd" name="tradePnlUsd" opacity={0.45}>
                      {waterfallData.map((entry) => (
                        <Cell
                          key={entry.idx}
                          fill={entry.tradePnlUsd >= 0 ? 'var(--mint)' : 'var(--alert)'}
                        />
                      ))}
                    </Bar>
                    <Line
                      type="monotone"
                      dataKey="cumulativePnlUsd"
                      name="cumulativePnlUsd"
                      stroke="var(--text)"
                      strokeWidth={2}
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </V3CardBody>
        </V3Card>
      </div>

      {/* Drop-Best-k fragility */}
      <V3Card>
        <V3CardHead className="flex items-center justify-between gap-2">
          <div>
            <div className="eyebrow">Concentration Check</div>
            <h3 className="text-sm font-medium text-text">
              Drop-Best-k Fragility Stress (Computed From Real Trades)
            </h3>
          </div>
          <LensChip
            lensId="ch1.fragility"
            label="GREEN · T1"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        </V3CardHead>
        <V3CardBody className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-3">
                <th className="py-2 pr-4">Scenario</th>
                <th className="py-2 pr-4">Remaining Trades</th>
                <th className="py-2 pr-4">Net P&L (USD)</th>
                <th className="py-2 pr-4">% of Total Profit</th>
                <th className="py-2 pr-4">Avg Trade %</th>
                {viewMode === 'evidence' && <th className="py-2">Removed Trades</th>}
              </tr>
            </thead>
            <tbody>
              {dropRows.map((row) => (
                <tr key={row.k} className="border-b border-hairline">
                  <td className="py-2.5 pr-4 font-medium text-text">
                    {row.k === 0 ? 'All trades (baseline)' : `Drop best ${row.k}`}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-text-2">
                    {row.remainingTrades}
                  </td>
                  <td
                    className={`py-2.5 pr-4 font-mono font-medium ${
                      row.netPnlUsd >= 0 ? 'text-mint' : 'text-alert'
                    }`}
                  >
                    {fmtUsd(row.netPnlUsd, true)}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-text-2">
                    {row.pctOfTotalPnl != null ? `${row.pctOfTotalPnl.toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-text-2">
                    {fmtPct(row.avgTradePct, 2)}
                  </td>
                  {viewMode === 'evidence' && (
                    <td className="py-2.5 font-mono text-[10px] text-text-3">
                      {row.droppedTickersOrDates.length > 0
                        ? row.droppedTickersOrDates.join(' · ')
                        : '—'}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </V3CardBody>
      </V3Card>

      {/* Separated Evidence Checks vs 9 Promotion Gates */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="eyebrow">Governance Boundary</div>
            <h3 className="font-display text-2xl font-normal text-text">
              {V8_RELABELS.gatesSeparation}
            </h3>
          </div>
          <LensChip
            lensId="ch1.gates"
            label="AMBER · T2"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Evidence checks */}
          <V3Card className="xl:col-span-6">
            <V3CardHead className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-text">
                10 Statistical Evidence Checks
              </span>
              <Badge variant="outline" className="font-mono text-[10px]">
                Discovery
              </Badge>
            </V3CardHead>
            <V3CardBody className="divide-y divide-hairline">
              {evidenceChecks.map((g) => (
                <GateRowItem key={g.id} gate={g} showDetail={viewMode === 'evidence'} />
              ))}
            </V3CardBody>
          </V3Card>

          {/* 9 promotion gates */}
          <V3Card className="xl:col-span-6">
            <V3CardHead className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-text">
                9 Paper-to-Live Promotion Gates
              </span>
              <Badge variant="outline" className="font-mono text-[10px] border-warn/40 text-warn">
                {V8_RELABELS.pendingLeg2}
              </Badge>
            </V3CardHead>
            <V3CardBody className="divide-y divide-hairline">
              {promotionGates.map((g) => (
                <GateRowItem key={g.id} gate={g} showDetail={viewMode === 'evidence'} />
              ))}
            </V3CardBody>
          </V3Card>
        </div>
      </div>
    </div>
  );
}

function GateRowItem({
  gate,
  showDetail,
}: {
  gate: ReturnType<typeof buildGateRows>[number];
  showDetail: boolean;
}) {
  return (
    <div className="py-2.5 flex items-start justify-between gap-3">
      <div className="flex items-start gap-2 min-w-0">
        {gate.passed === true ? (
          <CheckCircle2 className="h-4 w-4 text-mint shrink-0 mt-0.5" aria-label="Pass" />
        ) : gate.passed === false ? (
          <XCircle className="h-4 w-4 text-alert shrink-0 mt-0.5" aria-label="Fail" />
        ) : (
          <MinusCircle
            className="h-4 w-4 text-text-3 shrink-0 mt-0.5"
            aria-label="Not evaluated"
          />
        )}
        <div className="min-w-0">
          <div className="text-xs font-medium text-text">{gate.label}</div>
          {showDetail && (
            <div className="text-[11px] text-text-3 mt-0.5">{gate.detail}</div>
          )}
        </div>
      </div>
      <span
        className={`font-mono text-[11px] shrink-0 ${
          gate.passed === true
            ? 'text-mint'
            : gate.passed === false
              ? 'text-alert'
              : 'text-text-3'
        }`}
      >
        {gate.displayValue}
      </span>
    </div>
  );
}
