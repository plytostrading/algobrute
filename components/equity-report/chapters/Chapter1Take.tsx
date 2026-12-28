'use client';

import { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
  ReferenceLine,
  ComposedChart,
  LineChart,
  Line,
} from 'recharts';
import { Stage2TwoLayerLensExhibit } from '@/components/equity-report/Stage2LensAndPortfolioPanel';
import {
  AppendixDrawer,
  ChapterMasthead,
  ChapterSynthesisCard,
  EditorialAsymmetricSpread,
  EditorialBand,
  EditorialExhibit,
  EditorialHoverTooltip,
  EditorialNote,
  ExhibitNarrativeReading,
  ExhibitNarrativeSetup,
  GlossaryTerm,
  LensLink,
  LiveNum,
  StatusWord,
  ToggleTextButton,
  useChapterNarrative,
  useEquityReportScenario,
  useFloatingTooltip,
  type FloatingTooltipContent,
  type ScenarioRegimeFilter,
} from '@/components/equity-report/EditorialPrimitives';
import {
  buildDsrCurve,
  closedTradesByExit,
  computeFullRiskScorecard,
  computeMeanCurveMaxDdPct,
  computeShockBreakingPoint,
  computeTradeProfitLorenz,
  dailyReturns,
  REGIME_PALETTE,
  resolveBundlePbo,
  SERIES_PALETTE,
  type DatedValue,
  type RegimeId,
} from '@/lib/equityReportAnalytics';
import {
  aggregateMonthlyPnl,
  buildCumulativeTradeWaterfall,
  buildGateRows,
  computeDropBestK,
  fmtNum,
  fmtPct,
  fmtUsd,
  renderChapter1Verdict,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import type {
  EquityReportBundle,
  EquityTradeRecord,
  ReportViewMode,
} from '@/types/equityReport';

interface Chapter1TakeProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
}

type HeroZoom = '1Y' | '3Y' | 'ALL';
type UnitMode = 'pct' | 'usd';
type HeroAxisMode = 'same' | 'dual';
type WaterfallMode = 'chronological' | 'sorted';

interface HeroSeriesRow {
  date: string;
  stratEquity: number;
  stratPct: number;
  stratUsd: number;
  benchPct: number | null;
  benchUsd: number | null;
  drawdownPct: number;
  regime: RegimeId | null;
}

interface HeroBand {
  startDate: string;
  endDate: string;
  regime: RegimeId;
}

interface ClearanceBarItem {
  id: string;
  label: string;
  reading: string;
  thresholdLabel: string;
  /** Signed normalized margin in [-1, +1]; null when not evaluated. */
  margin: number | null;
  passed: boolean | null;
  sortKey: number;
}

