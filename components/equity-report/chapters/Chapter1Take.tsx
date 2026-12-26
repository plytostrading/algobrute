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
import {
  ChapterLead,
  EditorialExhibit,
  LensLink,
  StatusWord,
} from '@/components/equity-report/EditorialPrimitives';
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

  const p = bundle.passport;
  const verdictMeta = p ? (
    <span className="tabular-nums">
      {p.n_trades_total} trades · SR {p.sharpe_mean.toFixed(2)}
    </span>
  ) : undefined;

  return (
    <div className="space-y-10" data-testid="chapter-1-take">
      {/* Frameless editorial lead — zero left accent bar */}
      <ChapterLead
        eyebrow="Chapter 01 · The Take — Should I trust this?"
        headline={verdict.headline}
        narrative={verdict.body}
        meta={verdictMeta}
        lens={{
          id: 'ch1.verdict',
          label: 'YELLOW · T1',
          onInspect: onInspectLens,
          lensOn,
        }}
        evidenceStrip={
          viewMode === 'evidence' && p ? (
            <>
              <span>sharpe_mean={p.sharpe_mean.toFixed(4)}</span>
              <span>psr={p.psr.toFixed(4)}</span>
              <span>dsr={p.dsr.toFixed(4)}</span>
              <span>
                boot_ci95=[{p.bootstrap_sharpe_ci_lower.toFixed(3)},{' '}
                {p.bootstrap_sharpe_ci_upper.toFixed(3)}]
              </span>
              <span>
                min_trl={p.actual_trl_observations}/{p.min_trl_observations}
              </span>
            </>
          ) : undefined
        }
      />

      {/* Dual-column profit cadence & sequential edge exhibits */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-10">
        <EditorialExhibit
          className="xl:col-span-6"
          title="Monthly Net P&L (USD)"
          subtitle="Realized profit cadence aggregated by closed-trade exit month."
          actions={
            <LensLink
              lensId="ch1.monthly_pnl"
              label="GREEN · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          }
        >
          {monthlyData.length === 0 ? (
            <p className="text-xs text-text-2 py-10 text-center">
              No closed trades available for monthly aggregation.
            </p>
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height={260}>
                <BarChart
                  data={monthlyData}
                  margin={{ top: 10, right: 16, left: 14, bottom: 26 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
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
                  <ReferenceLine y={0} stroke="var(--text-2)" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      color: 'var(--text)',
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
        </EditorialExhibit>

        <EditorialExhibit
          className="xl:col-span-6"
          title="Cumulative Trade P&L Waterfall"
          subtitle="Sequential edge showing per-trade bars beneath cumulative realized P&L."
          actions={
            <LensLink
              lensId="ch1.trade_waterfall"
              label="GREEN · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          }
        >
          {waterfallData.length === 0 ? (
            <p className="text-xs text-text-2 py-10 text-center">
              No closed trades available for waterfall chart.
            </p>
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height={260}>
                <ComposedChart
                  data={waterfallData}
                  margin={{ top: 10, right: 16, left: 14, bottom: 26 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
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
                  <ReferenceLine y={0} stroke="var(--text-2)" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      color: 'var(--text)',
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
        </EditorialExhibit>
      </div>

      {/* Drop-Best-k concentration check */}
      <EditorialExhibit
        title="Drop-Best-k Fragility Stress"
        subtitle="Concentration check computed directly from realized closed trades."
        actions={
          <LensLink
            lensId="ch1.fragility"
            label="GREEN · T1"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">
                <th className="py-2 pr-4 font-normal">Scenario</th>
                <th className="py-2 pr-4 text-right font-normal">Remaining Trades</th>
                <th className="py-2 pr-4 text-right font-normal">Net P&L (USD)</th>
                <th className="py-2 pr-4 text-right font-normal">% of Total Profit</th>
                <th className="py-2 pr-4 text-right font-normal">Avg Trade %</th>
                {viewMode === 'evidence' && (
                  <th className="py-2 pl-2 font-normal">Removed Trades</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {dropRows.map((row) => (
                <tr key={row.k}>
                  <td className="py-2.5 pr-4 font-medium text-text">
                    {row.k === 0 ? 'All trades (baseline)' : `Drop best ${row.k}`}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-text-2">
                    {row.remainingTrades}
                  </td>
                  <td
                    className={`py-2.5 pr-4 text-right font-mono tabular-nums font-medium ${
                      row.netPnlUsd >= 0 ? 'text-mint' : 'text-alert'
                    }`}
                  >
                    {fmtUsd(row.netPnlUsd, true)}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-text-2">
                    {row.pctOfTotalPnl != null ? `${row.pctOfTotalPnl.toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-text-2">
                    {fmtPct(row.avgTradePct, 2)}
                  </td>
                  {viewMode === 'evidence' && (
                    <td className="py-2.5 pl-2 font-mono text-[11px] text-text-2">
                      {row.droppedTickersOrDates.length > 0
                        ? row.droppedTickersOrDates.join(' · ')
                        : '—'}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </EditorialExhibit>

      {/* Governance boundary: Evidence Checks vs 9 Promotion Gates */}
      <EditorialExhibit
        title={V8_RELABELS.gatesSeparation}
        subtitle="Discovery evidence checks are audited separately from paper-to-live promotion gates."
        actions={
          <LensLink
            lensId="ch1.gates"
            label="AMBER · T2"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        }
      >
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-10">
          {/* 10 Statistical Evidence Checks */}
          <div className="xl:col-span-6 space-y-2">
            <div className="flex items-baseline justify-between gap-3 pb-2 border-b border-hairline-strong">
              <h4 className="font-mono text-[11px] uppercase tracking-[0.06em] text-text">
                10 Statistical Evidence Checks
              </h4>
              <span className="font-mono text-[11px] text-text-2">Discovery</span>
            </div>
            <GateListTable rows={evidenceChecks} showDetail={viewMode === 'evidence'} />
          </div>

          {/* 9 Paper-to-Live Promotion Gates */}
          <div className="xl:col-span-6 space-y-2">
            <div className="flex items-baseline justify-between gap-3 pb-2 border-b border-hairline-strong">
              <h4 className="font-mono text-[11px] uppercase tracking-[0.06em] text-text">
                9 Paper-to-Live Promotion Gates
              </h4>
              <StatusWord tone="warn">{V8_RELABELS.pendingLeg2}</StatusWord>
            </div>
            <GateListTable rows={promotionGates} showDetail={viewMode === 'evidence'} />
          </div>
        </div>
      </EditorialExhibit>
    </div>
  );
}

function GateListTable({
  rows,
  showDetail,
}: {
  rows: ReturnType<typeof buildGateRows>;
  showDetail: boolean;
}) {
  return (
    <table className="w-full border-collapse text-left text-xs">
      <thead>
        <tr className="border-b border-hairline font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">
          <th className="py-1.5 pr-3 font-normal">Check</th>
          <th className="py-1.5 px-3 text-right font-normal">Reading</th>
          <th className="py-1.5 pl-3 text-right font-normal">Status</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-hairline">
        {rows.map((gate) => {
          const statusTone =
            gate.passed === true ? 'good' : gate.passed === false ? 'bad' : 'muted';
          const statusText =
            gate.passed === true ? 'Pass' : gate.passed === false ? 'Fail' : 'Not evaluated';
          const reading = gate.displayValue === 'Not evaluated' ? '—' : gate.displayValue;

          return (
            <tr key={gate.id}>
              <td className="py-2.5 pr-3 align-top">
                <div className="font-medium text-text">{gate.label}</div>
                {showDetail && (
                  <div className="text-[11px] text-text-2 mt-0.5 leading-snug">
                    {gate.detail}
                  </div>
                )}
              </td>
              <td className="py-2.5 px-3 text-right align-top font-mono text-[11px] tabular-nums text-text-2 whitespace-nowrap">
                {reading}
              </td>
              <td className="py-2.5 pl-3 text-right align-top">
                <StatusWord tone={statusTone}>{statusText}</StatusWord>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
