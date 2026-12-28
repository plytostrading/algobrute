'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  ComposedChart,
  Area,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { PortfolioPassportV2Exhibit } from '@/components/equity-report/Stage2LensAndPortfolioPanel';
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
} from '@/components/equity-report/EditorialPrimitives';
import { Surface3DCanvas } from '@/components/equity-report/charts/Surface3DCanvas';
import {
  buildDsrCurve,
  closedTradesByExit,
  computeBootstrapDistributions,
  computeFullRiskScorecard,
  computeInPeriodMcSamplePaths,
  computeMeanCurveMaxDdPct,
  computeNormalQQ,
  computePerRegimePathWinRates,
  computeReturnHistogramAndKde,
  computeSequentialWindowOos,
  computeTailRibbon,
  dailyReturns,
  diagnoseGrid,
  formatGuardedWfoRatio,
  histogram,
  isMcNullEvaluated,
  isValidWfoRatio,
  normalizeWalkForwardOpt,
  REGIME_PALETTE,
  resolveBundlePbo,
  resolveParameterDrift,
  SERIES_PALETTE,
  sharpeStandardError,
  type BootstrapDistributionsResult,
  type BootstrapHistogramBin,
  type DatedValue,
  type InPeriodMcSamplePathsResult,
  type NormalQQResult,
  type PerRegimePathWinRatesResult,
  type RegimeId,
  type SequentialWindowOosResult,
  type WalkForwardWindowMode,
} from '@/lib/equityReportAnalytics';
import {
  fmtNum,
  fmtPct,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import type {
  EquityReportBundle,
  NullBenchmarkSnapshot,
  ReportViewMode,
  SensitivityGridData,
  StressBranchesSnapshot,
  WalkForwardOptSnapshot,
} from '@/types/equityReport';

interface Chapter4ProofProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
}

type GridMetricKey = 'sharpe' | 'total_return' | 'max_drawdown';
type CpcvViewMode = 'hist' | 'sequence' | 'table';
type CpcvFanMode = 'splits' | 'stitched';
type PortraitMode = 'kde' | 'split';
type QQSource = 'daily' | 'trade';

const DSR_MILESTONES = [1, 2, 3, 5, 10, 20, 37, 50, 100];

function interpKde(kde: readonly { x: number; y: number }[], x: number): number | null {
  if (kde.length === 0) return null;
  if (x <= kde[0].x) return kde[0].y;
  const last = kde[kde.length - 1];
  if (x >= last.x) return last.y;
  for (let i = 1; i < kde.length; i++) {
    if (kde[i].x >= x) {
      const a = kde[i - 1];
      const b = kde[i];
      const span = b.x - a.x;
      if (span <= 1e-12) return a.y;
      const t = (x - a.x) / span;
      return a.y * (1 - t) + b.y * t;
    }
  }
  return last.y;
}

function normalPdf(x: number, mean: number, std: number): number {
  if (!Number.isFinite(std) || std <= 0) return 0;
  const z = (x - mean) / std;
  return (1 / (std * Math.sqrt(2 * Math.PI))) * Math.exp(-0.5 * z * z);
}

function formatAxisTick(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 100) return v.toFixed(0);
  if (Math.abs(v) >= 10) return Number(v.toFixed(2)).toString();
  return Number(v.toFixed(3)).toString();
}

