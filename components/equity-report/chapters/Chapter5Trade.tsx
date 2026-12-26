'use client';

import { useMemo, useState } from 'react';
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
  ScatterChart,
  Scatter,
} from 'recharts';
import {
  ChapterLead,
  EditorialExhibit,
  EditorialNote,
  LensLink,
  StatusWord,
  ToggleTextButton,
} from '@/components/equity-report/EditorialPrimitives';
import {
  closedTradesByExit,
  computeCostWaterfall,
  computeExitReasons,
  computeSetupFunnel,
  mulberry32,
  previewStopTarget,
  REGIME_PALETTE,
  SERIES_PALETTE,
  type WhatIfResult,
} from '@/lib/equityReportAnalytics';
import {
  fmtNum,
  fmtPct,
  fmtUsd,
  renderChapter5Narrative,
} from '@/lib/speed1Prose';
import type { EquityReportBundle, ReportViewMode } from '@/types/equityReport';

export interface Chapter5TradeProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
  onWhatIfChange?: (summary: string) => void;
}

/** Deterministic FNV-1a 32-bit hash for seeding trade_id strip-plot jitter. */
function hashStringSeed(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function quantile(sorted: readonly number[], q: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = Math.max(0, Math.min(1, q)) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function describeWhatIfBias(bias: WhatIfResult['bias']): {
  label: string;
  detail: string;
} {
  if (bias === 'optimistic') {
    return {
      label: 'Optimistic bias (best case)',
      detail:
        'Best case. A stop can only look helpful here, because trades that touched it and recovered are invisible.',
    };
  }
  if (bias === 'conservative') {
    return {
      label: 'Conservative bias',
      detail: 'Conservative. Missed target touches that later reversed are not credited.',
    };
  }
  if (bias === 'unknown') {
    return {
      label: 'Direction of bias unknown',
      detail:
        'Direction of bias unknown: both intraday stop-outs and missed intraday target touches are unobserved.',
    };
  }
  return {
    label: 'Baseline (no clamp)',
    detail: 'No ex-post clamp active — displaying realized closed-trade P&L.',
  };
}

interface WaterfallBarRow {
  step: string;
  deltaUsd: number;
  range: [number, number];
  kind: 'total' | 'cost' | 'credit' | 'residual';
  pctOfGross: number | null;
}

export function Chapter5Trade({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
  onWhatIfChange,
}: Chapter5TradeProps) {
  const [waterfallTable, setWaterfallTable] = useState(false);
  const [funnelTable, setFunnelTable] = useState(false);
  const [exitTable, setExitTable] = useState(false);
  const [scatterTable, setScatterTable] = useState(false);

  // Stop / Target sliders (0 means disabled/off)
  const [stopPctRaw, setStopPctRaw] = useState<number>(0);
  const [targetPctRaw, setTargetPctRaw] = useState<number>(0);

  const stopPct = stopPctRaw > 0 ? stopPctRaw : null;
  const targetPct = targetPctRaw > 0 ? targetPctRaw : null;

  const p = bundle.passport;
  const closedTrades = useMemo(() => closedTradesByExit(bundle.trades), [bundle.trades]);
  const waterfall = useMemo(() => computeCostWaterfall(bundle.trades), [bundle.trades]);
  const funnel = useMemo(
    () =>
      computeSetupFunnel(
        bundle.setupAttribution,
        bundle.setupAttributionTotal,
        p?.cpcv_n_splits ?? 6,
        p?.cpcv_k_groups ?? 2,
        closedTrades.length,
      ),
    [bundle.setupAttribution, bundle.setupAttributionTotal, p, closedTrades.length],
  );
  const exitReasons = useMemo(() => computeExitReasons(bundle.trades), [bundle.trades]);
  const whatIf = useMemo(
    () => previewStopTarget(bundle.trades, stopPct, targetPct),
    [bundle.trades, stopPct, targetPct],
  );
  const narrative = useMemo(
    () => renderChapter5Narrative(bundle, waterfall, funnel),
    [bundle, waterfall, funnel],
  );

  // Tier 1 spread distribution (bps per round trip)
  const tier1BpsStats = useMemo(() => {
    const vals: number[] = [];
    for (const t of closedTrades) {
      const notional = Math.abs(t.quantity) * t.entry_price;
      if (
        t.tier1_spread_usd != null &&
        Number.isFinite(t.tier1_spread_usd) &&
        Number.isFinite(notional) &&
        notional > 0
      ) {
        vals.push((1e4 * t.tier1_spread_usd) / notional);
      }
    }
    vals.sort((a, b) => a - b);
    return {
      n: vals.length,
      min: quantile(vals, 0),
      p25: quantile(vals, 0.25),
      median: quantile(vals, 0.5),
      p75: quantile(vals, 0.75),
      max: quantile(vals, 1),
    };
  }, [closedTrades]);

  // Build floating horizontal waterfall rows
  const { waterfallRows, showResidualWarning, totalFrictionUsd, feeDragPct } = useMemo(() => {
    if (!waterfall) {
      return {
        waterfallRows: [] as WaterfallBarRow[],
        showResidualWarning: false,
        totalFrictionUsd: 0,
        feeDragPct: null as number | null,
      };
    }

    const absGross = Math.abs(waterfall.grossUsd);
    const pct = (v: number) => (absGross > 1e-6 ? (v / absGross) * 100 : null);
    const hasResidual = Math.abs(waterfall.residualUsd) > 0.01 * waterfall.nUsed;

    const rows: WaterfallBarRow[] = [];
    let running = waterfall.grossUsd;

    rows.push({
      step: 'Gross P&L',
      deltaUsd: waterfall.grossUsd,
      range: [Math.min(0, waterfall.grossUsd), Math.max(0, waterfall.grossUsd)],
      kind: 'total',
      pctOfGross: 100,
    });

    const addCost = (step: string, cost: number) => {
      const next = running - cost;
      rows.push({
        step,
        deltaUsd: -cost,
        range: [Math.min(running, next), Math.max(running, next)],
        kind: 'cost',
        pctOfGross: pct(-cost),
      });
      running = next;
    };

    addCost('− Tier 0 Reg', waterfall.tier0Usd);
    addCost('− Tier 1 Spread', waterfall.tier1Usd);
    addCost('− Tier 2 Impact', waterfall.tier2Usd);
    addCost('− Borrow', waterfall.borrowUsd);

    const afterDiv = running + waterfall.dividendUsd;
    rows.push({
      step: '+ Dividend',
      deltaUsd: waterfall.dividendUsd,
      range: [Math.min(running, afterDiv), Math.max(running, afterDiv)],
      kind: 'credit',
      pctOfGross: pct(waterfall.dividendUsd),
    });
    running = afterDiv;

    if (hasResidual) {
      const next = running - waterfall.residualUsd;
      rows.push({
        step: 'Residual',
        deltaUsd: -waterfall.residualUsd,
        range: [Math.min(running, next), Math.max(running, next)],
        kind: 'residual',
        pctOfGross: pct(-waterfall.residualUsd),
      });
    }

    rows.push({
      step: 'Net Realized P&L',
      deltaUsd: waterfall.netUsd,
      range: [Math.min(0, waterfall.netUsd), Math.max(0, waterfall.netUsd)],
      kind: 'total',
      pctOfGross: pct(waterfall.netUsd),
    });

    const friction =
      waterfall.tier0Usd + waterfall.tier1Usd + waterfall.tier2Usd + waterfall.borrowUsd;
    return {
      waterfallRows: rows,
      showResidualWarning: hasResidual,
      totalFrictionUsd: friction,
      feeDragPct: absGross > 1e-6 ? (friction / absGross) * 100 : null,
    };
  }, [waterfall]);

  // Setup funnel bar data
  const funnelBars = useMemo(() => {
    const base = [
      { stage: 'Unique Setups', count: funnel.uniqueSetups, color: SERIES_PALETTE.strategy },
      { stage: 'TriggeredFilled', count: funnel.filled, color: '#009E73' },
      { stage: 'ExpiredUnfilled', count: funnel.expired, color: '#E69F00' },
    ];
    if (funnel.other > 0) {
      base.push({ stage: 'Other', count: funnel.other, color: '#CC79A7' });
    }
    return base;
  }, [funnel]);

  // Holding-bar strip/scatter plot data (seeded jitter when <= 2 distinct holding_bars values)
  const { scatterPoints, distinctHoldingBars, isStripMode, scatterXDomain } = useMemo(() => {
    const holdingSet = new Set<number>();
    const valid = closedTrades.filter(
      (t) =>
        t.holding_bars != null &&
        Number.isFinite(t.holding_bars) &&
        t.realized_pnl_pct != null &&
        Number.isFinite(t.realized_pnl_pct),
    );
    for (const t of valid) {
      holdingSet.add(t.holding_bars!);
    }
    const distinct = Array.from(holdingSet).sort((a, b) => a - b);
    const strip = distinct.length <= 2;

    const points = valid.map((t) => {
      const rng = mulberry32(hashStringSeed(t.trade_id));
      const jitter = strip ? (rng() - 0.5) * 0.56 : 0;
      const retPct = t.realized_pnl_pct!;
      const clampedByStop = stopPct != null && retPct < -stopPct;
      const clampedByTarget = targetPct != null && retPct > targetPct;
      return {
        tradeId: t.trade_id,
        exitDate: t.exit_date ?? t.entry_date,
        holdingBars: t.holding_bars!,
        xPlot: Number((t.holding_bars! + jitter).toFixed(4)),
        returnPct: retPct,
        realizedPnl: t.realized_pnl ?? 0,
        regimeName: REGIME_PALETTE[t.entry_regime]?.name ?? String(t.entry_regime),
        exitReason: t.exit_reason ?? 'Unspecified',
        clamped: clampedByStop || clampedByTarget,
      };
    });

    const minH = distinct.length > 0 ? distinct[0] : 0;
    const maxH = distinct.length > 0 ? distinct[distinct.length - 1] : 5;
    const domain: [number, number] = strip
      ? [minH - 0.65, maxH + 0.65]
      : [Math.max(0, minH - 1), maxH + 1];

    return {
      scatterPoints: points,
      distinctHoldingBars: distinct,
      isStripMode: strip,
      scatterXDomain: domain,
    };
  }, [closedTrades, stopPct, targetPct]);

  const baselineNetUsd = useMemo(
    () => closedTrades.reduce((acc, t) => acc + (t.realized_pnl ?? 0), 0),
    [closedTrades],
  );

  const emitWhatIfChange = (nextStopRaw: number, nextTargetRaw: number) => {
    if (!onWhatIfChange) return;
    const ns = nextStopRaw > 0 ? nextStopRaw : null;
    const nt = nextTargetRaw > 0 ? nextTargetRaw : null;
    if (ns == null && nt == null) {
      onWhatIfChange(
        `Reset ex-post stop/target preview to baseline realized P&L (${fmtUsd(baselineNetUsd, true)} across ${closedTrades.length} trades).`,
      );
      return;
    }
    const res = previewStopTarget(bundle.trades, ns, nt);
    const stopLabel = ns != null ? `Stop -${ns.toFixed(2)}%` : 'Stop off';
    const targetLabel = nt != null ? `Target +${nt.toFixed(2)}%` : 'Target off';
    onWhatIfChange(
      `${stopLabel} / ${targetLabel}: preview net ${fmtUsd(res.netUsd, true)} (Δ ${fmtUsd(res.deltaUsd, true)}, ${res.nStopped} stopped, ${res.nTargeted} targeted; ${res.bias} bias — Linear Ex-Post Preview, requires re-backtest).`,
    );
  };

  const handleStopChange = (val: number) => {
    setStopPctRaw(val);
    emitWhatIfChange(val, targetPctRaw);
  };

  const handleTargetChange = (val: number) => {
    setTargetPctRaw(val);
    emitWhatIfChange(stopPctRaw, val);
  };

  const handleResetWhatIf = () => {
    setStopPctRaw(0);
    setTargetPctRaw(0);
    emitWhatIfChange(0, 0);
  };

  const biasMeta = describeWhatIfBias(whatIf.bias);

  const headline = useMemo(() => {
    if (!waterfall) {
      return 'Itemized Tier 0–2 trade cost records are unavailable for this run.';
    }
    return `Tier 0–2 friction takes ${fmtUsd(totalFrictionUsd)}${feeDragPct != null ? ` (${feeDragPct.toFixed(1)}%)` : ''} out of ${fmtUsd(waterfall.grossUsd, true)} gross, leaving ${fmtUsd(waterfall.netUsd, true)} net.`;
  }, [feeDragPct, totalFrictionUsd, waterfall]);

  const missingExcursionPaths = useMemo(
    () =>
      closedTrades.every(
        (t) =>
          t.mfe_pct == null &&
          t.mae_pct == null &&
          (t.pnl_path_pct == null || t.pnl_path_pct.length === 0),
      ),
    [closedTrades],
  );

  return (
    <div className="space-y-10" data-testid="chapter-5-trade">
      <ChapterLead
        eyebrow="Chapter 05 · The Trade — Where is money made, lost, or left behind?"
        headline={headline}
        narrative={narrative}
        meta={
          waterfall
            ? `${waterfall.nUsed}/${waterfall.nTotal} costed trades · ${funnel.uniqueSetups} unique setups`
            : undefined
        }
        evidenceStrip={
          viewMode === 'evidence' && waterfall ? (
            <>
              <span>gross={waterfall.grossUsd.toFixed(2)}</span>
              <span>tier0={waterfall.tier0Usd.toFixed(2)}</span>
              <span>tier1={waterfall.tier1Usd.toFixed(2)}</span>
              <span>tier2={waterfall.tier2Usd.toFixed(2)}</span>
              <span>residual={waterfall.residualUsd.toFixed(4)}</span>
              <span>fill_mode={bundle.receipt?.stress_fill_mode ?? 'standard'}</span>
            </>
          ) : undefined
        }
      />

      {/* Row 1: 3-col Execution Ledger Notes beside 9-col Gross-to-Net Cost Waterfall */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <aside className="lg:col-span-3 border-t border-hairline pt-5 space-y-5">
          <h3 className="font-display text-[22px] leading-[1.25] font-normal tracking-[-0.012em] text-text">
            Execution ledger notes
          </h3>

          {waterfall ? (
            <div className="space-y-4">
              <div className="border-b border-hairline pb-4 space-y-1">
                <StatusWord tone={showResidualWarning ? 'bad' : 'good'}>
                  {showResidualWarning ? 'Residual above tolerance' : 'Reconciles to the cent'}
                </StatusWord>
                <p className="font-mono text-[11px] tabular-nums text-text-2">
                  Coverage {waterfall.nUsed}/{waterfall.nTotal} trades · residual{' '}
                  {fmtUsd(waterfall.residualUsd, true)}
                </p>
              </div>

              <EditorialNote label="No double-counting:">
                <span className="font-mono text-text">entry_fees + exit_fees</span> equals Tiers
                0+1+2 combined.{' '}
                <span className="font-mono text-text">(exit − entry) × qty</span> is already net of
                Tiers 1 and 2.
              </EditorialNote>

              <div className="border-t border-hairline pt-4 space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                  Tier 1 Spread Distribution (bps)
                </div>
                {tier1BpsStats.n > 0 ? (
                  <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums text-text">
                    <div>
                      <span className="block text-[10px] text-text-2">Min</span>
                      {fmtNum(tier1BpsStats.min, 1)}
                    </div>
                    <div>
                      <span className="block text-[10px] text-text-2">Median</span>
                      {fmtNum(tier1BpsStats.median, 1)}
                    </div>
                    <div>
                      <span className="block text-[10px] text-text-2">Max</span>
                      {fmtNum(tier1BpsStats.max, 1)}
                    </div>
                  </div>
                ) : (
                  <div className="font-mono text-xs text-text-2">—</div>
                )}
              </div>

              {bundle.receipt?.stress_fill_mode && (
                <div className="border-t border-hairline pt-4">
                  <EditorialNote
                    label={`Fill mode (${bundle.receipt.stress_fill_mode}):`}
                    tone="warn"
                  >
                    {bundle.receipt.stress_fill_mode_note ||
                      'Stress fill diagnostic active because equities_pit.parquet omits transactions counts.'}
                  </EditorialNote>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-text-2">
              No Tier 0–2 itemized cost records available.
            </p>
          )}
        </aside>

        <EditorialExhibit
          className="lg:col-span-9"
          title="Gross-to-net P&L bridge across Tier 0–2 execution friction"
          subtitle="Gross − Tier 0 Reg − Tier 1 Spread − Tier 2 Impact − Borrow + Dividend = Net P&L."
          actions={
            <>
              <ToggleTextButton
                active={waterfallTable}
                onClick={() => setWaterfallTable((v) => !v)}
              >
                {waterfallTable ? 'View as chart' : 'View as table'}
              </ToggleTextButton>
              <LensLink
                lensId="ch5.cost_waterfall"
                label="GREEN · T1"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            waterfall ? (
              <>
                n = {waterfall.nUsed}/{waterfall.nTotal} closed trades with complete Tier 0–2
                fields. Residual = {fmtUsd(waterfall.residualUsd, true)} (threshold ±
                {fmtUsd(0.01 * waterfall.nUsed)}). Exact accounting sum — confidence interval not
                applicable.
              </>
            ) : undefined
          }
        >
          {!waterfall ? (
            <p className="py-10 text-center text-xs text-text-2">
              Cost waterfall unavailable — closed trades lack Tier 0–2 breakdown columns.
            </p>
          ) : waterfallTable ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-3 text-left font-normal">Ledger Line</th>
                    <th className="py-2 px-3 text-right font-normal">Amount (USD)</th>
                    <th className="py-2 pl-3 text-right font-normal">% of Gross</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {waterfallRows.map((row) => (
                    <tr key={row.step}>
                      <td className="py-2 pr-3 font-medium text-text">{row.step}</td>
                      <td
                        className={`py-2 px-3 text-right font-semibold ${
                          row.kind === 'cost'
                            ? 'text-alert'
                            : row.kind === 'credit'
                              ? 'text-mint'
                              : row.deltaUsd >= 0
                                ? 'text-mint'
                                : 'text-alert'
                        }`}
                      >
                        {fmtUsd(row.deltaUsd, true)}
                      </td>
                      <td className="py-2 pl-3 text-right text-text-2">
                        {row.pctOfGross != null ? fmtPct(row.pctOfGross, 1) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="h-[290px] w-full">
                <ResponsiveContainer width="100%" height={290}>
                  <BarChart
                    layout="vertical"
                    data={waterfallRows}
                    margin={{ top: 8, right: 24, left: 26, bottom: 26 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => `$${Math.round(v)}`}
                      label={{
                        value: 'Cumulative Ledger Balance (USD)',
                        position: 'insideBottom',
                        offset: -16,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      type="category"
                      dataKey="step"
                      width={118}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Cost Tier / Step',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -16,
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
                      formatter={(_val: unknown, _name: string, item) => {
                        const r = item?.payload as WaterfallBarRow | undefined;
                        if (!r) return ['—', 'Amount'];
                        return [
                          `${fmtUsd(r.deltaUsd, true)}${r.pctOfGross != null ? ` (${fmtPct(r.pctOfGross, 1)} of gross)` : ''}`,
                          r.step,
                        ];
                      }}
                    />
                    <Bar dataKey="range" barSize={20} isAnimationActive={false} radius={[2, 2, 2, 2]}>
                      {waterfallRows.map((row) => (
                        <Cell
                          key={row.step}
                          fill={
                            row.kind === 'total'
                              ? SERIES_PALETTE.strategy
                              : row.kind === 'cost'
                                ? '#D55E00'
                                : row.kind === 'credit'
                                  ? '#009E73'
                                  : '#E69F00'
                          }
                          fillOpacity={0.88}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
                {waterfallRows.map((row) => (
                  <div key={row.step} className="bg-surface px-3 py-2.5">
                    <div className="text-[10px] uppercase text-text-2 truncate">{row.step}</div>
                    <div
                      className={`mt-1 font-medium ${
                        row.kind === 'cost' && row.deltaUsd < 0
                          ? 'text-alert'
                          : row.kind === 'total' && row.deltaUsd >= 0
                            ? 'text-mint'
                            : 'text-text'
                      }`}
                    >
                      {fmtUsd(row.deltaUsd, true)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </EditorialExhibit>
      </div>

      {/* Row 2: 7-col Setup Attribution Funnel + 5-col Exit Reason Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <EditorialExhibit
          className="lg:col-span-7"
          title="Setup-to-fill attribution funnel (deduplicated)"
          subtitle={`Filtered to folds ≤ ${Math.max(0, (p?.cpcv_n_splits ?? 6) - (p?.cpcv_k_groups ?? 2))} and deduplicated by (symbol, session date).`}
          actions={
            <>
              <ToggleTextButton active={funnelTable} onClick={() => setFunnelTable((v) => !v)}>
                {funnelTable ? 'View as chart' : 'View as table'}
              </ToggleTextButton>
              <LensLink
                lensId="ch5.setup_funnel"
                label="YELLOW · T2"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            <>
              Legacy fixture repeats each setup across CPCV folds. Counts are de-duplicated. The
              reason a setup expired is not recorded. (n = {funnel.uniqueSetups} unique setups from{' '}
              {funnel.rawRows}
              {funnel.totalAvailable != null ? `/${funnel.totalAvailable}` : ''} rows; exact counts,
              interval not available.)
            </>
          }
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5 border-y border-hairline py-2.5 font-mono text-[11px] tabular-nums text-text-2">
              <span>
                Raw rows:{' '}
                <span className="text-text">
                  {funnel.rawRows}
                  {funnel.totalAvailable != null
                    ? ` of ${funnel.totalAvailable}${funnel.rawRows < funnel.totalAvailable ? ' (capped)' : ''}`
                    : ''}
                </span>
              </span>
              <span>
                Unique setups: <span className="text-text">{funnel.uniqueSetups}</span>
              </span>
              <span>
                Filled ({funnel.filled}) vs Closed Trades ({closedTrades.length}):{' '}
                <StatusWord tone={funnel.matchesTradeCount ? 'good' : 'warn'}>
                  {funnel.matchesTradeCount ? 'Match' : 'Differs'}
                </StatusWord>
              </span>
              <span>
                State conflicts: <span className="text-text">{funnel.stateConflicts}</span>
              </span>
            </div>

            {funnel.uniqueSetups === 0 ? (
              <p className="py-8 text-center text-xs text-text-2">
                No setup attribution records attached to this run.
              </p>
            ) : funnelTable ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                      <th className="py-2 pr-3 text-left font-normal">Funnel Stage</th>
                      <th className="py-2 px-3 text-right font-normal">Unique Count</th>
                      <th className="py-2 pl-3 text-right font-normal">Share of Unique</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {funnelBars.map((row) => (
                      <tr key={row.stage}>
                        <td className="py-2 pr-3 text-text">{row.stage}</td>
                        <td className="py-2 px-3 text-right font-medium text-text">{row.count}</td>
                        <td className="py-2 pl-3 text-right text-text-2">
                          {funnel.uniqueSetups > 0
                            ? fmtPct((row.count / funnel.uniqueSetups) * 100, 1, false)
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart
                    layout="vertical"
                    data={funnelBars}
                    margin={{ top: 8, right: 24, left: 24, bottom: 24 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Deduplicated Setups (count)',
                        position: 'insideBottom',
                        offset: -15,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      type="category"
                      dataKey="stage"
                      width={116}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Stage',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -14,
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
                        `${val} (${funnel.uniqueSetups > 0 ? ((val / funnel.uniqueSetups) * 100).toFixed(1) : '0.0'}%)`,
                        'Unique Setups',
                      ]}
                    />
                    <Bar dataKey="count" barSize={22} isAnimationActive={false} radius={[0, 3, 3, 0]}>
                      {funnelBars.map((entry) => (
                        <Cell key={entry.stage} fill={entry.color} fillOpacity={0.85} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </EditorialExhibit>

        <EditorialExhibit
          className="lg:col-span-5"
          title="How closed trades exit"
          subtitle="Exit mechanism counts and P&L contribution."
          actions={
            <>
              {exitReasons.length > 1 && (
                <ToggleTextButton active={exitTable} onClick={() => setExitTable((v) => !v)}>
                  {exitTable ? 'View as chart' : 'View as table'}
                </ToggleTextButton>
              )}
              <LensLink
                lensId="ch5.exit_reasons"
                label="GREEN · T1"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            exitReasons.length === 1 ? (
              <>
                n = {exitReasons[0].n} closed trades (single exit category; chart omitted per
                editorial standard).
              </>
            ) : exitReasons.length > 1 ? (
              <>
                n = {closedTrades.length} closed trades across {exitReasons.length} exit categories
                (exact counts; interval not applicable).
              </>
            ) : undefined
          }
        >
          {exitReasons.length === 0 ? (
            <p className="py-6 text-center text-xs text-text-2">
              No closed trades with recorded exit reasons.
            </p>
          ) : exitReasons.length === 1 ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="font-display text-[26px] leading-[1.22] text-text">
                  All {exitReasons[0].n} trades exited on{' '}
                  <span className="font-mono text-xl">{exitReasons[0].reason}</span>.
                </p>
                <p className="text-xs leading-relaxed text-text-2">
                  Every closed trade in this discovery sample shared the same exit reason
                  {distinctHoldingBars.length === 1
                    ? ` (closing after ${distinctHoldingBars[0]} holding bars).`
                    : '.'}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-px bg-hairline border-y border-hairline font-mono tabular-nums">
                <div className="bg-surface px-3.5 py-3">
                  <div className="text-[10px] uppercase text-text-2">Net P&amp;L</div>
                  <div
                    className={`mt-1 text-base font-medium ${
                      exitReasons[0].netUsd >= 0 ? 'text-mint' : 'text-alert'
                    }`}
                  >
                    {fmtUsd(exitReasons[0].netUsd, true)}
                  </div>
                </div>
                <div className="bg-surface px-3.5 py-3">
                  <div className="text-[10px] uppercase text-text-2">Mean Return</div>
                  <div className="mt-1 text-base font-medium text-text">
                    {fmtPct(exitReasons[0].meanReturnPct, 2)}
                  </div>
                </div>
              </div>
            </div>
          ) : exitTable ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-3 text-left font-normal">Exit Reason</th>
                    <th className="py-2 px-3 text-right font-normal">Trades</th>
                    <th className="py-2 px-3 text-right font-normal">Mean Ret %</th>
                    <th className="py-2 pl-3 text-right font-normal">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {exitReasons.map((r) => (
                    <tr key={r.reason}>
                      <td className="py-2 pr-3 text-text">{r.reason}</td>
                      <td className="py-2 px-3 text-right text-text">{r.n}</td>
                      <td className="py-2 px-3 text-right text-text-2">
                        {fmtPct(r.meanReturnPct, 2)}
                      </td>
                      <td
                        className={`py-2 pl-3 text-right font-semibold ${
                          r.netUsd >= 0 ? 'text-mint' : 'text-alert'
                        }`}
                      >
                        {fmtUsd(r.netUsd, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="h-[200px] w-full">
              <ResponsiveContainer width="100%" height={200}>
                <BarChart
                  layout="vertical"
                  data={exitReasons}
                  margin={{ top: 8, right: 20, left: 20, bottom: 24 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    label={{
                      value: 'Closed Trades (count)',
                      position: 'insideBottom',
                      offset: -15,
                      style: { fontSize: 10, fill: 'var(--text-2)' },
                    }}
                  />
                  <YAxis
                    type="category"
                    dataKey="reason"
                    width={110}
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    label={{
                      value: 'Exit Reason',
                      angle: -90,
                      position: 'insideLeft',
                      offset: -12,
                      style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                    }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      fontSize: 11,
                    }}
                    formatter={(val: number, _name, item) => {
                      const r = item?.payload as { netUsd?: number } | undefined;
                      return [`${val} trades (${fmtUsd(r?.netUsd, true)})`, 'Exit Reason'];
                    }}
                  />
                  <Bar
                    dataKey="n"
                    fill={SERIES_PALETTE.strategy}
                    barSize={20}
                    isAnimationActive={false}
                    radius={[0, 3, 3, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </EditorialExhibit>
      </div>

      {/* Row 3: 7-col Holding-Bar Strip/Scatter Plot + 5-col Ex-Post Stop/Target What-If */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <EditorialExhibit
          className="lg:col-span-7"
          title="Trade return distribution by holding horizon"
          subtitle={
            isStripMode
              ? 'Seeded strip plot (≤ 2 distinct holding-bar values) overlaid with active preview clamps.'
              : 'Scatter of realized return % vs. holding bars overlaid with active preview clamps.'
          }
          actions={
            <ToggleTextButton active={scatterTable} onClick={() => setScatterTable((v) => !v)}>
              {scatterTable ? 'View as chart' : 'View as table'}
            </ToggleTextButton>
          }
          footnote={
            <>
              n = {scatterPoints.length} closed trades (distinct holding horizons:{' '}
              {distinctHoldingBars.length > 0 ? distinctHoldingBars.join(', ') : '—'} bars).
              Individual trade outcomes — distribution dispersion shown directly rather than a
              parametric interval.
            </>
          }
        >
          {scatterPoints.length === 0 ? (
            <p className="py-10 text-center text-xs text-text-2">
              No closed trades with holding-bar and percentage return fields available.
            </p>
          ) : scatterTable ? (
            <div className="max-h-[290px] overflow-auto">
              <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                <thead className="sticky top-0 bg-bg">
                  <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-2.5 text-left font-normal">Exit Date</th>
                    <th className="py-2 px-2.5 text-right font-normal">Hold (b)</th>
                    <th className="py-2 px-2.5 text-right font-normal">Return %</th>
                    <th className="py-2 px-2.5 text-right font-normal">Net P&amp;L</th>
                    <th className="py-2 px-2.5 text-left font-normal">Regime</th>
                    <th className="py-2 pl-2.5 text-left font-normal">Exit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {scatterPoints.map((pt) => (
                    <tr key={pt.tradeId}>
                      <td className="py-1.5 pr-2.5 text-text">{pt.exitDate}</td>
                      <td className="py-1.5 px-2.5 text-right text-text-2">{pt.holdingBars}</td>
                      <td
                        className={`py-1.5 px-2.5 text-right font-semibold ${
                          pt.returnPct >= 0 ? 'text-mint' : 'text-alert'
                        }`}
                      >
                        {fmtPct(pt.returnPct, 2)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-text">
                        {fmtUsd(pt.realizedPnl, true)}
                      </td>
                      <td className="py-1.5 px-2.5 text-text-2">{pt.regimeName}</td>
                      <td className="py-1.5 pl-2.5 text-text-2">{pt.exitReason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="h-[275px] w-full">
              <ResponsiveContainer width="100%" height={275}>
                <ScatterChart margin={{ top: 14, right: 22, left: 16, bottom: 28 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                  <XAxis
                    type="number"
                    dataKey="xPlot"
                    domain={scatterXDomain}
                    ticks={distinctHoldingBars}
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    label={{
                      value: isStripMode
                        ? 'Holding Horizon (bars · trade_id-seeded jitter)'
                        : 'Holding Horizon (bars)',
                      position: 'insideBottom',
                      offset: -18,
                      style: { fontSize: 10, fill: 'var(--text-2)' },
                    }}
                  />
                  <YAxis
                    type="number"
                    dataKey="returnPct"
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                    label={{
                      value: 'Realized Trade Return (%)',
                      angle: -90,
                      position: 'insideLeft',
                      offset: -4,
                      style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                    }}
                  />
                  <ReferenceLine y={0} stroke="var(--text-2)" />
                  {stopPct != null && (
                    <ReferenceLine
                      y={-stopPct}
                      stroke="var(--alert)"
                      strokeDasharray="4 4"
                      label={{
                        value: `Stop -${stopPct.toFixed(2)}%`,
                        position: 'insideBottomRight',
                        fill: 'var(--alert)',
                        fontSize: 10,
                      }}
                    />
                  )}
                  {targetPct != null && (
                    <ReferenceLine
                      y={targetPct}
                      stroke="var(--mint)"
                      strokeDasharray="4 4"
                      label={{
                        value: `Target +${targetPct.toFixed(2)}%`,
                        position: 'insideTopRight',
                        fill: 'var(--mint)',
                        fontSize: 10,
                      }}
                    />
                  )}
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3' }}
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      fontSize: 11,
                    }}
                    formatter={(_val: unknown, _name: string, item) => {
                      const pt = item?.payload as (typeof scatterPoints)[number] | undefined;
                      if (!pt) return ['—', 'Trade'];
                      return [
                        `${fmtPct(pt.returnPct, 2)} (${fmtUsd(pt.realizedPnl, true)}) · ${pt.holdingBars}b · ${pt.regimeName}`,
                        pt.exitDate,
                      ];
                    }}
                  />
                  <Scatter name="Closed Trades" data={scatterPoints} isAnimationActive={false}>
                    {scatterPoints.map((pt) => (
                      <Cell
                        key={pt.tradeId}
                        fill={pt.returnPct >= 0 ? SERIES_PALETTE.strategy : '#D55E00'}
                        fillOpacity={pt.clamped ? 0.35 : 0.85}
                        stroke={pt.clamped ? 'var(--text)' : 'none'}
                        strokeWidth={pt.clamped ? 1 : 0}
                      />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          )}
        </EditorialExhibit>

        <EditorialExhibit
          className="lg:col-span-5"
          title="Stop / Target sensitivity preview"
          subtitle="Linear Ex-Post Preview — requires re-backtest."
          actions={
            <>
              <StatusWord tone="bad">Linear Ex-Post Preview</StatusWord>
              <LensLink
                lensId="ch5.what_if"
                label="AMBER · T2"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            missingExcursionPaths
              ? 'mfe_pct, mae_pct, and pnl_path_pct are null in these trade records — intraday path excursions are unobserved, so clamping final returns is only a linear ex-post preview and requires a full engine re-backtest.'
              : 'Linear ex-post clamp on final realized returns — requires a full engine re-backtest for causal path execution.'
          }
        >
          <div className="space-y-4">
            <div className="border-y border-hairline divide-y divide-hairline">
              <div className="py-3 space-y-1.5">
                <div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
                  <label htmlFor="ch5-stop-slider" className="text-text font-medium">
                    Ex-Post Stop-Loss Clamp (%)
                  </label>
                  <span className="text-text font-semibold">
                    {stopPct != null ? `−${stopPct.toFixed(2)}%` : 'Off'}
                  </span>
                </div>
                <input
                  id="ch5-stop-slider"
                  type="range"
                  min={0}
                  max={6}
                  step={0.25}
                  value={stopPctRaw}
                  onChange={(e) => handleStopChange(Number(e.target.value))}
                  aria-label="Ex-post stop-loss percentage"
                  className="w-full accent-[#D55E00]"
                />
                <div className="flex justify-between font-mono text-[10px] text-text-2">
                  <span>Off (0%)</span>
                  <span>−3.0%</span>
                  <span>−6.0%</span>
                </div>
              </div>

              <div className="py-3 space-y-1.5">
                <div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
                  <label htmlFor="ch5-target-slider" className="text-text font-medium">
                    Ex-Post Profit Target Clamp (%)
                  </label>
                  <span className="text-text font-semibold">
                    {targetPct != null ? `+${targetPct.toFixed(2)}%` : 'Off'}
                  </span>
                </div>
                <input
                  id="ch5-target-slider"
                  type="range"
                  min={0}
                  max={8}
                  step={0.25}
                  value={targetPctRaw}
                  onChange={(e) => handleTargetChange(Number(e.target.value))}
                  aria-label="Ex-post profit target percentage"
                  className="w-full accent-[#0072B2]"
                />
                <div className="flex justify-between font-mono text-[10px] text-text-2">
                  <span>Off (0%)</span>
                  <span>+4.0%</span>
                  <span>+8.0%</span>
                </div>
              </div>

              <div className="py-2.5 flex items-center justify-between font-mono text-[11px] text-text-2 tabular-nums">
                <span>
                  Clamped:{' '}
                  <span className="text-text">
                    {whatIf.nStopped} stopped · {whatIf.nTargeted} targeted
                  </span>{' '}
                  (of {closedTrades.length})
                </span>
                <button
                  type="button"
                  onClick={handleResetWhatIf}
                  disabled={stopPctRaw === 0 && targetPctRaw === 0}
                  className="font-mono text-[11px] text-text underline decoration-hairline-strong underline-offset-4 hover:decoration-text disabled:opacity-40 disabled:no-underline transition-colors"
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-px bg-hairline border-b border-hairline font-mono tabular-nums">
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">Baseline Net</div>
                <div className="mt-1 text-xs font-semibold text-text">
                  {fmtUsd(baselineNetUsd, true)}
                </div>
              </div>
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">Preview Net</div>
                <div
                  className={`mt-1 text-xs font-semibold ${
                    whatIf.netUsd >= 0 ? 'text-mint' : 'text-alert'
                  }`}
                >
                  {fmtUsd(whatIf.netUsd, true)}
                </div>
              </div>
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">Delta</div>
                <div
                  className={`mt-1 text-xs font-semibold ${
                    whatIf.deltaUsd > 0
                      ? 'text-mint'
                      : whatIf.deltaUsd < 0
                        ? 'text-alert'
                        : 'text-text-2'
                  }`}
                >
                  {fmtUsd(whatIf.deltaUsd, true)}
                </div>
              </div>
            </div>

            <div role="status">
              <EditorialNote
                label={`Bias disclosure (${biasMeta.label}):`}
                tone={whatIf.bias === 'none' ? 'neutral' : 'warn'}
              >
                {biasMeta.detail}
              </EditorialNote>
            </div>
          </div>
        </EditorialExhibit>
      </div>
    </div>
  );
}