function fmtCompactUsd(usd: number): string {
  if (usd >= 1_000_000) {
    return `$${(usd / 1_000_000).toFixed(usd % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  if (usd >= 1_000) return `$${Math.round(usd / 1_000)}k`;
  return `$${Math.round(usd)}`;
}

function filterByRegime(
  trades: readonly EquityTradeRecord[],
  filter: ScenarioRegimeFilter,
): EquityTradeRecord[] {
  if (filter === 'all') return [...trades];
  return trades.filter((t) => {
    const r = t.entry_regime;
    if (filter === 'exclude_crisis') return r !== 3;
    if (filter === 'exclude_stressed') return r !== 2 && r !== 3;
    if (filter === 'calm_normal_only') return r === 0 || r === 1;
    return true;
  });
}

function dropTopWinners(
  trades: readonly EquityTradeRecord[],
  k: number,
): EquityTradeRecord[] {
  if (k <= 0 || trades.length === 0) return [...trades];
  const ranked = [...trades].sort(
    (a, b) => (b.realized_pnl ?? 0) - (a.realized_pnl ?? 0),
  );
  const dropIds = new Set(ranked.slice(0, Math.min(k, ranked.length)).map((t) => t.trade_id));
  return trades.filter((t) => !dropIds.has(t.trade_id));
}

function parseRegimeValue(raw: number | string | null | undefined): RegimeId | null {
  if (raw === 0 || raw === 1 || raw === 2 || raw === 3) return raw;
  if (typeof raw === 'string') {
    const upper = raw.toUpperCase();
    if (upper.includes('CALM') || upper === '0') return 0;
    if (upper.includes('NORMAL') || upper === '1') return 1;
    if (upper.includes('ELEVATED') || upper === '2') return 2;
    if (upper.includes('CRISIS') || upper === '3') return 3;
  }
  return null;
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

export function Chapter1Take({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
}: Chapter1TakeProps) {
  const { scenario, defaultTrialsN } = useEquityReportScenario();
  const narrative = useChapterNarrative(1, bundle);
  const navSlot = (id: string) => narrative.exhibits[id];
  const kpiTip = useFloatingTooltip();
  const [heroZoom, setHeroZoom] = useState<HeroZoom>('ALL');
  const [heroUnit, setHeroUnit] = useState<UnitMode>('pct');
  const [heroAxisMode, setHeroAxisMode] = useState<HeroAxisMode>('same');
  const [monthlyUnit, setMonthlyUnit] = useState<UnitMode>('usd');
  const [waterfallMode, setWaterfallMode] = useState<WaterfallMode>('chronological');

  const p = bundle.passport;
  const isEvidence = viewMode === 'evidence';
  const capitalUsd = scenario.capitalUsd;
  const capitalScale = capitalUsd / 100_000;

  const anchorTrials =
    bundle.receiptStrategy?.dsr_trials ??
    bundle.holdoutStatus?.cumulative_trials ??
    defaultTrialsN;
  const effectiveTrials = scenario.trialsN ?? anchorTrials;

  // Closed trades respecting ScenarioBar regime filter & dropTop3
  const closedAll = useMemo(() => closedTradesByExit(bundle.trades), [bundle.trades]);
  const regimeFilteredTrades = useMemo(
    () => filterByRegime(closedAll, scenario.regimeFilter),
    [closedAll, scenario.regimeFilter],
  );
  const activeTrades = useMemo(
    () => (scenario.dropTop3 ? dropTopWinners(regimeFilteredTrades, 3) : regimeFilteredTrades),
    [regimeFilteredTrades, scenario.dropTop3],
  );

  // Daily return series: prefer Tier 1 bundle.dailyReturns, fall back to chartData
  const dailySeries = useMemo<DatedValue[]>(() => {
    if (bundle.dailyReturns && bundle.dailyReturns.length >= 2) {
      return bundle.dailyReturns
        .filter((d) => Number.isFinite(d.daily_return))
        .map((d) => ({ date: d.date, value: d.daily_return }));
    }
    return dailyReturns(bundle.chartData);
  }, [bundle.dailyReturns, bundle.chartData]);

  const scorecard = useMemo(
    () =>
      computeFullRiskScorecard(
        dailySeries,
        bundle.chartData?.market_price_curve,
        activeTrades,
      ),
    [dailySeries, bundle.chartData?.market_price_curve, activeTrades],
  );

  const shockBreak = useMemo(
    () => computeShockBreakingPoint(activeTrades, dailySeries),
    [activeTrades, dailySeries],
  );

  const dsrCurve = useMemo(
    () => (p ? buildDsrCurve(p, anchorTrials, Math.max(100, effectiveTrials)) : null),
    [p, anchorTrials, effectiveTrials],
  );

  const effectiveDsr = useMemo(() => {
    if (!p) return null;
    if (!dsrCurve || effectiveTrials === anchorTrials) return p.dsr;
    const match = dsrCurve.points.find((pt) => pt.n === effectiveTrials);
    return match ? match.dsr : p.dsr;
  }, [p, dsrCurve, effectiveTrials, anchorTrials]);

  const verdict = useMemo(() => renderChapter1Verdict(bundle), [bundle]);
  const dropRows = useMemo(
    () => computeDropBestK(regimeFilteredTrades, [0, 1, 3, 5]),
    [regimeFilteredTrades],
  );
  const lorenz = useMemo(() => computeTradeProfitLorenz(activeTrades), [activeTrades]);

  const baseNetPnlUsd = useMemo(
    () => activeTrades.reduce((acc, t) => acc + (t.realized_pnl ?? 0), 0),
    [activeTrades],
  );
  const scaledNetPnlUsd = baseNetPnlUsd * capitalScale;

  // Monthly P&L & return rhythm
  const monthlyData = useMemo(() => {
    const raw = aggregateMonthlyPnl(activeTrades);
    return raw.map((m) => {
      const scaledUsd = Number((m.pnlUsd * capitalScale).toFixed(2));
      const pct = capitalUsd > 0 ? Number(((scaledUsd / capitalUsd) * 100).toFixed(3)) : 0;
      return {
        ...m,
        scaledUsd,
        returnPct: pct,
      };
    });
  }, [activeTrades, capitalScale, capitalUsd]);

  const monthlyStats = useMemo(() => {
    if (monthlyData.length === 0) return null;
    const pos = monthlyData.filter((m) => m.scaledUsd > 0).length;
    const best = [...monthlyData].sort((a, b) => b.scaledUsd - a.scaledUsd)[0];
    const worst = [...monthlyData].sort((a, b) => a.scaledUsd - b.scaledUsd)[0];
    return {
      totalMonths: monthlyData.length,
      positiveMonths: pos,
      positivePct: (pos / monthlyData.length) * 100,
      best,
      worst,
    };
  }, [monthlyData]);

  // Trade waterfall: Chronological Cumulative vs. Sorted Worst -> Best
  const chronoWaterfall = useMemo(() => {
    const base = buildCumulativeTradeWaterfall(activeTrades);
    return base.map((row) => ({
      ...row,
      tradePnlUsd: Number((row.tradePnlUsd * capitalScale).toFixed(2)),
      cumulativePnlUsd: Number((row.cumulativePnlUsd * capitalScale).toFixed(2)),
    }));
  }, [activeTrades, capitalScale]);

  const sortedWaterfall = useMemo(() => {
    const ordered = [...activeTrades].sort(
      (a, b) => (a.realized_pnl ?? 0) - (b.realized_pnl ?? 0),
    );
    const pnls = ordered.map((t) => Number(((t.realized_pnl ?? 0) * capitalScale).toFixed(2)));
    const p5 = quantile(pnls, 0.05);
    const median = quantile(pnls, 0.5);
    const p95 = quantile(pnls, 0.95);
    return {
      rows: ordered.map((t, i) => ({
        rank: i + 1,
        label: t.exit_date ?? t.entry_date,
        tradePnlUsd: pnls[i],
        pnlPct: t.realized_pnl_pct ?? null,
        exitReason: t.exit_reason ?? 'Unspecified',
      })),
      p5,
      median,
      p95,
    };
  }, [activeTrades, capitalScale]);

  // Hero equity + benchmark + underwater drawdown series (uses dailyReturns if present, else mean_curve)
  const { heroRows, heroBands, heroSummary } = useMemo(() => {
    const rawStrat: Array<{ date: string; equity: number; regime: RegimeId | null }> = [];
    const bands = [...(bundle.chartData?.regime_bands ?? [])].sort((a, b) =>
      a.start_date.localeCompare(b.start_date),
    );

    if (bundle.dailyReturns && bundle.dailyReturns.length >= 2) {
      let eq = 1.0;
      for (const pt of bundle.dailyReturns) {
        if (pt.equity != null && Number.isFinite(pt.equity) && pt.equity > 0) {
          eq = pt.equity;
        } else if (Number.isFinite(pt.daily_return)) {
          eq *= 1 + pt.daily_return;
        }
        rawStrat.push({
          date: pt.date,
          equity: eq,
          regime: parseRegimeValue(pt.regime),
        });
      }
    } else {
      const pts =
        bundle.chartData?.mean_curve && bundle.chartData.mean_curve.length >= 2
          ? bundle.chartData.mean_curve
          : bundle.chartData?.paths?.[0]?.points ?? [];
      for (const pt of pts) {
        if (Number.isFinite(pt.equity) && pt.equity > 0) {
          rawStrat.push({ date: pt.date, equity: pt.equity, regime: null });
        }
      }
    }

    if (rawStrat.length === 0) {
      return {
        heroRows: [] as HeroSeriesRow[],
        heroBands: [] as HeroBand[],
        heroSummary: null,
      };
    }

    // Attach regime labels from chartData.regime_bands when missing
    let bIdx = 0;
    for (const row of rawStrat) {
      if (row.regime != null) continue;
      while (bIdx < bands.length && bands[bIdx].end_date < row.date) bIdx++;
      if (
        bIdx < bands.length &&
        bands[bIdx].start_date <= row.date &&
        row.date <= bands[bIdx].end_date
      ) {
        const cand = parseRegimeValue(bands[bIdx].regime);
        if (cand != null) row.regime = cand;
      }
    }

    // Build benchmark lookup from market_price_curve or dailyReturns.benchmark_return
    const benchByDate = new Map<string, number>();
    const mktCurve = bundle.chartData?.market_price_curve ?? [];
    if (mktCurve.length >= 2) {
      for (const pt of mktCurve) {
        if (Number.isFinite(pt.close) && pt.close > 0) {
          benchByDate.set(pt.date, pt.close);
        }
      }
    } else if (bundle.dailyReturns && bundle.dailyReturns.length >= 2) {
      let bEq = 1.0;
      for (const pt of bundle.dailyReturns) {
        if (pt.benchmark_return != null && Number.isFinite(pt.benchmark_return)) {
          bEq *= 1 + pt.benchmark_return;
          benchByDate.set(pt.date, bEq);
        }
      }
    }

    const windowLen =
      heroZoom === '1Y' ? 252 : heroZoom === '3Y' ? 756 : rawStrat.length;
    const sliced = rawStrat.slice(Math.max(0, rawStrat.length - windowLen));

    const startEq = sliced[0].equity;
    let firstBench: number | null = null;
    for (const row of sliced) {
      const bVal = benchByDate.get(row.date);
      if (bVal != null && bVal > 0) {
        firstBench = bVal;
        break;
      }
    }

    let runningPeak = startEq;
    let maxDd = 0;
    let curUnderwater = 0;
    let longestUnderwater = 0;

    const rows: HeroSeriesRow[] = sliced.map((row) => {
      if (row.equity > runningPeak) {
        runningPeak = row.equity;
        curUnderwater = 0;
      } else {
        curUnderwater += 1;
        if (curUnderwater > longestUnderwater) longestUnderwater = curUnderwater;
      }
      const ddPct = runningPeak > 0 ? -((runningPeak - row.equity) / runningPeak) * 100 : 0;
      if (-ddPct > maxDd) maxDd = -ddPct;

      const rel = row.equity / startEq;
      const bVal = benchByDate.get(row.date);
      const bRel = bVal != null && firstBench != null ? bVal / firstBench : null;

      return {
        date: row.date,
        stratEquity: rel,
        stratPct: (rel - 1) * 100,
        stratUsd: capitalUsd * rel,
        benchPct: bRel != null ? (bRel - 1) * 100 : null,
        benchUsd: bRel != null ? capitalUsd * bRel : null,
        drawdownPct: ddPct,
        regime: row.regime,
      };
    });

    // Contiguous regime bands strictly matching plotted row dates
    const outBands: HeroBand[] = [];
    for (const r of rows) {
      if (r.regime == null) continue;
      const last = outBands[outBands.length - 1];
      if (last && last.regime === r.regime) {
        last.endDate = r.date;
      } else {
        outBands.push({ startDate: r.date, endDate: r.date, regime: r.regime });
      }
    }

    const lastRow = rows[rows.length - 1];
    return {
      heroRows: rows,
      heroBands: outBands,
      heroSummary: {
        startDate: rows[0].date,
        endDate: lastRow.date,
        nSessions: rows.length,
        stratPct: lastRow.stratPct,
        stratUsdDelta: lastRow.stratUsd - capitalUsd,
        benchPct: lastRow.benchPct,
        maxDdPct: maxDd,
        longestUnderwater,
      },
    };
  }, [bundle.dailyReturns, bundle.chartData, heroZoom, capitalUsd]);

  const allGates = useMemo(() => buildGateRows(bundle), [bundle]);
  const evidenceChecks = useMemo(
    () => allGates.filter((g) => g.group === 'evidence'),
    [allGates],
  );
  const promotionGates = useMemo(
    () => allGates.filter((g) => g.group === 'promotion'),
    [allGates],
  );
  const evPassedCount = evidenceChecks.filter((g) => g.passed === true).length;
  const evFailedCount = evidenceChecks.filter((g) => g.passed === false).length;
  const promoEvalCount = promotionGates.filter((g) => g.passed !== null).length;

  // Visual Gate Clearance Dumbbell — sorted tightest / worst shortfall first
  const clearanceItems = useMemo<ClearanceBarItem[]>(() => {
    const clampMargin = (m: number) => Math.max(-1, Math.min(1, m));
    const items: ClearanceBarItem[] = evidenceChecks.map((gate) => {
      let margin: number | null = null;
      let thresholdLabel = 'Gate';
      if (p) {
        switch (gate.id) {
          case 'ev_psr':
            thresholdLabel = '≥ 0.95';
            margin = clampMargin((p.psr - 0.95) / 0.5);
            break;
          case 'ev_dsr': {
            const dsrVal = effectiveDsr ?? p.dsr;
            thresholdLabel = '≥ 0.50';
            margin = clampMargin((dsrVal - 0.5) / 0.5);
            break;
          }
          case 'ev_ci':
            thresholdLabel = 'LB > 0.00';
            margin = clampMargin(p.bootstrap_sharpe_ci_lower / 0.5);
            break;
          case 'ev_mintrl':
            thresholdLabel = 'Obs ≥ MinTRL';
            margin =
              p.min_trl_observations > 0
                ? clampMargin((p.actual_trl_observations - p.min_trl_observations) / p.min_trl_observations)
                : null;
            break;
          case 'ev_pbo': {
            thresholdLabel = '≤ 30%';
            const resolvedPbo = resolveBundlePbo(bundle);
            margin =
              resolvedPbo != null
                ? clampMargin((0.3 - resolvedPbo) / 0.3)
                : null;
            break;
          }
          case 'ev_sensitivity':
            thresholdLabel = '0 fragile';
            margin = p.fragile_parameters.length === 0 ? 0.65 : -0.65;
            break;
          case 'ev_warped_stress':
            thresholdLabel = 'All pass';
            margin = gate.passed === true ? 0.7 : gate.passed === false ? -0.7 : null;
            break;
          case 'ev_mcs':
            thresholdLabel = 'Included';
            margin = p.mcs_included ? 0.6 : -0.6;
            break;
          case 'ev_spa':
            thresholdLabel = 'p < 0.05';
            margin = p.spa_ran ? clampMargin((0.05 - p.spa_p_value) / 0.1) : null;
            break;
          case 'ev_costed':
            thresholdLabel = 'Tier 0–2 on';
            margin = p.backtest_cell_verdicts_costed ? 0.8 : -0.8;
            break;
          default:
            margin = gate.passed === true ? 0.5 : gate.passed === false ? -0.5 : null;
        }
      }

      const displayReading =
        gate.id === 'ev_dsr' && effectiveDsr != null
          ? effectiveDsr.toFixed(3)
          : gate.displayValue;

      const sortKey =
        margin == null
          ? 2
          : margin < 0
            ? margin // worst shortfalls first (most negative at top)
            : margin; // tightest passes before widest passes

      return {
        id: gate.id,
        label: gate.label,
        reading: displayReading,
        thresholdLabel,
        margin,
        passed:
          gate.id === 'ev_dsr' && effectiveDsr != null ? effectiveDsr >= 0.5 : gate.passed,
        sortKey,
      };
    });

    return items.sort((a, b) => a.sortKey - b.sortKey);
  }, [bundle, evidenceChecks, p, effectiveDsr]);

  const meanDdPct = useMemo(
    () => computeMeanCurveMaxDdPct(bundle.chartData) ?? scorecard.maxDdPct,
    [bundle.chartData, scorecard.maxDdPct],
  );

  const drop1 = dropRows.find((r) => r.k === 1) ?? null;
  const drop3 = dropRows.find((r) => r.k === 3) ?? null;

  // 5-Rung Deployment Ladder state (honestly capped at Pending second-stage holdout verification / Backtest)
  const deploymentRungs = useMemo(() => {
    const leg2Verdict = p?.stage2_certification_verdict ?? null;
    const approved = p?.deployment_approved === true;
    const evidenceClear = p != null && p.dsr >= 0.5 && p.bootstrap_sharpe_ci_lower > 0 && p.min_trl_passed;
    return [
      {
        step: '01',
        name: 'Research',
        status: 'Complete',
        tone: 'good' as const,
        note: `${activeTrades.length} discovery trades logged`,
      },
      {
        step: '02',
        name: 'Backtest',
        status: evidenceClear ? 'Cleared' : 'Discovery Only',
        tone: evidenceClear ? ('good' as const) : ('warn' as const),
        note: `${evPassedCount}/${evidenceChecks.length} checks pass`,
      },
      {
        step: '03',
        name: 'Ready for Paper',
        status:
          leg2Verdict === 'pass'
            ? 'Eligible'
            : leg2Verdict === 'fail'
              ? 'Blocked'
              : V8_RELABELS.pendingLeg2,
        tone: leg2Verdict === 'pass' ? ('good' as const) : ('warn' as const),
        note:
          leg2Verdict === 'pass'
            ? 'Second-stage holdout passed'
            : 'Capped · second-stage holdout unverified',
      },
      {
        step: '04',
        name: '10% Canary',
        status: approved ? 'Eligible' : 'Locked',
        tone: approved ? ('good' as const) : ('muted' as const),
        note: 'Requires paper soak + slippage check',
      },
      {
        step: '05',
        name: 'Full Live',
        status: approved ? 'Approved' : 'Locked',
        tone: approved ? ('good' as const) : ('muted' as const),
        note: 'Requires 9/9 gates + sign-off',
      },
    ];
  }, [p, activeTrades.length, evPassedCount, evidenceChecks.length]);

  const scenarioNotes: string[] = [];
  if (scenario.capitalUsd !== 100_000) {
    scenarioNotes.push(`Capital ${fmtCompactUsd(scenario.capitalUsd)}`);
  }
  if (scenario.dropTop3) scenarioNotes.push('Ex-Top 3 winners');
  if (scenario.regimeFilter !== 'all') scenarioNotes.push(`Regime: ${scenario.regimeFilter}`);
  if (scenario.trialsN != null && scenario.trialsN !== anchorTrials) {
    scenarioNotes.push(`Trials N=${scenario.trialsN}`);
  }

  return (
    <div className="space-y-10" data-testid="chapter-1-take">
      {/* Chapter 1 Masthead — Barnaby Owl */}
      <ChapterMasthead
        chapterId={1}
        eyebrow="Chapter 01 · The Take — Should I run this strategy?"
        headline={verdict.headline}
        meta={
          p ? (
            <span className="tabular-nums">
              {activeTrades.length} trades · Sharpe {p.sharpe_mean.toFixed(2)} ·{' '}
              {fmtCompactUsd(capitalUsd)}
            </span>
          ) : undefined
        }
        lens={{
          id: 'ch1.verdict',
          label: 'YELLOW · T1',
          onInspect: onInspectLens,
          lensOn,
        }}
        evidenceMode={isEvidence}
        evidenceStrip={
          isEvidence && p ? (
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
      >
        <p>
          On a{' '}
          <LiveNum flashKey={capitalUsd} title="Starting portfolio capital from Scenario Bar">
            {fmtUsd(capitalUsd)}
          </LiveNum>{' '}
          account over{' '}
          <LiveNum flashKey={activeTrades.length}>{activeTrades.length}</LiveNum> closed discovery
          trades{scenario.dropTop3 ? ' (with the 3 largest winners stripped out)' : ''},{' '}
          {bundle.summary.strategy_name ?? bundle.summary.strategy_id} delivered{' '}
          <LiveNum
            flashKey={scaledNetPnlUsd.toFixed(2)}
            tone={scaledNetPnlUsd >= 0 ? 'good' : 'bad'}
          >
            {fmtUsd(scaledNetPnlUsd, true)}
          </LiveNum>{' '}
          net profit, a{' '}
          <GlossaryTerm
            termKey="sharpe"
            label="Mean CPCV Sharpe"
            liveValue={p ? p.sharpe_mean.toFixed(2) : fmtNum(scorecard.sharpe, 2)}
          />{' '}
          of{' '}
          <LiveNum>{p ? p.sharpe_mean.toFixed(2) : fmtNum(scorecard.sharpe, 2)}</LiveNum>, a{' '}
          <GlossaryTerm
            termKey="cagr"
            label="Compound Annual Growth Rate (CAGR)"
            liveValue={fmtPct(scorecard.cagrPct, 2)}
          />{' '}
          of{' '}
          <LiveNum>{fmtPct(scorecard.cagrPct, 2)}</LiveNum>, and a{' '}
          <GlossaryTerm
            termKey="max_drawdown"
            label="worst peak-to-trough drawdown"
            liveValue={meanDdPct != null ? `-${meanDdPct.toFixed(2)}%` : '—'}
          />{' '}
          of{' '}
          <LiveNum tone={meanDdPct != null && meanDdPct > 15 ? 'bad' : 'neutral'}>
            {meanDdPct != null ? `-${meanDdPct.toFixed(2)}%` : '—'}
          </LiveNum>
          .
        </p>

        {p && (() => {
          const activeDsr = effectiveDsr ?? p.dsr;
          const clearsSelectionBias = activeDsr >= 0.5 && p.min_trl_passed;
          const hasWideCostHeadroom =
            shockBreak.costBreakevenMult != null && shockBreak.costBreakevenMult >= 3;
          return (
            <p>
              {clearsSelectionBias ? (
                <>
                  The headline edge clears discovery selection-bias hurdles, though live promotion
                  remains{' '}
                  <span className="font-mono text-text">{V8_RELABELS.pendingLeg2}</span>.
                </>
              ) : (
                'The headline edge does not yet clear institutional selection-bias hurdles.'
              )}{' '}
              Accounting for <LiveNum flashKey={effectiveTrials}>{effectiveTrials}</LiveNum>{' '}
              cumulative search trials,{' '}
              <GlossaryTerm
                termKey="dsr"
                label="Deflated Sharpe (DSR)"
                liveValue={activeDsr.toFixed(3)}
              />{' '}
              sits at{' '}
              <LiveNum
                flashKey={`${effectiveTrials}-${effectiveDsr?.toFixed(4)}`}
                tone={activeDsr >= 0.5 ? 'good' : 'bad'}
              >
                {activeDsr.toFixed(3)}
              </LiveNum>{' '}
              (gate ≥ 0.50), while the{' '}
              <GlossaryTerm
                termKey="min_trl"
                label="Minimum Track Record Length (MinTRL)"
                liveValue={`${p.actual_trl_observations.toLocaleString()} / ${p.min_trl_observations.toLocaleString()} sessions`}
              />{' '}
              requirement calls for{' '}
              <LiveNum>{p.min_trl_observations.toLocaleString()}</LiveNum> daily sessions against{' '}
              <LiveNum>{p.actual_trl_observations.toLocaleString()}</LiveNum> observed.{' '}
              {shockBreak.costBreakevenMult != null ? (
                hasWideCostHeadroom ? (
                  <>
                    Real-world cost headroom is wide: friction does not break the strategy until{' '}
                    <LiveNum tone="good">
                      {shockBreak.costBreakevenMult.toFixed(1)}×
                    </LiveNum>{' '}
                    modeled costs
                  </>
                ) : (
                  <>
                    Real-world headroom is narrow: friction breaks the strategy at{' '}
                    <LiveNum
                      tone={shockBreak.costBreakevenMult < 2 ? 'warn' : 'neutral'}
                    >
                      {shockBreak.costBreakevenMult.toFixed(1)}×
                    </LiveNum>{' '}
                    modeled costs
                  </>
                )
              ) : (
                'Real-world headroom is narrow: cost headroom cannot be established on non-positive net P&L'
              )}
              {drop1 && drop1.pctOfTotalPnl != null ? (
                <>
                  , and dropping the single best trade leaves{' '}
                  <LiveNum tone={drop1.pctOfTotalPnl >= 60 ? 'neutral' : 'warn'}>
                    {drop1.pctOfTotalPnl.toFixed(0)}%
                  </LiveNum>{' '}
                  of total profit
                  {drop3 && drop3.pctOfTotalPnl != null
                    ? ` (${drop3.pctOfTotalPnl.toFixed(0)}% after dropping the top 3).`
                    : '.'}
                </>
              ) : (
                '.'
              )}
            </p>
          );
        })()}

        {scenarioNotes.length > 0 && (
          <p className="font-mono text-xs text-warn">
            Active scenario overlay: {scenarioNotes.join(' · ')}. Daily equity curve remains full
            OOS baseline; trade-level P&amp;L and concentration metrics reflect your active slice.
          </p>
        )}
      </ChapterMasthead>

      {/* Exhibit 1: Hero Growth of Capital + Benchmark + Underwater Drawdown Strip */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch1_equity_drawdown')?.setup ?? ''} />

        <EditorialExhibit
          id="er-exhibit-ch1_equity_drawdown"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Growth of Capital, Underlying Benchmark &amp; Underwater Drawdown</span>
              <GlossaryTerm termKey="buy_and_hold" iconOnly />
              <GlossaryTerm termKey="max_drawdown" iconOnly />
            </span>
          }
          subtitle={`Synced daily equity trajectory (${bundle.dailyReturns?.length ? 'daily_returns.json' : 'Combinatorial Purged Cross-Validation (CPCV) mean curve'}) shaded by 4-state stress regimes.`}
          actions={
            <>
              <div className="flex items-center gap-2.5 border-r border-hairline pr-3">
                {(['1Y', '3Y', 'ALL'] as const).map((z) => (
                  <ToggleTextButton
                    key={z}
                    active={heroZoom === z}
                    onClick={() => setHeroZoom(z)}
                  >
                    {z === 'ALL' ? 'All' : z}
                  </ToggleTextButton>
                ))}
              </div>
              <div className="flex items-center gap-2.5 border-r border-hairline pr-3">
                <ToggleTextButton
                  active={heroAxisMode === 'same'}
                  onClick={() => setHeroAxisMode('same')}
                >
                  Same Axis {heroUnit === 'pct' ? '%' : '$'}
                </ToggleTextButton>
                <ToggleTextButton
                  active={heroAxisMode === 'dual'}
                  onClick={() => setHeroAxisMode('dual')}
                >
                  Dual Axis
                </ToggleTextButton>
              </div>
              <div className="flex items-center gap-2.5">
                <ToggleTextButton
                  active={heroUnit === 'pct'}
                  onClick={() => setHeroUnit('pct')}
                >
                  %
                </ToggleTextButton>
                <ToggleTextButton
                  active={heroUnit === 'usd'}
                  onClick={() => setHeroUnit('usd')}
                >
                  $
                </ToggleTextButton>
              </div>
              <LensLink
                lensId="ch1.verdict"
                label="GREEN · T1"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            heroSummary ? (
              <>
                Window: {heroSummary.startDate} to {heroSummary.endDate} (
                {heroSummary.nSessions.toLocaleString()} sessions). Strategy deploys ~10% notional
                per trade, so dollar amplitude is intentionally calmer than 100% buy-and-hold{' '}
                {bundle.summary.ticker}.{' '}
                {heroAxisMode === 'same'
                  ? 'Both curves share a single vertical scale for direct amplitude comparison; toggle Dual Axis to inspect strategy shape on an independent left scale.'
                  : `Dual Axis active: independent scales (left = Strategy, right = ${bundle.summary.ticker} Benchmark); do not compare slopes visually across axes.`}{' '}
                Regime fills use Okabe-Ito colorblind-safe bands at 14% opacity.
              </>
            ) : undefined
          }
        >
          {heroRows.length < 2 ? (
            <p className="py-10 text-center text-xs text-text-2">
              Daily equity curve is unavailable for this snapshot.
            </p>
          ) : (
            <div className="space-y-4">
              {/* Summary hairline strip */}
              {heroSummary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-hairline border-y border-hairline font-mono text-xs tabular-nums">
                  <div className="bg-bg py-2.5 pr-4">
                    <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                      Window Strategy Return
                    </div>
                    <div
                      className={`mt-0.5 text-sm font-medium ${
                        heroSummary.stratPct >= 0 ? 'text-mint' : 'text-alert'
                      }`}
                    >
                      {heroUnit === 'pct'
                        ? fmtPct(heroSummary.stratPct, 2)
                        : fmtUsd(heroSummary.stratUsdDelta, true)}
                    </div>
                  </div>
                  <div className="bg-bg py-2.5 px-4">
                    <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                      {bundle.summary.ticker} Buy &amp; Hold
                    </div>
                    <div className="mt-0.5 text-sm font-medium text-text">
                      {heroSummary.benchPct != null ? fmtPct(heroSummary.benchPct, 1) : '—'}
                    </div>
                  </div>
                  <div className="bg-bg py-2.5 px-4">
                    <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                      Window Max Drawdown
                    </div>
                    <div className="mt-0.5 text-sm font-medium text-alert">
                      -{heroSummary.maxDdPct.toFixed(2)}%
                    </div>
                  </div>
                  <div className="bg-bg py-2.5 pl-4">
                    <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                      Longest Underwater
                    </div>
                    <div className="mt-0.5 text-sm font-medium text-text">
                      {heroSummary.longestUnderwater} sessions
                    </div>
                  </div>
                </div>
              )}

              {/* Quiet regime + series legend */}
              <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] text-text-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 text-text">
                    <span
                      className="inline-block h-0.5 w-4"
                      style={{ backgroundColor: SERIES_PALETTE.strategy }}
                      aria-hidden="true"
                    />
                    Strategy
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-text-2">
                    <span
                      className="inline-block h-0.5 w-4 border-t border-dashed border-text-3"
                      aria-hidden="true"
                    />
                    {bundle.summary.ticker} Benchmark (
                    {heroAxisMode === 'same' ? 'same axis' : 'independent right axis'})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {([0, 1, 2, 3] as const).map((rid) => (
                    <span key={rid} className="inline-flex items-center gap-1">
                      <span
                        className="inline-block h-2 w-2"
                        style={{ backgroundColor: REGIME_PALETTE[rid].color, opacity: 0.7 }}
                        aria-hidden="true"
                      />
                      <span>{REGIME_PALETTE[rid].name}</span>
                    </span>
                  ))}
                </div>
              </div>

              {/* Upper: Growth Curve */}
              <div className="h-[250px] w-full">
                <ResponsiveContainer width="100%" height={250}>
                  <ComposedChart
                    data={heroRows}
                    syncId="ch1-hero-equity"
                    margin={{ top: 8, right: 16, left: 16, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                    {heroBands.map((b, idx) => (
                      <ReferenceArea
                        key={`hb-${idx}`}
                        x1={b.startDate}
                        x2={b.endDate}
                        yAxisId="left"
                        fill={REGIME_PALETTE[b.regime].color}
                        fillOpacity={0.14}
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
                      yAxisId="left"
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      domain={['auto', 'auto']}
                      tickFormatter={(v: number) =>
                        heroUnit === 'pct'
                          ? `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`
                          : fmtCompactUsd(v)
                      }
                      label={{
                        value:
                          heroAxisMode === 'same'
                            ? heroUnit === 'pct'
                              ? 'Return (% · shared scale)'
                              : 'Value (USD · shared scale)'
                            : heroUnit === 'pct'
                              ? 'Strategy (%)'
                              : 'Strategy (USD)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -4,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    {heroAxisMode === 'dual' && (
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        tick={{ fontSize: 10, fill: 'var(--text-3)' }}
                        domain={['auto', 'auto']}
                        tickFormatter={(v: number) =>
                          heroUnit === 'pct'
                            ? `${v >= 0 ? '+' : ''}${Math.round(v)}%`
                            : fmtCompactUsd(v)
                        }
                        label={{
                          value:
                            heroUnit === 'pct'
                              ? `${bundle.summary.ticker} (%, right)`
                              : `${bundle.summary.ticker} (USD, right)`,
                          angle: 90,
                          position: 'insideRight',
                          offset: -4,
                          style: { fontSize: 10, fill: 'var(--text-3)', textAnchor: 'middle' },
                        }}
                      />
                    )}
                    <ReferenceLine
                      yAxisId="left"
                      y={heroUnit === 'pct' ? 0 : capitalUsd}
                      stroke="var(--hairline-strong)"
                      strokeDasharray="3 3"
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        color: 'var(--text)',
                        fontSize: 11,
                      }}
                      formatter={(val: number, name: string) => {
                        const formatted =
                          heroUnit === 'pct' ? fmtPct(val, 2) : fmtUsd(val, false);
                        return [
                          formatted,
                          name === 'strat' ? 'Strategy' : `${bundle.summary.ticker} Benchmark`,
                        ];
                      }}
                    />
                    <Line
                      yAxisId={heroAxisMode === 'dual' ? 'right' : 'left'}
                      type="monotone"
                      dataKey={heroUnit === 'pct' ? 'benchPct' : 'benchUsd'}
                      name="bench"
                      stroke="var(--text-3)"
                      strokeWidth={1.25}
                      strokeDasharray="4 3"
                      dot={false}
                      isAnimationActive={false}
                      connectNulls
                    />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey={heroUnit === 'pct' ? 'stratPct' : 'stratUsd'}
                      name="strat"
                      stroke={SERIES_PALETTE.strategy}
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              {/* Lower: Synced Underwater Drawdown Strip */}
              <div className="pt-2 border-t border-hairline">
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
                  <span>Underwater Drawdown Strip (%)</span>
                  <span className="tabular-nums">
                    Peak-to-trough depth · Max -{heroSummary?.maxDdPct.toFixed(2) ?? '0.00'}%
                  </span>
                </div>
                <div className="h-[105px] w-full">
                  <ResponsiveContainer width="100%" height={105}>
                    <AreaChart
                      data={heroRows}
                      syncId="ch1-hero-equity"
                      margin={{ top: 4, right: 16, left: 16, bottom: 16 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        minTickGap={60}
                        tickFormatter={(d: string) => d.slice(0, 7)}
                      />
                      <YAxis
                        domain={['auto', 0]}
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                      />
                      <ReferenceLine y={0} stroke="var(--hairline-strong)" />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--surface)',
                          borderColor: 'var(--hairline-strong)',
                          color: 'var(--text)',
                          fontSize: 11,
                        }}
                        formatter={(val: number) => [`${val.toFixed(2)}%`, 'Drawdown']}
                      />
                      <Area
                        type="monotone"
                        dataKey="drawdownPct"
                        stroke="var(--alert)"
                        strokeWidth={1.5}
                        fill="var(--alert)"
                        fillOpacity={0.18}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </EditorialExhibit>
        {navSlot('ch1_equity_drawdown') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch1_equity_drawdown')!.reading}
            crossReference={navSlot('ch1_equity_drawdown')!.cross_reference}
            collateralLinks={navSlot('ch1_equity_drawdown')!.collateralLinks}
          />
        )}
      </div>

      {/* Exhibit 2: Visual Gate Clearance Dumbbell */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch1_gate_clearance')?.setup ?? ''} />

        <EditorialExhibit
          id="er-exhibit-ch1_gate_clearance"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Discovery Evidence Gate Clearance</span>
              <GlossaryTerm termKey="promotion_gates" iconOnly />
            </span>
          }
          subtitle="Sorted tightest-first relative to each check's discovery threshold; full 19-row governance table lives in the Technical Appendix below."
          actions={
            <LensLink
              lensId="ch1.gates"
              label="AMBER · T2"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          }
        >
          <div className="space-y-4">
            <div className="divide-y divide-hairline border-y border-hairline">
              {clearanceItems.map((item) => {
                const statusTone =
                  item.passed === true ? 'good' : item.passed === false ? 'bad' : 'muted';
                const statusText =
                  item.passed === true ? 'Pass' : item.passed === false ? 'Fail' : 'Unevaluated';
                const barWidthPct = item.margin != null ? Math.abs(item.margin) * 48 : 0;
                const isPos = item.margin != null && item.margin >= 0;

                return (
                  <div
                    key={item.id}
                    className="py-2.5 grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-4 items-center text-xs"
                  >
                    <div className="md:col-span-4 min-w-0">
                      <div className="font-medium text-text truncate">{item.label}</div>
                      <div className="font-mono text-[10px] text-text-3">
                        Target: {item.thresholdLabel}
                      </div>
                    </div>

                    {/* Horizontal clearance dumbbell track */}
                    <div className="md:col-span-5 flex items-center gap-3">
                      <div
                        className="relative h-4 flex-1 bg-bg-2/70 border border-hairline"
                        aria-hidden="true"
                      >
                        {/* Threshold center rule */}
                        <div className="absolute top-0 bottom-0 left-1/2 w-px bg-hairline-strong" />
                        {item.margin != null && (
                          <div
                            className="absolute top-1 bottom-1"
                            style={{
                              left: isPos ? '50%' : `${50 - barWidthPct}%`,
                              width: `${Math.max(2, barWidthPct)}%`,
                              backgroundColor: isPos ? 'var(--mint)' : 'var(--alert)',
                              opacity: 0.75,
                            }}
                          />
                        )}
                      </div>
                    </div>

                    <div className="md:col-span-3 flex items-baseline justify-between md:justify-end gap-3 font-mono text-[11px] tabular-nums">
                      <span className="text-text-2">{item.reading}</span>
                      <StatusWord tone={statusTone}>{statusText}</StatusWord>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Compact promotion gate summary line (no redundant 9-gate table in Layer 1) */}
            <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1 font-mono text-xs text-text-2">
              <span>
                <strong className="font-medium text-text tabular-nums">
                  {promoEvalCount}/{promotionGates.length}
                </strong>{' '}
                paper-to-live promotion gates evaluated —{' '}
                <StatusWord tone={promoEvalCount === promotionGates.length ? 'good' : 'warn'}>
                  {V8_RELABELS.pendingLeg2}
                </StatusWord>
              </span>
              <span className="text-[11px] text-text-3">
                {evPassedCount} pass · {evFailedCount} fail ·{' '}
                {evidenceChecks.length - evPassedCount - evFailedCount} unevaluated · see Appendix
                &amp; Ch. 8
              </span>
            </div>
          </div>
        </EditorialExhibit>
        {navSlot('ch1_gate_clearance') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch1_gate_clearance')!.reading}
            crossReference={navSlot('ch1_gate_clearance')!.cross_reference}
            collateralLinks={navSlot('ch1_gate_clearance')!.collateralLinks}
          />
        )}
      </div>

      {/* Exhibit 3: Full 10-KPI Risk-Adjusted Scorecard */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch1_risk_scorecard')?.setup ?? ''} />

        <EditorialExhibit
          id="er-exhibit-ch1_risk_scorecard"
          title="10-Metric Risk-Adjusted Scorecard"
          subtitle="Computed deterministically from daily Out-of-Sample (OOS) returns, aligned benchmark closes, and realized closed trades."
        >
          <div className="grid grid-cols-2 md:grid-cols-5 gap-px bg-hairline border-y border-hairline">
            <KpiCell
              label="Sharpe Ratio"
              termKey="sharpe"
              value={fmtNum(scorecard.sharpe, 2)}
              sub={p ? `CPCV mean ${p.sharpe_mean.toFixed(2)}` : `${scorecard.nDays} daily bars`}
              tone={
                scorecard.sharpe != null && scorecard.sharpe >= 1
                  ? 'good'
                  : scorecard.sharpe != null && scorecard.sharpe < 0
                    ? 'bad'
                    : 'neutral'
              }
              tipPayload={{
                title: 'Annualized Sharpe Ratio',
                rows: [
                  { label: 'Daily OOS Sharpe', value: fmtNum(scorecard.sharpe, 2) },
                  { label: 'CPCV Mean Sharpe', value: p ? p.sharpe_mean.toFixed(2) : '—' },
                  { label: 'Daily Sessions', value: `${scorecard.nDays}` },
                ],
                context: 'Excess return earned per unit of total daily volatility; above 1.0 signals strong risk efficiency.',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
            <KpiCell
              label="Sortino Ratio"
              termKey="sortino"
              value={fmtNum(scorecard.sortino, 2)}
              sub="Downside-only volatility"
              tone={scorecard.sortino != null && scorecard.sortino >= 1.5 ? 'good' : 'neutral'}
              tipPayload={{
                title: 'Sortino Ratio',
                rows: [
                  { label: 'Sortino', value: fmtNum(scorecard.sortino, 2) },
                  { label: 'Sharpe Baseline', value: fmtNum(scorecard.sharpe, 2) },
                ],
                context: 'Penalizes only negative daily sessions so upside breakout bursts are never treated as risk.',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
            <KpiCell
              label="Calmar Ratio"
              termKey="calmar"
              value={fmtNum(scorecard.calmar, 2)}
              sub={`CAGR ${fmtPct(scorecard.cagrPct, 1)} / Max DD ${scorecard.maxDdPct != null ? `${scorecard.maxDdPct.toFixed(1)}%` : '—'}`}
              tone={scorecard.calmar != null && scorecard.calmar >= 1 ? 'good' : 'neutral'}
              tipPayload={{
                title: 'Calmar Ratio (CAGR / Max Drawdown)',
                rows: [
                  { label: 'Calmar', value: fmtNum(scorecard.calmar, 2) },
                  { label: 'CAGR', value: fmtPct(scorecard.cagrPct, 2) },
                  { label: 'Max Drawdown', value: scorecard.maxDdPct != null ? `-${scorecard.maxDdPct.toFixed(2)}%` : '—' },
                ],
                context: 'Measures annual compounding earned per percent of worst peak-to-trough pain.',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
            <KpiCell
              label="Omega Ratio"
              termKey="omega"
              value={fmtNum(scorecard.omega, 2)}
              sub="Gain / loss mass (>1.0)"
              tone={scorecard.omega != null && scorecard.omega > 1.05 ? 'good' : 'neutral'}
              tipPayload={{
                title: 'Omega Ratio (Threshold = 0%)',
                rows: [
                  { label: 'Omega Ratio', value: fmtNum(scorecard.omega, 2) },
                  { label: 'Daily Sessions', value: `${scorecard.nDays}` },
                ],
                context: 'Probability-weighted sum of positive daily gains divided by negative daily losses (above 1.0 favors gains).',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
            <KpiCell
              label="Profit Factor"
              termKey="profit_factor"
              value={fmtNum(scorecard.profitFactor, 2)}
              sub="Gross $ won / lost"
              tone={
                scorecard.profitFactor != null && scorecard.profitFactor >= 1.5
                  ? 'good'
                  : scorecard.profitFactor != null && scorecard.profitFactor < 1
                    ? 'bad'
                    : 'neutral'
              }
              tipPayload={{
                title: 'Trade Profit Factor',
                rows: [
                  { label: 'Profit Factor', value: scorecard.profitFactor != null ? `${scorecard.profitFactor.toFixed(2)}×` : '—' },
                  { label: 'Closed Trades', value: `${scorecard.nTrades}` },
                ],
                context: 'Dollars earned on winning trades per dollar lost on losing trades; above 1.5 gives healthy cost cushion.',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
            <KpiCell
              label="Expectancy"
              termKey="expectancy"
              value={fmtPct(scorecard.expectancyPct, 2)}
              sub="Mean net return / trade"
              tone={
                scorecard.expectancyPct != null && scorecard.expectancyPct > 0
                  ? 'good'
                  : scorecard.expectancyPct != null && scorecard.expectancyPct < 0
                    ? 'bad'
                    : 'neutral'
              }
              tipPayload={{
                title: 'Per-Trade Net Expectancy',
                rows: [
                  { label: 'Mean Net Return', value: fmtPct(scorecard.expectancyPct, 2) },
                  { label: 'Net P&L (Scaled)', value: fmtUsd(scaledNetPnlUsd, true) },
                ],
                context: 'Average percentage return realized per closed trade after Tier 0–2 execution friction.',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
            <KpiCell
              label="Payoff Ratio"
              termKey="payoff_ratio"
              value={scorecard.payoffRatio != null ? `${scorecard.payoffRatio.toFixed(2)}×` : '—'}
              sub={`Win ${fmtPct(scorecard.avgWinPct, 2)} / Loss ${fmtPct(scorecard.avgLossPct, 2)}`}
              tipPayload={{
                title: 'Average Win / Average Loss Ratio',
                rows: [
                  { label: 'Payoff Ratio', value: scorecard.payoffRatio != null ? `${scorecard.payoffRatio.toFixed(2)}×` : '—' },
                  { label: 'Avg Winner', value: fmtPct(scorecard.avgWinPct, 2) },
                  { label: 'Avg Loser', value: fmtPct(scorecard.avgLossPct, 2) },
                ],
                context: 'Size of the average winning fill divided by the average losing fill; asymmetric payoffs offset lower hit rates.',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
            <KpiCell
              label="Win Rate"
              termKey="wilson_ci"
              value={
                scorecard.winRate != null ? fmtPct(scorecard.winRate * 100, 1, false) : '—'
              }
              sub={`${scorecard.nTrades} closed trades`}
              tipPayload={{
                title: 'Closed-Trade Win Rate',
                rows: [
                  { label: 'Win Rate', value: scorecard.winRate != null ? fmtPct(scorecard.winRate * 100, 1, false) : '—' },
                  { label: 'Sample Size', value: `${scorecard.nTrades} closed trades` },
                ],
                context: 'Share of closed trades finishing strictly positive net of fees; interpret together with Payoff Ratio.',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
            <KpiCell
              label="Beta / Alpha / R²"
              termKey="alpha_beta"
              value={
                scorecard.beta != null
                  ? `${scorecard.beta.toFixed(2)} / ${fmtPct(scorecard.alphaPct, 1)}`
                  : '—'
              }
              sub={
                scorecard.rSquared != null
                  ? `R² ${(scorecard.rSquared * 100).toFixed(1)}% vs ${bundle.summary.ticker}`
                  : 'Aligned market OLS'
              }
              tipPayload={{
                title: `Market Regression vs. ${bundle.summary.ticker}`,
                rows: [
                  { label: 'Market Beta', value: fmtNum(scorecard.beta, 2) },
                  { label: 'Annualized Alpha', value: fmtPct(scorecard.alphaPct, 2) },
                  { label: 'Explained Variance (R²)', value: scorecard.rSquared != null ? `${(scorecard.rSquared * 100).toFixed(1)}%` : '—' },
                ],
                context: 'Low beta and low R² confirm returns come mostly from selective timing and idle cash rather than market drift.',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
            <KpiCell
              label="Max Loss Streak"
              termKey="max_drawdown"
              value={`${scorecard.maxLossStreak}`}
              sub={`Longest underwater ${scorecard.longestUnderwaterDays}d`}
              tone={scorecard.maxLossStreak >= 6 ? 'warn' : 'neutral'}
              tipPayload={{
                title: 'Pain Persistence & Cold Streak',
                rows: [
                  { label: 'Max Consecutive Losses', value: `${scorecard.maxLossStreak} trades` },
                  { label: 'Longest Underwater', value: `${scorecard.longestUnderwaterDays} sessions` },
                ],
                context: 'Measures real psychological staying power needed to sit through losing runs without abandoning rules.',
              }}
              onShowTip={kpiTip.showTooltip}
              onMoveTip={kpiTip.moveTooltip}
              onHideTip={kpiTip.hideTooltip}
            />
          </div>
        </EditorialExhibit>
        {navSlot('ch1_risk_scorecard') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch1_risk_scorecard')!.reading}
            crossReference={navSlot('ch1_risk_scorecard')!.cross_reference}
            collateralLinks={navSlot('ch1_risk_scorecard')!.collateralLinks}
          />
        )}
      </div>

      {/* Exhibits 4 & 5: Monthly Return Rhythm Bars + Trade Waterfall Toggle */}
      <div className="space-y-4">
        <EditorialBand cols={2} gap="wide">
          {/* Monthly Return Rhythm Bars */}
          <div className="space-y-4 min-w-0">
            <ExhibitNarrativeSetup text={navSlot('ch1_monthly_rhythm')?.setup ?? ''} />
            <EditorialExhibit
              id="er-exhibit-ch1_monthly_rhythm"
              title={
                monthlyUnit === 'usd'
                  ? 'Monthly Return Rhythm (USD)'
                  : 'Monthly Return Rhythm (% of Capital)'
              }
            subtitle={
              monthlyStats
                ? `${monthlyStats.positiveMonths}/${monthlyStats.totalMonths} positive months (${monthlyStats.positivePct.toFixed(0)}%) across active closed trades.`
                : 'Realized profit cadence aggregated by closed-trade exit month.'
            }
            actions={
              <>
                <div className="flex items-center gap-2.5">
                  <ToggleTextButton
                    active={monthlyUnit === 'usd'}
                    onClick={() => setMonthlyUnit('usd')}
                  >
                    USD
                  </ToggleTextButton>
                  <ToggleTextButton
                    active={monthlyUnit === 'pct'}
                    onClick={() => setMonthlyUnit('pct')}
                  >
                    %
                  </ToggleTextButton>
                </div>
                <LensLink
                  lensId="ch1.monthly_pnl"
                  label="GREEN · T1"
                  lensOn={lensOn}
                  onInspect={onInspectLens}
                />
              </>
            }
          >
            {monthlyData.length === 0 ? (
              <p className="text-xs text-text-2 py-10 text-center">
                No closed trades available for monthly aggregation.
              </p>
            ) : (
              <div className="space-y-3">
                {monthlyStats && (
                  <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-hairline font-mono text-[11px] tabular-nums text-text-2">
                    <span>
                      Positive months:{' '}
                      <strong className="font-medium text-text">
                        {monthlyStats.positivePct.toFixed(0)}%
                      </strong>
                    </span>
                    <span>
                      Best {monthlyStats.best.month}:{' '}
                      <span className="text-mint">
                        {monthlyUnit === 'usd'
                          ? fmtUsd(monthlyStats.best.scaledUsd, true)
                          : fmtPct(monthlyStats.best.returnPct, 2)}
                      </span>{' '}
                      · Worst {monthlyStats.worst.month}:{' '}
                      <span className="text-alert">
                        {monthlyUnit === 'usd'
                          ? fmtUsd(monthlyStats.worst.scaledUsd, true)
                          : fmtPct(monthlyStats.worst.returnPct, 2)}
                      </span>
                    </span>
                  </div>
                )}

                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height={250}>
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
                        tickFormatter={(v: number) =>
                          monthlyUnit === 'usd' ? `$${Math.round(v)}` : `${v.toFixed(1)}%`
                        }
                        label={{
                          value: monthlyUnit === 'usd' ? 'Net P&L (USD)' : 'Monthly Return (%)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: -4,
                          style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                        }}
                      />
                      <ReferenceLine y={0} stroke="var(--text-2)" />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const row = payload[0]?.payload as (typeof monthlyData)[number] | undefined;
                          if (!row) return null;
                          return (
                            <div className="er-chart-tip max-w-[245px]">
                              <div className="er-chart-tip-title">Exit Month · {row.month}</div>
                              <div className="er-chart-tip-row">
                                <span>Net P&amp;L ({fmtCompactUsd(capitalUsd)})</span>
                                <span>{fmtUsd(row.scaledUsd, true)}</span>
                              </div>
                              <div className="er-chart-tip-row">
                                <span>Monthly Return</span>
                                <span>{fmtPct(row.returnPct, 2)}</span>
                              </div>
                              <div className="er-chart-tip-row">
                                <span>Closed Trades</span>
                                <span>{row.tradeCount}</span>
                              </div>
                              <div className="er-chart-tip-ctx">
                                {row.scaledUsd >= 0
                                  ? 'Net-positive exit month; compare with Ch. 3 stress bands for regime alignment.'
                                  : 'Drawdown month across closed exits; check whether losses cluster in stressed regimes.'}
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Bar
                        dataKey={monthlyUnit === 'usd' ? 'scaledUsd' : 'returnPct'}
                        name="Monthly Net P&L"
                        isAnimationActive={false}
                      >
                        {monthlyData.map((entry) => (
                          <Cell
                            key={entry.month}
                            fill={entry.scaledUsd >= 0 ? 'var(--mint)' : 'var(--alert)'}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
            </EditorialExhibit>
            {navSlot('ch1_monthly_rhythm') && (
              <ExhibitNarrativeReading
                reading={navSlot('ch1_monthly_rhythm')!.reading}
                crossReference={navSlot('ch1_monthly_rhythm')!.cross_reference}
                collateralLinks={navSlot('ch1_monthly_rhythm')!.collateralLinks}
              />
            )}
          </div>

          {/* Trade Waterfall Toggle: Chronological Cumulative vs Sorted Worst -> Best */}
          <div className="space-y-4 min-w-0">
            <ExhibitNarrativeSetup text={navSlot('ch1_trade_waterfall')?.setup ?? ''} />
            <EditorialExhibit
              id="er-exhibit-ch1_trade_waterfall"
              title={
                waterfallMode === 'chronological'
                  ? 'Cumulative Trade P&L Waterfall'
                  : 'Trade P&L Distribution (Sorted Worst → Best)'
              }
            subtitle={
              waterfallMode === 'chronological'
                ? 'Sequential edge showing per-trade bars beneath cumulative realized P&L.'
                : 'Every closed trade ordered from worst loss to largest winner with P5, Median, and P95 markers.'
            }
            actions={
              <>
                <div className="flex items-center gap-2.5">
                  <ToggleTextButton
                    active={waterfallMode === 'chronological'}
                    onClick={() => setWaterfallMode('chronological')}
                  >
                    Chronological
                  </ToggleTextButton>
                  <ToggleTextButton
                    active={waterfallMode === 'sorted'}
                    onClick={() => setWaterfallMode('sorted')}
                  >
                    Worst → Best
                  </ToggleTextButton>
                </div>
                <LensLink
                  lensId="ch1.trade_waterfall"
                  label="GREEN · T1"
                  lensOn={lensOn}
                  onInspect={onInspectLens}
                />
              </>
            }
          >
            {chronoWaterfall.length === 0 ? (
              <p className="text-xs text-text-2 py-10 text-center">
                No closed trades available for waterfall chart.
              </p>
            ) : waterfallMode === 'chronological' ? (
              <div className="h-[285px] w-full">
                <ResponsiveContainer width="100%" height={285}>
                  <ComposedChart
                    data={chronoWaterfall}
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
                    <Bar
                      dataKey="tradePnlUsd"
                      name="tradePnlUsd"
                      opacity={0.45}
                      isAnimationActive={false}
                    >
                      {chronoWaterfall.map((entry) => (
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
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-hairline font-mono text-[11px] tabular-nums text-text-2">
                  <span>
                    P5:{' '}
                    <strong className="font-medium text-alert">
                      {fmtUsd(sortedWaterfall.p5, true)}
                    </strong>
                  </span>
                  <span>
                    Median:{' '}
                    <strong className="font-medium text-text">
                      {fmtUsd(sortedWaterfall.median, true)}
                    </strong>
                  </span>
                  <span>
                    P95:{' '}
                    <strong className="font-medium text-mint">
                      {fmtUsd(sortedWaterfall.p95, true)}
                    </strong>
                  </span>
                </div>

                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height={250}>
                    <BarChart
                      data={sortedWaterfall.rows}
                      margin={{ top: 10, right: 16, left: 14, bottom: 26 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                      <XAxis
                        dataKey="rank"
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        label={{
                          value: 'Trade Rank (Worst → Best)',
                          position: 'insideBottom',
                          offset: -16,
                          style: { fontSize: 10, fill: 'var(--text-2)' },
                        }}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        tickFormatter={(v: number) => `$${Math.round(v)}`}
                        label={{
                          value: 'Trade Net P&L (USD)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: -4,
                          style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                        }}
                      />
                      <ReferenceLine y={0} stroke="var(--text-2)" />
                      {sortedWaterfall.p5 != null && (
                        <ReferenceLine
                          y={sortedWaterfall.p5}
                          stroke="var(--alert)"
                          strokeDasharray="3 3"
                          label={{
                            value: 'P5',
                            position: 'insideBottomLeft',
                            fill: 'var(--alert)',
                            fontSize: 9,
                          }}
                        />
                      )}
                      {sortedWaterfall.median != null && (
                        <ReferenceLine
                          y={sortedWaterfall.median}
                          stroke="var(--text)"
                          strokeDasharray="2 2"
                          label={{
                            value: 'Med',
                            position: 'insideTopLeft',
                            fill: 'var(--text)',
                            fontSize: 9,
                          }}
                        />
                      )}
                      {sortedWaterfall.p95 != null && (
                        <ReferenceLine
                          y={sortedWaterfall.p95}
                          stroke="var(--mint)"
                          strokeDasharray="3 3"
                          label={{
                            value: 'P95',
                            position: 'insideTopRight',
                            fill: 'var(--mint)',
                            fontSize: 9,
                          }}
                        />
                      )}
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--surface)',
                          borderColor: 'var(--hairline-strong)',
                          color: 'var(--text)',
                          fontSize: 11,
                        }}
                        formatter={(val: number) => [fmtUsd(val, true), 'Trade Net P&L']}
                        labelFormatter={(rank) => `Sorted Trade #${String(rank)}`}
                      />
                      <Bar dataKey="tradePnlUsd" isAnimationActive={false}>
                        {sortedWaterfall.rows.map((entry) => (
                          <Cell
                            key={entry.rank}
                            fill={entry.tradePnlUsd >= 0 ? 'var(--mint)' : 'var(--alert)'}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
            </EditorialExhibit>
            {navSlot('ch1_trade_waterfall') && (
              <ExhibitNarrativeReading
                reading={navSlot('ch1_trade_waterfall')!.reading}
                crossReference={navSlot('ch1_trade_waterfall')!.cross_reference}
                collateralLinks={navSlot('ch1_trade_waterfall')!.collateralLinks}
              />
            )}
          </div>
        </EditorialBand>
      </div>

      {/* Exhibit 6: Drop-Best-k Bar Chart & Cumulative Pareto Curve + Table */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch1_drop_best_k')?.setup ?? ''} />

        <EditorialExhibit
          id="er-exhibit-ch1_drop_best_k"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Drop-Best-k Fragility Stress &amp; Profit Concentration</span>
              <GlossaryTerm termKey="lorenz_gini" iconOnly />
            </span>
          }
          subtitle="Realized closed-trade sensitivity when top winners are removed, paired with the winning-trade Lorenz concentration curve."
          actions={
            <LensLink
              lensId="ch1.fragility"
              label="GREEN · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          }
        >
          <div className="space-y-6">
            <EditorialAsymmetricSpread
              ratio="58/42"
              primary={
                <div className="space-y-2">
                  <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                    Net P&amp;L Under Top-k Removal ({fmtCompactUsd(capitalUsd)})
                  </div>
                  <div className="h-[200px] w-full">
                    <ResponsiveContainer width="100%" height={200}>
                      <BarChart
                        data={dropRows.map((r) => ({
                          scenario: r.k === 0 ? 'All' : `−${r.k} best`,
                          k: r.k,
                          netUsd: Number((r.netPnlUsd * capitalScale).toFixed(2)),
                        }))}
                        margin={{ top: 8, right: 12, left: 12, bottom: 20 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                        <XAxis
                          dataKey="scenario"
                          tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        />
                        <YAxis
                          tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                          tickFormatter={(v: number) => `$${Math.round(v)}`}
                        />
                        <ReferenceLine y={0} stroke="var(--text-2)" />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--hairline-strong)',
                            color: 'var(--text)',
                            fontSize: 11,
                          }}
                          formatter={(val: number) => [fmtUsd(val, true), 'Remaining Net P&L']}
                        />
                        <Bar dataKey="netUsd" isAnimationActive={false}>
                          {dropRows.map((r) => {
                            const highlighted = scenario.dropTop3 && r.k === 3;
                            const fill =
                              r.netPnlUsd >= 0
                                ? highlighted
                                  ? 'var(--warn)'
                                  : 'var(--mint)'
                                : 'var(--alert)';
                            return <Cell key={r.k} fill={fill} />;
                          })}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              }
              secondary={
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                    <span>Winner Profit Pareto Curve</span>
                  <span className="tabular-nums text-text-2">
                    Gini {fmtNum(lorenz.gini, 2)} · Top 10% ={' '}
                    {lorenz.top10PctProfitShare != null
                      ? `${(lorenz.top10PctProfitShare * 100).toFixed(0)}%`
                      : '—'}{' '}
                    of gross wins
                  </span>
                </div>
                {lorenz.lorenzCurve.length < 2 ? (
                  <p className="py-12 text-center text-xs text-text-2">
                    No winning trades available for Pareto concentration curve.
                  </p>
                ) : (
                  <div className="h-[200px] w-full">
                    <ResponsiveContainer width="100%" height={200}>
                      <LineChart
                        data={lorenz.lorenzCurve.map((pt) => ({
                          tradeSharePct: Number((pt.tradeShare * 100).toFixed(1)),
                          profitSharePct: Number((pt.profitShare * 100).toFixed(1)),
                          equalityPct: Number((pt.tradeShare * 100).toFixed(1)),
                        }))}
                        margin={{ top: 8, right: 12, left: 12, bottom: 20 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                        <XAxis
                          dataKey="tradeSharePct"
                          type="number"
                          domain={[0, 100]}
                          tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                          tickFormatter={(v: number) => `${v}%`}
                          label={{
                            value: 'Cumulative Share of Winning Trades (%)',
                            position: 'insideBottom',
                            offset: -12,
                            style: { fontSize: 9, fill: 'var(--text-2)' },
                          }}
                        />
                        <YAxis
                          domain={[0, 100]}
                          tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                          tickFormatter={(v: number) => `${v}%`}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--hairline-strong)',
                            color: 'var(--text)',
                            fontSize: 11,
                          }}
                          formatter={(val: number, name: string) => [
                            `${val.toFixed(1)}%`,
                            name === 'profitSharePct' ? 'Cumulative Profit Share' : 'Equal Line',
                          ]}
                          labelFormatter={(v) => `Bottom ${String(v)}% of winners`}
                        />
                        <Line
                          type="linear"
                          dataKey="equalityPct"
                          stroke="var(--text-3)"
                          strokeDasharray="4 3"
                          strokeWidth={1}
                          dot={false}
                          isAnimationActive={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="profitSharePct"
                          stroke={SERIES_PALETTE.strategy}
                          strokeWidth={2}
                          dot={false}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
              }
            />

            {/* Drop-Best-k Numeric Table (Removed Trades column preserved for Evidence mode) */}
            <div className="overflow-x-auto border-t border-hairline pt-4">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">
                    <th className="py-2 pr-4 font-normal">Scenario</th>
                    <th className="py-2 pr-4 text-right font-normal">Remaining Trades</th>
                    <th className="py-2 pr-4 text-right font-normal">
                      Net Profit &amp; Loss (USD) <GlossaryTerm termKey="pnl" iconOnly />
                    </th>
                    <th className="py-2 pr-4 text-right font-normal">% of Total Profit</th>
                    <th className="py-2 pr-4 text-right font-normal">Average Trade %</th>
                    {isEvidence && <th className="py-2 pl-2 font-normal">Removed Trades</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {dropRows.map((row) => {
                    const scaledRowUsd = row.netPnlUsd * capitalScale;
                    const isScenarioRow = scenario.dropTop3 && row.k === 3;
                    return (
                      <tr
                        key={row.k}
                        className={isScenarioRow ? 'bg-bg-2/70' : undefined}
                      >
                        <td className="py-2.5 pr-4 font-medium text-text">
                          {row.k === 0 ? 'All trades (baseline)' : `Drop best ${row.k}`}
                          {isScenarioRow && (
                            <span className="ml-2 font-mono text-[10px] text-warn">
                              active scenario
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-text-2">
                          {row.remainingTrades}
                        </td>
                        <td
                          className={`py-2.5 pr-4 text-right font-mono tabular-nums font-medium ${
                            scaledRowUsd >= 0 ? 'text-mint' : 'text-alert'
                          }`}
                        >
                          {fmtUsd(scaledRowUsd, true)}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-text-2">
                          {row.pctOfTotalPnl != null ? `${row.pctOfTotalPnl.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-text-2">
                          {fmtPct(row.avgTradePct, 2)}
                        </td>
                        {isEvidence && (
                          <td className="py-2.5 pl-2 font-mono text-[11px] text-text-2">
                            {row.droppedTickersOrDates.length > 0
                              ? row.droppedTickersOrDates.join(' · ')
                              : '—'}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </EditorialExhibit>
        {navSlot('ch1_drop_best_k') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch1_drop_best_k')!.reading}
            crossReference={navSlot('ch1_drop_best_k')!.cross_reference}
            collateralLinks={navSlot('ch1_drop_best_k')!.collateralLinks}
          />
        )}
      </div>

      {/* Exhibit 7: 5-Rung Visual Deployment Ladder */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch1_deployment_ladder')?.setup ?? ''} />

        <EditorialExhibit
          id="er-exhibit-ch1_deployment_ladder"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>5-Rung Deployment Ladder</span>
              <GlossaryTerm termKey="promotion_gates" iconOnly />
            </span>
          }
          subtitle="Current governance posture across research, discovery backtest, paper shadow, canary, and full live capital."
        >
          <ol className="grid grid-cols-1 sm:grid-cols-5 gap-px bg-hairline border-y border-hairline">
            {deploymentRungs.map((rung) => {
              const topRule =
                rung.tone === 'good'
                  ? 'border-t-2 border-t-mint'
                  : rung.tone === 'warn'
                    ? 'border-t-2 border-t-warn'
                    : 'border-t-2 border-t-hairline-strong';
              return (
                <li
                  key={rung.step}
                  className={`bg-surface p-3.5 flex flex-col justify-between gap-2 ${topRule}`}
                >
                  <div className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 font-mono text-[10px] text-text-3">
                      <span>RUNG {rung.step}</span>
                      <StatusWord tone={rung.tone}>{rung.status}</StatusWord>
                    </div>
                    <div className="font-display text-lg leading-snug text-text">
                      {rung.name}
                    </div>
                  </div>
                  <div className="font-mono text-[10.5px] text-text-2 leading-snug">
                    {rung.note}
                  </div>
                </li>
              );
            })}
          </ol>
        </EditorialExhibit>
        {navSlot('ch1_deployment_ladder') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch1_deployment_ladder')!.reading}
            crossReference={navSlot('ch1_deployment_ladder')!.cross_reference}
            collateralLinks={navSlot('ch1_deployment_ladder')!.collateralLinks}
          />
        )}
      </div>

      {/* Chapter 1 Synthesis */}
      <ChapterSynthesisCard
        synthesis={narrative.chapter_synthesis}
        nextBridge={narrative.next_chapter_bridge}
        nextChapterId={narrative.next_chapter_id}
      />

      <EditorialHoverTooltip tooltip={kpiTip.tooltip} />

      <Stage2TwoLayerLensExhibit bundle={bundle} />

      {/* Layer 3: Technical Appendix Drawer (authoritative 19-row governance table + definitions) */}
      <AppendixDrawer
        title="Technical Appendix · Full Governance Audit & Statistical Definitions"
        summary="Authoritative 10-check discovery evidence ledger, 9 promotion gates, and DSR/MinTRL formula notes"
        countLabel={`${evPassedCount}/${evidenceChecks.length} evidence · ${promoEvalCount}/${promotionGates.length} promo`}
        evidenceMode={isEvidence}
      >
        <div className="space-y-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-hairline">
            <h4 className="font-display text-xl font-normal text-text">
              {V8_RELABELS.gatesSeparation}
            </h4>
            <LensLink
              lensId="ch1.gates"
              label="AMBER · T2"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-10">
            {/* 10 Statistical Evidence Checks */}
            <div className="xl:col-span-6 space-y-2">
              <div className="flex items-baseline justify-between gap-3 pb-2 border-b border-hairline-strong">
                <h5 className="font-mono text-[11px] uppercase tracking-[0.06em] text-text">
                  10 Statistical Evidence Checks
                </h5>
                <span className="font-mono text-[11px] text-text-2">Discovery</span>
              </div>
              <GateListTable rows={evidenceChecks} showDetail={isEvidence} />
            </div>

            {/* 9 Paper-to-Live Promotion Gates */}
            <div className="xl:col-span-6 space-y-2">
              <div className="flex items-baseline justify-between gap-3 pb-2 border-b border-hairline-strong">
                <h5 className="font-mono text-[11px] uppercase tracking-[0.06em] text-text">
                  9 Paper-to-Live Promotion Gates
                </h5>
                <StatusWord tone="warn">{V8_RELABELS.pendingLeg2}</StatusWord>
              </div>
              <GateListTable rows={promotionGates} showDetail={isEvidence} />
            </div>
          </div>

          {/* Exact statistical definitions & v9 formula disclosures */}
          <div className="border-t border-hairline pt-4 space-y-2">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
              Exact Statistical Definitions (v9 / Bailey &amp; López de Prado 2014)
            </div>
            <EditorialNote label="DSR & MinTRL:">
              Deflated Sharpe Ratio evaluates{' '}
              <span className="font-mono text-text">
                Φ((Sharpe − E[max Sharpe₀(N)]) / SE(Sharpe))
              </span>{' '}
              where the null extreme-value benchmark scales with cumulative search trials{' '}
              <span className="font-mono text-text">N={anchorTrials}</span>. Minimum Track Record
              Length estimates the daily observations required for 95% confidence that true Sharpe
              exceeds zero given non-normality factor{' '}
              <span className="font-mono text-text">
                V={dsrCurve ? dsrCurve.impliedV.toFixed(3) : '—'}
              </span>
              .
            </EditorialNote>
            <EditorialNote label="Single authoritative table:">
              Chapter 8 summarizes final sign-off readiness and peer comparison without duplicating
              the full 19-row governance audit above.
            </EditorialNote>
          </div>
        </div>
      </AppendixDrawer>
    </div>
  );
}

function KpiCell({
  label,
  termKey,
  value,
  sub,
  tone = 'neutral',
  tipPayload,
  onShowTip,
  onMoveTip,
  onHideTip,
}: {
  label: string;
  termKey?: string;
  value: string;
  sub: string;
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
  tipPayload?: FloatingTooltipContent;
  onShowTip?: (e: React.MouseEvent, payload: FloatingTooltipContent) => void;
  onMoveTip?: (e: React.MouseEvent) => void;
  onHideTip?: () => void;
}) {
  const valColor =
    tone === 'good'
      ? 'text-mint'
      : tone === 'warn'
        ? 'text-warn'
        : tone === 'bad'
          ? 'text-alert'
          : 'text-text';

  return (
    <div
      className="bg-surface p-3.5 space-y-1 min-w-0 hover:bg-bg-2/50 transition-colors"
      onMouseEnter={tipPayload && onShowTip ? (e) => onShowTip(e, tipPayload) : undefined}
      onMouseMove={tipPayload && onMoveTip ? (e) => onMoveTip(e) : undefined}
      onMouseLeave={tipPayload && onHideTip ? () => onHideTip() : undefined}
    >
      <div className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
        <span className="truncate">{label}</span>
        {termKey && <GlossaryTerm termKey={termKey} iconOnly liveValue={value} />}
      </div>
      <div className={`font-mono text-lg font-medium tabular-nums leading-tight ${valColor}`}>
        {value}
      </div>
      <div className="font-mono text-[10.5px] text-text-2 truncate tabular-nums">{sub}</div>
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
