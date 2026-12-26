'use client';

import { useMemo, useState } from 'react';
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
import {
  AppendixDrawer,
  ChapterMasthead,
  ChapterSynthesisCard,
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
  computeFullRiskScorecard,
  computeMeanCurveMaxDdPct,
  computeNormalQQ,
  computeReturnHistogramAndKde,
  computeTailRibbon,
  dailyReturns,
  diagnoseGrid,
  histogram,
  isMcNullEvaluated,
  SERIES_PALETTE,
  sharpeStandardError,
  type DatedValue,
  type NormalQQResult,
} from '@/lib/equityReportAnalytics';
import {
  fmtNum,
  fmtPct,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import type {
  EquityReportBundle,
  ReportViewMode,
  SensitivityGridData,
} from '@/types/equityReport';

interface Chapter4ProofProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
}

type GridMetricKey = 'sharpe' | 'total_return' | 'max_drawdown';
type CpcvViewMode = 'hist' | 'sequence' | 'table';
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

  const fanTableRows = useMemo(() => {
    if (fanChartData.length === 0) return [];
    const lastIdx = fanChartData.length - 1;
    return fanChartData.filter((_, i) => i === 0 || i % 25 === 0 || i === lastIdx);
  }, [fanChartData]);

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
                liveValue={`${(p.pbo * 100).toFixed(0)}%`}
              />{' '}
              sits at <LiveNum>{(p.pbo * 100).toFixed(0)}%</LiveNum> across{' '}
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
      <div className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* Left 7 cols: Paired Discovery -> Holdout 6-Metric Comparison Strip */}
          <EditorialExhibit
            id="er-exhibit-ch4_discovery_holdout"
            className="lg:col-span-7"
            title={
              <span className="inline-flex flex-wrap items-baseline gap-1.5">
                <span>Paired Discovery → Quarantined Holdout Comparison</span>
                <GlossaryTerm termKey="out_of_sample" iconOnly />
              </span>
            }
            subtitle={
              holdoutMetrics.start && holdoutMetrics.end
                ? `Holdout window ${holdoutMetrics.start} → ${holdoutMetrics.end} (${holdoutMetrics.sessions ?? '—'} sessions).`
                : 'Out-of-sample holdout comparison strip.'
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

          {/* Right 5 cols: Visual Block-Bootstrap 95% Sharpe CI ScaleBar */}
          <EditorialExhibit
            id="er-exhibit-ch4_bootstrap_ci"
            className="lg:col-span-5"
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
        </div>
      </div>

      {/* Exhibit 3 & 4: Anchored DSR Decay Curve + Resampled Equity Fan (First 252 Bars) */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* Left 5 cols: Anchored DSR Decay Curve */}
          <EditorialExhibit
            id="er-exhibit-ch4_dsr_decay"
            className="lg:col-span-5"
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

          {/* Right 7 cols: Resampled Equity Fan — First 252 Bars */}
          <EditorialExhibit
            id="er-exhibit-ch4_equity_fan"
            className="lg:col-span-7"
            title="Resampled equity fan — first 252 bars"
            subtitle="Pointwise p5–p95 and p25–p75 quantiles beside observed 2019 equity (not a zero-edge null)."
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
                  No 252-bar equity fan data attached to this run.
                </p>
              ) : fanTable ? (
                <div className="max-h-[265px] overflow-auto border-y border-hairline">
                  <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                    <thead className="sticky top-0 bg-bg border-b border-hairline-strong text-text-2">
                      <tr>
                        <th className="py-1.5 pr-2 text-left font-normal">Bar (0–251)</th>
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
                          domain={[0, Math.max(251, fanChartData.length - 1)]}
                          ticks={[0, 50, 100, 150, 200, 251]}
                          tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                          label={{
                            value: 'Trading bar (0–251)',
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
                n = {bundle.mcFan.length} trading bars (2019 only — first {bundle.mcFan.length} of{' '}
                {p?.actual_trl_observations.toLocaleString() ?? '1,686'} bars). Bands are pointwise
                quantiles from a resample of the strategy&apos;s own returns rather than a zero-edge
                null distribution; no skill claim is made from this fan.
              </EditorialNote>
              <ExhibitNarrativeReading
                reading={narrative.exhibits.ch4_equity_fan?.reading}
                crossReference={narrative.exhibits.ch4_equity_fan?.cross_reference}
                collateralLinks={narrative.exhibits.ch4_equity_fan?.collateralLinks}
              />
            </div>
          </EditorialExhibit>
        </div>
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
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        {/* Left 6 cols: Normal Q-Q Plot */}
        <EditorialExhibit
          id="er-exhibit-ch4_normal_qq"
          className="lg:col-span-6"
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
          className="lg:col-span-6"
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
      </div>

      <ChapterSynthesisCard
        synthesis={narrative.chapter_synthesis}
        nextBridge={narrative.next_chapter_bridge}
        nextChapterId={narrative.next_chapter_id}
      />

      {/* Layer 3: Technical Appendix Drawer (All v9 statistical proofs preserved verbatim) */}
      <AppendixDrawer
        title="Technical Appendix · Statistical Proofs, Multiple-Testing Audit & Raw 5×5 Grid"
        summary="implied_V / κ DSR derivation, MCS/PBO/SPA/MC-Null audit table, and raw sensitivity matrix"
        countLabel={p ? `PBO ${(p.pbo * 100).toFixed(0)}% · V=${dsrCurve?.impliedV.toFixed(2) ?? '—'}` : undefined}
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
                        Discovery gate ≤ 30% across CPCV splits (equivalent to{' '}
                        {Math.round(p.pbo * 20)} of 20 splits; observed across {p.cpcv_n_paths}{' '}
                        combinatorial paths).
                      </div>
                    </td>
                    <td className="py-2.5 pl-3 text-right align-top font-mono tabular-nums">
                      <StatusWord tone={p.pbo <= 0.3 ? 'good' : 'bad'}>
                        {fmtPct(p.pbo * 100, 0, false)}
                      </StatusWord>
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