export function Chapter4Proof({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
}: Chapter4ProofProps) {
  const { scenario, defaultTrialsN } = useEquityReportScenario();
  const narrative = useChapterNarrative(4, bundle);
  const {
    tooltip: rugTooltip,
    showTooltip: showRugTooltip,
    moveTooltip: moveRugTooltip,
    hideTooltip: hideRugTooltip,
  } = useFloatingTooltip();
  const [hoveredSplitIdx, setHoveredSplitIdx] = useState<number | null>(null);
  const isEvidence = viewMode === 'evidence';

  const [dsrTable, setDsrTable] = useState(false);
  const [fanTable, setFanTable] = useState(false);
  const [cpcvMode, setCpcvMode] = useState<CpcvViewMode>('hist');
  const [cpcvFanMode, setCpcvFanMode] = useState<CpcvFanMode>('splits');
  const [portraitMode, setPortraitMode] = useState<PortraitMode>('kde');
  const [qqSource, setQqSource] = useState<QQSource>('daily');
  const [gridMetric, setGridMetric] = useState<GridMetricKey>('sharpe');

  const p = bundle.passport;
  const grid = bundle.sensitivityGrid;

  const anchorTrials =
    bundle.receiptStrategy?.dsr_trials ?? bundle.holdoutStatus?.cumulative_trials ?? null;
  const scenarioTrials = scenario.trialsN ?? anchorTrials ?? defaultTrialsN;
  const maxTrials = Math.max(100, anchorTrials ?? 100, scenarioTrials);

  const hasTotalRetMatrix = Boolean(
    grid?.total_return_matrix && grid.total_return_matrix.length > 0,
  );
  const hasMaxDdMatrix = Boolean(
    grid?.max_drawdown_matrix && grid.max_drawdown_matrix.length > 0,
  );
  const activeGridMetric: GridMetricKey =
    gridMetric === 'total_return' && hasTotalRetMatrix
      ? 'total_return'
      : gridMetric === 'max_drawdown' && hasMaxDdMatrix
        ? 'max_drawdown'
        : 'sharpe';

  const displayGrid = useMemo<SensitivityGridData | null>(() => {
    if (!grid) return null;
    if (activeGridMetric === 'total_return' && grid.total_return_matrix) {
      return { ...grid, sharpe_matrix: grid.total_return_matrix };
    }
    if (activeGridMetric === 'max_drawdown' && grid.max_drawdown_matrix) {
      return { ...grid, sharpe_matrix: grid.max_drawdown_matrix };
    }
    return grid;
  }, [grid, activeGridMetric]);

  const baseGridDiag = useMemo(() => (grid ? diagnoseGrid(grid) : null), [grid]);
  const displayGridDiag = useMemo(
    () => (displayGrid ? diagnoseGrid(displayGrid) : null),
    [displayGrid],
  );

  const dsrCurve = useMemo(
    () => (p ? buildDsrCurve(p, anchorTrials, maxTrials) : null),
    [p, anchorTrials, maxTrials],
  );

  const scenarioDsr = useMemo(() => {
    if (!p) return null;
    if (!dsrCurve || scenarioTrials === dsrCurve.anchorN) return p.dsr;
    const found = dsrCurve.points.find((pt) => pt.n === scenarioTrials);
    return found ? found.dsr : p.dsr;
  }, [p, dsrCurve, scenarioTrials]);

  const seBracket = useMemo(
    () =>
      p
        ? sharpeStandardError(p.actual_trl_observations, dsrCurve?.impliedV ?? 1)
        : null,
    [p, dsrCurve?.impliedV],
  );

  const holdoutSe = useMemo(() => {
    const sessions =
      bundle.holdoutReplay?.sessions ??
      bundle.holdoutSummary?.replay_summary?.sessions ??
      bundle.holdoutReplay?.summary?.sessions ??
      bundle.holdoutSummary?.sessions;
    if (sessions == null || sessions <= 1) return null;
    return sharpeStandardError(sessions, 1);
  }, [
    bundle.holdoutReplay?.sessions,
    bundle.holdoutReplay?.summary?.sessions,
    bundle.holdoutSummary?.replay_summary?.sessions,
    bundle.holdoutSummary?.sessions,
  ]);

  const mcEvaluated = p ? isMcNullEvaluated(p) : false;

  // Daily returns (Tier 1 dailyReturns preferred, fallback to chartData) & trade returns
  const dailySeries = useMemo<DatedValue[]>(() => {
    if (bundle.dailyReturns && bundle.dailyReturns.length >= 2) {
      return bundle.dailyReturns
        .filter((d) => Number.isFinite(d.daily_return))
        .map((d) => ({ date: d.date, value: d.daily_return }));
    }
    return dailyReturns(bundle.chartData);
  }, [bundle.dailyReturns, bundle.chartData]);

  const closedTrades = useMemo(() => closedTradesByExit(bundle.trades), [bundle.trades]);
  const scorecard = useMemo(
    () =>
      computeFullRiskScorecard(
        dailySeries,
        bundle.chartData?.market_price_curve,
        closedTrades,
      ),
    [dailySeries, bundle.chartData?.market_price_curve, closedTrades],
  );
  const discoveryMaxDdPct = useMemo(
    () => computeMeanCurveMaxDdPct(bundle.chartData) ?? scorecard.maxDdPct,
    [bundle.chartData, scorecard.maxDdPct],
  );

  const tailRibbon = useMemo(
    () => computeTailRibbon(dailySeries, closedTrades),
    [dailySeries, closedTrades],
  );

  const tradePctReturns = useMemo(
    () =>
      closedTrades
        .map((t) => t.realized_pnl_pct)
        .filter((v): v is number => v != null && Number.isFinite(v)),
    [closedTrades],
  );

  const dailyPctReturns = useMemo(
    () => dailySeries.map((d) => d.value * 100),
    [dailySeries],
  );

  const tradeHistKde = useMemo(
    () => computeReturnHistogramAndKde(tradePctReturns, { kdePoints: 64, minBins: 8, maxBins: 24 }),
    [tradePctReturns],
  );

  const dailyHistKde = useMemo(
    () => computeReturnHistogramAndKde(dailyPctReturns, { kdePoints: 64, minBins: 10, maxBins: 26 }),
    [dailyPctReturns],
  );

  const tradePortraitData = useMemo(() => {
    return tradeHistKde.bins.map((b) => ({
      mid: Number(b.mid.toFixed(2)),
      label: `${b.mid >= 0 ? '+' : ''}${b.mid.toFixed(1)}%`,
      density: Number(b.density.toFixed(4)),
      kde: interpKde(tradeHistKde.kde, b.mid),
      winCount: b.winCount,
      lossCount: b.lossCount,
      count: b.count,
      isPos: b.mid >= 0,
    }));
  }, [tradeHistKde]);

  const dailyTailChartData = useMemo(() => {
    const mean = dailyHistKde.mean ?? 0;
    const std = dailyHistKde.std ?? 0;
    const var95 = tailRibbon.var95Pct;
    return dailyHistKde.bins.map((b) => ({
      mid: Number(b.mid.toFixed(2)),
      label: `${b.mid >= 0 ? '+' : ''}${b.mid.toFixed(2)}%`,
      density: Number(b.density.toFixed(4)),
      bell: Number(normalPdf(b.mid, mean, std).toFixed(4)),
      isLeftTail: var95 != null && b.x1 <= var95 + 1e-9,
      count: b.count,
    }));
  }, [dailyHistKde, tailRibbon.var95Pct]);

  const qqDaily = useMemo(() => computeNormalQQ(dailyPctReturns), [dailyPctReturns]);
  const qqTrade = useMemo(() => computeNormalQQ(tradePctReturns), [tradePctReturns]);
  const activeQQ = qqSource === 'daily' ? qqDaily : qqTrade;

  // v10.4 Additive Legacy Validation Analytics (all discovery-only; Wave 2 auto-hydrates)
  const inPeriodMc = useMemo(
    () => computeInPeriodMcSamplePaths(bundle.mcFan, dailySeries),
    [bundle.mcFan, dailySeries],
  );

  const bootstrapDist = useMemo(
    () =>
      computeBootstrapDistributions(
        dailySeries,
        p,
        bundle.exportValidation?.bootstrap ?? null,
      ),
    [dailySeries, p, bundle.exportValidation?.bootstrap],
  );

  const seqWindowOos = useMemo(
    () =>
      computeSequentialWindowOos({
        chartData: bundle.chartData,
        dailyReturns: bundle.dailyReturns,
        trades: closedTrades,
        holdoutReplay: bundle.holdoutReplay,
        holdoutSummary: bundle.holdoutSummary,
        nWindows: p?.cpcv_n_splits && p.cpcv_n_splits >= 4 ? p.cpcv_n_splits : 6,
      }),
    [
      bundle.chartData,
      bundle.dailyReturns,
      closedTrades,
      bundle.holdoutReplay,
      bundle.holdoutSummary,
      p?.cpcv_n_splits,
    ],
  );

  const perRegimeWinRates = useMemo(
    () =>
      computePerRegimePathWinRates({
        trades: closedTrades,
        chartData: bundle.chartData,
        exportValidation: bundle.exportValidation,
      }),
    [closedTrades, bundle.chartData, bundle.exportValidation],
  );

  // Paired Discovery -> Holdout 6-metric comparison (graceful when holdoutReplay is absent)
  const holdoutMetrics = useMemo(() => {
    const replay = bundle.holdoutReplay ?? null;
    const summary = bundle.holdoutSummary ?? null;
    const rs = summary?.replay_summary ?? replay?.summary ?? null;
    const hasSummaryOnly = replay == null && rs == null && summary != null;
    const missingText = hasSummaryOnly ? 'Holdout summary only' : 'Not evaluated';

    const holdoutSharpe =
      replay?.mean_sharpe ??
      summary?.mean_sharpe ??
      rs?.sharpe ??
      bundle.receiptStrategy?.holdout_sharpe ??
      null;
    const holdoutTrades = Array.isArray(replay?.trades)
      ? replay.trades.length
      : typeof replay?.trades === 'number'
        ? replay.trades
        : (rs?.trades ?? summary?.trades ?? null);
    const holdoutSessions =
      replay?.sessions ??
      rs?.sessions ??
      summary?.sessions ??
      (replay?.bars && replay.bars.length > 0 ? replay.bars.length : null);

    let holdoutCagrPct: number | null =
      rs?.cagr_pct != null && Number.isFinite(rs.cagr_pct) ? rs.cagr_pct : null;
    if (
      holdoutCagrPct == null &&
      replay?.total_return_pct != null &&
      Number.isFinite(replay.total_return_pct) &&
      holdoutSessions != null &&
      holdoutSessions > 0
    ) {
      const mult = 1 + replay.total_return_pct / 100;
      if (mult > 0) {
        holdoutCagrPct = (Math.pow(mult, 252 / holdoutSessions) - 1) * 100;
      }
    } else if (holdoutCagrPct == null && replay?.bars && replay.bars.length >= 2) {
      const first = replay.bars[0].equity;
      const last = replay.bars[replay.bars.length - 1].equity;
      if (first > 0 && last > 0) {
        holdoutCagrPct = (Math.pow(last / first, 252 / (replay.bars.length - 1)) - 1) * 100;
      }
    }

    let holdoutMaxDdPct: number | null =
      rs?.max_dd_pct != null && Number.isFinite(rs.max_dd_pct)
        ? Math.abs(rs.max_dd_pct)
        : replay?.max_drawdown_pct != null && Number.isFinite(replay.max_drawdown_pct)
          ? Math.abs(replay.max_drawdown_pct)
          : null;
    if (holdoutMaxDdPct == null && replay?.bars && replay.bars.length >= 2) {
      let peak = replay.bars[0].equity;
      let maxDd = 0;
      for (const bar of replay.bars) {
        if (bar.equity > peak) peak = bar.equity;
        else if (peak > 0) maxDd = Math.max(maxDd, ((peak - bar.equity) / peak) * 100);
      }
      holdoutMaxDdPct = maxDd;
    }

    const discWinRatePct =
      p?.backtest_win_rate != null
        ? p.backtest_win_rate * 100
        : scorecard.winRate != null
          ? scorecard.winRate * 100
          : null;
    const holdoutWinRatePct =
      rs?.win_rate != null && Number.isFinite(rs.win_rate) ? rs.win_rate * 100 : null;

    const discExpectancyPct = p?.backtest_avg_return ?? scorecard.expectancyPct ?? null;
    const holdoutExpectancyPct =
      rs?.expectancy_pct != null && Number.isFinite(rs.expectancy_pct)
        ? rs.expectancy_pct
        : null;

    return {
      start: replay?.holdout_start ?? rs?.start_date ?? summary?.holdout_start ?? null,
      end: replay?.holdout_end ?? rs?.end_date ?? summary?.holdout_end ?? null,
      sessions: holdoutSessions,
      rows: [
        {
          metric: 'Sharpe',
          discovery: fmtNum(p?.sharpe_mean ?? scorecard.sharpe, 3),
          holdout: holdoutSharpe != null ? fmtNum(holdoutSharpe, 3) : missingText,
          delta:
            holdoutSharpe != null && p?.sharpe_mean != null
              ? `${holdoutSharpe - p.sharpe_mean >= 0 ? '+' : ''}${(holdoutSharpe - p.sharpe_mean).toFixed(3)}`
              : '—',
          populated: holdoutSharpe != null,
        },
        {
          metric: 'CAGR',
          discovery: fmtPct(scorecard.cagrPct, 2),
          holdout: holdoutCagrPct != null ? fmtPct(holdoutCagrPct, 2) : missingText,
          delta:
            holdoutCagrPct != null && scorecard.cagrPct != null
              ? fmtPct(holdoutCagrPct - scorecard.cagrPct, 2)
              : '—',
          populated: holdoutCagrPct != null,
        },
        {
          metric: 'Win Rate',
          discovery: discWinRatePct != null ? fmtPct(discWinRatePct, 1, false) : '—',
          holdout:
            holdoutWinRatePct != null ? fmtPct(holdoutWinRatePct, 1, false) : missingText,
          delta:
            holdoutWinRatePct != null && discWinRatePct != null
              ? `${holdoutWinRatePct - discWinRatePct >= 0 ? '+' : ''}${(holdoutWinRatePct - discWinRatePct).toFixed(1)} percentage points`
              : '—',
          populated: holdoutWinRatePct != null,
        },
        {
          metric: 'Max DD',
          discovery: discoveryMaxDdPct != null ? `-${discoveryMaxDdPct.toFixed(2)}%` : '—',
          holdout: holdoutMaxDdPct != null ? `-${holdoutMaxDdPct.toFixed(2)}%` : missingText,
          delta:
            holdoutMaxDdPct != null && discoveryMaxDdPct != null
              ? `${(holdoutMaxDdPct - discoveryMaxDdPct) >= 0 ? '+' : ''}${(holdoutMaxDdPct - discoveryMaxDdPct).toFixed(2)} percentage points`
              : '—',
          populated: holdoutMaxDdPct != null,
        },
        {
          metric: 'Expectancy',
          discovery: fmtPct(discExpectancyPct, 2),
          holdout:
            holdoutExpectancyPct != null ? fmtPct(holdoutExpectancyPct, 2) : missingText,
          delta:
            holdoutExpectancyPct != null && discExpectancyPct != null
              ? `${holdoutExpectancyPct - discExpectancyPct >= 0 ? '+' : ''}${(holdoutExpectancyPct - discExpectancyPct).toFixed(2)} percentage points`
              : '—',
          populated: holdoutExpectancyPct != null,
        },
        {
          metric: 'Trades',
          discovery: String(p?.n_trades_total ?? closedTrades.length),
          holdout: holdoutTrades != null ? String(holdoutTrades) : missingText,
          delta:
            holdoutTrades != null && holdoutSessions != null && holdoutSessions > 0
              ? `${((holdoutTrades / holdoutSessions) * 252).toFixed(1)}/yr`
              : '—',
          populated: holdoutTrades != null,
        },
      ],
    };
  }, [
    bundle.holdoutReplay,
    bundle.holdoutSummary,
    bundle.receiptStrategy,
    p,
    scorecard,
    discoveryMaxDdPct,
    closedTrades.length,
  ]);

  // Center trades vs passport headline comparison
  const centerTrades = useMemo(() => {
    if (!grid) return null;
    const ny = grid.trade_count_matrix.length;
    const nx = ny > 0 ? grid.trade_count_matrix[0].length : 0;
    const val = grid.trade_count_matrix[Math.floor(ny / 2)]?.[Math.floor(nx / 2)];
    return val != null && Number.isFinite(val) ? val : null;
  }, [grid]);

  const centerDiffersFromHeadline =
    baseGridDiag?.center != null &&
    p != null &&
    Math.abs(baseGridDiag.center - p.sharpe_mean) > 1e-3;

  // Inert parameter override check
  const inertRobustAnalysis = useMemo(() => {
    if (!p || !baseGridDiag || baseGridDiag.inertParams.length === 0) return null;
    const inertSet = new Set(baseGridDiag.inertParams);
    const flaggedRobust = p.robust_parameters.filter((param) => inertSet.has(param));
    const scoreEntries = Object.entries(p.sensitivity_scores);
    const activeScores = scoreEntries
      .filter(([param]) => !inertSet.has(param))
      .map(([, score]) => 1 - score);
    const adjustedRobustness =
      activeScores.length > 0
        ? activeScores.reduce((acc, v) => acc + v, 0) / activeScores.length
        : null;
    return {
      flaggedRobust,
      adjustedRobustness,
      reportedRobustness: p.sensitivity_overall_robustness,
    };
  }, [p, baseGridDiag]);

  // Prepared fan chart data (ranged areas [p5, p95] and [p25, p75])
  const fanChartData = useMemo(() => {
    return bundle.mcFan.map((pt) => ({
      bar: pt.trade_idx,
      band90: [pt.p5, pt.p95] as [number, number],
      band50: [pt.p25, pt.p75] as [number, number],
      p5: pt.p5,
      p25: pt.p25,
      p50: pt.p50,
      p75: pt.p75,
      p95: pt.p95,
      observed: pt.observed,
    }));
  }, [bundle.mcFan]);

  const fanDomain = useMemo<[number, number]>(() => {
    if (fanChartData.length === 0) return [0.98, 1.02];
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (const pt of fanChartData) {
      lo = Math.min(lo, pt.p5, pt.observed);
      hi = Math.max(hi, pt.p95, pt.observed);
    }
    const pad = Math.max(0.002, (hi - lo) * 0.08);
    return [Number((lo - pad).toFixed(4)), Number((hi + pad).toFixed(4))];
  }, [fanChartData]);

  const fanMaxBar = useMemo(() => {
    if (fanChartData.length === 0) return 1;
    const lastBar = fanChartData[fanChartData.length - 1].bar;
    return Math.max(1, Number.isFinite(lastBar) ? lastBar : fanChartData.length - 1);
  }, [fanChartData]);

  const fanTableRows = useMemo(() => {
    if (fanChartData.length === 0) return [];
    const lastIdx = fanChartData.length - 1;
    const step = Math.max(1, Math.round(fanChartData.length / 12));
    return fanChartData.filter((_, i) => i === 0 || i % step === 0 || i === lastIdx);
  }, [fanChartData]);

  const fanXTicks = useMemo(() => {
    const step = fanMaxBar >= 600 ? 150 : fanMaxBar >= 300 ? 100 : 50;
    const ticks: number[] = [];
    for (let x = 0; x < fanMaxBar; x += step) ticks.push(x);
    if (ticks[ticks.length - 1] !== fanMaxBar) ticks.push(fanMaxBar);
    return ticks;
  }, [fanMaxBar]);

  // Nullable-safe PBO resolution (never fabricate 0% or NaN when pbo_probability is null)
  const resolvedPbo = useMemo<number | null>(() => resolveBundlePbo(bundle), [bundle]);

  // CPCV Split Sharpe Histogram + Chronological sequence
  const cpcvSplits = useMemo(() => p?.sharpe_distribution ?? [], [p]);
  const cpcvBins = useMemo(() => {
    const raw = histogram(cpcvSplits, 0.25);
    return raw.map((b) => ({
      ...b,
      label: `[${b.x0.toFixed(2)}, ${b.x1.toFixed(2)})`,
      isNonNegative: b.x0 >= 0,
    }));
  }, [cpcvSplits]);

  const cpcvSequenceData = useMemo(
    () =>
      cpcvSplits.map((sr, i) => ({
        split: `S${i}`,
        idx: i,
        sharpe: Number(sr.toFixed(3)),
        trades: p?.n_trades_per_cpcv_path?.[i] ?? null,
      })),
    [cpcvSplits, p?.n_trades_per_cpcv_path],
  );

  const rugBounds = useMemo(() => {
    if (cpcvBins.length === 0) return { min: -0.5, max: 1.0 };
    return {
      min: cpcvBins[0].x0,
      max: cpcvBins[cpcvBins.length - 1].x1,
    };
  }, [cpcvBins]);

  // DSR table milestone subset
  const dsrMilestones = useMemo(() => {
    if (!dsrCurve) return [];
    const wanted = new Set(DSR_MILESTONES);
    wanted.add(dsrCurve.anchorN);
    wanted.add(scenarioTrials);
    if (dsrCurve.firstNBelowHalf != null) wanted.add(dsrCurve.firstNBelowHalf);
    return dsrCurve.points.filter((pt) => wanted.has(pt.n));
  }, [dsrCurve, scenarioTrials]);

  const headline = useMemo(() => {
    if (!p) {
      return 'No strategy passport is attached to evaluate statistical skill.';
    }
    const activeD = scenarioDsr ?? p.dsr;
    if (activeD < 0.5) {
      return `After ${scenarioTrials} cumulative trials, Deflated Sharpe falls to ${activeD.toFixed(3)} — skill is not established.`;
    }
    return `Deflated Sharpe holds at ${activeD.toFixed(3)} across ${scenarioTrials} trials.`;
  }, [scenarioTrials, scenarioDsr, p]);

  const fullCpcvPaths =
    p && p.cpcv_n_splits > 0
      ? Math.round((p.cpcv_n_paths * p.cpcv_k_groups) / p.cpcv_n_splits)
      : 5;

  return (
    <div className="space-y-10" data-testid="chapter-4-proof">
      {/* Chapter 4 Masthead — Alder Badger */}
      <ChapterMasthead
        chapterId={4}
        eyebrow="Chapter 04 · The Proof — Is the edge real or lucky?"
        meta={
          p ? (
            <span className="tabular-nums">
              PSR {p.psr.toFixed(3)} · DSR {(scenarioDsr ?? p.dsr).toFixed(3)} (N={scenarioTrials})
            </span>
          ) : undefined
        }
        headline={headline}
        evidenceMode={isEvidence}
        evidenceStrip={
          isEvidence && p ? (
            <>
              <span>sharpe_mean={p.sharpe_mean.toFixed(4)}</span>
              <span>sharpe_std={p.sharpe_std.toFixed(4)}</span>
              {dsrCurve && (
                <>
                  <span>implied_V={dsrCurve.impliedV.toFixed(4)}</span>
                  <span>kappa={dsrCurve.kappa.toFixed(4)}</span>
                  <span>min_trl_repro={dsrCurve.minTrl}</span>
                </>
              )}
              <span>se_discovery={seBracket != null ? seBracket.toFixed(3) : '—'}</span>
            </>
          ) : undefined
        }
      >
        {p ? (
          <>
            <p>
              Anyone can stumble onto a flattering backtest by testing enough parameter tweaks. On
              a single-trial basis,{' '}
              <GlossaryTerm termKey="psr" label="PSR" liveValue={p.psr.toFixed(3)} /> reads{' '}
              <LiveNum>{p.psr.toFixed(3)}</LiveNum>; once we penalize for{' '}
              <LiveNum flashKey={scenarioTrials}>{scenarioTrials}</LiveNum> cumulative trials,{' '}
              <GlossaryTerm
                termKey="dsr"
                label="DSR"
                liveValue={(scenarioDsr ?? p.dsr).toFixed(3)}
              />{' '}
              compresses to{' '}
              <LiveNum
                flashKey={`${scenarioTrials}-${(scenarioDsr ?? p.dsr).toFixed(4)}`}
                tone={(scenarioDsr ?? p.dsr) >= 0.5 ? 'good' : 'bad'}
              >
                {(scenarioDsr ?? p.dsr).toFixed(3)}
              </LiveNum>{' '}
              (minimum hurdle 0.50). To clear{' '}
              <GlossaryTerm
                termKey="min_trl"
                label="MinTRL"
                liveValue={`${p.actual_trl_observations.toLocaleString()} / ${p.min_trl_observations.toLocaleString()} bars`}
              />{' '}
              at 95% confidence would require{' '}
              <LiveNum>{p.min_trl_observations.toLocaleString()}</LiveNum> trading days versus{' '}
              <LiveNum>{p.actual_trl_observations.toLocaleString()}</LiveNum> observed.
            </p>
            <p>
              Independent stress checks reinforce that caution. The stationary{' '}
              <GlossaryTerm
                termKey="bootstrap_ci"
                label="95% Bootstrap Sharpe CI"
                liveValue={`[${p.bootstrap_sharpe_ci_lower.toFixed(2)}, ${p.bootstrap_sharpe_ci_upper.toFixed(2)}]`}
              />{' '}
              spans{' '}
              <LiveNum tone={p.bootstrap_sharpe_ci_lower > 0 ? 'good' : 'bad'}>
                [{p.bootstrap_sharpe_ci_lower.toFixed(2)}, {p.bootstrap_sharpe_ci_upper.toFixed(2)}]
              </LiveNum>{' '}
              while{' '}
              <GlossaryTerm
                termKey="pbo"
                label="PBO"
                liveValue={
                  resolvedPbo != null
                    ? `${(resolvedPbo * 100).toFixed(0)}%`
                    : 'Insufficient paired folds'
                }
              />{' '}
              sits at{' '}
              <LiveNum>
                {resolvedPbo != null ? `${(resolvedPbo * 100).toFixed(0)}%` : '—'}
              </LiveNum>{' '}
              across{' '}
              <LiveNum>{p.cpcv_n_paths}</LiveNum>{' '}
              <GlossaryTerm termKey="cpcv" label="CPCV" /> splits. On the reserved holdout window,
              mean Sharpe printed{' '}
              <LiveNum>{fmtNum(bundle.holdoutSummary?.mean_sharpe, 2)}</LiveNum>, and worst-5%
              daily{' '}
              <GlossaryTerm
                termKey="var_cvar"
                label="VaR / CVaR"
                liveValue={
                  tailRibbon.var95Pct != null && tailRibbon.cvar95Pct != null
                    ? `${tailRibbon.var95Pct.toFixed(2)}% / ${tailRibbon.cvar95Pct.toFixed(2)}%`
                    : '—'
                }
              />{' '}
              sits at <LiveNum>{fmtPct(tailRibbon.var95Pct, 2)}</LiveNum> /{' '}
              <LiveNum>{fmtPct(tailRibbon.cvar95Pct, 2)}</LiveNum>.
            </p>
          </>
        ) : (
          <p>No strategy passport is attached to evaluate statistical skill or selection bias.</p>
        )}
      </ChapterMasthead>

      {/* Exhibit 1 & 2: Paired Discovery -> Holdout Comparison Strip + Visual Block-Bootstrap ScaleBar */}
      <EditorialAsymmetricSpread
        ratio="58/42"
        primary={
          <EditorialExhibit
            id="er-exhibit-ch4_discovery_holdout"
            title={
              <span className="inline-flex flex-wrap items-baseline gap-1.5">
                <span>Paired Discovery → Quarantined Holdout Comparison</span>
                <GlossaryTerm termKey="out_of_sample" iconOnly />
              </span>
            }
            subtitle={
              holdoutMetrics.start && holdoutMetrics.end
                ? `Isolated post-freeze single-pass causal replay (${holdoutMetrics.start} → ${holdoutMetrics.end}, ${holdoutMetrics.sessions ?? '—'} sessions — strictly excluded from Discovery CPCV, WFO, and Bootstrap).`
                : 'Isolated post-freeze single-pass causal holdout comparison strip.'
            }
            actions={
              <LensLink
                lensId="ch4.holdout"
                label="YELLOW · T1"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            }
            footnote={
              holdoutMetrics.sessions != null ? (
                <>
                  Annualized holdout Sharpe SE ≈{' '}
                  <span className="font-mono text-text tabular-nums">
                    {holdoutSe != null ? holdoutSe.toFixed(2) : '—'}
                  </span>{' '}
                  (√(252/{holdoutMetrics.sessions})), so the discovery-to-holdout gap sits inside
                  sampling noise. Selecting strategies on holdout consumes holdout pristineness.
                </>
              ) : undefined
            }
          >
            <div className="space-y-4">
              <ExhibitNarrativeSetup text={narrative.exhibits.ch4_discovery_holdout?.setup} />
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">
                      <th className="py-2 pr-3 font-normal">Metric</th>
                      <th className="py-2 px-3 text-right font-normal">Discovery</th>
                      <th className="py-2 px-3 text-right font-normal">Holdout</th>
                      <th className="py-2 pl-3 text-right font-normal">Delta / Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline font-mono text-[11px] tabular-nums">
                    {holdoutMetrics.rows.map((row) => (
                      <tr key={row.metric}>
                        <td className="py-2.5 pr-3 font-sans font-medium text-text">{row.metric}</td>
                        <td className="py-2.5 px-3 text-right text-text">{row.discovery}</td>
                        <td
                          className={`py-2.5 px-3 text-right ${
                            row.populated ? 'font-medium text-text' : 'text-text-3'
                          }`}
                        >
                          {row.holdout}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-text-2">{row.delta}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ExhibitNarrativeReading
                reading={narrative.exhibits.ch4_discovery_holdout?.reading}
                crossReference={narrative.exhibits.ch4_discovery_holdout?.cross_reference}
                collateralLinks={narrative.exhibits.ch4_discovery_holdout?.collateralLinks}
              />
            </div>
          </EditorialExhibit>
        }
        secondary={
          <EditorialExhibit
            id="er-exhibit-ch4_bootstrap_ci"
            title={
              <span className="inline-flex flex-wrap items-baseline gap-1.5">
                <span>Block-Bootstrap 95% Sharpe Confidence Interval</span>
                <GlossaryTerm termKey="bootstrap_ci" iconOnly />
              </span>
            }
            subtitle="Aligned daily return confidence interval anchored against zero — reported separately from Mean Combinatorial Purged Cross-Validation (CPCV) Sharpe."
          >
            <div className="space-y-4">
              <ExhibitNarrativeSetup text={narrative.exhibits.ch4_bootstrap_ci?.setup} />
              {p ? (
                <BootstrapScaleBar
                  observedSharpe={p.sharpe_mean}
                  ciLower={p.bootstrap_sharpe_ci_lower}
                  ciUpper={p.bootstrap_sharpe_ci_upper}
                />
              ) : (
                <p className="py-8 text-center text-xs text-text-2">
                  Bootstrap confidence interval unavailable.
                </p>
              )}
              <ExhibitNarrativeReading
                reading={narrative.exhibits.ch4_bootstrap_ci?.reading}
                crossReference={narrative.exhibits.ch4_bootstrap_ci?.cross_reference}
                collateralLinks={narrative.exhibits.ch4_bootstrap_ci?.collateralLinks}
              />
            </div>
          </EditorialExhibit>
        }
      />

      {/* Exhibit 2B (Additive v10.4): Block Bootstrap 8-Cell Summary Strip + Sharpe & Max-DD Histograms */}
      <div className="space-y-4">
        <EditorialExhibit
          id="er-exhibit-ch4_bootstrap_distributions"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Stationary Block Bootstrap Distributions — Sharpe Ratio &amp; In-Period Maximum Drawdown</span>
              <GlossaryTerm termKey="stationary_block_bootstrap" iconOnly />
            </span>
          }
          subtitle={`B = ${bootstrapDist.nReplicates.toLocaleString()} Politis–Romano replicates (optimal block length L = ${bootstrapDist.optimalBlockLength}) · Percentile One-Sided 95% Upper Bound (P5/P95 = central 90%) on PERCENT drawdown scale alongside the Sharpe CI ScaleBar above.`}
          footnote={bootstrapDist.methodNote ?? bootstrapDist.note}
        >
          <BootstrapDistributionsPanel dist={bootstrapDist} />
        </EditorialExhibit>
      </div>

      {/* Exhibit 3 & 4: Anchored DSR Decay Curve + Resampled Equity Fan (Exact mc_fan.json Horizon) */}
      <EditorialAsymmetricSpread
        ratio="42/58"
        primary={
          <EditorialExhibit
            id="er-exhibit-ch4_dsr_decay"
            title={
              <span className="inline-flex flex-wrap items-baseline gap-1.5">
                <span>Deflated Sharpe Ratio (DSR) decay across N = 1 to {maxTrials} search trials</span>
                <GlossaryTerm termKey="dsr" iconOnly />
              </span>
            }
            subtitle="Anchored analytical curve (Bailey & López de Prado 2014)."
            actions={
              <>
                <ToggleTextButton active={dsrTable} onClick={() => setDsrTable((v) => !v)}>
                  {dsrTable ? 'View as chart' : 'View as table'}
                </ToggleTextButton>
                <LensLink
                  lensId="ch4.dsr_curve"
                  label="YELLOW · T1"
                  lensOn={lensOn}
                  onInspect={onInspectLens}
                />
              </>
            }
            footnote={
              dsrCurve && p ? (
                <>
                  n = {p.actual_trl_observations.toLocaleString()} bars, anchor N₀ ={' '}
                  {dsrCurve.anchorN} trials (PSR {p.psr.toFixed(3)} at N=1 → DSR {p.dsr.toFixed(3)}{' '}
                  at N={dsrCurve.anchorN}; crosses 0.50 at N={dsrCurve.firstNBelowHalf ?? '—'}).
                  Active scenario N={scenarioTrials} yields DSR={' '}
                  {(scenarioDsr ?? p.dsr).toFixed(3)}. Exact derivation of V and κ lives in the
                  Technical Appendix below.
                </>
              ) : undefined
            }
          >
            <ExhibitNarrativeSetup text={narrative.exhibits.ch4_dsr_decay?.setup} />
            {!dsrCurve || !p ? (
              <p className="py-10 text-center text-xs text-text-2">
                Anchored DSR curve unavailable (requires positive Sharpe, valid PSR/DSR in (0,1),
                and N₀ ≥ 2 trials).
              </p>
            ) : dsrTable ? (
              <div className="overflow-x-auto border-y border-hairline">
                <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                  <thead className="border-b border-hairline-strong text-text-2">
                    <tr>
                      <th className="py-2 pr-3 text-left font-normal">Trials (N)</th>
                      <th className="py-2 px-3 text-right font-normal">DSR(N)</th>
                      <th className="py-2 pl-3 text-right font-normal">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {dsrMilestones.map((pt) => (
                      <tr key={pt.n}>
                        <td className="py-1.5 pr-3 text-text">{pt.n}</td>
                        <td
                          className={`py-1.5 px-3 text-right font-medium ${
                            pt.dsr >= 0.5 ? 'text-mint' : 'text-alert'
                          }`}
                        >
                          {pt.dsr.toFixed(4)}
                        </td>
                        <td className="py-1.5 pl-3 text-right text-text-2">
                          {pt.n === 1
                            ? 'PSR anchor'
                            : pt.n === scenarioTrials && scenarioTrials !== dsrCurve.anchorN
                              ? 'Scenario N'
                              : pt.n === dsrCurve.anchorN
                                ? 'Current passport N'
                                : pt.n === dsrCurve.firstNBelowHalf
                                  ? 'First N < 0.50'
                                  : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-[265px] w-full">
                <ResponsiveContainer width="100%" height={265}>
                  <LineChart
                    data={dsrCurve.points}
                    margin={{ top: 16, right: 20, left: 16, bottom: 28 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                    <XAxis
                      dataKey="n"
                      type="number"
                      domain={[1, maxTrials]}
                      ticks={[1, 10, 25, dsrCurve.anchorN, scenarioTrials, 50, 75, 100, maxTrials]
                        .filter((v, i, arr) => v <= maxTrials && arr.indexOf(v) === i)
                        .sort((a, b) => a - b)}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Cumulative Trials Evaluated (N)',
                        position: 'insideBottom',
                        offset: -18,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      domain={[0, 1]}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => v.toFixed(1)}
                      label={{
                        value: 'Deflated Sharpe Ratio (prob.)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -6,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <ReferenceLine
                      y={0.5}
                      stroke="var(--alert)"
                      strokeDasharray="4 4"
                      label={{
                        value: '0.50 Gate',
                        position: 'insideTopRight',
                        fill: 'var(--alert)',
                        fontSize: 10,
                      }}
                    />
                    <ReferenceLine
                      x={dsrCurve.anchorN}
                      stroke="var(--warn)"
                      strokeDasharray="3 3"
                      label={{
                        value: `N=${dsrCurve.anchorN}`,
                        position: 'top',
                        fill: 'var(--text-2)',
                        fontSize: 10,
                      }}
                    />
                    {scenarioTrials !== dsrCurve.anchorN && (
                      <ReferenceLine
                        x={scenarioTrials}
                        stroke="var(--text)"
                        strokeWidth={1.6}
                        label={{
                          value: `Scen N=${scenarioTrials}`,
                          position: 'insideTopLeft',
                          fill: 'var(--text)',
                          fontSize: 10,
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
                      formatter={(val: number) => [val.toFixed(4), 'DSR(N)']}
                      labelFormatter={(n) => `Cumulative trials N = ${String(n)}`}
                    />
                    <Line
                      type="monotone"
                      dataKey="dsr"
                      stroke={SERIES_PALETTE.strategy}
                      strokeWidth={2.2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
            <ExhibitNarrativeReading
              reading={narrative.exhibits.ch4_dsr_decay?.reading}
              crossReference={narrative.exhibits.ch4_dsr_decay?.cross_reference}
              collateralLinks={narrative.exhibits.ch4_dsr_decay?.collateralLinks}
            />
          </EditorialExhibit>
        }
        secondary={
          <EditorialExhibit
            id="er-exhibit-ch4_equity_fan"
            title={`Resampled equity fan — ${bundle.mcFan.length > 0 ? `${inPeriodMc.horizonBars.toLocaleString()} trading bars` : 'in-period window'}`}
            subtitle={`Pointwise 5th–95th and 25th–75th percentiles beside observed discovery equity${inPeriodMc.startDate && inPeriodMc.endDate ? ` (${inPeriodMc.startDate} → ${inPeriodMc.endDate})` : ''} — not a zero-edge null test.`}
            actions={
              <>
                <GlossaryTerm termKey="stationary_block_bootstrap" iconOnly />
                <ToggleTextButton active={fanTable} onClick={() => setFanTable((v) => !v)}>
                  {fanTable ? 'View as chart' : 'View as table'}
                </ToggleTextButton>
                <LensLink
                  lensId="ch4.mc_fan"
                  label="AMBER · T2"
                  lensOn={lensOn}
                  onInspect={onInspectLens}
                />
              </>
            }
          >
            <div className="space-y-4">
              <ExhibitNarrativeSetup text={narrative.exhibits.ch4_equity_fan?.setup} />
              {fanChartData.length === 0 ? (
                <p className="py-10 text-center text-xs text-text-2">
                  No in-period resampled equity fan data attached to this run.
                </p>
              ) : fanTable ? (
                <div className="max-h-[265px] overflow-auto border-y border-hairline">
                  <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                    <thead className="sticky top-0 bg-bg border-b border-hairline-strong text-text-2">
                      <tr>
                        <th className="py-1.5 pr-2 text-left font-normal">
                          Bar (0–{fanMaxBar})
                        </th>
                        <th className="py-1.5 px-2 text-right font-normal">p5</th>
                        <th className="py-1.5 px-2 text-right font-normal">p25</th>
                        <th className="py-1.5 px-2 text-right font-normal">p50</th>
                        <th className="py-1.5 px-2 text-right font-normal">p75</th>
                        <th className="py-1.5 px-2 text-right font-normal">p95</th>
                        <th className="py-1.5 pl-2 text-right font-normal">Observed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {fanTableRows.map((row) => (
                        <tr key={row.bar}>
                          <td className="py-1.5 pr-2 text-text">{row.bar}</td>
                          <td className="py-1.5 px-2 text-right text-text-2">
                            {row.p5.toFixed(4)}
                          </td>
                          <td className="py-1.5 px-2 text-right text-text-2">
                            {row.p25.toFixed(4)}
                          </td>
                          <td className="py-1.5 px-2 text-right text-text">
                            {row.p50.toFixed(4)}
                          </td>
                          <td className="py-1.5 px-2 text-right text-text-2">
                            {row.p75.toFixed(4)}
                          </td>
                          <td className="py-1.5 px-2 text-right text-text-2">
                            {row.p95.toFixed(4)}
                          </td>
                          <td className="py-1.5 pl-2 text-right font-medium text-text">
                            {row.observed.toFixed(4)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono text-[11px] text-text-2">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-3.5"
                        style={{ backgroundColor: SERIES_PALETTE.strategy, opacity: 0.18 }}
                        aria-hidden="true"
                      />
                      p5–p95 pointwise
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-3.5"
                        style={{ backgroundColor: SERIES_PALETTE.strategy, opacity: 0.34 }}
                        aria-hidden="true"
                      />
                      p25–p75 IQR
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <svg
                        width="16"
                        height="4"
                        viewBox="0 0 16 4"
                        aria-hidden="true"
                        className="text-text-2"
                      >
                        <line
                          x1="0"
                          y1="2"
                          x2="16"
                          y2="2"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeDasharray="3 2"
                        />
                      </svg>
                      p50 median
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-0.5 w-4"
                        style={{ backgroundColor: SERIES_PALETTE.strategy }}
                        aria-hidden="true"
                      />
                      Observed equity
                    </span>
                  </div>

                  <div className="h-[245px] w-full">
                    <ResponsiveContainer width="100%" height={245}>
                      <ComposedChart
                        data={fanChartData}
                        margin={{ top: 10, right: 18, left: 20, bottom: 26 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                        <XAxis
                          dataKey="bar"
                          type="number"
                          domain={[0, fanMaxBar]}
                          ticks={fanXTicks}
                          tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                          label={{
                            value: `Trading bar (0–${fanMaxBar})`,
                            position: 'insideBottom',
                            offset: -16,
                            style: { fontSize: 10, fill: 'var(--text-2)' },
                          }}
                        />
                        <YAxis
                          domain={fanDomain}
                          tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                          tickFormatter={(v: number) => v.toFixed(3)}
                          label={{
                            value: 'Equity (start = 1.0)',
                            angle: -90,
                            position: 'insideLeft',
                            offset: -10,
                            style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                          }}
                        />
                        <ReferenceLine y={1.0} stroke="var(--text-2)" strokeDasharray="2 2" />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--hairline-strong)',
                            color: 'var(--text)',
                            fontSize: 11,
                          }}
                          formatter={(val: number | [number, number], name: string) => {
                            if (Array.isArray(val)) {
                              const label = name === 'band90' ? 'p5–p95' : 'p25–p75';
                              return [`[${val[0].toFixed(4)}, ${val[1].toFixed(4)}]`, label];
                            }
                            const label = name === 'p50' ? 'p50 median' : 'Observed';
                            return [val.toFixed(4), label];
                          }}
                          labelFormatter={(bar) => `Trading bar ${String(bar)}`}
                        />
                        <Area
                          type="monotone"
                          dataKey="band90"
                          stroke="none"
                          fill={SERIES_PALETTE.strategy}
                          fillOpacity={0.14}
                          isAnimationActive={false}
                        />
                        <Area
                          type="monotone"
                          dataKey="band50"
                          stroke="none"
                          fill={SERIES_PALETTE.strategy}
                          fillOpacity={0.28}
                          isAnimationActive={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="p50"
                          stroke="var(--text-2)"
                          strokeWidth={1.5}
                          strokeDasharray="4 3"
                          dot={false}
                          isAnimationActive={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="observed"
                          stroke={SERIES_PALETTE.strategy}
                          strokeWidth={2.2}
                          dot={false}
                          isAnimationActive={false}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </>
              )}

              <EditorialNote label="Scope caveat:" tone="warn">
                n = {inPeriodMc.horizonBars.toLocaleString()} trading bars
                {bundle.mcFan.length > 0 && bundle.mcFan.length < inPeriodMc.horizonBars
                  ? ` (${bundle.mcFan.length.toLocaleString()} checkpoints)`
                  : ''}
                {inPeriodMc.startDate && inPeriodMc.endDate
                  ? ` (${inPeriodMc.startDate} → ${inPeriodMc.endDate} — first ${inPeriodMc.horizonBars.toLocaleString()} of ${(p?.actual_trl_observations ?? dailySeries.length).toLocaleString()} discovery bars)`
                  : ''}
                . Bands are pointwise quantiles from resampling the strategy&apos;s own discovery
                returns rather than a zero-edge null distribution; see the Layer-2 Martingale Null
                Benchmark below for formal null testing.
              </EditorialNote>
              <ExhibitNarrativeReading
                reading={narrative.exhibits.ch4_equity_fan?.reading}
                crossReference={narrative.exhibits.ch4_equity_fan?.cross_reference}
                collateralLinks={narrative.exhibits.ch4_equity_fan?.collateralLinks}
              />
            </div>
          </EditorialExhibit>
        }
      />

      {/* Exhibit 4B (Additive v10.4): In-Period Multi-Path Shaded MC Fan + Terminal Return Histogram */}
      <div className="space-y-4">
        <EditorialExhibit
          id="er-exhibit-ch4_mc_multipath"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>
                In-Period Multi-Path Shaded Monte Carlo Fan ({inPeriodMc.horizonBars.toLocaleString()}{' '}
                Bars) &amp; Terminal Return Distribution
              </span>
              <GlossaryTerm termKey="stationary_block_bootstrap" iconOnly />
            </span>
          }
          subtitle={`${inPeriodMc.nSamplePaths} deterministic Politis–Romano trajectories (L = ${inPeriodMc.avgBlockLength}) over P1–P99 / P5–P95 / P25–P75 engine bands, paired with historical terminal return histogram and observed percentile rank.`}
          footnote={`Deterministic seed = ${inPeriodMc.seed}, ${inPeriodMc.nTerminalDraws.toLocaleString()} terminal draws over pure discovery returns (quarantined holdout excluded). Compare against the 3-Year Forward Regime-Markov Fan in Chapter 7.`}
        >
          <InPeriodMultiPathMcPanel result={inPeriodMc} />
        </EditorialExhibit>
      </div>

      {/* Exhibit 4C (Additive v10.4): Layer-2 Circular-Shift Timing Null Benchmark vs. 24-World Warped Stress */}
      <div className="space-y-4">
        <EditorialExhibit
          id="er-exhibit-ch4_null_vs_stress"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>
                {bundle.nullBenchmark?.benchmark_type === 'strategy_circular_shift_timing'
                  ? 'Layer-2 Strategy Circular-Shift Timing Null Benchmark vs. 24-World Warped Stress'
                  : 'Layer-2 Zero-Edge Null Benchmark vs. 24-World Warped Stress'}
              </span>
              <GlossaryTerm termKey="martingale_null_benchmark" iconOnly />
            </span>
          }
          subtitle="Strategy-matched timing null test cleanly separated from 24-world deformed-bar execution stress — retired legacy sentinel defaults (p = 1.0) and generic coin-flip diagnostics are never shown as significance tests."
        >
          <NullBenchmarkVsStressPanel
            nullBenchmark={bundle.nullBenchmark ?? null}
            stressBranches={bundle.stressBranches ?? null}
            observedSharpe={p?.sharpe_mean ?? scorecard.sharpe}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 5: 3D/2D Parameter Stability Surface */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={narrative.exhibits.ch4_param_surface?.setup} />

        <EditorialExhibit
          id="er-exhibit-ch4_param_surface"
          title="Parameter sensitivity across the 2D discovery grid"
          subtitle={
            grid
              ? `${grid.param_names[0] ?? 'x'} × ${grid.param_names[1] ?? 'y'} CPCV ${
                  activeGridMetric === 'total_return'
                    ? 'Total Return %'
                    : activeGridMetric === 'max_drawdown'
                      ? 'Max Drawdown %'
                      : 'Sharpe'
                } grid`
              : 'Sensitivity surface unavailable'
          }
          actions={
            <>
              {(hasTotalRetMatrix || hasMaxDdMatrix) && (
                <div className="flex items-center gap-2.5 border-r border-hairline pr-3">
                  <ToggleTextButton
                    active={activeGridMetric === 'sharpe'}
                    onClick={() => setGridMetric('sharpe')}
                  >
                    Sharpe
                  </ToggleTextButton>
                  {hasTotalRetMatrix && (
                    <ToggleTextButton
                      active={activeGridMetric === 'total_return'}
                      onClick={() => setGridMetric('total_return')}
                    >
                      Total Ret %
                    </ToggleTextButton>
                  )}
                  {hasMaxDdMatrix && (
                    <ToggleTextButton
                      active={activeGridMetric === 'max_drawdown'}
                      onClick={() => setGridMetric('max_drawdown')}
                    >
                      Max DD %
                    </ToggleTextButton>
                  )}
                </div>
              )}
              <LensLink
                lensId="ch4.surface"
                label="YELLOW · T2"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
        >
          {displayGrid && displayGridDiag ? (
            <div className="space-y-4">
              <Surface3DCanvas
                grid={displayGrid}
                diagnostics={displayGridDiag}
                seBracket={activeGridMetric === 'sharpe' ? seBracket : null}
                headlineSharpe={activeGridMetric === 'sharpe' ? (p?.sharpe_mean ?? null) : null}
                zAxisLabel={
                  activeGridMetric === 'total_return'
                    ? 'Total Return %'
                    : activeGridMetric === 'max_drawdown'
                      ? 'Max Drawdown %'
                      : 'CPCV Sharpe'
                }
              />

              {(centerDiffersFromHeadline ||
                inertRobustAnalysis ||
                (p && p.fragile_parameters.length > 0)) && (
                <div className="border-t border-hairline pt-4 space-y-2.5">
                  {centerDiffersFromHeadline && p && baseGridDiag && (
                    <EditorialNote label="Surface center differs from headline Sharpe:">
                      the center grid cell evaluates to{' '}
                      <span className="font-mono text-text tabular-nums">
                        {baseGridDiag.center!.toFixed(3)}
                      </span>{' '}
                      ({centerTrades ?? '—'} trades), whereas the passport reports{' '}
                      <span className="font-mono text-text tabular-nums">
                        {p.sharpe_mean.toFixed(3)}
                      </span>{' '}
                      ({p.n_trades_total} trades).
                    </EditorialNote>
                  )}

                  {inertRobustAnalysis && baseGridDiag && (
                    <EditorialNote
                      label="Robustness override — inert parameter inflates headline stability:"
                      tone="warn"
                    >
                      {inertRobustAnalysis.flaggedRobust.length > 0 ? (
                        <>
                          Passport <span className="font-mono text-text">robust_parameters</span>{' '}
                          marks{' '}
                          <span className="font-mono text-text">
                            {inertRobustAnalysis.flaggedRobust.join(', ')}
                          </span>{' '}
                          as “robust” with sensitivity score{' '}
                          <span className="font-mono text-text tabular-nums">0.000</span> only
                          because that axis never alters any trade.
                        </>
                      ) : (
                        <>
                          Axis{' '}
                          <span className="font-mono text-text">
                            {baseGridDiag.inertParams.join(', ')}
                          </span>{' '}
                          shows zero Sharpe variation across all slices.
                        </>
                      )}{' '}
                      {inertRobustAnalysis.adjustedRobustness != null && (
                        <>
                          Excluding inert axes drops overall robustness from{' '}
                          <span className="font-mono text-text tabular-nums">
                            {inertRobustAnalysis.reportedRobustness.toFixed(3)}
                          </span>{' '}
                          to{' '}
                          <span className="font-mono font-medium text-text tabular-nums">
                            {inertRobustAnalysis.adjustedRobustness.toFixed(3)}
                          </span>
                          .
                        </>
                      )}
                    </EditorialNote>
                  )}

                  {p && p.fragile_parameters.length > 0 && (
                    <EditorialNote label="Fragile parameter flagged:" tone="alert">
                      <span className="font-mono text-text">
                        {p.fragile_parameters.join(', ')}
                      </span>{' '}
                      (
                      {p.fragile_parameters
                        .map((fp) =>
                          p.sensitivity_scores[fp] != null
                            ? `score ${p.sensitivity_scores[fp].toFixed(3)}`
                            : null,
                        )
                        .filter(Boolean)
                        .join(', ')}
                      ; overall robustness{' '}
                      <span className="font-mono text-text tabular-nums">
                        {p.sensitivity_overall_robustness.toFixed(3)}
                      </span>
                      ).
                    </EditorialNote>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="py-10 text-center text-xs text-text-2">
              No 2D parameter sensitivity grid was captured for this run.
            </p>
          )}
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch4_param_surface?.reading}
            crossReference={narrative.exhibits.ch4_param_surface?.cross_reference}
            collateralLinks={narrative.exhibits.ch4_param_surface?.collateralLinks}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 6: 15-Split CPCV Sharpe Distribution (Histogram + Rug + Sequence Toggle) */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={narrative.exhibits.ch4_cpcv_splits?.setup} />

        <EditorialExhibit
          id="er-exhibit-ch4_cpcv_splits"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Combinatorial Purged Cross-Validation (CPCV) split Sharpe distribution across {cpcvSplits.length} splits</span>
              <GlossaryTerm termKey="cpcv" iconOnly />
              <GlossaryTerm termKey="pbo" iconOnly />
            </span>
          }
          subtitle="Bin width 0.25 anchored at 0.00, with individual split rug marks and sequence toggle."
          actions={
            <>
              <div className="flex items-center gap-2.5">
                <ToggleTextButton
                  active={cpcvMode === 'hist'}
                  onClick={() => setCpcvMode('hist')}
                >
                  Distribution
                </ToggleTextButton>
                <ToggleTextButton
                  active={cpcvMode === 'sequence'}
                  onClick={() => setCpcvMode('sequence')}
                >
                  Split Sequence
                </ToggleTextButton>
                <ToggleTextButton
                  active={cpcvMode === 'table'}
                  onClick={() => setCpcvMode('table')}
                >
                  Table
                </ToggleTextButton>
              </div>
              <LensLink
                lensId="ch4.cpcv_hist"
                label="YELLOW · T1"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            <>
              n = {cpcvSplits.length} splits — 15 overlapping splits, not independent (C(
              {p?.cpcv_n_splits ?? 6},{p?.cpcv_k_groups ?? 2}) = {p?.cpcv_n_paths ?? 15} splits ={' '}
              {fullCpcvPaths} full paths). Never divide split std ({fmtNum(p?.sharpe_std, 3)}) by
              √15 as a standard error; interval not available from overlapping splits alone. Zeros
              in <span className="font-mono text-text">n_trades_per_cpcv_path</span> are a
              first-split deduplication artifact.
            </>
          }
        >
          {cpcvSplits.length === 0 ? (
            <p className="py-8 text-center text-xs text-text-2">
              No CPCV split Sharpe distribution persisted for this passport.
            </p>
          ) : cpcvMode === 'table' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="overflow-x-auto border-y border-hairline">
                <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                  <thead className="border-b border-hairline-strong text-text-2">
                    <tr>
                      <th className="py-2 pr-3 text-left font-normal">Sharpe Bin (width 0.25)</th>
                      <th className="py-2 pl-3 text-right font-normal">Splits</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {cpcvBins.map((b) => (
                      <tr key={b.label}>
                        <td className="py-1.5 pr-3 text-text">{b.label}</td>
                        <td className="py-1.5 pl-3 text-right text-text-2">{b.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="max-h-[240px] overflow-auto border-y border-hairline">
                <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                  <thead className="sticky top-0 bg-bg border-b border-hairline-strong text-text-2">
                    <tr>
                      <th className="py-2 pr-3 text-left font-normal">Split #</th>
                      <th className="py-2 px-3 text-right font-normal">Split Sharpe</th>
                      <th className="py-2 pl-3 text-right font-normal">Deduped Trades</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {cpcvSplits.map((sr, i) => (
                      <tr key={i}>
                        <td className="py-1.5 pr-3 text-text-2">Split {i}</td>
                        <td
                          className={`py-1.5 px-3 text-right font-medium ${
                            sr >= 0 ? 'text-mint' : 'text-alert'
                          }`}
                        >
                          {sr.toFixed(3)}
                        </td>
                        <td className="py-1.5 pl-3 text-right text-text-2">
                          {p?.n_trades_per_cpcv_path?.[i] ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : cpcvMode === 'sequence' ? (
            <div className="h-[235px] w-full">
              <ResponsiveContainer width="100%" height={235}>
                <BarChart
                  data={cpcvSequenceData}
                  margin={{ top: 12, right: 20, left: 16, bottom: 26 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                  <XAxis
                    dataKey="split"
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    label={{
                      value: 'CPCV Combinatorial Split Index (0 → 14)',
                      position: 'insideBottom',
                      offset: -16,
                      style: { fontSize: 10, fill: 'var(--text-2)' },
                    }}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    tickFormatter={(v: number) => v.toFixed(2)}
                    label={{
                      value: 'Split Sharpe',
                      angle: -90,
                      position: 'insideLeft',
                      offset: -4,
                      style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                    }}
                  />
                  <ReferenceLine y={0} stroke="var(--text-2)" />
                  {p && (
                    <ReferenceLine
                      y={p.sharpe_mean}
                      stroke="var(--text)"
                      strokeDasharray="3 3"
                      label={{
                        value: `Mean ${p.sharpe_mean.toFixed(2)}`,
                        position: 'insideTopRight',
                        fill: 'var(--text)',
                        fontSize: 10,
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
                    formatter={(val: number) => [val.toFixed(3), 'Split Sharpe']}
                  />
                  <Bar dataKey="sharpe" isAnimationActive={false} radius={[2, 2, 0, 0]}>
                    {cpcvSequenceData.map((row) => (
                      <Cell
                        key={row.split}
                        fill={row.sharpe >= 0 ? SERIES_PALETTE.strategy : 'var(--alert)'}
                        fillOpacity={0.85}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart
                    data={cpcvBins}
                    margin={{ top: 12, right: 20, left: 16, bottom: 26 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'CPCV Split Annualized Sharpe (bin width = 0.25)',
                        position: 'insideBottom',
                        offset: -16,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Splits (count)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -4,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        color: 'var(--text)',
                        fontSize: 11,
                      }}
                      formatter={(val: number) => [`${val} split(s)`, 'Count']}
                    />
                    <Bar dataKey="count" isAnimationActive={false} radius={[2, 2, 0, 0]}>
                      {cpcvBins.map((b) => (
                        <Cell
                          key={b.label}
                          fill={b.isNonNegative ? SERIES_PALETTE.strategy : 'var(--alert)'}
                          fillOpacity={0.85}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Continuous Rug Plot & Exact Mean Line */}
              <div className="border-t border-hairline pt-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-text-2 tabular-nums">
                  <span>Individual split rug ({cpcvSplits.length} splits)</span>
                  <span className="text-text font-medium">
                    Mean = {fmtNum(p?.sharpe_mean, 3)} · Std = {fmtNum(p?.sharpe_std, 3)}
                  </span>
                </div>
                <svg
                  viewBox="0 0 960 52"
                  className="w-full h-auto block select-none overflow-visible"
                  role="img"
                  aria-label={`Rug plot of ${cpcvSplits.length} CPCV split Sharpes with mean ${fmtNum(p?.sharpe_mean, 3)}`}
                  onMouseLeave={() => {
                    setHoveredSplitIdx(null);
                    hideRugTooltip();
                  }}
                >
                  <line
                    x1={24}
                    y1={28}
                    x2={936}
                    y2={28}
                    stroke="var(--hairline-strong)"
                    strokeWidth={1.25}
                  />
                  {(() => {
                    const span = Math.max(0.25, rugBounds.max - rugBounds.min);
                    const toX = (v: number) => 24 + ((v - rugBounds.min) / span) * 912;
                    const zeroX = toX(0);
                    const meanX = p ? toX(p.sharpe_mean) : null;
                    return (
                      <>
                        {rugBounds.min <= 0 && rugBounds.max >= 0 && (
                          <g>
                            <line
                              x1={zeroX}
                              y1={12}
                              x2={zeroX}
                              y2={38}
                              stroke="var(--text-2)"
                              strokeDasharray="2 2"
                              strokeWidth={1}
                            />
                            <text
                              x={zeroX}
                              y={50}
                              textAnchor="middle"
                              fontSize="11"
                              fill="var(--text-2)"
                              fontFamily="var(--f-mono)"
                            >
                              0.00
                            </text>
                          </g>
                        )}
                        {cpcvSplits.map((sr, i) => {
                          const x = toX(sr);
                          const isHovered = hoveredSplitIdx === i;
                          const tip = {
                            title: `CPCV Split #${i + 1}`,
                            subtitle: 'Out-of-sample path Sharpe',
                            rows: [
                              {
                                label: 'Split Sharpe',
                                value: sr.toFixed(3),
                                tone: sr >= 0 ? ('good' as const) : ('bad' as const),
                              },
                              {
                                label: 'vs. CPCV Mean',
                                value:
                                  p != null
                                    ? `${sr - p.sharpe_mean >= 0 ? '+' : ''}${(sr - p.sharpe_mean).toFixed(3)}`
                                    : '—',
                              },
                            ],
                            context:
                              sr < 0
                                ? 'Negative out-of-sample path contributing to PBO overfitting risk.'
                                : 'Positive out-of-sample split corroborating discovery Sharpe.',
                          };
                          return (
                            <g
                              key={i}
                              className="cursor-default"
                              onMouseEnter={(e) => {
                                setHoveredSplitIdx(i);
                                showRugTooltip(e, tip);
                              }}
                              onMouseMove={(e) => moveRugTooltip(e, tip)}
                            >
                              <rect
                                x={x - 6}
                                y={12}
                                width={12}
                                height={26}
                                fill="transparent"
                              />
                              <line
                                x1={x}
                                y1={isHovered ? 13 : 17}
                                x2={x}
                                y2={isHovered ? 37 : 34}
                                stroke={sr >= 0 ? SERIES_PALETTE.strategy : 'var(--alert)'}
                                strokeWidth={isHovered ? 2.4 : 1.75}
                              />
                            </g>
                          );
                        })}
                        {meanX != null && p && (
                          <g>
                            <line
                              x1={meanX}
                              y1={12}
                              x2={meanX}
                              y2={38}
                              stroke="var(--text)"
                              strokeWidth={1.75}
                            />
                            <text
                              x={meanX}
                              y={9}
                              textAnchor="middle"
                              fontSize="11"
                              fill="var(--text)"
                              fontFamily="var(--f-mono)"
                            >
                              Mean {p.sharpe_mean.toFixed(2)}
                            </text>
                          </g>
                        )}
                      </>
                    );
                  })()}
                </svg>
                <EditorialHoverTooltip tooltip={rugTooltip} />
              </div>
            </div>
          )}
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch4_cpcv_splits?.reading}
            crossReference={narrative.exhibits.ch4_cpcv_splits?.cross_reference}
            collateralLinks={narrative.exhibits.ch4_cpcv_splits?.collateralLinks}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 6B (Additive v10.4): Multi-Path CPCV Equity Curve Fan + IS vs OOS Fold Bars + Per-Regime Path Stability */}
      <div className="space-y-4">
        <EditorialExhibit
          id="er-exhibit-ch4_cpcv_multipath"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Multi-Path Combinatorial Purged Cross-Validation (CPCV) Equity Fan &amp; Stability Suite</span>
              <GlossaryTerm termKey="cpcv" iconOnly />
              <GlossaryTerm termKey="path_consistency" iconOnly />
            </span>
          }
          subtitle={`Compares 15 split trajectories and ${fullCpcvPaths} stitched combinatorial paths over 4-state regime bands alongside the split Sharpe histogram above.`}
          actions={
            <div className="flex flex-wrap items-center gap-2.5" role="group" aria-label="CPCV trajectory view">
              <ToggleTextButton
                active={cpcvFanMode === 'splits'}
                onClick={() => setCpcvFanMode('splits')}
              >
                15 Split Trajectories
              </ToggleTextButton>
              <ToggleTextButton
                active={cpcvFanMode === 'stitched'}
                onClick={() => setCpcvFanMode('stitched')}
              >
                {fullCpcvPaths} Stitched Combinatorial Paths
              </ToggleTextButton>
            </div>
          }
        >
          <CpcvMultiPathSuitePanel
            bundle={bundle}
            mode={cpcvFanMode}
            fullCpcvPaths={fullCpcvPaths}
            perRegimeWinRates={perRegimeWinRates}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 6C (Additive v10.4): Walk-Forward Validation Pair — Frozen Sequential OOS + Rolling IS→OOS WFO */}
      <div className="space-y-4">
        <EditorialExhibit
          id="er-exhibit-ch4_walk_forward_frozen"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Frozen-Parameter Sequential Out-of-Sample Windows (6 Chronological Discovery Windows)</span>
              <GlossaryTerm termKey="out_of_sample" iconOnly />
            </span>
          }
          subtitle="Parameters stay frozen across 6 non-overlapping discovery windows with stitched regime-colored equity, Buy & Hold benchmark, and regime ribbon — strictly distinct from Rolling IS → OOS Parameter-Reoptimizing WFO below."
          footnote={seqWindowOos.parameterBasisNote}
        >
          <SequentialWindowOosPanel
            result={seqWindowOos}
            ticker={bundle.summary.ticker}
          />
        </EditorialExhibit>

        <EditorialExhibit
          id="er-exhibit-ch4_walk_forward_opt"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Rolling &amp; Anchored In-Sample → Out-of-Sample Walk-Forward Optimization (Parameter-Reoptimizing)</span>
              <GlossaryTerm termKey="walk_forward_optimization" iconOnly />
              <GlossaryTerm termKey="walk_forward_efficiency" iconOnly />
              <GlossaryTerm termKey="parameter_drift" iconOnly />
            </span>
          }
          subtitle="Chronological rolling and anchored in-sample parameter search with purge gap, out-of-sample stitching against frozen defaults and benchmark, guarded Walk-Forward Efficiency (WFE), Parameter Drift, and additional search-trial disclosure."
        >
          <RollingWalkForwardOptPanel
            wfo={bundle.walkForwardOpt ?? null}
            frozenResult={seqWindowOos}
            ticker={bundle.summary.ticker}
            strategyKey={`${bundle.summary.strategy_id}:${bundle.summary.job_id}`}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 7: 10-Metric Return Distribution, Tails & Excursion Ribbon */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={narrative.exhibits.ch4_tail_ribbon?.setup} />

        <EditorialExhibit
          id="er-exhibit-ch4_tail_ribbon"
          title="Return Distribution, Tails & Excursion Ribbon"
          subtitle={`Daily return moments across n = ${tailRibbon.nDays.toLocaleString()} sessions paired with n = ${tailRibbon.nTrades} closed trades.`}
        >
          <div className="grid grid-cols-2 md:grid-cols-5 gap-px bg-hairline border-y border-hairline">
            <TailCell
              label="Expectancy"
              termKey="expectancy"
              value={fmtPct(p?.backtest_avg_return ?? scorecard.expectancyPct, 2)}
              sub="Mean trade return %"
            />
            <TailCell
              label="Daily VaR-95"
              termKey="var_cvar"
              value={fmtPct(tailRibbon.var95Pct, 2)}
              sub="5th percentile day"
              tone="bad"
            />
            <TailCell
              label="Daily CVaR-95"
              termKey="var_cvar"
              value={fmtPct(tailRibbon.cvar95Pct, 2)}
              sub="Mean of worst 5% days"
              tone="bad"
            />
            <TailCell
              label="95th Pct Winner"
              value={fmtPct(tailRibbon.p95WinnerPct, 2)}
              sub="Top-5% winning trade"
              tone="good"
            />
            <TailCell
              label="Daily Interquartile Range"
              value={tailRibbon.iqrPct != null ? `${tailRibbon.iqrPct.toFixed(2)}%` : '—'}
              sub="Middle 50% daily spread"
            />
            <TailCell
              label="Tail Ratio"
              value={tailRibbon.tailRatio != null ? `${tailRibbon.tailRatio.toFixed(2)}×` : '—'}
              sub="|95th| / |5th| daily"
              tone={tailRibbon.tailRatio != null && tailRibbon.tailRatio >= 1 ? 'good' : 'warn'}
            />
            <TailCell
              label="Skewness"
              value={fmtNum(tailRibbon.skewness, 2)}
              sub="0 = symmetric"
              tone={
                tailRibbon.skewness != null && tailRibbon.skewness < -0.5 ? 'warn' : 'neutral'
              }
            />
            <TailCell
              label="Excess Kurtosis"
              value={fmtNum(tailRibbon.excessKurtosis, 2)}
              sub="0 = normal; >3 fat tails"
              tone={
                tailRibbon.excessKurtosis != null && tailRibbon.excessKurtosis > 5
                  ? 'warn'
                  : 'neutral'
              }
            />
            <TailCell
              label="Average MFE"
              termKey="mfe"
              value={fmtPct(tailRibbon.avgMfePct, 2)}
              sub={tailRibbon.nMfe > 0 ? `n=${tailRibbon.nMfe} trades` : 'Not persisted'}
            />
            <TailCell
              label="Average MAE"
              termKey="mae"
              value={fmtPct(tailRibbon.avgMaePct, 2)}
              sub={tailRibbon.nMae > 0 ? `n=${tailRibbon.nMae} trades` : 'Not persisted'}
            />
          </div>
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch4_tail_ribbon?.reading}
            crossReference={narrative.exhibits.ch4_tail_ribbon?.cross_reference}
            collateralLinks={narrative.exhibits.ch4_tail_ribbon?.collateralLinks}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 8: Trade Return Portrait (Histogram + Silverman KDE vs. Wins vs. Losses) */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={narrative.exhibits.ch4_trade_portrait?.setup} />

        <EditorialExhibit
          id="er-exhibit-ch4_trade_portrait"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>
                {portraitMode === 'kde'
                  ? 'Trade Return Portrait — Histogram & Silverman Kernel Density Estimate (KDE)'
                  : 'Trade Return Portrait — Wins vs. Losses Split'}
              </span>
              <GlossaryTerm termKey="normal_qq_kde" iconOnly />
            </span>
          }
          subtitle={
            tradeHistKde.n > 0
              ? `n = ${tradeHistKde.n} closed trades · ${tradeHistKde.winsCount} wins (mean ${fmtPct(tradeHistKde.winsMean, 2)}) vs. ${tradeHistKde.lossesCount} losses (mean ${fmtPct(tradeHistKde.lossesMean, 2)}).`
              : 'Trade return distribution unavailable.'
          }
          actions={
            <div className="flex items-center gap-2.5">
              <ToggleTextButton
                active={portraitMode === 'kde'}
                onClick={() => setPortraitMode('kde')}
              >
                Histogram + KDE
              </ToggleTextButton>
              <ToggleTextButton
                active={portraitMode === 'split'}
                onClick={() => setPortraitMode('split')}
              >
                Wins vs. Losses
              </ToggleTextButton>
            </div>
          }
          footnote={
            tradeHistKde.n > 0 ? (
              <>
                Binning rule: <span className="font-mono text-text">{tradeHistKde.ruleUsed}</span>{' '}
                (width {tradeHistKde.binWidth.toFixed(2)}%); Silverman Gaussian KDE bandwidth h ={' '}
                {tradeHistKde.bandwidth.toFixed(3)}%.
              </>
            ) : undefined
          }
        >
          {tradePortraitData.length === 0 ? (
            <p className="py-8 text-center text-xs text-text-2">
              No closed trade percentage returns available.
            </p>
          ) : portraitMode === 'kde' ? (
            <div className="h-[245px] w-full">
              <ResponsiveContainer width="100%" height={245}>
                <ComposedChart
                  data={tradePortraitData}
                  margin={{ top: 10, right: 20, left: 16, bottom: 26 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    interval="preserveStartEnd"
                    label={{
                      value: 'Realized Trade Return (%)',
                      position: 'insideBottom',
                      offset: -16,
                      style: { fontSize: 10, fill: 'var(--text-2)' },
                    }}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    tickFormatter={(v: number) => v.toFixed(2)}
                    label={{
                      value: 'Density',
                      angle: -90,
                      position: 'insideLeft',
                      offset: -4,
                      style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                    }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      color: 'var(--text)',
                      fontSize: 11,
                    }}
                    formatter={(val: number, name: string) => [
                      val.toFixed(4),
                      name === 'kde' ? 'Silverman KDE' : 'Empirical Density',
                    ]}
                  />
                  <Bar dataKey="density" isAnimationActive={false}>
                    {tradePortraitData.map((b) => (
                      <Cell
                        key={b.label}
                        fill={b.isPos ? 'var(--mint)' : 'var(--alert)'}
                        fillOpacity={0.35}
                      />
                    ))}
                  </Bar>
                  <Line
                    type="monotone"
                    dataKey="kde"
                    stroke={SERIES_PALETTE.strategy}
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-[245px] w-full">
              <ResponsiveContainer width="100%" height={245}>
                <BarChart
                  data={tradePortraitData}
                  margin={{ top: 10, right: 20, left: 16, bottom: 26 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    interval="preserveStartEnd"
                    label={{
                      value: 'Realized Trade Return Bin (%)',
                      position: 'insideBottom',
                      offset: -16,
                      style: { fontSize: 10, fill: 'var(--text-2)' },
                    }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    label={{
                      value: 'Trade Count',
                      angle: -90,
                      position: 'insideLeft',
                      offset: -4,
                      style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                    }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      color: 'var(--text)',
                      fontSize: 11,
                    }}
                  />
                  <Bar dataKey="winCount" name="Winning Trades" fill="var(--mint)" fillOpacity={0.8} isAnimationActive={false} />
                  <Bar dataKey="lossCount" name="Losing Trades" fill="var(--alert)" fillOpacity={0.8} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch4_trade_portrait?.reading}
            crossReference={narrative.exhibits.ch4_trade_portrait?.cross_reference}
            collateralLinks={narrative.exhibits.ch4_trade_portrait?.collateralLinks}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 9: Normal Q-Q Plot + Daily Return Tail Risk vs. Bell Curve Histogram */}
      <EditorialBand cols={2} gap="wide">
        <EditorialExhibit
          id="er-exhibit-ch4_normal_qq"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Normal Quantile-Quantile (Q-Q) Plot</span>
              <GlossaryTerm termKey="normal_qq_kde" iconOnly />
            </span>
          }
          subtitle={`Bell-curve quantiles vs. standardized empirical returns · R² = ${activeQQ.rSquared != null ? activeQQ.rSquared.toFixed(3) : '—'}.`}
          actions={
            <div className="flex items-center gap-2.5">
              <ToggleTextButton
                active={qqSource === 'daily'}
                onClick={() => setQqSource('daily')}
              >
                Daily ({qqDaily.n})
              </ToggleTextButton>
              <ToggleTextButton
                active={qqSource === 'trade'}
                onClick={() => setQqSource('trade')}
              >
                Trades ({qqTrade.n})
              </ToggleTextButton>
            </div>
          }
          footnote="Points peeling away from the dashed 45° normal line in the lower-left or upper-right corners reveal heavier-than-Gaussian tail shocks."
        >
          <div className="space-y-4">
            <ExhibitNarrativeSetup text={narrative.exhibits.ch4_normal_qq?.setup} />
            <NormalQQSvg result={activeQQ} />
            <ExhibitNarrativeReading
              reading={narrative.exhibits.ch4_normal_qq?.reading}
              crossReference={narrative.exhibits.ch4_normal_qq?.cross_reference}
              collateralLinks={narrative.exhibits.ch4_normal_qq?.collateralLinks}
            />
          </div>
        </EditorialExhibit>

        {/* Right 6 cols: Daily Return Tail Risk vs. Bell Curve Histogram */}
        <EditorialExhibit
          id="er-exhibit-ch4_tail_histogram"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Daily Return Tail Risk vs. Gaussian Bell Curve</span>
              <GlossaryTerm termKey="var_cvar" iconOnly />
            </span>
          }
          subtitle="Empirical daily return density vs. matched normal bell curve; red bars mark days at or below Value at Risk (VaR-95)."
          footnote={
            <>
              Daily VaR-95 = {fmtPct(tailRibbon.var95Pct, 2)} · CVaR-95 ={' '}
              {fmtPct(tailRibbon.cvar95Pct, 2)} · Excess kurtosis ={' '}
              {fmtNum(tailRibbon.excessKurtosis, 2)}.
            </>
          }
        >
          <div className="space-y-4">
            <ExhibitNarrativeSetup text={narrative.exhibits.ch4_tail_histogram?.setup} />
            {dailyTailChartData.length === 0 ? (
            <p className="py-10 text-center text-xs text-text-2">
              Daily return histogram unavailable.
            </p>
          ) : (
            <div className="h-[245px] w-full">
              <ResponsiveContainer width="100%" height={245}>
                <ComposedChart
                  data={dailyTailChartData}
                  margin={{ top: 10, right: 16, left: 12, bottom: 26 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    interval="preserveStartEnd"
                    label={{
                      value: 'Daily Return (%)',
                      position: 'insideBottom',
                      offset: -16,
                      style: { fontSize: 10, fill: 'var(--text-2)' },
                    }}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    tickFormatter={(v: number) => v.toFixed(1)}
                    label={{
                      value: 'Density',
                      angle: -90,
                      position: 'insideLeft',
                      offset: -2,
                      style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                    }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      color: 'var(--text)',
                      fontSize: 11,
                    }}
                    formatter={(val: number, name: string) => [
                      val.toFixed(4),
                      name === 'bell' ? 'Gaussian Bell Curve' : 'Empirical Density',
                    ]}
                  />
                  <Bar dataKey="density" isAnimationActive={false}>
                    {dailyTailChartData.map((b) => (
                      <Cell
                        key={b.label}
                        fill={b.isLeftTail ? 'var(--alert)' : SERIES_PALETTE.strategy}
                        fillOpacity={b.isLeftTail ? 0.78 : 0.38}
                      />
                    ))}
                  </Bar>
                  <Line
                    type="monotone"
                    dataKey="bell"
                    stroke="var(--text)"
                    strokeWidth={1.6}
                    strokeDasharray="4 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
            <ExhibitNarrativeReading
              reading={narrative.exhibits.ch4_tail_histogram?.reading}
              crossReference={narrative.exhibits.ch4_tail_histogram?.cross_reference}
              collateralLinks={narrative.exhibits.ch4_tail_histogram?.collateralLinks}
            />
          </div>
        </EditorialExhibit>
      </EditorialBand>

      <ChapterSynthesisCard
        synthesis={narrative.chapter_synthesis}
        nextBridge={narrative.next_chapter_bridge}
        nextChapterId={narrative.next_chapter_id}
      />

      <PortfolioPassportV2Exhibit bundle={bundle} />

      {/* Layer 3: Technical Appendix Drawer (All v9 statistical proofs preserved verbatim) */}
      <AppendixDrawer
        title="Technical Appendix · Statistical Proofs, Multiple-Testing Audit & Raw 5×5 Grid"
        summary="implied_V / κ DSR derivation, MCS/PBO/SPA/MC-Null audit table, and raw sensitivity matrix"
        countLabel={
          p
            ? `PBO ${resolvedPbo != null ? `${(resolvedPbo * 100).toFixed(0)}%` : '—'} · V=${dsrCurve?.impliedV.toFixed(2) ?? '—'}`
            : undefined
        }
        evidenceMode={isEvidence}
      >
        <div className="space-y-8">
          {/* Multiple-Testing & Null Audit Table (zero deletion from v9!) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-hairline">
              <h4 className="font-mono text-[11px] uppercase tracking-[0.06em] text-text">
                Multiple-Testing &amp; Null Audit (MCS, PBO, SPA, MinTRL, MC Null)
              </h4>
              <LensLink
                lensId="ch4.mcs_pbo_spa"
                label="YELLOW · T1"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </div>

            {!p ? (
              <p className="text-xs text-text-2">Passport unavailable.</p>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">
                    <th className="py-1.5 pr-3 font-normal">Check</th>
                    <th className="py-1.5 pl-3 text-right font-normal">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  <tr>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="font-medium text-text">Model Confidence Set (MCS)</div>
                      <div className="text-[11px] text-text-2 mt-0.5 leading-snug">
                        {V8_RELABELS.pairwiseComparison}
                        {!p.mcs_included ? ' · no explicit ran flag.' : ''}
                      </div>
                    </td>
                    <td className="py-2.5 pl-3 text-right align-top">
                      <StatusWord tone={p.mcs_included ? 'good' : 'muted'}>
                        {p.mcs_included ? 'Included' : 'Excluded'}
                      </StatusWord>
                    </td>
                  </tr>

                  <tr>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="font-medium text-text">PBO (Backtest Overfitting)</div>
                      <div className="text-[11px] text-text-2 mt-0.5 leading-snug">
                        {resolvedPbo != null
                          ? `Discovery gate ≤ 30% across CPCV splits (equivalent to ${Math.round(resolvedPbo * 20)} of 20 splits; observed across ${p.cpcv_n_paths} combinatorial paths).`
                          : 'Insufficient paired folds to estimate Probability of Backtest Overfitting.'}
                      </div>
                    </td>
                    <td className="py-2.5 pl-3 text-right align-top font-mono tabular-nums">
                      {resolvedPbo != null ? (
                        <StatusWord tone={resolvedPbo <= 0.3 ? 'good' : 'bad'}>
                          {fmtPct(resolvedPbo * 100, 0, false)}
                        </StatusWord>
                      ) : (
                        <StatusWord tone="muted">Insufficient paired folds</StatusWord>
                      )}
                    </td>
                  </tr>

                  <tr>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="font-medium text-text">SPA vs. Benchmark</div>
                      <div className="text-[11px] text-text-2 mt-0.5 leading-snug">
                        Hansen Superior Predictive Ability ({p.spa_benchmark_ticker || 'benchmark'}).
                      </div>
                    </td>
                    <td className="py-2.5 pl-3 text-right align-top font-mono tabular-nums">
                      {p.spa_ran ? (
                        <StatusWord tone={p.spa_p_value < 0.05 ? 'good' : 'bad'}>
                          p={p.spa_p_value.toFixed(3)}
                        </StatusWord>
                      ) : (
                        <StatusWord tone="muted">Not evaluated</StatusWord>
                      )}
                    </td>
                  </tr>

                  <tr>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="font-medium text-text">MinTRL Track Length</div>
                      <div className="text-[11px] text-text-2 mt-0.5 leading-snug">
                        Required vs. observed daily bars (95% confidence).
                      </div>
                    </td>
                    <td className="py-2.5 pl-3 text-right align-top font-mono tabular-nums">
                      <div className="text-[11px] text-text whitespace-nowrap">
                        {p.actual_trl_observations.toLocaleString()} /{' '}
                        {p.min_trl_observations.toLocaleString()}
                      </div>
                      <StatusWord tone={p.min_trl_passed ? 'good' : 'bad'}>
                        {p.min_trl_passed ? 'Pass' : 'Shortfall'}
                      </StatusWord>
                    </td>
                  </tr>

                  <tr>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="font-medium text-text">MC Null p-values</div>
                      <div className="text-[11px] text-text-2 mt-0.5 leading-snug">
                        {mcEvaluated
                          ? `Strategy rank ${p.mc_strategy_sharpe_rank.toFixed(2)} · 95th null ${p.mc_null_sharpe_95th.toFixed(2)}`
                          : 'All 4 variant p-values are 1.0 with null 95th & rank 0.0 (unset defaults).'}
                      </div>
                    </td>
                    <td className="py-2.5 pl-3 text-right align-top font-mono tabular-nums">
                      {mcEvaluated ? (
                        <StatusWord tone={p.mc_variant_a_p_value < 0.05 ? 'good' : 'bad'}>
                          p={p.mc_variant_a_p_value.toFixed(3)}
                        </StatusWord>
                      ) : (
                        <StatusWord tone="muted">Not evaluated</StatusWord>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            )}
          </div>

          {/* Exact implied_V / kappa DSR Derivation */}
          {dsrCurve && p && (
            <div className="border-t border-hairline pt-4 space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Exact Bailey &amp; López de Prado (2014) Anchored DSR Derivation
              </div>
              <EditorialNote label="Recovered non-normality parameters:">
                Return skewness and kurtosis are not persisted on legacy passports; their combined
                non-normality factor{' '}
                <span className="font-mono text-text">implied_V = {dsrCurve.impliedV.toFixed(4)}</span>{' '}
                and cross-trial scale{' '}
                <span className="font-mono text-text">κ = {dsrCurve.kappa.toFixed(4)}</span> are
                recovered analytically from stored PSR ({p.psr.toFixed(4)},{' '}
                <span className="font-mono text-text">z_PSR = {dsrCurve.zPsr.toFixed(4)}</span>) and
                stored DSR ({p.dsr.toFixed(4)} at anchor N₀ = {dsrCurve.anchorN}), reproducing{' '}
                <span className="font-mono text-text">
                  MinTRL = {dsrCurve.minTrl.toLocaleString()}
                </span>{' '}
                bars.
              </EditorialNote>
            </div>
          )}

          {/* Raw 5x5 Sensitivity Grid Table */}
          {grid && (
            <div className="border-t border-hairline pt-4 space-y-2.5">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Raw 5×5 Parameter Sensitivity Table ({grid.param_names[1] ?? 'y'} ↓ \{' '}
                {grid.param_names[0] ?? 'x'} →)
              </div>
              <div className="overflow-x-auto border-y border-hairline">
                <table className="w-full border-collapse text-left font-mono text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-hairline-strong text-text-2">
                      <th className="py-2 pr-3 font-normal">
                        {grid.param_names[1] ?? 'y'} \ {grid.param_names[0] ?? 'x'}
                      </th>
                      {grid.x_values.map((xv, xi) => (
                        <th key={xi} className="px-2 py-2 text-right font-normal">
                          {formatAxisTick(xv)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {grid.y_values.map((yv, yi) => (
                      <tr key={yi}>
                        <th scope="row" className="py-1.5 pr-3 font-medium text-text-2">
                          {formatAxisTick(yv)}
                        </th>
                        {grid.x_values.map((_, xi) => {
                          const sr = grid.sharpe_matrix[yi]?.[xi] ?? null;
                          const tr = grid.trade_count_matrix[yi]?.[xi] ?? null;
                          const ret = grid.total_return_matrix?.[yi]?.[xi] ?? null;
                          const dd = grid.max_drawdown_matrix?.[yi]?.[xi] ?? null;
                          return (
                            <td key={xi} className="px-2 py-1.5 text-right text-text">
                              <div>{sr != null && Number.isFinite(sr) ? sr.toFixed(3) : '—'}</div>
                              <div className="text-[9.5px] text-text-3">
                                n={tr ?? '—'}
                                {ret != null && Number.isFinite(ret)
                                  ? ` · ${ret.toFixed(1)}%`
                                  : ''}
                                {dd != null && Number.isFinite(dd)
                                  ? ` · DD ${dd.toFixed(1)}%`
                                  : ''}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </AppendixDrawer>
    </div>
  );
}

function BootstrapScaleBar({
  observedSharpe,
  ciLower,
  ciUpper,
}: {
  observedSharpe: number;
  ciLower: number;
  ciUpper: number;
}) {
  const { tooltip, showTooltip, moveTooltip, hideTooltip } = useFloatingTooltip();
  const midpoint = (ciLower + ciUpper) / 2;
  const width = ciUpper - ciLower;
  const gap = observedSharpe - midpoint;
  const crossesZero = ciLower <= 0;

  const domLo = Math.min(-0.6, ciLower - 0.25, observedSharpe - 0.25);
  const domHi = Math.max(1.2, ciUpper + 0.25, observedSharpe + 0.25);
  const span = Math.max(0.5, domHi - domLo);

  const w = 480;
  const h = 96;
  const padL = 24;
  const padR = 24;
  const innerW = w - padL - padR;
  const toX = (v: number) => padL + ((v - domLo) / span) * innerW;

  const zeroX = toX(0);
  const loX = toX(ciLower);
  const hiX = toX(ciUpper);
  const midX = toX(midpoint);
  const obsX = toX(observedSharpe);

  const barTip = {
    title: 'Block-Bootstrap 95% Sharpe CI',
    subtitle: crossesZero ? 'Crosses 0.00 — noise not ruled out' : 'Strictly > 0.00 — skill signal',
    rows: [
      { label: '95% CI Bounds', value: `[${ciLower.toFixed(2)}, ${ciUpper.toFixed(2)}]`, tone: crossesZero ? ('bad' as const) : ('good' as const) },
      { label: 'Bootstrap Midpoint', value: midpoint.toFixed(3) },
      { label: 'Observed CPCV Mean', value: observedSharpe.toFixed(3) },
    ],
    context:
      'Stationary block bootstrap resamples aligned daily returns; an interval overlapping zero cannot rule out luck at 95% confidence.',
  };

  return (
    <div className="space-y-4">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto block select-none overflow-visible"
        role="img"
        aria-label={`Block-bootstrap 95% Sharpe confidence interval from ${ciLower.toFixed(2)} to ${ciUpper.toFixed(2)}`}
        onMouseEnter={(e) => showTooltip(e, barTip)}
        onMouseMove={(e) => moveTooltip(e, barTip)}
        onMouseLeave={hideTooltip}
      >
        {/* Horizontal axis track */}
        <line
          x1={padL}
          x2={w - padR}
          y1={50}
          y2={50}
          stroke="var(--hairline-strong)"
          strokeWidth={1.25}
        />

        {/* Zero vertical reference line */}
        <line
          x1={zeroX}
          x2={zeroX}
          y1={18}
          y2={72}
          stroke="var(--alert)"
          strokeDasharray="3 3"
          strokeWidth={1.2}
        />
        <text
          x={zeroX}
          y={88}
          textAnchor="middle"
          fontSize="11"
          fill="var(--alert)"
          fontFamily="var(--f-mono)"
        >
          0.00
        </text>

        {/* 95% CI horizontal bar */}
        <rect
          x={Math.min(loX, hiX)}
          y={42}
          width={Math.max(4, Math.abs(hiX - loX))}
          height={16}
          fill={SERIES_PALETTE.strategy}
          fillOpacity={0.22}
          stroke={SERIES_PALETTE.strategy}
          strokeWidth={1.4}
        />

        {/* Lower & Upper end labels */}
        <text
          x={loX}
          y={34}
          textAnchor="middle"
          fontSize="11"
          fill="var(--text-2)"
          fontFamily="var(--f-mono)"
        >
          {ciLower.toFixed(2)}
        </text>
        <text
          x={hiX}
          y={34}
          textAnchor="middle"
          fontSize="11"
          fill="var(--text-2)"
          fontFamily="var(--f-mono)"
        >
          {ciUpper.toFixed(2)}
        </text>

        {/* Bootstrap Midpoint vertical tick */}
        <line
          x1={midX}
          x2={midX}
          y1={40}
          y2={60}
          stroke="var(--text-2)"
          strokeWidth={1.5}
          strokeDasharray="2 2"
        />

        {/* Observed CPCV Mean distinct square marker */}
        <rect
          x={obsX - 4}
          y={46}
          width={8}
          height={8}
          fill="var(--text)"
        />
        <text
          x={obsX}
          y={15}
          textAnchor="middle"
          fontSize="11"
          fill="var(--text)"
          fontFamily="var(--f-mono)"
        >
          Obs {observedSharpe.toFixed(2)}
        </text>
      </svg>
      <EditorialHoverTooltip tooltip={tooltip} />

      {/* 4-column readout strip */}
      <div className="grid grid-cols-2 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Observed CPCV</div>
          <div className="text-text font-medium mt-0.5">{observedSharpe.toFixed(3)}</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Boot Midpoint</div>
          <div className="text-text font-medium mt-0.5">{midpoint.toFixed(3)}</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Obs − Mid Gap</div>
          <div className="text-text-2 mt-0.5">
            {gap >= 0 ? '+' : ''}
            {gap.toFixed(3)}
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">95% CI Width</div>
          <div className="flex items-baseline justify-between gap-2 mt-0.5">
            <span className="text-text">{width.toFixed(2)}</span>
            <StatusWord tone={crossesZero ? 'bad' : 'good'}>
              {crossesZero ? 'Crosses 0' : '> 0'}
            </StatusWord>
          </div>
        </div>
      </div>

      <p className="text-[11px] text-text-2 leading-relaxed">
        Computed over aligned daily returns — reported separately because its midpoint (
        {midpoint.toFixed(2)}) is not centered on Mean CPCV Sharpe ({observedSharpe.toFixed(2)}).
      </p>
    </div>
  );
}

function NormalQQSvg({ result }: { result: NormalQQResult }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { tooltip, showTooltip, moveTooltip, hideTooltip } = useFloatingTooltip();

  // Downsample symmetrically if > 240 points for crisp SVG performance while preserving extreme tails
  const pts = useMemo(() => {
    const all = result.points;
    if (all.length <= 240) return all;
    const out: typeof all = [];
    const tailKeep = 20;
    for (let i = 0; i < tailKeep; i++) out.push(all[i]);
    const midCount = all.length - 2 * tailKeep;
    const step = midCount / 180;
    for (let k = 0; k < 180; k++) {
      out.push(all[tailKeep + Math.floor(k * step)]);
    }
    for (let i = all.length - tailKeep; i < all.length; i++) out.push(all[i]);
    return out;
  }, [result.points]);

  if (pts.length < 2) {
    return (
      <p className="py-10 text-center text-xs text-text-2">
        Insufficient observations to render a Normal Q-Q plot.
      </p>
    );
  }

  const xs = pts.map((p) => p.theoretical);
  const ys = pts.map((p) => p.sampleStandardized);
  const minX = Math.min(-3, ...xs);
  const maxX = Math.max(3, ...xs);
  const minY = Math.min(-3, ...ys);
  const maxY = Math.max(3, ...ys);
  const padX = (maxX - minX) * 0.06;
  const padY = (maxY - minY) * 0.08;
  const xLo = minX - padX;
  const xHi = maxX + padX;
  const yLo = minY - padY;
  const yHi = maxY + padY;

  const w = 480;
  const h = 264;
  const pL = 48;
  const pR = 18;
  const pT = 16;
  const pB = 36;
  const iW = w - pL - pR;
  const iH = h - pT - pB;

  const toX = (v: number) => pL + ((v - xLo) / (xHi - xLo)) * iW;
  const toY = (v: number) => pT + ((yHi - v) / (yHi - yLo)) * iH;

  // Clip 45-degree normal reference line y = x to box
  const refStart = Math.max(xLo, yLo);
  const refEnd = Math.min(xHi, yHi);

  return (
    <div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label={`Normal Q-Q plot across ${result.n} observations with R squared ${result.rSquared?.toFixed(3) ?? 'unavailable'}`}
        onMouseLeave={() => {
          setHoverIdx(null);
          hideTooltip();
        }}
      >
        {/* Box border */}
        <rect
          x={pL}
          y={pT}
          width={iW}
          height={iH}
          fill="none"
          stroke="var(--hairline-strong)"
          strokeWidth={0.85}
        />

        {/* Zero axes */}
        <line
          x1={toX(0)}
          x2={toX(0)}
          y1={pT}
          y2={pT + iH}
          stroke="var(--hairline)"
          strokeDasharray="2 3"
        />
        <line
          x1={pL}
          x2={pL + iW}
          y1={toY(0)}
          y2={toY(0)}
          stroke="var(--hairline)"
          strokeDasharray="2 3"
        />

        {/* 45-degree Normal reference line */}
        {refEnd > refStart && (
          <line
            x1={toX(refStart)}
            y1={toY(refStart)}
            x2={toX(refEnd)}
            y2={toY(refEnd)}
            stroke="var(--alert)"
            strokeDasharray="4 3"
            strokeWidth={1.3}
          />
        )}

        {/* Hover crosshair */}
        {hoverIdx != null && pts[hoverIdx] && (
          <g>
            <line
              x1={toX(pts[hoverIdx].theoretical)}
              x2={toX(pts[hoverIdx].theoretical)}
              y1={pT}
              y2={pT + iH}
              stroke="var(--hairline-strong)"
              strokeDasharray="2 2"
            />
            <line
              x1={pL}
              x2={pL + iW}
              y1={toY(pts[hoverIdx].sampleStandardized)}
              y2={toY(pts[hoverIdx].sampleStandardized)}
              stroke="var(--hairline-strong)"
              strokeDasharray="2 2"
            />
          </g>
        )}

        {/* Empirical Q-Q dots */}
        {pts.map((pt, i) => {
          const cx = toX(pt.theoretical);
          const cy = toY(pt.sampleStandardized);
          const hovered = hoverIdx === i;
          const deviation = pt.sampleStandardized - pt.theoretical;
          const tip = {
            title: 'Empirical vs. Gaussian Quantile',
            subtitle: `R² = ${result.rSquared != null ? result.rSquared.toFixed(3) : '—'} · n = ${result.n.toLocaleString()}`,
            rows: [
              { label: 'Theoretical z', value: `${pt.theoretical >= 0 ? '+' : ''}${pt.theoretical.toFixed(2)}σ` },
              { label: 'Observed z', value: `${pt.sampleStandardized >= 0 ? '+' : ''}${pt.sampleStandardized.toFixed(2)}σ` },
              {
                label: 'Tail Deviation',
                value: `${deviation >= 0 ? '+' : ''}${deviation.toFixed(2)}σ`,
                tone: Math.abs(deviation) > 1 ? ('warn' as const) : ('neutral' as const),
              },
            ],
            context:
              Math.abs(pt.theoretical) >= 1.8 && Math.abs(deviation) > 0.5
                ? 'Extreme tail departs from the 45° Gaussian line, indicating heavier tail shocks than a normal bell curve.'
                : 'Point sits near the Gaussian reference line inside the distribution core.',
          };
          return (
            <circle
              key={i}
              cx={cx}
              cy={cy}
              r={hovered ? 4.2 : 2.1}
              fill={hovered ? 'var(--text)' : SERIES_PALETTE.strategy}
              fillOpacity={hovered ? 1 : 0.72}
              onMouseEnter={(e) => {
                setHoverIdx(i);
                showTooltip(e, tip);
              }}
              onMouseMove={(e) => moveTooltip(e, tip)}
            />
          );
        })}

        {/* Axis ticks & labels */}
        <text
          x={pL}
          y={h - 17}
          textAnchor="start"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          {xLo.toFixed(1)}σ
        </text>
        <text
          x={pL + iW / 2}
          y={h - 4}
          textAnchor="middle"
          fontSize="11"
          fill="var(--text-2)"
          fontFamily="var(--f-mono)"
        >
          Theoretical Normal Quantile (z)
        </text>
        <text
          x={pL + iW}
          y={h - 17}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          +{xHi.toFixed(1)}σ
        </text>

        <text
          x={pL - 8}
          y={pT + 6}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          +{yHi.toFixed(1)}
        </text>
        <text
          x={pL - 8}
          y={toY(0) + 4}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          0
        </text>
        <text
          x={pL - 8}
          y={pT + iH}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          {yLo.toFixed(1)}
        </text>
      </svg>
      <EditorialHoverTooltip tooltip={tooltip} />
    </div>
  );
}

function TailCell({
  label,
  termKey,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string;
  termKey?: string;
  value: string;
  sub: string;
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
}) {
  const color =
    tone === 'good'
      ? 'text-mint'
      : tone === 'warn'
        ? 'text-warn'
        : tone === 'bad'
          ? 'text-alert'
          : 'text-text';
  return (
    <div className="bg-surface p-3.5 space-y-1 min-w-0">
      <div className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
        <span className="truncate">{label}</span>
        {termKey && <GlossaryTerm termKey={termKey} iconOnly liveValue={value} />}
      </div>
      <div className={`font-mono text-lg font-medium tabular-nums leading-tight ${color}`}>
        {value}
      </div>
      <div className="font-mono text-[10.5px] text-text-2 truncate">{sub}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Additive v10.4 Validation Sub-Components (Warm Paper Hairline Grammar)
// ---------------------------------------------------------------------------

function BootstrapHistogramSvg({
  bins,
  observed,
  boundValue,
  boundLabel,
  xUnit,
  xAxisLabel,
  ariaLabel,
  tailTone = 'alert',
}: {
  bins: readonly BootstrapHistogramBin[];
  observed: number | null;
  boundValue: number | null;
  boundLabel: string;
  xUnit: string;
  xAxisLabel: string;
  ariaLabel: string;
  tailTone?: 'alert' | 'warn';
}) {
  if (bins.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-text-2">
        Insufficient bootstrap draws to render empirical histogram.
      </p>
    );
  }
  const w = 480;
  const h = 195;
  const pL = 38;
  const pR = 16;
  const pT = 22;
  const pB = 34;
  const iW = w - pL - pR;
  const iH = h - pT - pB;

  const minX = bins[0].binStart;
  const maxX = bins[bins.length - 1].binEnd;
  const spanX = Math.max(1e-6, maxX - minX);
  const maxFrac = Math.max(1e-6, ...bins.map((b) => b.fraction));

  const toX = (v: number) => pL + ((v - minX) / spanX) * iW;
  const toY = (frac: number) => pT + (1 - frac / maxFrac) * iH;
  const clampX = (x: number) => Math.max(pL, Math.min(w - pR, x));

  const tailColor = tailTone === 'alert' ? 'var(--alert)' : 'var(--warn)';

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label={ariaLabel}
    >
      {/* Baseline & horizontal guides */}
      {[0.25, 0.5, 0.75, 1].map((t) => {
        const y = pT + (1 - t) * iH;
        return (
          <line
            key={t}
            x1={pL}
            x2={w - pR}
            y1={y}
            y2={y}
            stroke="var(--hairline)"
            strokeDasharray="2 3"
          />
        );
      })}
      <line x1={pL} x2={w - pR} y1={pT + iH} y2={pT + iH} stroke="var(--hairline-strong)" />

      {/* 24 histogram bars */}
      {bins.map((b, i) => {
        const x0 = toX(b.binStart);
        const x1 = toX(b.binEnd);
        const barW = Math.max(1.5, x1 - x0 - 1.2);
        const y = toY(b.fraction);
        const barH = Math.max(0, pT + iH - y);
        return (
          <rect
            key={i}
            x={x0 + 0.6}
            y={y}
            width={barW}
            height={barH}
            fill={b.highlightTail ? tailColor : SERIES_PALETTE.strategy}
            fillOpacity={b.highlightTail ? 0.68 : 0.42}
            stroke={b.highlightTail ? tailColor : SERIES_PALETTE.strategy}
            strokeOpacity={0.7}
            strokeWidth={0.6}
          >
            <title>
              [{b.binStart.toFixed(2)}
              {xUnit}, {b.binEnd.toFixed(2)}
              {xUnit}]: {b.count} draws ({(b.fraction * 100).toFixed(1)}%)
            </title>
          </rect>
        );
      })}

      {/* Bound reference vertical dashed line */}
      {boundValue != null && Number.isFinite(boundValue) && boundValue >= minX && boundValue <= maxX && (
        <g>
          <line
            x1={clampX(toX(boundValue))}
            x2={clampX(toX(boundValue))}
            y1={pT - 4}
            y2={pT + iH}
            stroke="var(--alert)"
            strokeDasharray="3 3"
            strokeWidth={1.3}
          />
          <text
            x={clampX(toX(boundValue))}
            y={pT - 7}
            textAnchor={toX(boundValue) > pL + iW * 0.72 ? 'end' : 'middle'}
            fontSize="10"
            fontFamily="var(--f-mono)"
            fill="var(--alert)"
          >
            {boundLabel}
          </text>
        </g>
      )}

      {/* Observed vertical solid marker */}
      {observed != null && Number.isFinite(observed) && observed >= minX && observed <= maxX && (
        <g>
          <line
            x1={clampX(toX(observed))}
            x2={clampX(toX(observed))}
            y1={pT}
            y2={pT + iH}
            stroke="var(--text)"
            strokeWidth={1.8}
          />
          <text
            x={clampX(toX(observed)) + (toX(observed) > pL + iW * 0.75 ? -5 : 5)}
            y={pT + 11}
            textAnchor={toX(observed) > pL + iW * 0.75 ? 'end' : 'start'}
            fontSize="10"
            fontFamily="var(--f-mono)"
            fill="var(--text)"
          >
            Obs {observed.toFixed(2)}
            {xUnit}
          </text>
        </g>
      )}

      {/* Axis ticks */}
      <text
        x={pL}
        y={h - 17}
        textAnchor="start"
        fontSize="10"
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        {minX.toFixed(2)}
        {xUnit}
      </text>
      <text
        x={pL + iW / 2}
        y={h - 4}
        textAnchor="middle"
        fontSize="10.5"
        fontFamily="var(--f-mono)"
        fill="var(--text-2)"
      >
        {xAxisLabel}
      </text>
      <text
        x={w - pR}
        y={h - 17}
        textAnchor="end"
        fontSize="10"
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        {maxX.toFixed(2)}
        {xUnit}
      </text>
      <text
        x={pL - 5}
        y={pT + 5}
        textAnchor="end"
        fontSize="9.5"
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        {(maxFrac * 100).toFixed(0)}%
      </text>
      <text
        x={pL - 5}
        y={pT + iH}
        textAnchor="end"
        fontSize="9.5"
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        0%
      </text>
    </svg>
  );
}

function BootstrapDistributionsPanel({ dist }: { dist: BootstrapDistributionsResult }) {
  return (
    <div className="space-y-5" data-testid="ch4-bootstrap-distributions">
      {/* 8-Cell Politis-Romano Stationary Bootstrap Summary Strip */}
      <EditorialBand cols={4} hairlineGrid className="font-mono text-[11px] tabular-nums">
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Observed Sharpe</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {fmtNum(dist.observedSharpe, 3)}
          </div>
          <div className="text-[9.5px] text-text-3">Aligned discovery daily</div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Bootstrap Mean</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {fmtNum(dist.bootstrapMean, 3)}
          </div>
          <div className="text-[9.5px] text-text-3">Std {fmtNum(dist.bootstrapStd, 3)}</div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Bias (Obs − Mean)</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {dist.bias != null ? `${dist.bias >= 0 ? '+' : ''}${dist.bias.toFixed(3)}` : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">Small-sample shift</div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Sharpe CI (Fixed-Std)</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {dist.ciLower != null && dist.ciUpper != null
              ? `[${dist.ciLower.toFixed(2)}, ${dist.ciUpper.toFixed(2)}]`
              : '—'}
          </div>
          <div className="text-[9.5px]">
            <StatusWord tone={dist.ciExcludesZero ? 'good' : 'bad'}>
              {dist.ciExcludesZero ? 'Excludes 0.00' : 'Crosses 0.00'}
            </StatusWord>
          </div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Optimal Block Length</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            L = {dist.optimalBlockLength} bars
          </div>
          <div className="text-[9.5px] text-text-3">
            n^(1/3), n = {dist.nObs.toLocaleString()}
          </div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Replicates (B)</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {dist.nReplicates.toLocaleString()}
          </div>
          <div className="text-[9.5px] text-text-3">
            {dist.source === 'engine' ? 'Engine hydrated' : 'Stationary block draws'}
          </div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">P(Sharpe* ≤ 0)</div>
          <div
            className={`mt-0.5 text-sm font-medium ${
              dist.probSharpeLeZero != null && dist.probSharpeLeZero <= 0.05
                ? 'text-mint'
                : 'text-alert'
            }`}
          >
            {dist.probSharpeLeZero != null ? `${(dist.probSharpeLeZero * 100).toFixed(1)}%` : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">
            {dist.pValueOneSidedGt != null
              ? `HAC 1-sided p = ${dist.pValueOneSidedGt.toFixed(4)}`
              : 'Non-positive replicate share'}
          </div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Max DD 95% Upper Bound</div>
          <div className="mt-0.5 text-sm font-medium text-alert">
            {dist.maxDdCiUpper95Pct != null ? `-${dist.maxDdCiUpper95Pct.toFixed(2)}%` : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">
            Percentile 1-sided 95% (P5/P95 = central 90%) · Obs{' '}
            {dist.observedMaxDdPct != null ? `-${dist.observedMaxDdPct.toFixed(2)}%` : '—'}
          </div>
        </div>
      </EditorialBand>

      {/* Paired 24-Bin Sharpe & Max Drawdown Empirical Histograms */}
      <EditorialBand cols={2} gap="wide">
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2 font-mono text-[10.5px] text-text-2">
            <span className="uppercase tracking-[0.04em] text-text">
              Bootstrapped Sharpe Ratio Distribution (24 Bins)
            </span>
            <span className="tabular-nums text-alert">
              Tail ≤ 0:{' '}
              {dist.probSharpeLeZero != null ? `${(dist.probSharpeLeZero * 100).toFixed(1)}%` : '—'}
            </span>
          </div>
          <BootstrapHistogramSvg
            bins={dist.sharpeHistogram}
            observed={dist.observedSharpe}
            boundValue={0}
            boundLabel="0.00"
            xUnit=""
            xAxisLabel="Bootstrapped Annualized Sharpe Ratio"
            ariaLabel="24-bin empirical histogram of bootstrapped Sharpe Ratio with non-positive tail highlighted"
            tailTone="alert"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2 font-mono text-[10.5px] text-text-2">
            <span className="uppercase tracking-[0.04em] text-text">
              In-Period Max Drawdown Distribution (24 Bins, Percent Scale)
            </span>
            <span className="tabular-nums text-alert">
              One-Sided 95% Bound:{' '}
              {dist.maxDdCiUpper95Pct != null ? `-${dist.maxDdCiUpper95Pct.toFixed(2)}%` : '—'}
            </span>
          </div>
          <BootstrapHistogramSvg
            bins={dist.maxDdHistogram}
            observed={dist.observedMaxDdPct}
            boundValue={dist.maxDdCiUpper95Pct}
            boundLabel={`P95 (${dist.maxDdCiUpper95Pct != null ? dist.maxDdCiUpper95Pct.toFixed(2) : '—'}%)`}
            xUnit="%"
            xAxisLabel="In-Period Bootstrapped Maximum Drawdown (%)"
            ariaLabel="24-bin empirical histogram of in-period bootstrapped maximum drawdown in percent with percentile one-sided 95% upper bound"
            tailTone="alert"
          />
        </div>
      </EditorialBand>
    </div>
  );
}

function InPeriodMultiPathMcPanel({ result }: { result: InPeriodMcSamplePathsResult }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { tooltip, showTooltip, hideTooltip } = useFloatingTooltip();

  if (result.points.length < 2) {
    return (
      <p className="py-8 text-center text-xs text-text-2">
        No in-period Monte Carlo fan points available for multi-path rendering.
      </p>
    );
  }

  const pts = result.points;
  const lastIdx = pts.length - 1;
  const w = 640;
  const h = 250;
  const pL = 52;
  const pR = 16;
  const pT = 18;
  const pB = 30;
  const iW = w - pL - pR;
  const iH = h - pT - pB;

  let yMin = Number.POSITIVE_INFINITY;
  let yMax = Number.NEGATIVE_INFINITY;
  for (const pt of pts) {
    yMin = Math.min(yMin, pt.p1, pt.observed);
    yMax = Math.max(yMax, pt.p99, pt.observed);
  }
  for (const path of result.samplePaths) {
    for (const v of path) {
      if (v < yMin) yMin = v;
      if (v > yMax) yMax = v;
    }
  }
  const pad = Math.max(0.004, (yMax - yMin) * 0.06);
  yMin -= pad;
  yMax += pad;
  const spanY = Math.max(1e-6, yMax - yMin);

  const toX = (idx: number) => pL + (idx / Math.max(1, lastIdx)) * iW;
  const toY = (v: number) => pT + (1 - (v - yMin) / spanY) * iH;

  // Build SVG band path from downsampled indices for compact crisp SVG
  const idxs = result.sampleIndices;
  const bandPath = (loKey: 'p1' | 'p5' | 'p25', hiKey: 'p99' | 'p95' | 'p75') => {
    const top = idxs
      .map((idx, k) => `${k === 0 ? 'M' : 'L'}${toX(idx).toFixed(1)},${toY(pts[idx][hiKey]).toFixed(1)}`)
      .join(' ');
    const bot = [...idxs]
      .reverse()
      .map((idx) => `L${toX(idx).toFixed(1)},${toY(pts[idx][loKey]).toFixed(1)}`)
      .join(' ');
    return `${top} ${bot} Z`;
  };
  const linePath = (key: 'p50' | 'observed') =>
    idxs
      .map((idx, k) => `${k === 0 ? 'M' : 'L'}${toX(idx).toFixed(1)},${toY(pts[idx][key]).toFixed(1)}`)
      .join(' ');

  // Terminal histogram SVG helper
  const hist = result.terminalHistogram;
  const histW = 340;
  const histH = 250;
  const hpL = 36;
  const hpR = 14;
  const hpT = 22;
  const hpB = 34;
  const hiW = histW - hpL - hpR;
  const hiH = histH - hpT - hpB;
  const hMin = hist.length > 0 ? hist[0].binStart : -5;
  const hMax = hist.length > 0 ? hist[hist.length - 1].binEnd : 10;
  const hSpan = Math.max(1e-6, hMax - hMin);
  const hMaxFrac = Math.max(1e-6, ...hist.map((b) => b.fraction));
  const hToX = (v: number) => hpL + ((v - hMin) / hSpan) * hiW;
  const hToY = (f: number) => hpT + (1 - f / hMaxFrac) * hiH;
  const hClampX = (x: number) => Math.max(hpL, Math.min(histW - hpR, x));

  const handleFanMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * w;
    const frac = Math.max(0, Math.min(1, (svgX - pL) / iW));
    const idx = Math.round(frac * lastIdx);
    const pt = pts[idx];
    if (!pt) return;
    setHoverIdx(idx);
    showTooltip(e, {
      title: `Bar #${pt.bar}${pt.date ? ` · ${pt.date}` : ''}`,
      subtitle: pt.isOutsideP5P95
        ? 'Outside expected range (beyond 5th–95th band)'
        : 'Inside 5th–95th resampled range',
      rows: [
        {
          label: 'Observed Return',
          value: fmtPct((pt.observed - 1) * 100, 2),
          tone: pt.isOutsideP5P95 ? 'warn' : pt.observed >= 1 ? 'good' : 'bad',
        },
        { label: 'Median (50th)', value: fmtPct((pt.p50 - 1) * 100, 2) },
        {
          label: 'Inner Band (25th–75th)',
          value: `${fmtPct((pt.p25 - 1) * 100, 1)} to ${fmtPct((pt.p75 - 1) * 100, 1)}`,
        },
        {
          label: 'Outer Band (5th–95th)',
          value: `${fmtPct((pt.p5 - 1) * 100, 1)} to ${fmtPct((pt.p95 - 1) * 100, 1)}`,
        },
      ],
      context: pt.isOutsideP5P95
        ? 'Outside expected range — observed trajectory sits beyond the 5th–95th percentile resampled corridor.'
        : 'Observed equity tracks inside the expected stationary block-bootstrap dispersion corridor.',
    });
  };

  return (
    <div className="space-y-4" data-testid="ch4-mc-multipath">
      {/* Top 4-KPI readout strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Observed Terminal Return</div>
          <div
            className={`mt-0.5 text-sm font-medium ${
              (result.observedTerminalReturnPct ?? 0) >= 0 ? 'text-mint' : 'text-alert'
            }`}
          >
            {fmtPct(result.observedTerminalReturnPct, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">
            Bar {pts[0].bar} → {pts[lastIdx].bar} ({result.horizonBars} bars)
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Resampled Median (50th)</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {fmtPct(result.medianTerminalReturnPct, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">
            5th–95th: {fmtPct(result.p5TerminalReturnPct, 1)} to{' '}
            {fmtPct(result.p95TerminalReturnPct, 1)}
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Observed Percentile Rank</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {result.observedPercentileRank != null
              ? `${result.observedPercentileRank.toFixed(1)}th pct`
              : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">
            vs. {result.nTerminalDraws.toLocaleString()} simulated paths
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Range Status</div>
          <div className="mt-0.5">
            <StatusWord tone={result.outsideExpectedRange ? 'warn' : 'good'}>
              {result.outsideExpectedRange ? 'Outside expected range' : 'Inside 5th–95th range'}
            </StatusWord>
          </div>
          <div className="text-[9.5px] text-text-3">
            {result.pctBarsOutsideP5P95.toFixed(1)}% of bars outside 5th–95th
          </div>
        </div>
      </div>

      {/* Multi-Path Shaded Fan + Terminal Histogram side-by-side */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-text-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>{result.nSamplePaths} Politis–Romano trajectories</span>
              <span>Bands: 1st–99th · 5th–95th · 25th–75th</span>
              <span className="font-medium text-text">Bold: Observed</span>
            </div>
            {result.outsideExpectedRange && (
              <StatusWord tone="warn">Outside expected range</StatusWord>
            )}
          </div>

          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label={`In-period multi-path shaded Monte Carlo fan across ${result.horizonBars} trading bars with ${result.nSamplePaths} sample trajectories`}
            onMouseMove={handleFanMouseMove}
            onMouseLeave={() => {
              setHoverIdx(null);
              hideTooltip();
            }}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const v = yMin + t * spanY;
              const y = toY(v);
              return (
                <g key={t}>
                  <line
                    x1={pL}
                    x2={w - pR}
                    y1={y}
                    y2={y}
                    stroke="var(--hairline)"
                    strokeDasharray="2 3"
                  />
                  <text
                    x={pL - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9.5"
                    fontFamily="var(--f-mono)"
                    fill="var(--text-3)"
                  >
                    {`${(v - 1) * 100 >= 0 ? '+' : ''}${((v - 1) * 100).toFixed(1)}%`}
                  </text>
                </g>
              );
            })}

            {/* Start 0% baseline */}
            <line
              x1={pL}
              x2={w - pR}
              y1={toY(1.0)}
              y2={toY(1.0)}
              stroke="var(--hairline-strong)"
              strokeDasharray="3 3"
            />

            {/* Shaded P1-P99, P5-P95, P25-P75 bands */}
            <path d={bandPath('p1', 'p99')} fill={SERIES_PALETTE.strategy} fillOpacity={0.07} />
            <path d={bandPath('p5', 'p95')} fill={SERIES_PALETTE.strategy} fillOpacity={0.13} />
            <path d={bandPath('p25', 'p75')} fill={SERIES_PALETTE.strategy} fillOpacity={0.22} />

            {/* ~80 individual Politis–Romano trajectories */}
            {result.samplePaths.map((traj, pi) => {
              const d = traj
                .map((v, k) => `${k === 0 ? 'M' : 'L'}${toX(idxs[k]).toFixed(1)},${toY(v).toFixed(1)}`)
                .join(' ');
              return (
                <path
                  key={pi}
                  d={d}
                  fill="none"
                  stroke={SERIES_PALETTE.strategy}
                  strokeOpacity={0.12}
                  strokeWidth={0.7}
                />
              );
            })}

            {/* Dashed P50 median */}
            <path
              d={linePath('p50')}
              fill="none"
              stroke="var(--text-2)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />

            {/* Bold Observed trajectory */}
            <path
              d={linePath('observed')}
              fill="none"
              stroke={result.outsideExpectedRange ? 'var(--warn)' : 'var(--text)'}
              strokeWidth={2.4}
            />

            {/* Endpoint marker */}
            <circle
              cx={toX(lastIdx)}
              cy={toY(pts[lastIdx].observed)}
              r={3.8}
              fill={result.outsideExpectedRange ? 'var(--warn)' : 'var(--text)'}
              stroke="var(--surface)"
              strokeWidth={1.5}
            />

            {/* Hover crosshair */}
            {hoverIdx != null && pts[hoverIdx] && (
              <g>
                <line
                  x1={toX(hoverIdx)}
                  x2={toX(hoverIdx)}
                  y1={pT}
                  y2={pT + iH}
                  stroke="var(--text-2)"
                  strokeDasharray="2 2"
                />
                <circle
                  cx={toX(hoverIdx)}
                  cy={toY(pts[hoverIdx].observed)}
                  r={4.2}
                  fill={pts[hoverIdx].isOutsideP5P95 ? 'var(--warn)' : SERIES_PALETTE.strategy}
                  stroke="var(--surface)"
                  strokeWidth={1.5}
                />
              </g>
            )}

            {/* X-axis ticks */}
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const idx = Math.round(t * lastIdx);
              return (
                <text
                  key={t}
                  x={toX(idx)}
                  y={h - 9}
                  textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
                  fontSize="9.5"
                  fontFamily="var(--f-mono)"
                  fill="var(--text-3)"
                >
                  {pts[idx]?.date ? pts[idx].date!.slice(0, 7) : `Bar ${idx}`}
                </text>
              );
            })}
          </svg>
          <EditorialHoverTooltip tooltip={tooltip} />
        </div>

        {/* Historical Terminal Return Histogram */}
        <div className="xl:col-span-4 space-y-2">
          <div className="flex items-baseline justify-between gap-2 font-mono text-[10px] text-text-2">
            <span className="uppercase tracking-[0.04em] text-text">
              Terminal Return Histogram ({result.horizonBars}b)
            </span>
            <span className="tabular-nums">
              {result.observedPercentileRank != null
                ? `${result.observedPercentileRank.toFixed(1)}th pct`
                : '—'}
            </span>
          </div>
          {hist.length === 0 ? (
            <p className="py-10 text-center text-xs text-text-2">
              Terminal histogram unavailable.
            </p>
          ) : (
            <svg
              viewBox={`0 0 ${histW} ${histH}`}
              className="w-full h-auto block select-none"
              role="img"
              aria-label={`Historical terminal return histogram across ${result.nTerminalDraws} draws with observed percentile rank ${result.observedPercentileRank?.toFixed(1) ?? 'unavailable'}`}
            >
              <line
                x1={hpL}
                x2={histW - hpR}
                y1={hpT + hiH}
                y2={hpT + hiH}
                stroke="var(--hairline-strong)"
              />
              {hist.map((b, i) => {
                const x0 = hToX(b.binStart);
                const x1 = hToX(b.binEnd);
                const bw = Math.max(1.5, x1 - x0 - 1);
                const y = hToY(b.fraction);
                const bh = Math.max(0, hpT + hiH - y);
                const isNeg = b.binEnd <= 0;
                return (
                  <rect
                    key={i}
                    x={x0 + 0.5}
                    y={y}
                    width={bw}
                    height={bh}
                    fill={isNeg ? 'var(--alert)' : SERIES_PALETTE.strategy}
                    fillOpacity={isNeg ? 0.55 : 0.42}
                  >
                    <title>
                      [{b.binStart.toFixed(1)}%, {b.binEnd.toFixed(1)}%]: {b.count} paths (
                      {(b.fraction * 100).toFixed(1)}%)
                    </title>
                  </rect>
                );
              })}

              {/* Median vertical dashed line */}
              {result.medianTerminalReturnPct != null && (
                <line
                  x1={hClampX(hToX(result.medianTerminalReturnPct))}
                  x2={hClampX(hToX(result.medianTerminalReturnPct))}
                  y1={hpT}
                  y2={hpT + hiH}
                  stroke="var(--text-2)"
                  strokeDasharray="3 2"
                  strokeWidth={1.3}
                />
              )}

              {/* Observed vertical solid line */}
              {result.observedTerminalReturnPct != null && (
                <g>
                  <line
                    x1={hClampX(hToX(result.observedTerminalReturnPct))}
                    x2={hClampX(hToX(result.observedTerminalReturnPct))}
                    y1={hpT - 4}
                    y2={hpT + hiH}
                    stroke={result.outsideExpectedRange ? 'var(--warn)' : 'var(--text)'}
                    strokeWidth={2}
                  />
                  <text
                    x={hClampX(hToX(result.observedTerminalReturnPct))}
                    y={hpT - 7}
                    textAnchor={
                      hToX(result.observedTerminalReturnPct) > hpL + hiW * 0.65 ? 'end' : 'middle'
                    }
                    fontSize="10"
                    fontFamily="var(--f-mono)"
                    fill={result.outsideExpectedRange ? 'var(--warn)' : 'var(--text)'}
                  >
                    Obs {fmtPct(result.observedTerminalReturnPct, 1)}
                  </text>
                </g>
              )}

              <text
                x={hpL}
                y={histH - 16}
                textAnchor="start"
                fontSize="9.5"
                fontFamily="var(--f-mono)"
                fill="var(--text-3)"
              >
                {hMin.toFixed(1)}%
              </text>
              <text
                x={hpL + hiW / 2}
                y={histH - 4}
                textAnchor="middle"
                fontSize="10"
                fontFamily="var(--f-mono)"
                fill="var(--text-2)"
              >
                Terminal Return (%)
              </text>
              <text
                x={histW - hpR}
                y={histH - 16}
                textAnchor="end"
                fontSize="9.5"
                fontFamily="var(--f-mono)"
                fill="var(--text-3)"
              >
                +{hMax.toFixed(1)}%
              </text>
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}

function NullBenchmarkVsStressPanel({
  nullBenchmark,
  stressBranches,
  observedSharpe,
}: {
  nullBenchmark: NullBenchmarkSnapshot | null;
  stressBranches: StressBranchesSnapshot | null;
  observedSharpe: number | null;
}) {
  const isNonInferential = Boolean(
    nullBenchmark &&
      (nullBenchmark.inferential === false ||
        nullBenchmark.non_inferential === true ||
        nullBenchmark.p_value == null ||
        !Number.isFinite(nullBenchmark.p_value)),
  );
  const effectiveObsSharpe =
    nullBenchmark?.observed_sharpe != null && Number.isFinite(nullBenchmark.observed_sharpe)
      ? nullBenchmark.observed_sharpe
      : observedSharpe;

  const nullHistBins = useMemo<BootstrapHistogramBin[]>(() => {
    if (!nullBenchmark) return [];
    const obs =
      nullBenchmark.observed_sharpe != null && Number.isFinite(nullBenchmark.observed_sharpe)
        ? nullBenchmark.observed_sharpe
        : null;
    if (nullBenchmark.null_sharpe_histogram && nullBenchmark.null_sharpe_histogram.length > 0) {
      return nullBenchmark.null_sharpe_histogram.map((b) => ({
        binStart: b.bin_start,
        binEnd: b.bin_end,
        mid: (b.bin_start + b.bin_end) / 2,
        count: b.count,
        fraction: b.fraction,
        highlightTail: obs != null && b.bin_start >= obs - 1e-9,
      }));
    }
    if (nullBenchmark.null_sharpes && nullBenchmark.null_sharpes.length >= 4) {
      const vals = nullBenchmark.null_sharpes.filter((v) => Number.isFinite(v));
      if (vals.length < 4) return [];
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals, obs ?? vals[0]);
      const span = Math.max(0.1, maxV - minV);
      const k = 20;
      const w = span / k;
      const counts = new Array<number>(k).fill(0);
      for (const v of vals) {
        const idx = Math.max(0, Math.min(k - 1, Math.floor((v - minV) / w)));
        counts[idx] += 1;
      }
      return counts.map((count, i) => ({
        binStart: minV + i * w,
        binEnd: minV + (i + 1) * w,
        mid: minV + (i + 0.5) * w,
        count,
        fraction: count / vals.length,
        highlightTail: obs != null && minV + i * w >= obs - 1e-9,
      }));
    }
    return [];
  }, [nullBenchmark]);

  const variantRows = useMemo(() => {
    if (!nullBenchmark?.variants) return [];
    return Array.isArray(nullBenchmark.variants)
      ? nullBenchmark.variants
      : Object.values(nullBenchmark.variants);
  }, [nullBenchmark]);

  const branches = useMemo(
    () => stressBranches?.branch_summaries ?? [],
    [stressBranches?.branch_summaries],
  );
  const positiveBranches = branches.filter((b) => b.sharpe > 0).length;
  const medianStressSharpe = useMemo(() => {
    if (
      stressBranches?.quantiles?.sharpe_p50 != null &&
      Number.isFinite(stressBranches.quantiles.sharpe_p50)
    ) {
      return stressBranches.quantiles.sharpe_p50;
    }
    const vals = branches
      .map((b) => b.sharpe)
      .filter((v) => Number.isFinite(v))
      .sort((a, b) => a - b);
    if (vals.length === 0) return null;
    const mid = Math.floor(vals.length / 2);
    return vals.length % 2 === 1 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
  }, [stressBranches?.quantiles?.sharpe_p50, branches]);

  const p5StressReturnPct = useMemo(() => {
    const q = stressBranches?.quantiles;
    if (q?.return_p05 != null && Number.isFinite(q.return_p05)) return q.return_p05;
    if (q?.p5 != null && Number.isFinite(q.p5)) return q.p5 * 100;
    const vals = branches
      .map((b) => b.final_return_pct)
      .filter((v) => Number.isFinite(v))
      .sort((a, b) => a - b);
    if (vals.length === 0) return null;
    const pos = 0.05 * (vals.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(vals.length - 1, lo + 1);
    return vals[lo] * (1 - (pos - lo)) + vals[hi] * (pos - lo);
  }, [stressBranches?.quantiles, branches]);
  const benchmarkTypeLabel =
    nullBenchmark?.benchmark_type === 'strategy_circular_shift_timing'
      ? 'Strategy Circular-Shift Timing Null'
      : 'Layer-2 Zero-Edge Null Benchmark';

  return (
    <div
      className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
      data-testid="ch4-null-vs-stress"
    >
      {/* Left 7 cols: Layer-2 Strategy Circular-Shift Timing Null Benchmark */}
      <div className="lg:col-span-7 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-hairline">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-text">
              {benchmarkTypeLabel}
            </span>
            {nullBenchmark?.benchmark_type && (
              <span className="font-mono text-[9.5px] text-text-3">
                ({nullBenchmark.benchmark_type})
              </span>
            )}
          </div>
          {nullBenchmark ? (
            isNonInferential ? (
              <StatusWord tone="warn">Non-Inferential (Diagnostic Only)</StatusWord>
            ) : (
              <StatusWord tone={nullBenchmark.significant_at_95pct ? 'good' : 'bad'}>
                {nullBenchmark.significant_at_95pct ? 'Significant (p < 0.05)' : 'Not Significant'}
              </StatusWord>
            )
          ) : (
            <StatusWord tone="muted">Awaiting Layer-2 Null Artifact</StatusWord>
          )}
        </div>

        {nullBenchmark ? (
          <div className="space-y-4">
            {isNonInferential && (
              <EditorialNote label="Non-inferential null state:" tone="warn">
                {nullBenchmark.production_fitting_bias_note ??
                  nullBenchmark.method_note ??
                  'This null benchmark artifact is flagged non-inferential; no empirical p-value or 95% significance claim is displayed.'}
              </EditorialNote>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">Empirical p-value</div>
                {isNonInferential ? (
                  <div className="mt-0.5 text-sm font-medium text-text-2">Non-inferential</div>
                ) : (
                  <div
                    className={`mt-0.5 text-sm font-medium ${
                      (nullBenchmark.p_value ?? 1) < 0.05 ? 'text-mint' : 'text-alert'
                    }`}
                  >
                    {nullBenchmark.p_value != null ? nullBenchmark.p_value.toFixed(4) : '—'}
                  </div>
                )}
                <div className="text-[9.5px] text-text-3">
                  N = {nullBenchmark.n_simulations.toLocaleString()} shifts
                  {nullBenchmark.entry_prob != null
                    ? ` · entry ${(nullBenchmark.entry_prob * 100).toFixed(1)}%`
                    : ''}
                </div>
              </div>
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">Null z-score / Rank</div>
                <div className="mt-0.5 text-sm font-medium text-text">
                  {!isNonInferential && nullBenchmark.z_score != null
                    ? `${nullBenchmark.z_score.toFixed(2)}σ`
                    : '—'}
                </div>
                <div className="text-[9.5px] text-text-3">
                  Obs {fmtNum(effectiveObsSharpe, 3)}
                  {!isNonInferential && nullBenchmark.observed_percentile_rank != null
                    ? ` · ${nullBenchmark.observed_percentile_rank.toFixed(1)}th pct`
                    : ''}
                </div>
              </div>
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">Null Mean ± Std</div>
                <div className="mt-0.5 text-sm font-medium text-text">
                  {nullBenchmark.null_sharpe_mean != null && nullBenchmark.null_sharpe_std != null
                    ? `${nullBenchmark.null_sharpe_mean.toFixed(3)} ± ${nullBenchmark.null_sharpe_std.toFixed(3)}`
                    : '—'}
                </div>
                <div className="text-[9.5px] text-text-3">
                  {nullBenchmark.seed != null ? `Seed ${nullBenchmark.seed}` : 'Zero-edge baseline'}
                </div>
              </div>
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">95th-Pct Null Sharpe</div>
                <div className="mt-0.5 text-sm font-medium text-text">
                  {fmtNum(nullBenchmark.null_sharpe_95th, 3)}
                </div>
                <div className="text-[9.5px] text-text-3">
                  {isNonInferential
                    ? 'Diagnostic only'
                    : effectiveObsSharpe != null && nullBenchmark.null_sharpe_95th != null
                      ? effectiveObsSharpe > nullBenchmark.null_sharpe_95th
                        ? 'Observed clears 95th'
                        : 'Below 95th threshold'
                      : '—'}
                </div>
              </div>
            </div>

            {!isNonInferential && nullBenchmark.production_fitting_bias_note && (
              <EditorialNote label="Fitting bias note:" tone="warn">
                {nullBenchmark.production_fitting_bias_note}
              </EditorialNote>
            )}

            {nullHistBins.length > 0 && (
              <BootstrapHistogramSvg
                bins={nullHistBins}
                observed={effectiveObsSharpe}
                boundValue={nullBenchmark.null_sharpe_95th}
                boundLabel={`Null 95th (${fmtNum(nullBenchmark.null_sharpe_95th, 2)})`}
                xUnit=""
                xAxisLabel={
                  nullBenchmark.benchmark_type === 'strategy_circular_shift_timing'
                    ? 'Circular-Shift Timing Null Sharpe Distribution'
                    : 'Layer-2 Null Sharpe Distribution'
                }
                ariaLabel="Layer-2 null Sharpe distribution with observed Sharpe and 95th percentile threshold"
                tailTone="warn"
              />
            )}

            {variantRows.length > 0 && (
              <div className="er-table-scroll overflow-x-auto border-y border-hairline">
                <table className="w-full border-collapse font-mono text-[10.5px] tabular-nums">
                  <thead>
                    <tr className="border-b border-hairline-strong text-text-2">
                      <th className="sticky left-0 bg-surface py-1.5 pr-2 text-left font-normal">
                        Null Variant
                      </th>
                      <th className="py-1.5 px-2 text-right font-normal">Real Sharpe</th>
                      <th className="py-1.5 px-2 text-right font-normal">Null Mean ± Std</th>
                      <th className="py-1.5 px-2 text-right font-normal">p-value</th>
                      <th className="py-1.5 pl-2 text-right font-normal">95% Sig.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {variantRows.map((v, idx) => (
                      <tr key={v.variant_code ?? idx}>
                        <td className="sticky left-0 bg-surface py-1.5 pr-2 text-text">
                          {v.variant_name}
                        </td>
                        <td className="py-1.5 px-2 text-right text-text">
                          {fmtNum(v.observed_sharpe ?? v.real_sharpe, 3)}
                        </td>
                        <td className="py-1.5 px-2 text-right text-text-2">
                          {v.null_sharpe_mean.toFixed(3)} ± {v.null_sharpe_std.toFixed(3)}
                        </td>
                        <td className="py-1.5 px-2 text-right text-text">
                          {v.p_value != null ? v.p_value.toFixed(4) : '—'}
                        </td>
                        <td className="py-1.5 pl-2 text-right">
                          {v.p_value == null ? (
                            <StatusWord tone="muted">Non-Inferential</StatusWord>
                          ) : (
                            <StatusWord tone={v.significant_at_95pct ? 'good' : 'bad'}>
                              {v.significant_at_95pct ? 'Yes' : 'No'}
                            </StatusWord>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <p className="text-[10.5px] text-text-3 leading-relaxed border-t border-hairline pt-2">
              Legacy retired notice: unset passport defaults (
              <span className="font-mono text-text-2">mc_variant_a..d = 1.0</span>) are withheld,
              and the legacy generic coin-flip benchmark (
              <span className="font-mono text-text-2">generic_coin_flip_audit</span>) is
              retired/non-inferential — distinct from Layer-3 24-world warped stress.
            </p>
          </div>
        ) : (
          <div className="space-y-3 border-y border-hairline py-4 text-xs text-text-2">
            <EditorialNote label="Statistical honesty disclosure:" tone="warn">
              Retired legacy passport fields (
              <span className="font-mono text-text">mc_variant_a..d = 1.0</span>) are unset
              placeholder defaults and are strictly withheld — never presented as test p-values. The
              legacy generic coin-flip benchmark (
              <span className="font-mono text-text">generic_coin_flip_audit</span>) is
              retired/non-inferential. This panel hydrates automatically when engine timing-null
              output (<span className="font-mono text-text">null_benchmark.json</span> or{' '}
              <span className="font-mono text-text">/null-benchmark</span>) is attached.
            </EditorialNote>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-hairline border border-hairline font-mono text-[10.5px] tabular-nums">
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">Observed Sharpe</div>
                <div className="text-text font-medium mt-0.5">{fmtNum(observedSharpe, 3)}</div>
              </div>
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">Null 95th Sharpe</div>
                <div className="text-text-3 mt-0.5">Not hydrated</div>
              </div>
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">Empirical p-value</div>
                <div className="text-text-3 mt-0.5">Not hydrated</div>
              </div>
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">Null z-score</div>
                <div className="text-text-3 mt-0.5">Not hydrated</div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right 5 cols: Layer-3 24-World Warped Stress Comparison */}
      <div className="lg:col-span-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-hairline">
          <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-text">
            Layer-3 24-World Warped Stress ({branches.length} Worlds)
          </span>
          {stressBranches?.warped_stress_passed != null ? (
            <StatusWord tone={stressBranches.warped_stress_passed ? 'good' : 'bad'}>
              {stressBranches.warped_stress_passed ? 'Stress Cleared' : 'Stress Caution'}
            </StatusWord>
          ) : (
            <StatusWord tone="muted">Unavailable</StatusWord>
          )}
        </div>

        {branches.length === 0 ? (
          <p className="py-6 text-xs text-text-2">
            No 24-world warped stress branches attached to this snapshot.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">Positive Worlds</div>
                <div className="mt-0.5 text-sm font-medium text-text">
                  {positiveBranches}/{branches.length}
                </div>
              </div>
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">Median Sharpe</div>
                <div className="mt-0.5 text-sm font-medium text-text">
                  {fmtNum(medianStressSharpe, 2)}
                </div>
              </div>
              <div className="bg-surface p-2.5">
                <div className="text-[9.5px] uppercase text-text-3">P5 Stress Return</div>
                <div className="mt-0.5 text-sm font-medium text-alert">
                  {fmtPct(p5StressReturnPct, 2)}
                </div>
              </div>
            </div>

            <div className="er-table-scroll max-h-[210px] overflow-auto border-y border-hairline">
              <table className="w-full border-collapse font-mono text-[10.5px] tabular-nums">
                <thead className="sticky top-0 bg-surface border-b border-hairline-strong text-text-2">
                  <tr>
                    <th className="py-1.5 pr-2 text-left font-normal">World</th>
                    <th className="py-1.5 px-2 text-right font-normal">Sharpe</th>
                    <th className="py-1.5 px-2 text-right font-normal">Return</th>
                    <th className="py-1.5 px-2 text-right font-normal">Max DD</th>
                    <th className="py-1.5 pl-2 text-right font-normal">Trades</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {branches.map((b) => (
                    <tr key={b.branch_idx}>
                      <td className="py-1 pr-2 text-text-2">W{b.branch_idx + 1}</td>
                      <td
                        className={`py-1 px-2 text-right font-medium ${
                          b.sharpe >= 0 ? 'text-mint' : 'text-alert'
                        }`}
                      >
                        {b.sharpe.toFixed(2)}
                      </td>
                      <td className="py-1 px-2 text-right text-text">
                        {fmtPct(b.final_return_pct, 2)}
                      </td>
                      <td className="py-1 px-2 text-right text-alert">
                        -{Math.abs(b.max_dd_pct).toFixed(2)}%
                      </td>
                      <td className="py-1 pl-2 text-right text-text-2">{b.trades}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[10.5px] text-text-2 leading-relaxed">
              Deformed-bar stress tests execution robustness under warped volatility/gaps (fill
              mode: <span className="font-mono text-text">{stressBranches?.fill_mode ?? 'standard'}</span>) —
              complementary to, not a substitute for, zero-edge Layer-2 Martingale Null testing.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function CpcvMultiPathSuitePanel({
  bundle,
  mode,
  fullCpcvPaths,
  perRegimeWinRates,
}: {
  bundle: EquityReportBundle;
  mode: CpcvFanMode;
  fullCpcvPaths: number;
  perRegimeWinRates: PerRegimePathWinRatesResult;
}) {
  const p = bundle.passport;
  const cd = bundle.chartData;
  const expCpcv = bundle.exportValidation?.cpcv ?? null;

  const sharpes = useMemo(
    () => expCpcv?.path_sharpes ?? p?.sharpe_distribution ?? [],
    [expCpcv?.path_sharpes, p?.sharpe_distribution],
  );
  const sortedSharpes = useMemo(() => [...sharpes].sort((a, b) => a - b), [sharpes]);
  const quantileAt = (q: number): number | null => {
    if (sortedSharpes.length === 0) return null;
    const pos = q * (sortedSharpes.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(sortedSharpes.length - 1, lo + 1);
    return sortedSharpes[lo] * (1 - (pos - lo)) + sortedSharpes[hi] * (pos - lo);
  };

  const positiveSplits = sharpes.filter((s) => s > 0).length;
  const foldCount =
    expCpcv?.fold_count ?? cd?.fold_count ?? p?.cpcv_n_paths ?? sharpes.length;
  const foldConsistency =
    expCpcv?.fold_consistency ??
    cd?.fold_consistency ??
    expCpcv?.path_consistency ??
    cd?.path_consistency ??
    (sharpes.length > 0 ? positiveSplits / sharpes.length : null);
  const combPathCount =
    expCpcv?.combinatorial_path_count ??
    cd?.combinatorial_path_count ??
    cd?.combinatorial_paths?.length ??
    fullCpcvPaths;
  const combPathConsistency =
    expCpcv?.combinatorial_path_consistency ??
    cd?.combinatorial_path_consistency ??
    null;

  const minSharpe =
    expCpcv?.min_sharpe ?? (sortedSharpes.length > 0 ? sortedSharpes[0] : null);
  const p5Sharpe = expCpcv?.sharpe_pct_5 ?? quantileAt(0.05);
  const p50Sharpe = expCpcv?.sharpe_pct_50 ?? quantileAt(0.5);
  const p95Sharpe = expCpcv?.sharpe_pct_95 ?? quantileAt(0.95);
  const requestedPurgeDays =
    expCpcv?.requested_purge_days ?? cd?.requested_purge_days ?? null;
  const effectivePurgeDays =
    expCpcv?.effective_purge_days ??
    expCpcv?.purge_days ??
    cd?.effective_purge_days ??
    cd?.purge_days ??
    null;
  const requestedEmbargoDays =
    expCpcv?.requested_embargo_days ?? cd?.requested_embargo_days ?? null;
  const effectiveEmbargoDays =
    expCpcv?.effective_embargo_days ??
    expCpcv?.embargo_days ??
    cd?.effective_embargo_days ??
    cd?.embargo_days ??
    null;
  const blockInvariance =
    expCpcv?.frozen_param_block_invariance ?? cd?.frozen_param_block_invariance ?? null;
  const blockInvarianceNote =
    expCpcv?.frozen_param_block_invariance_note ?? cd?.frozen_param_block_invariance_note ?? null;

  const perFoldCurves = useMemo(
    () => cd?.per_fold_curves ?? cd?.fold_curves ?? [],
    [cd?.per_fold_curves, cd?.fold_curves],
  );
  const combPaths = useMemo(
    () => cd?.combinatorial_paths ?? cd?.stitched_paths ?? [],
    [cd?.combinatorial_paths, cd?.stitched_paths],
  );

  // Resolve trajectories for the selected mode (prefer canonical Wave 2 per_fold_curves / combinatorial_paths)
  const trajectories = useMemo(() => {
    if (mode === 'splits') {
      if (perFoldCurves.length > 0) {
        return {
          hydrated: true,
          series: perFoldCurves.map((fc) => ({
            id: `Fold ${fc.fold_id + 1}${fc.test_blocks ? ` [blocks ${fc.test_blocks.join(',')}]` : ''}`,
            points: fc.points,
          })),
        };
      }
      if (cd?.paths && cd.paths.length > 1) {
        return {
          hydrated: true,
          series: cd.paths.map((ps) => ({
            id: `Path ${ps.path_id + 1}`,
            points: ps.points,
          })),
        };
      }
    } else {
      if (combPaths.length > 0) {
        return {
          hydrated: true,
          series: combPaths.map((sp) => ({
            id: `Combinatorial Path ${sp.path_id + 1}`,
            points: sp.points,
          })),
        };
      }
      if (cd?.paths && cd.paths.length > 1) {
        return {
          hydrated: true,
          series: cd.paths.slice(0, fullCpcvPaths).map((ps) => ({
            id: `Path ${ps.path_id + 1}`,
            points: ps.points,
          })),
        };
      }
    }
    // Wave 1 honest fallback: render only real persisted mean_curve / path[0] (never synthesize fake curves)
    const fallbackPts = cd?.mean_curve ?? cd?.paths?.[0]?.points ?? [];
    return {
      hydrated: false,
      series: fallbackPts.length > 0 ? [{ id: 'Persisted Mean Path', points: fallbackPts }] : [],
    };
  }, [cd, mode, fullCpcvPaths, perFoldCurves, combPaths]);

  const meanCurve = useMemo(
    () => cd?.mean_curve ?? cd?.paths?.[0]?.points ?? [],
    [cd?.mean_curve, cd?.paths],
  );
  const regimeBands = cd?.regime_bands ?? [];

  // SVG trajectory fan geometry
  const fanSvg = useMemo(() => {
    if (meanCurve.length < 2) return null;
    const allDates = meanCurve.map((pt) => pt.date);
    const dateToIdx = new Map<string, number>();
    allDates.forEach((d, i) => dateToIdx.set(d, i));

    let yMin = Number.POSITIVE_INFINITY;
    let yMax = Number.NEGATIVE_INFINITY;
    for (const pt of meanCurve) {
      if (pt.equity < yMin) yMin = pt.equity;
      if (pt.equity > yMax) yMax = pt.equity;
    }
    for (const s of trajectories.series) {
      for (const pt of s.points) {
        if (pt.equity < yMin) yMin = pt.equity;
        if (pt.equity > yMax) yMax = pt.equity;
      }
    }
    const pad = Math.max(0.005, (yMax - yMin) * 0.08);
    yMin -= pad;
    yMax += pad;
    return { allDates, dateToIdx, yMin, yMax };
  }, [meanCurve, trajectories.series]);

  // IS vs OOS fold bars data
  const foldBars = useMemo(() => {
    const isArr =
      expCpcv?.is_sharpes ??
      (perFoldCurves.length > 0 ? perFoldCurves.map((f) => f.is_sharpe ?? null) : null);
    const oosArr =
      expCpcv?.oos_sharpes ??
      (perFoldCurves.length > 0
        ? perFoldCurves.map((f) => f.oos_sharpe ?? f.sharpe ?? null)
        : sharpes);
    return oosArr.map((oos, idx) => ({
      fold: `F${idx + 1}`,
      isSharpe:
        isArr?.[idx] != null && Number.isFinite(isArr[idx]!) ? Number(isArr[idx]!.toFixed(3)) : null,
      oosSharpe: oos != null && Number.isFinite(oos) ? Number(oos.toFixed(3)) : null,
    }));
  }, [expCpcv, perFoldCurves, sharpes]);

  const hasIsFoldSharpes = foldBars.some((f) => f.isSharpe != null);

  return (
    <div className="space-y-5" data-testid="ch4-cpcv-multipath">
      {/* 5 KPI Strip separating Fold Consistency from Combinatorial Path Consistency */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Mean CPCV Sharpe</div>
          <div
            className={`mt-0.5 text-base font-medium ${
              (p?.sharpe_mean ?? 0) >= 1
                ? 'text-mint'
                : (p?.sharpe_mean ?? 0) >= 0
                  ? 'text-text'
                  : 'text-alert'
            }`}
          >
            {fmtNum(p?.sharpe_mean ?? cd?.mean_sharpe, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">Std {fmtNum(p?.sharpe_std, 2)}</div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Fold Consistency</div>
          <div
            className={`mt-0.5 text-base font-medium ${
              (foldConsistency ?? 0) >= 0.7
                ? 'text-mint'
                : (foldConsistency ?? 0) >= 0.5
                  ? 'text-warn'
                  : 'text-alert'
            }`}
          >
            {foldConsistency != null ? `${(foldConsistency * 100).toFixed(0)}%` : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">
            {positiveSplits}/{foldCount} folds &gt; 0
          </div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Combinatorial Paths</div>
          <div
            className={`mt-0.5 text-base font-medium ${
              combPathConsistency == null
                ? 'text-text'
                : combPathConsistency >= 0.7
                  ? 'text-mint'
                  : combPathConsistency >= 0.5
                    ? 'text-warn'
                    : 'text-alert'
            }`}
          >
            {combPathConsistency != null
              ? `${(combPathConsistency * 100).toFixed(0)}%`
              : `${combPathCount} paths`}
          </div>
          <div className="text-[9.5px] text-text-3">
            φ({p?.cpcv_n_splits ?? 6},{p?.cpcv_k_groups ?? 2}) = {combPathCount} stitched paths
          </div>
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Overfit Risk (PBO)</div>
          {(() => {
            const cpcvPbo = resolveBundlePbo(bundle);
            return (
              <>
                <div
                  className={`mt-0.5 text-base font-medium ${
                    cpcvPbo == null
                      ? 'text-text-2'
                      : cpcvPbo < 0.3
                        ? 'text-mint'
                        : cpcvPbo < 0.5
                          ? 'text-warn'
                          : 'text-alert'
                  }`}
                >
                  {cpcvPbo != null ? `${(cpcvPbo * 100).toFixed(0)}%` : '—'}
                </div>
                <div className="text-[9.5px] text-text-3">
                  {cpcvPbo != null ? 'Discovery ceiling ≤ 30%' : 'Insufficient paired folds'}
                </div>
              </>
            );
          })()}
        </div>
        <div className="bg-surface p-3">
          <div className="text-[9.5px] uppercase text-text-3">Min Split Sharpe</div>
          <div
            className={`mt-0.5 text-base font-medium ${
              (minSharpe ?? 0) >= 0 ? 'text-text' : 'text-alert'
            }`}
          >
            {fmtNum(minSharpe, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">
            P5 / P50 / P95: {fmtNum(p5Sharpe, 2)} / {fmtNum(p50Sharpe, 2)} / {fmtNum(p95Sharpe, 2)}
          </div>
        </div>
      </div>

      {/* Purge (requested vs effective) / Embargo / Block Invariance Disclosure */}
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-text-2 tabular-nums">
        <span>
          Purge{' '}
          {requestedPurgeDays != null &&
          effectivePurgeDays != null &&
          effectivePurgeDays !== requestedPurgeDays
            ? `${requestedPurgeDays}d requested → ${effectivePurgeDays}d effective`
            : effectivePurgeDays != null
              ? `${effectivePurgeDays}d effective`
              : '—'}{' '}
          · Embargo{' '}
          {requestedEmbargoDays != null &&
          effectiveEmbargoDays != null &&
          effectiveEmbargoDays !== requestedEmbargoDays
            ? `${requestedEmbargoDays}d → ${effectiveEmbargoDays}d effective`
            : effectiveEmbargoDays != null
              ? `${effectiveEmbargoDays}d`
              : '—'}{' '}
          · {foldCount} pre-dedup folds · {combPathCount} combinatorial paths
        </span>
        <StatusWord tone={trajectories.hydrated ? 'good' : 'muted'}>
          {trajectories.hydrated
            ? `${trajectories.series.length} Engine ${mode === 'splits' ? 'Fold Curves' : 'Stitched Paths'} Hydrated`
            : 'Persisted Mean Curve Only (Wave 1 Fixture)'}
        </StatusWord>
      </div>

      {blockInvariance === true && (
        <EditorialNote label="Frozen-parameter block invariance (true):" tone="warn">
          {blockInvarianceNote ??
            'Because strategy parameters remain frozen across CPCV folds, stitched combinatorial paths reuse identical out-of-sample block segments; dispersion reflects chronological block combination rather than parameter re-optimization.'}
        </EditorialNote>
      )}
      {blockInvariance === false && (
        <EditorialNote label="Frozen-parameter block invariance (false):">
          {blockInvarianceNote ??
            'Merged contiguous test blocks carry open positions and compounded capital across block seams rather than resetting flat at $100,000, producing genuinely distinct stitched combinatorial paths around the mean curve.'}
        </EditorialNote>
      )}

      {/* Multi-Path Equity Curve Fan SVG with Regime Bands */}
      {fanSvg && (
        <div className="space-y-1.5">
          <svg
            viewBox="0 0 880 230"
            className="w-full h-auto block select-none"
            role="img"
            aria-label={`CPCV multi-path equity curve fan showing ${mode === 'splits' ? '15 split trajectories' : `${fullCpcvPaths} stitched combinatorial paths`} with bold mean curve and regime bands`}
          >
            {(() => {
              const w = 880;
              const h = 230;
              const pL = 52;
              const pR = 16;
              const pT = 16;
              const pB = 28;
              const iW = w - pL - pR;
              const iH = h - pT - pB;
              const nDates = Math.max(1, fanSvg.allDates.length - 1);
              const toX = (idx: number) => pL + (idx / nDates) * iW;
              const toY = (v: number) =>
                pT + (1 - (v - fanSvg.yMin) / Math.max(1e-6, fanSvg.yMax - fanSvg.yMin)) * iH;

              const stride = Math.max(1, Math.floor(meanCurve.length / 220));
              const meanD = meanCurve
                .filter((_, i) => i % stride === 0 || i === meanCurve.length - 1)
                .map((pt, k) => {
                  const idx = fanSvg.dateToIdx.get(pt.date) ?? 0;
                  return `${k === 0 ? 'M' : 'L'}${toX(idx).toFixed(1)},${toY(pt.equity).toFixed(1)}`;
                })
                .join(' ');

              return (
                <>
                  {/* 4-state regime background shading */}
                  {regimeBands.map((band, bi) => {
                    const sIdx = fanSvg.dateToIdx.get(band.start_date);
                    const eIdx = fanSvg.dateToIdx.get(band.end_date);
                    if (sIdx == null || eIdx == null) return null;
                    const rid = band.regime as RegimeId;
                    const color = REGIME_PALETTE[rid]?.color ?? SERIES_PALETTE.strategy;
                    const x0 = toX(sIdx);
                    const x1 = toX(eIdx);
                    return (
                      <rect
                        key={bi}
                        x={x0}
                        y={pT}
                        width={Math.max(1, x1 - x0)}
                        height={iH}
                        fill={color}
                        fillOpacity={0.12}
                      />
                    );
                  })}

                  {/* Y-axis gridlines */}
                  {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                    const v = fanSvg.yMin + t * (fanSvg.yMax - fanSvg.yMin);
                    const y = toY(v);
                    return (
                      <g key={t}>
                        <line
                          x1={pL}
                          x2={w - pR}
                          y1={y}
                          y2={y}
                          stroke="var(--hairline)"
                          strokeDasharray="2 3"
                        />
                        <text
                          x={pL - 6}
                          y={y + 3}
                          textAnchor="end"
                          fontSize="9.5"
                          fontFamily="var(--f-mono)"
                          fill="var(--text-3)"
                        >
                          {`${(v - 1) * 100 >= 0 ? '+' : ''}${((v - 1) * 100).toFixed(1)}%`}
                        </text>
                      </g>
                    );
                  })}

                  {/* 1.0 baseline */}
                  <line
                    x1={pL}
                    x2={w - pR}
                    y1={toY(1.0)}
                    y2={toY(1.0)}
                    stroke="var(--hairline-strong)"
                    strokeDasharray="3 3"
                  />

                  {/* Individual CPCV trajectories (breaks cleanly across skipped training blocks) */}
                  {trajectories.hydrated &&
                    trajectories.series.map((s, si) => {
                      const sStride = Math.max(1, Math.floor(s.points.length / 200));
                      const sampled = s.points.filter(
                        (_, i) => i % sStride === 0 || i === s.points.length - 1,
                      );
                      const cmds: string[] = [];
                      let prevIdx: number | null = null;
                      for (const pt of sampled) {
                        const idx = fanSvg.dateToIdx.get(pt.date);
                        if (idx == null) continue;
                        const isGap = prevIdx == null || idx - prevIdx > Math.max(15, sStride * 4);
                        cmds.push(
                          `${isGap ? 'M' : 'L'}${toX(idx).toFixed(1)},${toY(pt.equity).toFixed(1)}`,
                        );
                        prevIdx = idx;
                      }
                      const d = cmds.join(' ');
                      return (
                        <path
                          key={si}
                          d={d}
                          fill="none"
                          stroke={SERIES_PALETTE.strategy}
                          strokeOpacity={mode === 'stitched' ? 0.5 : 0.3}
                          strokeWidth={mode === 'stitched' ? 1.25 : 0.9}
                        >
                          <title>{s.id}</title>
                        </path>
                      );
                    })}

                  {/* Bold Mean Path */}
                  <path
                    d={meanD}
                    fill="none"
                    stroke="var(--text)"
                    strokeWidth={2.2}
                  />

                  {/* X-axis dates */}
                  {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                    const idx = Math.round(t * nDates);
                    return (
                      <text
                        key={t}
                        x={toX(idx)}
                        y={h - 8}
                        textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
                        fontSize="9.5"
                        fontFamily="var(--f-mono)"
                        fill="var(--text-3)"
                      >
                        {fanSvg.allDates[idx]?.slice(0, 7) ?? ''}
                      </text>
                    );
                  })}
                </>
              );
            })()}
          </svg>
          {!trajectories.hydrated && (
            <p className="text-[10.5px] text-text-2">
              Individual pre-dedup fold curves hydrate automatically when multi-path{' '}
              <span className="font-mono text-text">chart_data.json</span> lands; showing the real
              persisted discovery mean path over 4-state regime bands without fabricating synthetic
              folds.
            </p>
          )}
        </div>
      )}

      {/* IS vs OOS Fold Bars & Per-Regime Win-Rate Stability side-by-side */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start pt-2 border-t border-hairline">
        {/* Left 7 cols: IS vs OOS Fold Bars */}
        <div className="lg:col-span-7 space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-[10.5px]">
            <span className="uppercase tracking-[0.05em] text-text">
              In-Sample vs. Out-of-Sample Fold Sharpe Bars
            </span>
            <span className="text-text-3">
              {hasIsFoldSharpes ? 'Paired IS & OOS folds' : 'OOS fold Sharpes (IS awaits Wave 2)'}
            </span>
          </div>
          <div className="h-[190px] w-full">
            <ResponsiveContainer width="100%" height={190}>
              <BarChart data={foldBars} margin={{ top: 8, right: 12, left: 6, bottom: 18 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                <XAxis dataKey="fold" tick={{ fontSize: 9.5, fill: 'var(--text-2)' }} />
                <YAxis
                  tick={{ fontSize: 9.5, fill: 'var(--text-2)' }}
                  tickFormatter={(v: number) => v.toFixed(1)}
                  width={36}
                />
                <ReferenceLine y={0} stroke="var(--text-2)" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--surface)',
                    borderColor: 'var(--hairline-strong)',
                    color: 'var(--text)',
                    fontSize: 11,
                  }}
                />
                {hasIsFoldSharpes && (
                  <Bar
                    dataKey="isSharpe"
                    name="In-Sample Sharpe"
                    fill="var(--text-3)"
                    fillOpacity={0.45}
                    isAnimationActive={false}
                  />
                )}
                <Bar
                  dataKey="oosSharpe"
                  name="Out-of-Sample Sharpe"
                  fill={SERIES_PALETTE.strategy}
                  fillOpacity={0.82}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Right 5 cols: Per-Regime Win-Rate Stability Across CPCV Paths */}
        <div className="lg:col-span-5 space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-[10.5px]">
            <span className="uppercase tracking-[0.05em] text-text">
              Per-Regime Win-Rate Stability Across Paths
            </span>
            <StatusWord tone={perRegimeWinRates.isFallback ? 'warn' : 'good'}>
              {perRegimeWinRates.isFallback ? 'Dedup Fallback' : 'Pre-Dedup Folds'}
            </StatusWord>
          </div>
          <div className="er-table-scroll overflow-x-auto border-y border-hairline">
            <table className="w-full border-collapse font-mono text-[10.5px] tabular-nums">
              <thead>
                <tr className="border-b border-hairline-strong text-text-2">
                  <th className="py-1.5 pr-2 text-left font-normal">Regime</th>
                  <th className="py-1.5 px-2 text-right font-normal">Paths</th>
                  <th className="py-1.5 px-2 text-right font-normal">Mean ± 1σ</th>
                  <th className="py-1.5 pl-2 text-right font-normal">Min – Max</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {perRegimeWinRates.rows.map((r) => (
                  <tr key={r.regime}>
                    <td className="py-1.5 pr-2 text-text">
                      <span
                        className="inline-block h-2 w-2 mr-1.5"
                        style={{ backgroundColor: REGIME_PALETTE[r.regime].color, opacity: 0.75 }}
                        aria-hidden="true"
                      />
                      {r.name}
                    </td>
                    <td className="py-1.5 px-2 text-right text-text-2">
                      {r.nPathsObserved}{' '}
                      <span className="text-[9.5px] text-text-3">(n={r.nTradesTotal})</span>
                    </td>
                    <td className="py-1.5 px-2 text-right text-text">
                      {r.meanWinRate != null ? `${(r.meanWinRate * 100).toFixed(0)}%` : '—'}
                      {r.stdWinRate != null ? ` ± ${(r.stdWinRate * 100).toFixed(0)}%` : ''}
                    </td>
                    <td className="py-1.5 pl-2 text-right text-text-2">
                      {r.minWinRate != null && r.maxWinRate != null
                        ? `${(r.minWinRate * 100).toFixed(0)}% – ${(r.maxWinRate * 100).toFixed(0)}%`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[10.5px] text-text-2 leading-relaxed">
            {perRegimeWinRates.honestyNote}
          </p>
        </div>
      </div>
    </div>
  );
}

function SequentialWindowOosPanel({
  result,
  ticker,
}: {
  result: SequentialWindowOosResult;
  ticker: string;
}) {
  if (result.windows.length === 0 || result.stitchedPoints.length < 2) {
    return (
      <p className="py-8 text-center text-xs text-text-2">
        Insufficient discovery sessions to construct chronological sequential windows.
      </p>
    );
  }

  const allPts = [...result.stitchedPoints, ...result.holdoutPoints];
  const discLen = result.stitchedPoints.length;
  const totalLen = allPts.length;
  const w = 880;
  const h = 230;
  const pL = 52;
  const pR = 16;
  const pT = 18;
  const pB = 28;
  const iW = w - pL - pR;
  const iH = h - pT - pB;

  // Dual scaling notice? Keep Same Axis % for honest comparison!
  let yMin = 0;
  let yMax = 0;
  for (const pt of allPts) {
    if (pt.strategyReturnPct < yMin) yMin = pt.strategyReturnPct;
    if (pt.strategyReturnPct > yMax) yMax = pt.strategyReturnPct;
    if (pt.benchmarkReturnPct != null) {
      if (pt.benchmarkReturnPct < yMin) yMin = pt.benchmarkReturnPct;
      if (pt.benchmarkReturnPct > yMax) yMax = pt.benchmarkReturnPct;
    }
  }
  const pad = Math.max(2, (yMax - yMin) * 0.08);
  yMin -= pad;
  yMax += pad;
  const spanY = Math.max(1e-6, yMax - yMin);

  const toX = (idx: number) => pL + (idx / Math.max(1, totalLen - 1)) * iW;
  const toY = (pct: number) => pT + (1 - (pct - yMin) / spanY) * iH;

  // Build regime-colored strategy curve segments across discovery
  const stride = Math.max(1, Math.floor(allPts.length / 260));
  const sampledDisc = result.stitchedPoints
    .map((pt, i) => ({ pt, i }))
    .filter(({ i }) => i % stride === 0 || i === discLen - 1);

  const benchD = allPts
    .map((pt, i) => ({ pt, i }))
    .filter(({ pt, i }) => pt.benchmarkReturnPct != null && (i % stride === 0 || i === totalLen - 1))
    .map(({ pt, i }, k) => `${k === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(pt.benchmarkReturnPct!).toFixed(1)}`)
    .join(' ');

  const holdoutD =
    result.holdoutPoints.length > 0
      ? [
          { pt: result.stitchedPoints[discLen - 1], i: discLen - 1 },
          ...result.holdoutPoints
            .map((pt, idx) => ({ pt, i: discLen + idx }))
            .filter(({ i }) => i % stride === 0 || i === totalLen - 1),
        ]
          .map(({ pt, i }, k) => `${k === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(pt.strategyReturnPct).toFixed(1)}`)
          .join(' ')
      : '';

  // Window boundary indices
  const windowStarts: Array<{ label: string; idx: number }> = [];
  let cursor = 0;
  for (const win of result.windows) {
    windowStarts.push({ label: win.label, idx: cursor });
    cursor += win.nSessions;
  }

  const assessmentTone = (a: SequentialWindowOosResult['windows'][number]['assessment']) =>
    a === 'Strong' ? 'good' : a === 'Survived' ? 'muted' : a === 'Weak' ? 'warn' : 'bad';

  return (
    <div className="space-y-4" data-testid="ch4-walk-forward-frozen">
      {/* Discovery Summary Strip (Holdout strictly excluded) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Profitable Windows</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {result.profitableWindows}/{result.windows.length} discovery
          </div>
          <div className="text-[9.5px] text-text-3">
            {result.strongWindows} Strong · {result.failedWindows} Failed
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Stitched Discovery Return</div>
          <div
            className={`mt-0.5 text-sm font-medium ${
              (result.stitchedReturnPct ?? 0) >= 0 ? 'text-mint' : 'text-alert'
            }`}
          >
            {fmtPct(result.stitchedReturnPct, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">
            {ticker} Buy &amp; Hold {fmtPct(result.benchmarkTotalReturnPct, 1)}
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Stitched Discovery Sharpe</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {fmtNum(result.stitchedSharpe, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">Frozen parameter set</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Discovery Max DD</div>
          <div className="mt-0.5 text-sm font-medium text-alert">
            {result.stitchedMaxDdPct != null ? `-${result.stitchedMaxDdPct.toFixed(2)}%` : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">Holdout strictly segregated</div>
        </div>
      </div>

      {/* Stitched Regime-Colored Equity Curve + Buy & Hold + Segregated Holdout */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-text-2">
          <span>
            Stitched Equity (Same Axis % — colored by active stress regime) vs. Dashed {ticker} Buy
            &amp; Hold
          </span>
          {result.holdoutWindow && (
            <StatusWord tone="warn">
              Quarantined Holdout Segregated ({result.holdoutWindow.startDate} →{' '}
              {result.holdoutWindow.endDate})
            </StatusWord>
          )}
        </div>

        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label="Stitched frozen-parameter sequential out-of-sample equity curve across 6 discovery windows with segregated holdout zone"
        >
          {/* Quarantined Holdout shaded zone */}
          {result.holdoutPoints.length > 0 && (
            <g>
              <rect
                x={toX(discLen - 1)}
                y={pT}
                width={Math.max(1, w - pR - toX(discLen - 1))}
                height={iH}
                fill="var(--warn)"
                fillOpacity={0.07}
              />
              <line
                x1={toX(discLen - 1)}
                x2={toX(discLen - 1)}
                y1={pT}
                y2={pT + iH}
                stroke="var(--alert)"
                strokeDasharray="4 3"
                strokeWidth={1.3}
              />
              <text
                x={toX(discLen - 1) + 5}
                y={pT + 11}
                fontSize="9.5"
                fontFamily="var(--f-mono)"
                fill="var(--alert)"
              >
                Holdout (Quarantined)
              </text>
            </g>
          )}

          {/* Window boundaries */}
          {windowStarts.map((ws) => (
            <g key={ws.label}>
              {ws.idx > 0 && (
                <line
                  x1={toX(ws.idx)}
                  x2={toX(ws.idx)}
                  y1={pT}
                  y2={pT + iH}
                  stroke="var(--hairline-strong)"
                  strokeDasharray="2 3"
                />
              )}
              <text
                x={toX(ws.idx) + 4}
                y={pT + 11}
                fontSize="9.5"
                fontFamily="var(--f-mono)"
                fill="var(--text-3)"
              >
                {ws.label}
              </text>
            </g>
          ))}

          {/* Y gridlines */}
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const pct = yMin + t * spanY;
            const y = toY(pct);
            return (
              <g key={t}>
                <line
                  x1={pL}
                  x2={w - pR}
                  y1={y}
                  y2={y}
                  stroke="var(--hairline)"
                  strokeDasharray="2 3"
                />
                <text
                  x={pL - 6}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9.5"
                  fontFamily="var(--f-mono)"
                  fill="var(--text-3)"
                >
                  {`${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%`}
                </text>
              </g>
            );
          })}

          {/* 0% horizontal baseline */}
          <line
            x1={pL}
            x2={w - pR}
            y1={toY(0)}
            y2={toY(0)}
            stroke="var(--hairline-strong)"
          />

          {/* Buy & Hold benchmark */}
          {benchD && (
            <path
              d={benchD}
              fill="none"
              stroke="var(--text-3)"
              strokeWidth={1.3}
              strokeDasharray="4 3"
            />
          )}

          {/* Regime-colored stitched discovery curve */}
          {sampledDisc.map((curr, idx) => {
            if (idx === 0) return null;
            const prev = sampledDisc[idx - 1];
            const reg = curr.pt.regime ?? prev.pt.regime;
            const stroke =
              reg != null ? REGIME_PALETTE[reg].color : SERIES_PALETTE.strategy;
            return (
              <line
                key={idx}
                x1={toX(prev.i)}
                y1={toY(prev.pt.strategyReturnPct)}
                x2={toX(curr.i)}
                y2={toY(curr.pt.strategyReturnPct)}
                stroke={stroke}
                strokeWidth={2.2}
              />
            );
          })}

          {/* Segregated Holdout curve (dashed) */}
          {holdoutD && (
            <path
              d={holdoutD}
              fill="none"
              stroke="var(--alert)"
              strokeWidth={1.8}
              strokeDasharray="3 2"
            />
          )}

          {/* X-axis dates */}
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const idx = Math.round(t * (totalLen - 1));
            return (
              <text
                key={t}
                x={toX(idx)}
                y={h - 8}
                textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
                fontSize="9.5"
                fontFamily="var(--f-mono)"
                fill="var(--text-3)"
              >
                {allPts[idx]?.date.slice(0, 7) ?? ''}
              </text>
            );
          })}
        </svg>

        {/* Regime Span Ribbon */}
        <div className="space-y-1">
          <div className="flex items-center justify-between font-mono text-[9.5px] text-text-3">
            <span>Discovery Regime Span Ribbon (4-State Weather Strip)</span>
            <div className="flex items-center gap-3">
              {([0, 1, 2, 3] as const).map((rid) => (
                <span key={rid} className="inline-flex items-center gap-1">
                  <span
                    className="inline-block h-2 w-2"
                    style={{ backgroundColor: REGIME_PALETTE[rid].color, opacity: 0.8 }}
                    aria-hidden="true"
                  />
                  {REGIME_PALETTE[rid].name}
                </span>
              ))}
            </div>
          </div>
          <div
            className="flex h-2.5 w-full overflow-hidden border border-hairline bg-bg-2"
            role="img"
            aria-label="Chronological 4-state regime span ribbon across discovery windows"
          >
            {result.regimeSpans.map((sp, i) => (
              <span
                key={`${sp.startDate}-${i}`}
                title={`${REGIME_PALETTE[sp.regime].name}: ${sp.startDate} – ${sp.endDate} (${sp.nSessions}d)`}
                style={{
                  width: `${(sp.fraction * 100).toFixed(3)}%`,
                  backgroundColor: REGIME_PALETTE[sp.regime].color,
                  opacity: 0.78,
                }}
                className="block h-full shrink-0"
              />
            ))}
          </div>
        </div>
      </div>

      {/* 6-Column Per-Window Assessment Table */}
      <div className="er-table-scroll overflow-x-auto border-y border-hairline">
        <table className="w-full border-collapse text-left font-mono text-[11px] tabular-nums">
          <thead>
            <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.05em] text-text-2">
              <th className="sticky left-0 z-10 bg-surface py-2 pr-3 font-normal">
                Window &amp; Dates
              </th>
              <th className="py-2 px-2 font-normal">Dominant Regime</th>
              <th className="py-2 px-2 text-right font-normal">Strategy Return</th>
              <th className="py-2 px-2 text-right font-normal">{ticker} Buy &amp; Hold</th>
              <th className="py-2 px-2 text-right font-normal">Sharpe / Max DD</th>
              <th className="py-2 pl-2 text-right font-normal">Assessment</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {result.windows.map((win) => (
              <tr key={win.label}>
                <td className="sticky left-0 z-10 bg-surface py-2 pr-3 whitespace-nowrap">
                  <span className="font-medium text-text">{win.label}</span>
                  <span className="block text-[9.5px] text-text-3">
                    {win.startDate} → {win.endDate} ({win.nSessions}d)
                  </span>
                </td>
                <td className="py-2 px-2 text-text-2">
                  {win.dominantRegime != null && (
                    <span
                      className="inline-block h-2 w-2 mr-1.5"
                      style={{
                        backgroundColor: REGIME_PALETTE[win.dominantRegime].color,
                        opacity: 0.8,
                      }}
                      aria-hidden="true"
                    />
                  )}
                  {win.dominantRegimeName}
                </td>
                <td
                  className={`py-2 px-2 text-right font-medium ${
                    (win.strategyReturnPct ?? 0) > 0
                      ? 'text-mint'
                      : (win.strategyReturnPct ?? 0) < 0
                        ? 'text-alert'
                        : 'text-text-2'
                  }`}
                >
                  {fmtPct(win.strategyReturnPct, 2)}
                </td>
                <td className="py-2 px-2 text-right text-text-2">
                  {fmtPct(win.benchmarkReturnPct, 1)}
                </td>
                <td className="py-2 px-2 text-right text-text">
                  {fmtNum(win.annualizedSharpe, 2)}
                  <span className="block text-[9.5px] text-text-3">
                    DD {win.maxDdPct != null ? `-${win.maxDdPct.toFixed(2)}%` : '—'} ·{' '}
                    {win.nTrades} trades
                  </span>
                </td>
                <td className="py-2 pl-2 text-right">
                  <StatusWord tone={assessmentTone(win.assessment)}>{win.assessment}</StatusWord>
                </td>
              </tr>
            ))}

            {/* Segregated Quarantined Holdout Footer Row */}
            {result.holdoutWindow && (
              <tr className="bg-bg-2/60 border-t-2 border-hairline-strong">
                <td className="sticky left-0 z-10 bg-bg-2 py-2 pr-3 whitespace-nowrap">
                  <span className="font-medium text-text">{result.holdoutWindow.label}</span>
                  <span className="block text-[9.5px] text-text-3">
                    {result.holdoutWindow.startDate} → {result.holdoutWindow.endDate} (
                    {result.holdoutWindow.nSessions}d · excluded from discovery)
                  </span>
                </td>
                <td className="py-2 px-2 text-text-2">
                  {result.holdoutWindow.dominantRegimeName}
                </td>
                <td
                  className={`py-2 px-2 text-right font-medium ${
                    (result.holdoutWindow.strategyReturnPct ?? 0) >= 0
                      ? 'text-mint'
                      : 'text-alert'
                  }`}
                >
                  {fmtPct(result.holdoutWindow.strategyReturnPct, 2)}
                </td>
                <td className="py-2 px-2 text-right text-text-2">
                  {fmtPct(result.holdoutWindow.benchmarkReturnPct, 1)}
                </td>
                <td className="py-2 px-2 text-right text-text">
                  {fmtNum(result.holdoutWindow.annualizedSharpe, 2)}
                  <span className="block text-[9.5px] text-text-3">
                    DD{' '}
                    {result.holdoutWindow.maxDdPct != null
                      ? `-${result.holdoutWindow.maxDdPct.toFixed(2)}%`
                      : '—'}{' '}
                    · {result.holdoutWindow.nTrades} trades
                  </span>
                </td>
                <td className="py-2 pl-2 text-right">
                  <StatusWord tone="warn">Quarantined</StatusWord>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RollingWalkForwardOptPanel({
  wfo,
  frozenResult,
  ticker,
  strategyKey,
}: {
  wfo: WalkForwardOptSnapshot | null;
  frozenResult: SequentialWindowOosResult;
  ticker: string;
  strategyKey: string;
}) {
  const normalized = useMemo(() => normalizeWalkForwardOpt(wfo), [wfo]);
  const [windowMode, setWindowMode] = useState<WalkForwardWindowMode>(
    normalized?.defaultMode ?? 'rolling',
  );
  const [showBenchmark, setShowBenchmark] = useState(true);

  useEffect(() => {
    if (normalized) {
      setWindowMode(normalized.defaultMode);
    }
  }, [strategyKey, normalized]);

  const activeRun = useMemo(() => {
    if (!normalized) return null;
    if (windowMode === 'anchored') {
      return normalized.anchored ?? normalized.rolling;
    }
    return normalized.rolling ?? normalized.anchored;
  }, [normalized, windowMode]);

  const activeModeLabel: WalkForwardWindowMode =
    activeRun && activeRun === normalized?.anchored ? 'anchored' : 'rolling';

  const reoptCurve = useMemo(() => activeRun?.stitched_reopt_curve ?? [], [activeRun]);
  const frozenCurve = useMemo(() => activeRun?.stitched_frozen_curve ?? [], [activeRun]);
  const benchmarkCurve = useMemo(() => activeRun?.benchmark_curve ?? [], [activeRun]);

  const foldBarData = useMemo(() => {
    if (!activeRun) return [];
    return activeRun.folds.map((f, idx) => {
      const fid = f.fold_id ?? f.fold_idx ?? idx;
      return {
        fold: `F${fid + 1}`,
        isSharpe:
          f.is_sharpe != null && Number.isFinite(f.is_sharpe)
            ? Number(f.is_sharpe.toFixed(3))
            : null,
        oosSharpe:
          f.oos_sharpe != null && Number.isFinite(f.oos_sharpe)
            ? Number(f.oos_sharpe.toFixed(3))
            : null,
        frozenSharpe:
          f.frozen_oos_sharpe != null && Number.isFinite(f.frozen_oos_sharpe)
            ? Number(f.frozen_oos_sharpe.toFixed(3))
            : null,
      };
    });
  }, [activeRun]);

  const paramKeys = useMemo(() => {
    if (!activeRun) return [];
    if (activeRun.param_names && activeRun.param_names.length > 0) {
      return activeRun.param_names;
    }
    return Array.from(new Set(activeRun.folds.flatMap((f) => Object.keys(f.selected_params ?? {}))));
  }, [activeRun]);

  // Align Re-Opt vs Frozen vs Benchmark curves (Same Axis %)
  const curveSvg = useMemo(() => {
    if (reoptCurve.length < 2) return null;
    const frozenMap = new Map(frozenCurve.map((pt) => [pt.date, pt.equity]));
    const benchMap = new Map(benchmarkCurve.map((pt) => [pt.date, pt.equity]));
    const pts = reoptCurve.map((pt) => ({
      date: pt.date,
      reoptPct: (pt.equity - 1) * 100,
      frozenPct: frozenMap.has(pt.date) ? (frozenMap.get(pt.date)! - 1) * 100 : null,
      benchPct: benchMap.has(pt.date) ? (benchMap.get(pt.date)! - 1) * 100 : null,
    }));
    let yMin = 0;
    let yMax = 0;
    for (const pt of pts) {
      yMin = Math.min(
        yMin,
        pt.reoptPct,
        pt.frozenPct ?? pt.reoptPct,
        showBenchmark && pt.benchPct != null ? pt.benchPct : pt.reoptPct,
      );
      yMax = Math.max(
        yMax,
        pt.reoptPct,
        pt.frozenPct ?? pt.reoptPct,
        showBenchmark && pt.benchPct != null ? pt.benchPct : pt.reoptPct,
      );
    }
    const pad = Math.max(1, (yMax - yMin) * 0.08);
    yMin -= pad;
    yMax += pad;
    return { pts, yMin, yMax };
  }, [reoptCurve, frozenCurve, benchmarkCurve, showBenchmark]);

  if (!normalized || !activeRun) {
    return (
      <div className="space-y-3 py-2 text-xs text-text-2" data-testid="ch4-walk-forward-opt">
        <EditorialNote label="Wave 2 Rolling IS → OOS WFO Slot Ready:" tone="warn">
          No <span className="font-mono text-text">walk_forward_opt.json</span> artifact is attached
          to this Wave 1 snapshot yet. Unlike the 6{' '}
          <strong className="font-medium text-text">
            Frozen-Parameter Sequential Out-of-Sample Windows
          </strong>{' '}
          above, Rolling Walk-Forward Optimization re-optimizes strategy parameters inside each
          chronological in-sample window (enforcing{' '}
          <span className="font-mono text-text">purge_bars ≥ max_holding_bars</span> and{' '}
          <span className="font-mono text-text">min_is_trades ≥ 5</span>), guards Walk-Forward
          Efficiency as undefined whenever in-sample return ≤ 0, tracks normalized Parameter Drift
          in [0, 1], excludes quarantined holdout dates strictly, and discloses exact{' '}
          <span className="font-mono text-text">+additional_search_trials</span>.
        </EditorialNote>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-hairline border border-hairline font-mono text-[10.5px] tabular-nums">
          <div className="bg-surface p-2.5">
            <div className="text-[9.5px] uppercase text-text-3">Frozen Discovery Sharpe</div>
            <div className="text-text font-medium mt-0.5">
              {fmtNum(frozenResult.stitchedSharpe, 2)}
            </div>
          </div>
          <div className="bg-surface p-2.5">
            <div className="text-[9.5px] uppercase text-text-3">Walk-Forward Efficiency</div>
            <div className="text-text-3 mt-0.5">Awaiting Stage 2</div>
          </div>
          <div className="bg-surface p-2.5">
            <div className="text-[9.5px] uppercase text-text-3">Parameter Drift [0–1]</div>
            <div className="text-text-3 mt-0.5">Awaiting Stage 2</div>
          </div>
          <div className="bg-surface p-2.5">
            <div className="text-[9.5px] uppercase text-text-3">Additional Search Trials</div>
            <div className="text-text-3 mt-0.5">Awaiting Stage 2</div>
          </div>
        </div>
      </div>
    );
  }

  const aggWfe = activeRun.aggregate_wfe_ratio ?? activeRun.wfe_ratio ?? null;
  const drift = resolveParameterDrift(activeRun.parameter_drift);
  const modeTrials = activeRun.additional_search_trials ?? activeRun.wfo_additional_trials ?? 0;
  const distinctTrials = normalized.distinctGridEvaluationsAcrossModes;
  const hasBothModes = Boolean(normalized.rolling && normalized.anchored);

  const foldAssessTone = (a: string | null | undefined) =>
    a === 'Strong' ? 'good' : a === 'Survived' ? 'muted' : a === 'Weak' ? 'warn' : 'bad';

  return (
    <div className="space-y-5" data-testid="ch4-walk-forward-opt">
      {/* Mode Switcher Bar: Rolling | Anchored + Benchmark Curve Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-hairline">
        <div className="flex flex-wrap items-center gap-2.5" role="group" aria-label="Walk-Forward window mode">
          <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
            Window Mode:
          </span>
          {normalized.rolling && (
            <ToggleTextButton
              active={activeModeLabel === 'rolling'}
              onClick={() => setWindowMode('rolling')}
            >
              Rolling ({normalized.rolling.is_sessions_config ?? 504}d IS)
            </ToggleTextButton>
          )}
          {normalized.anchored && (
            <ToggleTextButton
              active={activeModeLabel === 'anchored'}
              onClick={() => setWindowMode('anchored')}
            >
              Anchored (Expanding IS)
            </ToggleTextButton>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-text-2 tabular-nums">
          <span>
            OOS span {activeRun.oos_span_start ?? '—'} → {activeRun.oos_span_end ?? '—'}
          </span>
          {benchmarkCurve.length >= 2 && (
            <ToggleTextButton
              active={showBenchmark}
              onClick={() => setShowBenchmark((v) => !v)}
            >
              {showBenchmark ? `Hide ${ticker} Benchmark` : `Show ${ticker} Benchmark`}
            </ToggleTextButton>
          )}
        </div>
      </div>

      {/* 6-Cell Rolling / Anchored WFO Scorecard */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Re-Opt OOS Sharpe</div>
          <div
            className={`mt-0.5 text-sm font-medium ${
              (activeRun.reopt_oos_sharpe ?? 0) >= 0 ? 'text-mint' : 'text-alert'
            }`}
          >
            {fmtNum(activeRun.reopt_oos_sharpe, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">
            vs Frozen {fmtNum(activeRun.frozen_oos_sharpe, 2)}
            {activeRun.mean_is_sharpe != null && activeRun.mean_oos_sharpe != null
              ? ` · IS ${activeRun.mean_is_sharpe.toFixed(2)}`
              : ''}
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Aggregate WFE</div>
          <div
            className={`mt-0.5 text-sm font-medium ${
              !isValidWfoRatio(aggWfe)
                ? 'text-text-2'
                : aggWfe >= 0.5
                  ? 'text-mint'
                  : aggWfe >= 0
                    ? 'text-warn'
                    : 'text-alert'
            }`}
          >
            {formatGuardedWfoRatio(aggWfe)}
          </div>
          <div className="text-[9.5px] text-text-3">
            {activeRun.profitable_folds_pct != null
              ? `${activeRun.profitable_folds_pct.toFixed(0)}% folds > 0`
              : 'Target ≥ 50%'}
            {activeRun.oos_degradation_pct != null
              ? ` · deg ${activeRun.oos_degradation_pct.toFixed(0)}%`
              : ''}
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Stitched OOS Return</div>
          <div
            className={`mt-0.5 text-sm font-medium ${
              (activeRun.reopt_total_return_pct ?? 0) >= 0 ? 'text-mint' : 'text-alert'
            }`}
          >
            {fmtPct(activeRun.reopt_total_return_pct, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">
            Frozen {fmtPct(activeRun.frozen_total_return_pct, 2)}
            {activeRun.benchmark_total_return_pct != null
              ? ` · ${ticker} ${fmtPct(activeRun.benchmark_total_return_pct, 1)}`
              : ''}
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Parameter Drift</div>
          <div
            className={`mt-0.5 text-sm font-medium ${
              (drift.score ?? 0) <= 0.15
                ? 'text-mint'
                : (drift.score ?? 0) <= 0.35
                  ? 'text-warn'
                  : 'text-alert'
            }`}
          >
            {drift.score != null ? drift.score.toFixed(3) : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">
            {drift.verdict ?? 'Normalized [0, 1]'}
            {drift.uniqueParamSets != null ? ` (${drift.uniqueParamSets} sets)` : ''}
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Purge / Min IS / Grid</div>
          <div className="mt-0.5 text-sm font-medium text-text">
            {activeRun.purge_bars}b / ≥{activeRun.min_is_trades}
            {activeRun.grid_size != null ? ` / ${activeRun.grid_size}` : ''}
          </div>
          <div className="text-[9.5px] text-text-3">
            {activeRun.n_folds} {activeModeLabel} folds
            {activeRun.fallback_folds_count != null
              ? ` · ${activeRun.fallback_folds_count} fallbacks`
              : ''}
          </div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Additional Search Trials</div>
          <div className="mt-0.5 text-sm font-medium text-warn">
            +{modeTrials.toLocaleString()}
          </div>
          <div className="text-[9.5px] text-text-3">
            {distinctTrials != null && hasBothModes
              ? `${distinctTrials.toLocaleString()} distinct across modes`
              : 'Added to DSR budget'}
          </div>
        </div>
      </div>

      {/* Additional Search Trials & Holdout Isolation Notice */}
      <EditorialNote label="Multiple-testing & holdout disclosure:" tone="warn">
        {activeModeLabel === 'anchored' ? 'Anchored' : 'Rolling'} parameter re-optimization
        evaluated{' '}
        <span className="font-mono text-text font-medium">
          +{modeTrials.toLocaleString()} additional search trials
        </span>
        {distinctTrials != null && hasBothModes ? (
          <>
            {' '}
            (
            <span className="font-mono text-text font-medium">
              {distinctTrials.toLocaleString()} distinct grid evaluations across Rolling + Anchored
              modes
            </span>
            )
          </>
        ) : null}{' '}
        strictly inside discovery ({activeRun.discovery_start ?? '2019-01-02'} →{' '}
        {activeRun.discovery_end ?? '2025-09-16'}; quarantined holdout{' '}
        {activeRun.holdout_excluded !== false ? 'strictly excluded' : 'audit required'}). Account
        for these extra search trials when interpreting Deflated Sharpe Ratio (DSR).
      </EditorialNote>

      {/* Re-Optimized vs Frozen vs Benchmark Stitched OOS Curve + IS vs OOS Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {curveSvg && (
          <div className="lg:col-span-7 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-text-2">
              <span className="uppercase tracking-[0.04em] text-text">
                Stitched Re-Optimized vs. Frozen{showBenchmark && benchmarkCurve.length >= 2 ? ` vs. ${ticker} Benchmark` : ''} (%)
              </span>
              <span>
                Solid: Re-Opt · Dashed: Frozen
                {showBenchmark && benchmarkCurve.length >= 2 ? ` · Dotted: ${ticker}` : ''}
              </span>
            </div>
            <svg
              viewBox="0 0 600 220"
              className="w-full h-auto block select-none"
              role="img"
              aria-label={`Stitched ${activeModeLabel} walk-forward re-optimized equity curve compared against frozen parameter defaults and ${ticker} benchmark`}
            >
              {(() => {
                const w = 600;
                const h = 220;
                const pL = 48;
                const pR = 14;
                const pT = 14;
                const pB = 26;
                const iW = w - pL - pR;
                const iH = h - pT - pB;
                const n = Math.max(1, curveSvg.pts.length - 1);
                const toX = (idx: number) => pL + (idx / n) * iW;
                const toY = (pct: number) =>
                  pT +
                  (1 - (pct - curveSvg.yMin) / Math.max(1e-6, curveSvg.yMax - curveSvg.yMin)) * iH;
                const stride = Math.max(1, Math.floor(curveSvg.pts.length / 200));
                const reoptD = curveSvg.pts
                  .map((pt, idx) => ({ pt, idx }))
                  .filter(({ idx }) => idx % stride === 0 || idx === n)
                  .map(
                    ({ pt, idx }, k) =>
                      `${k === 0 ? 'M' : 'L'}${toX(idx).toFixed(1)},${toY(pt.reoptPct).toFixed(1)}`,
                  )
                  .join(' ');
                const frozenD = curveSvg.pts
                  .map((pt, idx) => ({ pt, idx }))
                  .filter(({ pt, idx }) => pt.frozenPct != null && (idx % stride === 0 || idx === n))
                  .map(
                    ({ pt, idx }, k) =>
                      `${k === 0 ? 'M' : 'L'}${toX(idx).toFixed(1)},${toY(pt.frozenPct!).toFixed(1)}`,
                  )
                  .join(' ');
                const benchD = showBenchmark
                  ? curveSvg.pts
                      .map((pt, idx) => ({ pt, idx }))
                      .filter(
                        ({ pt, idx }) => pt.benchPct != null && (idx % stride === 0 || idx === n),
                      )
                      .map(
                        ({ pt, idx }, k) =>
                          `${k === 0 ? 'M' : 'L'}${toX(idx).toFixed(1)},${toY(pt.benchPct!).toFixed(1)}`,
                      )
                      .join(' ')
                  : '';

                return (
                  <>
                    {[0, 0.5, 1].map((t) => {
                      const pct = curveSvg.yMin + t * (curveSvg.yMax - curveSvg.yMin);
                      const y = toY(pct);
                      return (
                        <g key={t}>
                          <line
                            x1={pL}
                            x2={w - pR}
                            y1={y}
                            y2={y}
                            stroke="var(--hairline)"
                            strokeDasharray="2 3"
                          />
                          <text
                            x={pL - 6}
                            y={y + 3}
                            textAnchor="end"
                            fontSize="9.5"
                            fontFamily="var(--f-mono)"
                            fill="var(--text-3)"
                          >
                            {`${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`}
                          </text>
                        </g>
                      );
                    })}
                    <line
                      x1={pL}
                      x2={w - pR}
                      y1={toY(0)}
                      y2={toY(0)}
                      stroke="var(--hairline-strong)"
                    />
                    {benchD && (
                      <path
                        d={benchD}
                        fill="none"
                        stroke="var(--text-3)"
                        strokeWidth={1.25}
                        strokeDasharray="2 3"
                      />
                    )}
                    {frozenD && (
                      <path
                        d={frozenD}
                        fill="none"
                        stroke="var(--text-2)"
                        strokeWidth={1.6}
                        strokeDasharray="4 3"
                      />
                    )}
                    <path d={reoptD} fill="none" stroke={SERIES_PALETTE.strategy} strokeWidth={2.2} />
                    {[0, 0.5, 1].map((t) => {
                      const idx = Math.round(t * n);
                      return (
                        <text
                          key={t}
                          x={toX(idx)}
                          y={h - 7}
                          textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
                          fontSize="9.5"
                          fontFamily="var(--f-mono)"
                          fill="var(--text-3)"
                        >
                          {curveSvg.pts[idx]?.date.slice(0, 7) ?? ''}
                        </text>
                      );
                    })}
                  </>
                );
              })()}
            </svg>
          </div>
        )}

        {/* Per-fold IS vs OOS vs Frozen Sharpe Bars */}
        <div className={curveSvg ? 'lg:col-span-5 space-y-2' : 'lg:col-span-12 space-y-2'}>
          <div className="font-mono text-[10px] uppercase tracking-[0.04em] text-text">
            In-Sample vs. Out-of-Sample Fold Sharpes ({activeModeLabel})
          </div>
          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={foldBarData} margin={{ top: 8, right: 10, left: 4, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                <XAxis dataKey="fold" tick={{ fontSize: 9.5, fill: 'var(--text-2)' }} />
                <YAxis tick={{ fontSize: 9.5, fill: 'var(--text-2)' }} width={34} />
                <ReferenceLine y={0} stroke="var(--text-2)" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--surface)',
                    borderColor: 'var(--hairline-strong)',
                    color: 'var(--text)',
                    fontSize: 11,
                  }}
                />
                <Bar
                  dataKey="isSharpe"
                  name="In-Sample Sharpe"
                  fill="var(--text-3)"
                  fillOpacity={0.45}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="oosSharpe"
                  name="Re-Opt OOS Sharpe"
                  fill={SERIES_PALETTE.strategy}
                  fillOpacity={0.85}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="frozenSharpe"
                  name="Frozen OOS Sharpe"
                  fill="var(--mint)"
                  fillOpacity={0.65}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Parameter Drift Trajectory Table & Per-Fold Details */}
      <div className="er-table-scroll overflow-x-auto border-y border-hairline">
        <table
          className="w-full border-collapse text-left font-mono text-[10.5px] tabular-nums"
          data-testid="ch4-wfo-folds-table"
        >
          <thead>
            <tr className="border-b border-hairline-strong text-text-2">
              <th className="sticky left-0 z-10 bg-surface py-1.5 pr-3 font-normal">
                Fold &amp; OOS Window
              </th>
              <th className="py-1.5 px-2 font-normal">Regime</th>
              <th className="py-1.5 px-2 text-right font-normal">IS Sharpe</th>
              <th className="py-1.5 px-2 text-right font-normal">OOS Sharpe</th>
              <th className="py-1.5 px-2 text-right font-normal">Frozen OOS</th>
              <th className="py-1.5 px-2 text-right font-normal">WFE</th>
              <th className="py-1.5 px-2 text-right font-normal">Sharpe Ret.</th>
              <th className="py-1.5 px-2 text-right font-normal">Trades (IS/OOS)</th>
              <th className="py-1.5 px-2 text-right font-normal">Win Rate</th>
              <th className="py-1.5 px-2 text-center font-normal">Fallback</th>
              <th className="py-1.5 px-2 text-right font-normal">Assessment</th>
              {paramKeys.map((pk) => (
                <th key={pk} className="py-1.5 pl-2 text-right font-normal">
                  {pk}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {activeRun.folds.map((f, idx) => {
              const fid = f.fold_id ?? f.fold_idx ?? idx;
              const isFallback = Boolean(f.fallback_used ?? f.fallback_to_default);
              const wfeValid = isValidWfoRatio(f.wfe_ratio);
              const srRetValid = isValidWfoRatio(f.sharpe_retention);
              return (
                <tr key={fid}>
                  <td className="sticky left-0 z-10 bg-surface py-1.5 pr-3 whitespace-nowrap">
                    <span className="font-medium text-text">Fold {fid + 1}</span>
                    <span className="block text-[9.5px] text-text-3">
                      OOS {f.oos_start} → {f.oos_end}
                    </span>
                  </td>
                  <td className="py-1.5 px-2 text-text-2 whitespace-nowrap">
                    {f.dominant_regime ?? '—'}
                  </td>
                  <td className="py-1.5 px-2 text-right text-text-2">{fmtNum(f.is_sharpe, 2)}</td>
                  <td
                    className={`py-1.5 px-2 text-right font-medium ${
                      (f.oos_sharpe ?? 0) >= 0 ? 'text-mint' : 'text-alert'
                    }`}
                  >
                    {fmtNum(f.oos_sharpe, 2)}
                  </td>
                  <td className="py-1.5 px-2 text-right text-text-2">
                    {fmtNum(f.frozen_oos_sharpe, 2)}
                  </td>
                  <td
                    className="py-1.5 px-2 text-right text-text whitespace-nowrap"
                    title={wfeValid ? undefined : 'Undefined (non-positive / near-zero IS)'}
                  >
                    {formatGuardedWfoRatio(f.wfe_ratio)}
                  </td>
                  <td
                    className="py-1.5 px-2 text-right text-text-2 whitespace-nowrap"
                    title={srRetValid ? undefined : 'Undefined (non-positive / near-zero IS)'}
                  >
                    {formatGuardedWfoRatio(f.sharpe_retention)}
                  </td>
                  <td className="py-1.5 px-2 text-right text-text-2 whitespace-nowrap">
                    {f.is_trades} / {f.oos_trades}
                  </td>
                  <td className="py-1.5 px-2 text-right text-text-2">
                    {f.oos_win_rate != null ? `${(f.oos_win_rate * 100).toFixed(0)}%` : '—'}
                  </td>
                  <td className="py-1.5 px-2 text-center">
                    {isFallback ? (
                      <StatusWord tone="warn">{f.fallback_reason ?? 'Fallback'}</StatusWord>
                    ) : (
                      <span className="text-text-3">No</span>
                    )}
                  </td>
                  <td className="py-1.5 px-2 text-right">
                    {f.assessment ? (
                      <StatusWord tone={foldAssessTone(f.assessment)}>{f.assessment}</StatusWord>
                    ) : (
                      '—'
                    )}
                  </td>
                  {paramKeys.map((pk) => (
                    <td key={pk} className="py-1.5 pl-2 text-right text-text">
                      {f.selected_params?.[pk] != null ? String(f.selected_params[pk]) : '—'}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
