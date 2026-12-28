'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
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
import {
  buildWeatherSeries,
  closedTradesByExit,
  computeCrashEpisodeSlices,
  computeForwardClimateMix,
  computeLabelLag,
  computeRegimeEpisodesAndMetrics,
  computeRegimeMetrics,
  computeRegimeTransitions,
  computeRegimeViolinStats,
  dailyReturns,
  REGIME_PALETTE,
  SERIES_PALETTE,
  type ClimateDayObservation,
  type CrashEpisodeSlice,
  type DatedValue,
  type RegimeAccordionRow,
  type RegimeId,
  type RegimeViolinRow,
} from '@/lib/equityReportAnalytics';
import {
  fmtNum,
  fmtPct,
  fmtUsd,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import type { EquityCurvePoint } from '@/types/api';
import type {
  EquityReportBundle,
  EquityTradeRecord,
  Passport12CellEntry,
  ReportViewMode,
} from '@/types/equityReport';

interface Chapter3WeatherProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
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

interface UnifiedCrashEpisode {
  id: string;
  label: string;
  startDate: string;
  troughDate: string | null;
  endDate: string;
  inCoverage: boolean;
  nSessions: number;
  strategyCurve: DatedValue[];
  benchmarkCurve: DatedValue[];
  episodeReturnPct: number | null;
  benchmarkReturnPct: number | null;
  excessReturnPct: number | null;
  episodeMaxDdPct: number | null;
  benchmarkMaxDdPct: number | null;
  recoveryDays: number | null;
  tradesActive: number;
  pctSessionsFlatInCash: number | null;
  netFrictionUsd: number | null;
  isFreshCapitalReplay: boolean;
  sourceLabel: string;
  note: string;
}

const CLIMATE_STATE_ORDER = ['calm', 'normal', 'elevated', 'crisis'] as const;

const REGIME_IDS: readonly RegimeId[] = [0, 1, 2, 3];

export const EPISODE_PAGE_SIZE = 10;

const HATCHED_BG_STYLE = {
  backgroundImage:
    'repeating-linear-gradient(-45deg, transparent, transparent 5px, var(--hairline) 5px, var(--hairline) 6px)',
};

const REGIME_COLOR_BY_NAME: Record<string, string> = {
  CALM: REGIME_PALETTE[0].color,
  NORMAL: REGIME_PALETTE[1].color,
  ELEVATED: REGIME_PALETTE[2].color,
  CRISIS: REGIME_PALETTE[3].color,
};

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

function colorForStateKey(key: string): string {
  const upper = key.toUpperCase();
  if (REGIME_COLOR_BY_NAME[upper]) return REGIME_COLOR_BY_NAME[upper];
  if (upper.includes('CRISIS')) return REGIME_PALETTE[3].color;
  if (upper.includes('ELEVATED')) return REGIME_PALETTE[2].color;
  if (upper.includes('NORMAL')) return REGIME_PALETTE[1].color;
  if (upper.includes('CALM')) return REGIME_PALETTE[0].color;
  return SERIES_PALETTE.strategy;
}

export function Chapter3Weather({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
}: Chapter3WeatherProps) {
  const { scenario } = useEquityReportScenario();
  const narrative = useChapterNarrative(3, bundle);
  const {
    tooltip: matrixTooltip,
    showTooltip: showMatrixTooltip,
    moveTooltip: moveMatrixTooltip,
    hideTooltip: hideMatrixTooltip,
  } = useFloatingTooltip();
  const isEvidence = viewMode === 'evidence';
  const capitalScale = scenario.capitalUsd / 100_000;

  const [horizonTable, setHorizonTable] = useState(false);
  const [metricsTable, setMetricsTable] = useState(false);
  const [selectedCrashId, setSelectedCrashId] = useState<string>('rate_shock_2022');
  const [expanded4State, setExpanded4State] = useState<Record<string, boolean>>({});
  const [expanded12Cell, setExpanded12Cell] = useState<Record<string, boolean>>({});
  const [showAll12Cells, setShowAll12Cells] = useState(true);
  const [episodePages, setEpisodePages] = useState<Record<string, number>>({});

  const episodeResetKey = `${bundle.summary.strategy_id}:${bundle.summary.job_id}:${scenario.dropTop3}:${scenario.regimeFilter}`;
  useEffect(() => {
    setEpisodePages({});
  }, [episodeResetKey]);

  const setRegimeEpisodePage = (stateKey: string, nextPage: number) => {
    setEpisodePages((prev) => ({ ...prev, [stateKey]: Math.max(1, nextPage) }));
  };

  const p = bundle.passport;
  const bars = useMemo(() => buildWeatherSeries(bundle.chartData), [bundle.chartData]);
  const closedAll = useMemo(() => closedTradesByExit(bundle.trades), [bundle.trades]);
  const activeTrades = useMemo(
    () => (scenario.dropTop3 ? dropTopWinners(closedAll, 3) : closedAll),
    [closedAll, scenario.dropTop3],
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

  // Equity curve input for fallback Crash Episode Slices
  const crashEquityCurve = useMemo<EquityCurvePoint[]>(() => {
    if (bundle.dailyReturns && bundle.dailyReturns.length >= 2) {
      let eq = 1.0;
      return bundle.dailyReturns.map((pt) => {
        if (pt.equity != null && Number.isFinite(pt.equity) && pt.equity > 0) {
          eq = pt.equity;
        } else if (Number.isFinite(pt.daily_return)) {
          eq *= 1 + pt.daily_return;
        }
        return { date: pt.date, equity: eq, drawdown_pct: pt.drawdown ?? 0 };
      });
    }
    if (bundle.chartData?.mean_curve && bundle.chartData.mean_curve.length >= 2) {
      return bundle.chartData.mean_curve;
    }
    return bundle.chartData?.paths?.[0]?.points ?? [];
  }, [bundle.dailyReturns, bundle.chartData]);

  const fallbackCrashSlices = useMemo(
    () =>
      computeCrashEpisodeSlices(
        crashEquityCurve,
        bundle.chartData?.market_price_curve,
        activeTrades,
      ),
    [crashEquityCurve, bundle.chartData?.market_price_curve, activeTrades],
  );

  const hasFreshCapitalReplay = Boolean(
    bundle.stressEpisodes &&
      bundle.stressEpisodes.mode === 'fresh_capital_kernel_replay' &&
      bundle.stressEpisodes.episodes.length > 0,
  );

  const crashEpisodes = useMemo<UnifiedCrashEpisode[]>(() => {
    const engine = bundle.stressEpisodes;
    if (engine && engine.episodes.length > 0) {
      return engine.episodes.map((ep) => {
        const isFresh = ep.mode === 'fresh_capital_kernel_replay';
        return {
          id: ep.episode_id,
          label: ep.label,
          startDate: ep.start_date,
          troughDate: ep.trough_date,
          endDate: ep.end_date,
          inCoverage: ep.covered,
          nSessions: ep.n_sessions,
          strategyCurve: ep.strategy_curve.map((pt) => ({ date: pt.date, value: pt.equity })),
          benchmarkCurve: ep.benchmark_curve.map((pt) => ({ date: pt.date, value: pt.equity })),
          episodeReturnPct: Number.isFinite(ep.episode_return_pct) ? ep.episode_return_pct : null,
          benchmarkReturnPct: Number.isFinite(ep.benchmark_return_pct)
            ? ep.benchmark_return_pct
            : null,
          excessReturnPct: Number.isFinite(ep.excess_protection_pct)
            ? ep.excess_protection_pct
            : null,
          episodeMaxDdPct: Number.isFinite(ep.max_dd_pct) ? ep.max_dd_pct : null,
          benchmarkMaxDdPct: Number.isFinite(ep.benchmark_max_dd_pct)
            ? ep.benchmark_max_dd_pct
            : null,
          recoveryDays: ep.recovery_days,
          tradesActive: ep.trades_active,
          pctSessionsFlatInCash: Number.isFinite(ep.pct_sessions_flat_cash)
            ? ep.pct_sessions_flat_cash
            : null,
          netFrictionUsd: Number.isFinite(ep.net_friction_usd) ? ep.net_friction_usd : null,
          isFreshCapitalReplay: isFresh,
          sourceLabel: isFresh
            ? 'Fresh-capital $100K kernel replay'
            : 'Daily-returns CPCV slice',
          note: isFresh
            ? `Fresh-capital $100K kernel replay (${ep.start_date} → ${ep.end_date}, trough ${ep.trough_date}, n = ${ep.n_sessions} sessions, net friction $${ep.net_friction_usd.toFixed(2)}). Causal Rust bar-by-bar execution starting flat in $100K cash.`
            : `Daily-returns CPCV slice (${ep.start_date} → ${ep.end_date}, n = ${ep.n_sessions} sessions) re-indexed to 1.00 at episode onset.`,
        };
      });
    }

    return fallbackCrashSlices.map((s: CrashEpisodeSlice) => ({
      id: s.id,
      label: s.label,
      startDate: s.startDate,
      troughDate: null,
      endDate: s.endDate,
      inCoverage: s.inCoverage,
      nSessions: s.nSessions,
      strategyCurve: s.strategyCurve,
      benchmarkCurve: s.benchmarkCurve,
      episodeReturnPct: s.episodeReturnPct,
      benchmarkReturnPct: s.benchmarkReturnPct,
      excessReturnPct: s.excessReturnPct,
      episodeMaxDdPct: s.episodeMaxDdPct,
      benchmarkMaxDdPct: s.benchmarkMaxDdPct,
      recoveryDays: s.recoveryDays,
      tradesActive: s.tradesActive,
      pctSessionsFlatInCash: s.pctSessionsFlatInCash,
      netFrictionUsd: null,
      isFreshCapitalReplay: false,
      sourceLabel: 'Daily-returns CPCV slice',
      note: `Daily-returns CPCV slice · ${s.note}`,
    }));
  }, [bundle.stressEpisodes, fallbackCrashSlices]);

  useEffect(() => {
    if (crashEpisodes.length === 0) return;
    if (crashEpisodes.some((ep) => ep.id === selectedCrashId)) return;
    const preferred =
      crashEpisodes.find((ep) => ep.id === 'rate_shock_2022' || ep.id === 'rate_bear_2022') ??
      crashEpisodes.find((ep) => ep.inCoverage) ??
      crashEpisodes[0];
    if (preferred) setSelectedCrashId(preferred.id);
  }, [crashEpisodes, selectedCrashId]);

  const activeCrashSlice = useMemo(() => {
    const exact = crashEpisodes.find((s) => s.id === selectedCrashId);
    if (exact) return exact;
    return (
      crashEpisodes.find((s) => s.id === 'rate_shock_2022' || s.id === 'rate_bear_2022') ??
      crashEpisodes.find((s) => s.inCoverage) ??
      crashEpisodes[0] ??
      null
    );
  }, [crashEpisodes, selectedCrashId]);

  const crashChartData = useMemo(() => {
    if (!activeCrashSlice || !activeCrashSlice.inCoverage) return [];
    const benchByDate = new Map(
      activeCrashSlice.benchmarkCurve.map((pt) => [pt.date, (pt.value - 1) * 100]),
    );
    const stratByDate = new Map(
      activeCrashSlice.strategyCurve.map((pt) => [pt.date, (pt.value - 1) * 100]),
    );
    const dates = Array.from(
      new Set([
        ...activeCrashSlice.strategyCurve.map((d) => d.date),
        ...activeCrashSlice.benchmarkCurve.map((d) => d.date),
      ]),
    ).sort((a, b) => a.localeCompare(b));

    return dates.map((date) => ({
      date,
      strategyPct: stratByDate.get(date) ?? null,
      benchmarkPct: benchByDate.get(date) ?? null,
    }));
  }, [activeCrashSlice]);

  // Tier 1 v2.5 climate observations (if populated)
  const v25ClimateObs = useMemo<ClimateDayObservation[]>(() => {
    const series = bundle.v25Climate?.series;
    if (!series || series.length === 0) return [];
    return series.map((pt) => ({
      date: pt.date,
      regime: pt.stress_level ?? pt.cell_key ?? pt.market_regime ?? null,
      stress: pt.stress_level ?? null,
    }));
  }, [bundle.v25Climate]);

  const regimeMetrics = useMemo(
    () => computeRegimeMetrics(activeTrades, p, bars),
    [activeTrades, p, bars],
  );

  const regimeEpisodes = useMemo(
    () =>
      computeRegimeEpisodesAndMetrics({
        chartData: bundle.chartData,
        dailyReturns: bundle.dailyReturns,
        trades: activeTrades,
        v25Climate: bundle.v25Climate,
        climateOutlook: bundle.climateOutlook,
        passport: p,
        matrix12: bundle.matrix12,
      }),
    [
      bundle.chartData,
      bundle.dailyReturns,
      activeTrades,
      bundle.v25Climate,
      bundle.climateOutlook,
      p,
      bundle.matrix12,
    ],
  );

  const fourStateRowByRegime = useMemo(() => {
    const map = new Map<RegimeId, RegimeAccordionRow>();
    for (const r of regimeEpisodes.fourState) {
      if (r.regimeId != null) map.set(r.regimeId, r);
    }
    return map;
  }, [regimeEpisodes.fourState]);

  const toggle4StateRow = (key: string) => {
    setExpanded4State((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggle12CellRow = (key: string) => {
    setExpanded12Cell((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const all4StateExpanded = useMemo(
    () =>
      regimeEpisodes.fourState.length > 0 &&
      regimeEpisodes.fourState.every((r) => Boolean(expanded4State[r.key])),
    [regimeEpisodes.fourState, expanded4State],
  );

  const toggleAll4State = () => {
    const nextVal = !all4StateExpanded;
    const next: Record<string, boolean> = {};
    for (const r of regimeEpisodes.fourState) next[r.key] = nextVal;
    setExpanded4State(next);
  };

  const visible12CellRows = useMemo(
    () =>
      showAll12Cells
        ? regimeEpisodes.twelveCell
        : regimeEpisodes.twelveCell.filter(
            (r) => r.duration.totalDays > 0 || r.nTrades > 0,
          ),
    [regimeEpisodes.twelveCell, showAll12Cells],
  );

  const all12CellExpanded = useMemo(
    () =>
      visible12CellRows.length > 0 &&
      visible12CellRows.every((r) => Boolean(expanded12Cell[r.key])),
    [visible12CellRows, expanded12Cell],
  );

  const toggleAll12Cell = () => {
    const nextVal = !all12CellExpanded;
    const next: Record<string, boolean> = {};
    for (const r of visible12CellRows) next[r.key] = nextVal;
    setExpanded12Cell(next);
  };

  // Per-regime Hold Days & Worst MAE Dip (honest — never fabricates intraday MAE when absent)
  const regimeExtras = useMemo(() => {
    const map = new Map<
      RegimeId,
      { avgHoldDays: number | null; worstMaePct: number | null; worstClosePct: number | null }
    >();
    for (const rid of REGIME_IDS) {
      const regTrades = activeTrades.filter((t) => t.entry_regime === rid);
      const holds = regTrades
        .map((t) => t.holding_bars)
        .filter((v): v is number => v != null && Number.isFinite(v));
      const avgHoldDays =
        holds.length > 0 ? holds.reduce((a, b) => a + b, 0) / holds.length : null;

      const maes: number[] = [];
      for (const t of regTrades) {
        if (t.mae_pct != null && Number.isFinite(t.mae_pct)) {
          maes.push(t.mae_pct);
        } else if (t.pnl_path_pct && t.pnl_path_pct.length > 0) {
          maes.push(Math.min(...t.pnl_path_pct));
        }
      }
      const worstMaePct = maes.length > 0 ? Math.min(...maes) : null;

      const closePcts = regTrades
        .map((t) => t.realized_pnl_pct)
        .filter((v): v is number => v != null && Number.isFinite(v));
      const worstClosePct = closePcts.length > 0 ? Math.min(...closePcts) : null;

      map.set(rid, { avgHoldDays, worstMaePct, worstClosePct });
    }
    return map;
  }, [activeTrades]);

  const violinRows = useMemo(
    () => computeRegimeViolinStats(activeTrades),
    [activeTrades],
  );

  const forwardClimate = useMemo(
    () =>
      computeForwardClimateMix(
        dailySeries,
        v25ClimateObs.length > 0 ? v25ClimateObs : bars,
        activeTrades,
      ),
    [dailySeries, v25ClimateObs, bars, activeTrades],
  );

  const transitions = useMemo(() => computeRegimeTransitions(bars), [bars]);
  const labelLag = useMemo(() => computeLabelLag(bars), [bars]);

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

  const sortedByTrades = useMemo(
    () => [...regimeMetrics].sort((a, b) => b.nTrades - a.nTrades),
    [regimeMetrics],
  );
  const dominantRegime = sortedByTrades[0] ?? null;
  const zeroRegimes = useMemo(
    () => regimeMetrics.filter((r) => r.nTrades === 0).map((r) => r.name),
    [regimeMetrics],
  );
  const insuffCount = useMemo(
    () => regimeMetrics.filter((r) => r.insufficient).length,
    [regimeMetrics],
  );

  const headline = useMemo(() => {
    if (bars.length === 0) {
      return 'No historical price or regime series is attached to this run.';
    }
    if (zeroRegimes.length > 0 && dominantRegime) {
      return `Most trades land in ${dominantRegime.name} (n=${dominantRegime.nTrades}), while ${zeroRegimes.join(', ')} recorded zero trades.`;
    }
    return `Trades span all four volatility states, but ${insuffCount} of 4 buckets lack 30-trade sample depth.`;
  }, [bars.length, dominantRegime, zeroRegimes, insuffCount]);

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
      populatedCount: m.total_cells - m.insufficient_sample_count,
    };
  }, [bundle.matrix12]);

  const anyCountMismatch = regimeMetrics.some((r) => r.nTrades !== r.passportCount);
  const engineClimate = bundle.climateOutlook ?? null;
  const engineMarkovScenario =
    engineClimate?.scenarios.find((s) => s.name.toLowerCase().includes('markov')) ?? null;
  const engineAdverseScenario =
    engineClimate?.scenarios.find((s) => s.name.toLowerCase().includes('adverse')) ?? null;
  const markov1YMix =
    forwardClimate.mixes.find((m) => m.id === 'markov_1y') ?? null;
  const adverseMix =
    forwardClimate.mixes.find((m) => m.id === 'adverse_bear_stress') ?? null;
  const mastheadCurrentState =
    bundle.v25Climate?.current_cell ??
    (engineClimate && engineClimate.current_market_regime && engineClimate.current_stress_level
      ? `${engineClimate.current_market_regime}.${engineClimate.current_stress_level}`
      : (forwardClimate.currentStateKey ?? '—'));
  const climateOutlookState =
    engineClimate && engineClimate.current_market_regime && engineClimate.current_stress_level
      ? `${engineClimate.current_market_regime}.${engineClimate.current_stress_level}`
      : mastheadCurrentState;
  const mastheadMarkovRetPct =
    engineMarkovScenario?.expected_annualized_return_pct ??
    markov1YMix?.expectedAnnReturnPct ??
    null;
  const mastheadAdverseRetPct =
    engineAdverseScenario?.expected_annualized_return_pct ??
    adverseMix?.expectedAnnReturnPct ??
    null;

  const hasV25Hazard =
    bundle.v25Climate?.hazard_p01 != null ||
    engineClimate?.current_p01_raw != null ||
    Boolean(bundle.v25Climate?.series?.some((s) => s.hazard_p01 != null));

  return (
    <div className="space-y-10" data-testid="chapter-3-weather">
      {/* Chapter 3 Masthead — Sable Heron */}
      <ChapterMasthead
        chapterId={3}
        eyebrow="Chapter 03 · The Weather — When does it work, when does it struggle, and what climate are we in?"
        meta={`Regime model ${p?.regime_model_version ?? '1.0.0'} · 4 states · v2.5 Shadow (not live authority)`}
        headline={headline}
        evidenceMode={isEvidence}
        evidenceStrip={
          isEvidence ? (
            <>
              <span>sessions={bars.length}</span>
              <span>contiguous_bands={contiguousBands.length}</span>
              <span>transitions={transitions.nTransitions}</span>
              <span>shocks_3sigma={labelLag.events.length}</span>
              {p?.regime_labels_hash && (
                <span>labels_hash={p.regime_labels_hash.slice(0, 12)}</span>
              )}
            </>
          ) : undefined
        }
      >
        <p>
          Every trading rule is a bet on market weather. Across{' '}
          <LiveNum>{bars.length.toLocaleString()}</LiveNum> historical sessions on{' '}
          {bundle.summary.ticker}, activity concentrates in{' '}
          <LiveNum>{dominantRegime?.name ?? '—'}</LiveNum> (
          <LiveNum flashKey={dominantRegime?.nTrades}>{dominantRegime?.nTrades ?? 0}</LiveNum>{' '}
          trades,{' '}
          <LiveNum
            flashKey={((dominantRegime?.netPnlUsd ?? 0) * capitalScale).toFixed(2)}
            tone={(dominantRegime?.netPnlUsd ?? 0) >= 0 ? 'good' : 'bad'}
          >
            {dominantRegime ? fmtUsd(dominantRegime.netPnlUsd * capitalScale, true) : '—'}
          </LiveNum>{' '}
          net P&amp;L,{' '}
          <GlossaryTerm
            termKey="wilson_ci"
            label="win rate"
            liveValue={
              dominantRegime?.winRate != null
                ? fmtPct(dominantRegime.winRate * 100, 1, false)
                : '—'
            }
          />{' '}
          of{' '}
          <LiveNum>
            {dominantRegime?.winRate != null
              ? fmtPct(dominantRegime.winRate * 100, 0, false)
              : '—'}
          </LiveNum>
          ).{' '}
          {zeroRegimes.length > 0
            ? `${zeroRegimes.join(' and ')} logged zero trades in discovery, so behavior there is untested.`
            : `${insuffCount} of 4 stress states hold fewer than 30 trades, widening uncertainty intervals substantially.`}
        </p>

        <p>
          At the trailing edge of the sample, the market sits in{' '}
          <LiveNum>{mastheadCurrentState}</LiveNum>
          . Weighting conditional daily performance by a 1-year Markov transition forecast projects{' '}
          <LiveNum>{fmtPct(mastheadMarkovRetPct, 2)}</LiveNum> annualized return (
          <LiveNum>{fmtPct(mastheadAdverseRetPct, 2)}</LiveNum> under an adverse 2×
          bear-stress mix). Any 12-cell composite regime diagnostics below are strictly{' '}
          <strong className="font-medium text-text">v2.5 Shadow (not live authority)</strong> —
          read-only telemetry not consumed by production bots.
        </p>
      </ChapterMasthead>

      {/* Exhibit 1: Historical Crash Protection Replay */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={narrative.exhibits.ch3_crash_replay?.setup} />

        <EditorialExhibit
          id="er-exhibit-ch3_crash_replay"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Historical Crash Protection Replay</span>
              <GlossaryTerm termKey="stress_episode_replay" iconOnly />
            </span>
          }
          subtitle={
            hasFreshCapitalReplay
              ? 'Fresh-capital $100K kernel replay vs. unlevered underlying across major historical drawdowns.'
              : 'Daily-returns CPCV slice re-indexed vs. unlevered underlying across major historical drawdowns.'
          }
          actions={
            <div className="flex flex-wrap items-center gap-3">
              {crashEpisodes.map((ep) => (
                <ToggleTextButton
                  key={ep.id}
                  active={activeCrashSlice?.id === ep.id}
                  onClick={() => setSelectedCrashId(ep.id)}
                >
                  {ep.label}
                </ToggleTextButton>
              ))}
            </div>
          }
          footnote={activeCrashSlice?.note}
        >
          {!activeCrashSlice || !activeCrashSlice.inCoverage ? (
            <p className="py-8 text-center text-xs text-text-2">
              {activeCrashSlice?.label ?? 'Selected episode'} (
              {activeCrashSlice?.startDate ?? '—'} → {activeCrashSlice?.endDate ?? '—'}) falls
              outside the covered discovery window for this snapshot.
            </p>
          ) : (
            <div className="space-y-4" data-testid="ch3-crash-replay">
              <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-[11px] text-text-2">
                <span>
                  Replay basis:{' '}
                  <StatusWord tone={activeCrashSlice.isFreshCapitalReplay ? 'good' : 'muted'}>
                    {activeCrashSlice.sourceLabel}
                  </StatusWord>
                </span>
                <span className="tabular-nums text-text-3">
                  {activeCrashSlice.startDate} → {activeCrashSlice.endDate}
                  {activeCrashSlice.troughDate ? ` · Trough ${activeCrashSlice.troughDate}` : ''}
                  {activeCrashSlice.netFrictionUsd != null
                    ? ` · Net friction $${activeCrashSlice.netFrictionUsd.toFixed(2)}`
                    : ''}
                </span>
              </div>

              {/* 5-metric crash episode hairline strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-px bg-hairline border-y border-hairline font-mono text-xs tabular-nums">
                <div className="bg-surface p-3">
                  <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                    Strategy Return
                  </div>
                  <div
                    className={`mt-0.5 text-base font-medium ${
                      (activeCrashSlice.episodeReturnPct ?? 0) >= 0 ? 'text-mint' : 'text-alert'
                    }`}
                  >
                    {fmtPct(activeCrashSlice.episodeReturnPct, 2)}
                  </div>
                  <div className="text-[10px] text-text-2">
                    vs {bundle.summary.ticker} {fmtPct(activeCrashSlice.benchmarkReturnPct, 1)}
                  </div>
                </div>
                <div className="bg-surface p-3">
                  <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                    Strategy Max DD
                  </div>
                  <div className="mt-0.5 text-base font-medium text-alert">
                    {activeCrashSlice.episodeMaxDdPct != null
                      ? `-${activeCrashSlice.episodeMaxDdPct.toFixed(2)}%`
                      : '—'}
                  </div>
                  <div className="text-[10px] text-text-2">
                    Stock DD{' '}
                    {activeCrashSlice.benchmarkMaxDdPct != null
                      ? `-${activeCrashSlice.benchmarkMaxDdPct.toFixed(1)}%`
                      : '—'}
                  </div>
                </div>
                <div className="bg-surface p-3">
                  <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                    Active Trades
                  </div>
                  <div className="mt-0.5 text-base font-medium text-text">
                    {activeCrashSlice.tradesActive}
                  </div>
                  <div className="text-[10px] text-text-2">
                    {activeCrashSlice.nSessions} sessions
                  </div>
                </div>
                <div className="bg-surface p-3">
                  <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                    Flat in Cash
                  </div>
                  <div className="mt-0.5 text-base font-medium text-text">
                    {activeCrashSlice.pctSessionsFlatInCash != null
                      ? `${activeCrashSlice.pctSessionsFlatInCash.toFixed(0)}%`
                      : '—'}
                  </div>
                  <div className="text-[10px] text-text-2">% of crash sessions</div>
                </div>
                <div className="bg-surface p-3">
                  <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                    Excess vs Stock
                  </div>
                  <div
                    className={`mt-0.5 text-base font-medium ${
                      (activeCrashSlice.excessReturnPct ?? 0) >= 0 ? 'text-mint' : 'text-alert'
                    }`}
                  >
                    {fmtPct(activeCrashSlice.excessReturnPct, 1)}
                  </div>
                  <div className="text-[10px] text-text-2">
                    {activeCrashSlice.recoveryDays != null
                      ? `Recov. ${activeCrashSlice.recoveryDays}b`
                      : 'Unrecovered in window'}
                  </div>
                </div>
              </div>

              <div className="h-[225px] w-full">
                <ResponsiveContainer width="100%" height={225}>
                  <LineChart
                    data={crashChartData}
                    margin={{ top: 10, right: 16, left: 16, bottom: 22 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      minTickGap={40}
                      tickFormatter={(d: string) => d.slice(5)}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}%`}
                      label={{
                        value: 'Re-indexed Return (%)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -4,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <ReferenceLine y={0} stroke="var(--hairline-strong)" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        color: 'var(--text)',
                        fontSize: 11,
                      }}
                      formatter={(val: number, name: string) => [
                        fmtPct(val, 2),
                        name === 'strategyPct'
                          ? 'Strategy (~10% notional)'
                          : `${bundle.summary.ticker} Buy & Hold`,
                      ]}
                    />
                    <Line
                      type="monotone"
                      dataKey="benchmarkPct"
                      stroke="var(--text-3)"
                      strokeWidth={1.4}
                      strokeDasharray="4 3"
                      dot={false}
                      isAnimationActive={false}
                      connectNulls
                    />
                    <Line
                      type="monotone"
                      dataKey="strategyPct"
                      stroke={SERIES_PALETTE.strategy}
                      strokeWidth={2.2}
                      dot={false}
                      isAnimationActive={false}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch3_crash_replay?.reading}
            crossReference={narrative.exhibits.ch3_crash_replay?.cross_reference}
            collateralLinks={narrative.exhibits.ch3_crash_replay?.collateralLinks}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 2 & 3: Per-Regime Performance Accordion (62%) + Grouped Regime Violin & IQR (38%) */}
      <EditorialAsymmetricSpread
        ratio="62/38"
        primary={
          <EditorialExhibit
            id="er-exhibit-ch3_regime_table"
            title="Win Rate, Mean Return, Hold Duration & Maximum Adverse Excursion (MAE) by Regime"
            subtitle="Buckets under 30 trades are flagged insufficient; Wilson 95% and Student-t 95% confidence intervals shown."
            actions={
              <>
                <ToggleTextButton
                  active={metricsTable}
                  onClick={() => setMetricsTable((v) => !v)}
                >
                  {metricsTable ? 'View as chart' : 'View as table'}
                </ToggleTextButton>
                <LensLink
                  lensId="ch3.regime_metrics"
                  label="YELLOW · T1"
                  lensOn={lensOn}
                  onInspect={onInspectLens}
                />
              </>
            }
            footnote={
              <>
                n = {activeTrades.length} closed trades across {bars.length.toLocaleString()} bars.
                Win-rate intervals use Wilson 95% CI; mean-return intervals use two-sided Student-t
                95% CI. Intervals are suppressed when n &lt; 2, and buckets with n &lt; 30 are
                marked insufficient. Worst MAE falls back to close-to-close trade floor when
                intraday MAE is not persisted.
              </>
            }
          >
            <div className="space-y-4">
              <ExhibitNarrativeSetup text={narrative.exhibits.ch3_regime_table?.setup} />
              {!metricsTable && (
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height={220}>
                    <ComposedChart
                      layout="vertical"
                      data={regimeReturnChartData}
                      margin={{ top: 8, right: 26, left: 26, bottom: 24 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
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
                      />
                      <ReferenceLine x={0} stroke="var(--text-2)" />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--surface)',
                          borderColor: 'var(--hairline-strong)',
                          color: 'var(--text)',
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
                          return [
                            `${val.toFixed(2)}%${ciStr} (n=${row?.nTrades ?? 0})`,
                            'Mean Return',
                          ];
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

              {/* Complete expandable 4-state per-regime accordion table */}
              <div className="space-y-2" data-testid="ch3-regime-4state-accordion">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-text-2">
                  <span>
                    Select any regime row to inspect granular metrics, consecutive-day spans, and
                    contiguous episode date ranges.
                  </span>
                  <ToggleTextButton active={all4StateExpanded} onClick={toggleAll4State}>
                    {all4StateExpanded ? 'Collapse all 4 states' : 'Expand all 4 states'}
                  </ToggleTextButton>
                </div>
                <div className="er-table-scroll overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">
                        <th className="sticky left-0 z-10 bg-surface py-2 pr-2 font-normal">
                          Regime <GlossaryTerm termKey="market_regime" iconOnly />
                        </th>
                        <th className="py-2 px-2 text-right font-normal">
                          Episodes / Days <GlossaryTerm termKey="regime_episode_span" iconOnly />
                        </th>
                        <th className="py-2 px-2 text-right font-normal">Trades</th>
                        <th className="py-2 px-2 text-right font-normal">
                          Win Rate <GlossaryTerm termKey="wilson_ci" iconOnly />
                        </th>
                        <th className="py-2 px-2 text-right font-normal">
                          Mean Return % <GlossaryTerm termKey="student_t_ci" iconOnly />
                        </th>
                        <th className="py-2 px-2 text-right font-normal">Average Hold</th>
                        <th className="py-2 px-2 text-right font-normal">
                          Worst MAE Dip <GlossaryTerm termKey="mae" iconOnly />
                        </th>
                        <th className="py-2 pl-2 text-right font-normal">
                          Net P&amp;L <GlossaryTerm termKey="pnl" iconOnly />
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline font-mono text-[11px] tabular-nums">
                      {regimeMetrics.map((row) => {
                        const pal = REGIME_PALETTE[row.regime];
                        const mismatch = !scenario.dropTop3 && row.nTrades !== row.passportCount;
                        const extra = regimeExtras.get(row.regime);
                        const scaledPnl = row.netPnlUsd * capitalScale;
                        const accRow = fourStateRowByRegime.get(row.regime);
                        const accKey = accRow?.key ?? pal.name;
                        const isExpanded = Boolean(expanded4State[accKey]);
                        const panelId = `ch3-4state-panel-${accKey.toLowerCase()}`;
                        return (
                          <Fragment key={row.regime}>
                            <tr className={isExpanded ? 'bg-surface-2/40' : undefined}>
                              <td className="sticky left-0 z-10 bg-surface py-2.5 pr-2">
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  aria-controls={panelId}
                                  onClick={() => toggle4StateRow(accKey)}
                                  className="group flex w-full items-center gap-x-1.5 text-left focus-visible:outline-none focus-visible:underline"
                                >
                                  <span
                                    className="inline-block w-3 shrink-0 text-[10px] text-text-3 group-hover:text-text"
                                    aria-hidden="true"
                                  >
                                    {isExpanded ? '▾' : '▸'}
                                  </span>
                                  <span
                                    className="inline-block h-2.5 w-2.5 shrink-0"
                                    style={{ backgroundColor: pal.color, opacity: 0.75 }}
                                    aria-hidden="true"
                                  />
                                  <span className="font-medium text-text group-hover:underline">
                                    {pal.code} · {pal.name}
                                  </span>
                                  {row.insufficient && (
                                    <StatusWord tone="warn">Insufficient</StatusWord>
                                  )}
                                </button>
                              </td>
                              <td className="py-2.5 px-2 text-right text-text-2">
                                {accRow ? (
                                  <>
                                    <span className="text-text">{accRow.duration.episodeCount} ep</span>
                                    <span className="block text-[9.5px] text-text-3">
                                      {accRow.duration.totalDays}d ({accRow.duration.occupancyPct.toFixed(0)}%)
                                    </span>
                                  </>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-right text-text">
                                {row.nTrades}
                                {mismatch && (
                                  <span className="block text-[9.5px] text-text-3">
                                    pass: {row.passportCount}
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-right text-text">
                                {row.winRate != null ? fmtPct(row.winRate * 100, 1, false) : '—'}
                                <span className="block text-[9.5px] text-text-3">
                                  {row.winRateCi
                                    ? `[${(row.winRateCi[0] * 100).toFixed(0)}%, ${(row.winRateCi[1] * 100).toFixed(0)}%]`
                                    : '—'}
                                </span>
                              </td>
                              <td className="py-2.5 px-2 text-right text-text">
                                {row.meanReturnPct != null ? fmtPct(row.meanReturnPct, 2) : '—'}
                                <span className="block text-[9.5px] text-text-3">
                                  {row.meanReturnCi
                                    ? `[${row.meanReturnCi[0].toFixed(1)}%, ${row.meanReturnCi[1].toFixed(1)}%]`
                                    : '—'}
                                </span>
                              </td>
                              <td className="py-2.5 px-2 text-right text-text-2">
                                {extra?.avgHoldDays != null ? `${extra.avgHoldDays.toFixed(1)}d` : '—'}
                              </td>
                              <td className="py-2.5 px-2 text-right text-text-2">
                                {extra?.worstMaePct != null ? (
                                  <span className="text-alert">{fmtPct(extra.worstMaePct, 2)}</span>
                                ) : extra?.worstClosePct != null ? (
                                  <span>
                                    —
                                    <span className="block text-[9.5px] text-text-3">
                                      min {fmtPct(extra.worstClosePct, 1)}
                                    </span>
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td
                                className={`py-2.5 pl-2 text-right font-medium ${
                                  scaledPnl > 0
                                    ? 'text-mint'
                                    : scaledPnl < 0
                                      ? 'text-alert'
                                      : 'text-text-2'
                                }`}
                              >
                                {row.nTrades > 0 ? fmtUsd(scaledPnl, true) : '—'}
                              </td>
                            </tr>
                            {isExpanded && accRow && (
                              <tr id={panelId} data-testid={`ch3-4state-detail-${accKey.toLowerCase()}`}>
                                <td colSpan={8} className="p-0">
                                  <RegimeAccordionDetailPanel
                                    row={accRow}
                                    capitalScale={capitalScale}
                                    accentColor={pal.color}
                                    page={episodePages[`4state:${accRow.key}`] ?? 1}
                                    onPageChange={(nextPage) =>
                                      setRegimeEpisodePage(`4state:${accRow.key}`, nextPage)
                                    }
                                  />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {anyCountMismatch && !scenario.dropTop3 && (
                <EditorialNote label="Count discrepancy:" tone="warn">
                  Closed-trade counts and passport{' '}
                  <span className="font-mono text-text">n_trades_per_regime</span> differ; both
                  figures are shown above.
                </EditorialNote>
              )}
              <ExhibitNarrativeReading
                reading={narrative.exhibits.ch3_regime_table?.reading}
                crossReference={narrative.exhibits.ch3_regime_table?.cross_reference}
                collateralLinks={narrative.exhibits.ch3_regime_table?.collateralLinks}
              />
            </div>
          </EditorialExhibit>
        }
        secondary={
          <EditorialExhibit
            id="er-exhibit-ch3_regime_violins"
            title={
              <span className="inline-flex flex-wrap items-baseline gap-1.5">
                <span>Per-Regime Return Violins &amp; Interquartile Range (IQR)</span>
                <GlossaryTerm termKey="normal_qq_kde" iconOnly />
              </span>
            }
            subtitle="Silverman Kernel Density Estimation (KDE) trade-return shapes overlaid with 10th–90th percentile whiskers, middle-50% box, and median."
          >
            <div className="space-y-4">
              <ExhibitNarrativeSetup text={narrative.exhibits.ch3_regime_violins?.setup} />
              <RegimeViolinPlot rows={violinRows} />
              <ExhibitNarrativeReading
                reading={narrative.exhibits.ch3_regime_violins?.reading}
                crossReference={narrative.exhibits.ch3_regime_violins?.cross_reference}
                collateralLinks={narrative.exhibits.ch3_regime_violins?.collateralLinks}
              />
            </div>
          </EditorialExhibit>
        }
      />

      {/* Exhibit 4: Forward Climate-Mix Expectancy Table */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={narrative.exhibits.ch3_climate_outlook?.setup} />

        <EditorialExhibit
          id="er-exhibit-ch3_climate_outlook"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Forward Climate-Mix Expectancy</span>
              <GlossaryTerm termKey="climate_mix" iconOnly />
            </span>
          }
          subtitle={
            engineClimate
              ? `Engine-native climate outlook (${engineClimate.label_source}, n = ${engineClimate.total_sessions.toLocaleString()} sessions, as of ${engineClimate.current_date ?? '—'}).`
              : v25ClimateObs.length > 0
                ? 'Conditional daily return expectations under v2.5 Shadow climate states (not live authority).'
                : 'Conditional daily return expectations across four stress-regime occupancy mixes.'
          }
          footnote={
            engineClimate ? (
              <>
                Engine-native climate attribution across n ={' '}
                {engineClimate.total_sessions.toLocaleString()} discovery sessions and{' '}
                {engineClimate.total_trades} trades ({engineClimate.label_source}). Conditional
                forecasts assume stationary within-regime distributions and exclude live slippage
                drift.
              </>
            ) : (
              <>
                Computed across n = {forwardClimate.nAlignedDays.toLocaleString()} aligned trading
                sessions via law of total variance. Conditional expectations assume stationary
                within-regime distributions and do not include live execution slippage drift.
              </>
            )
          }
        >
          {engineClimate && engineClimate.scenarios.length > 0 ? (
            <div className="space-y-4" data-testid="ch3-climate-outlook">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">
                      <th className="py-2 pr-3 font-normal">Climate Mix Scenario</th>
                      <th className="py-2 px-3 font-normal">Regime Weights</th>
                      <th className="py-2 px-3 text-right font-normal">Expected Annual Return</th>
                      <th className="py-2 px-3 text-right font-normal">Expected Annual Volatility</th>
                      <th className="py-2 pl-3 text-right font-normal">Expected Sharpe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {engineClimate.scenarios.map((sc) => {
                      const orderedKeys = [
                        ...CLIMATE_STATE_ORDER.filter((k) => k in sc.regime_weights),
                        ...Object.keys(sc.regime_weights).filter(
                          (k) => !(CLIMATE_STATE_ORDER as readonly string[]).includes(k),
                        ),
                      ];
                      return (
                        <tr key={sc.name}>
                          <td className="py-2.5 pr-3 align-top">
                            <div className="font-medium text-text">{sc.name}</div>
                          </td>
                          <td className="py-2.5 px-3 align-middle min-w-[170px]">
                            <div
                              className="h-2.5 w-full flex overflow-hidden border border-hairline bg-bg-2"
                              aria-label={`Regime mix weights for ${sc.name}`}
                            >
                              {orderedKeys.map((k) => {
                                const w = sc.regime_weights[k] ?? 0;
                                if (w <= 0.001) return null;
                                return (
                                  <span
                                    key={k}
                                    title={`${k}: ${(w * 100).toFixed(1)}%`}
                                    style={{
                                      width: `${(w * 100).toFixed(1)}%`,
                                      backgroundColor: colorForStateKey(k),
                                    }}
                                    className="h-full block opacity-80"
                                  />
                                );
                              })}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[9.5px] text-text-3 tabular-nums">
                              {orderedKeys.map((k) => {
                                const w = sc.regime_weights[k] ?? 0;
                                if (w < 0.005) return null;
                                return (
                                  <span key={k}>
                                    {k.slice(0, 4)} {(w * 100).toFixed(0)}%
                                  </span>
                                );
                              })}
                            </div>
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right align-top font-mono tabular-nums font-medium ${
                              sc.expected_annualized_return_pct >= 0 ? 'text-mint' : 'text-alert'
                            }`}
                          >
                            {fmtPct(sc.expected_annualized_return_pct, 2)}
                          </td>
                          <td className="py-2.5 px-3 text-right align-top font-mono tabular-nums text-text-2">
                            {`${sc.expected_annualized_vol_pct.toFixed(2)}%`}
                          </td>
                          <td className="py-2.5 pl-3 text-right align-top font-mono tabular-nums text-text">
                            {fmtNum(sc.expected_sharpe, 2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Break-even crisis share readout */}
              <div className="border-t border-hairline pt-3 flex flex-wrap items-baseline justify-between gap-2 font-mono text-xs tabular-nums">
                <span className="text-text-2">Break-even Crisis occupancy share (E[ret] = 0%):</span>
                <span className="font-medium text-text">
                  {engineClimate.breakeven_crisis_share != null
                    ? `${(engineClimate.breakeven_crisis_share * 100).toFixed(1)}% of trading days in Crisis`
                    : 'No zero crossing inside 0–100% Crisis occupancy'}
                </span>
              </div>

              {/* Advisor verdict & exact stress-transition hazard calibration warning (plain editorial typography — zero tinted boxes) */}
              <div className="border-t border-hairline pt-3 space-y-2">
                <EditorialNote label="Advisor verdict:">
                  {engineClimate.advisor_verdict.replace(
                    /\braw uncalibrated p01\s*=/gi,
                    'raw uncalibrated stress-transition hazard = ',
                  )}
                </EditorialNote>
                <EditorialNote label="Hazard calibration warning:" tone="warn">
                  {engineClimate.p01_calibration_warning}
                  {engineClimate.current_p01_raw != null
                    ? ` · Latest raw stress-transition hazard = ${engineClimate.current_p01_raw.toFixed(4)} (${climateOutlookState} on ${engineClimate.current_date ?? '—'}).`
                    : ''}
                </EditorialNote>
              </div>
            </div>
          ) : forwardClimate.mixes.length === 0 ? (
            <p className="py-8 text-center text-xs text-text-2">
              Insufficient aligned regime and daily return observations to model forward climate
              mixes.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">
                      <th className="py-2 pr-3 font-normal">Climate Mix Scenario</th>
                      <th className="py-2 px-3 font-normal">Regime Weights</th>
                      <th className="py-2 px-3 text-right font-normal">Expected Annual Return</th>
                      <th className="py-2 px-3 text-right font-normal">Expected Annual Volatility</th>
                      <th className="py-2 pl-3 text-right font-normal">Expected Sharpe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {forwardClimate.mixes.map((mix) => (
                      <tr key={mix.id}>
                        <td className="py-2.5 pr-3 align-top">
                          <div className="font-medium text-text">{mix.label}</div>
                          <div className="text-[11px] text-text-2 mt-0.5">{mix.description}</div>
                        </td>
                        <td className="py-2.5 px-3 align-middle min-w-[170px]">
                          <div
                            className="h-2.5 w-full flex overflow-hidden border border-hairline bg-bg-2"
                            aria-label={`Regime mix weights for ${mix.label}`}
                          >
                            {forwardClimate.stateKeys.map((k) => {
                              const w = mix.weights[k] ?? 0;
                              if (w <= 0.001) return null;
                              return (
                                <span
                                  key={k}
                                  title={`${k}: ${(w * 100).toFixed(1)}%`}
                                  style={{
                                    width: `${(w * 100).toFixed(1)}%`,
                                    backgroundColor: colorForStateKey(k),
                                  }}
                                  className="h-full block opacity-80"
                                />
                              );
                            })}
                          </div>
                          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[9.5px] text-text-3 tabular-nums">
                            {forwardClimate.stateKeys.map((k) => {
                              const w = mix.weights[k] ?? 0;
                              if (w < 0.005) return null;
                              return (
                                <span key={k}>
                                  {k.slice(0, 4)} {(w * 100).toFixed(0)}%
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right align-top font-mono tabular-nums font-medium ${
                            mix.expectedAnnReturnPct != null && mix.expectedAnnReturnPct >= 0
                              ? 'text-mint'
                              : mix.expectedAnnReturnPct != null
                                ? 'text-alert'
                                : 'text-text-2'
                          }`}
                        >
                          {fmtPct(mix.expectedAnnReturnPct, 2)}
                        </td>
                        <td className="py-2.5 px-3 text-right align-top font-mono tabular-nums text-text-2">
                          {mix.expectedAnnVolPct != null
                            ? `${mix.expectedAnnVolPct.toFixed(2)}%`
                            : '—'}
                        </td>
                        <td className="py-2.5 pl-3 text-right align-top font-mono tabular-nums text-text">
                          {fmtNum(mix.expectedSharpe, 2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Break-even crisis share readout */}
              <div className="border-t border-hairline pt-3 flex flex-wrap items-baseline justify-between gap-2 font-mono text-xs tabular-nums">
                <span className="text-text-2">Break-even Crisis occupancy share (E[ret] = 0%):</span>
                <span className="font-medium text-text">
                  {forwardClimate.breakEvenCrisisShare != null
                    ? `${(forwardClimate.breakEvenCrisisShare * 100).toFixed(1)}% of trading days in Crisis`
                    : 'No zero crossing inside 0–100% Crisis occupancy'}
                </span>
              </div>
            </div>
          )}
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch3_climate_outlook?.reading}
            crossReference={narrative.exhibits.ch3_climate_outlook?.cross_reference}
            collateralLinks={narrative.exhibits.ch3_climate_outlook?.collateralLinks}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 5: 12-Cell Composite Regime Matrix (v2.5 Shadow) */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={narrative.exhibits.ch3_matrix12?.setup} />

        <EditorialExhibit
          id="er-exhibit-ch3_matrix12"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>12-Cell Composite Regime Matrix (Research Preview)</span>
              <GlossaryTerm termKey="v25_shadow_matrix" iconOnly />
            </span>
          }
          subtitle={`${V8_RELABELS.regimeShadow}${
            bundle.matrix12
              ? ` · ${matrixGrid?.populatedCount ?? 0}/${bundle.matrix12.total_cells} populated · ${bundle.matrix12.insufficient_sample_count}/${bundle.matrix12.total_cells} insufficient`
              : ''
          }`}
          actions={
            <LensLink
              lensId="ch3.matrix12"
              label="AMBER · T2"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          }
          footnote={
            matrixGrid ? (
              <>
                n = {bundle.matrix12?.total_cells ?? 12} cells (3 market regimes × 4 stress levels).
                Distinct from the 4-state bands below (regime model{' '}
                {p?.regime_model_version ?? '1.0.0'}), this shadow surface is read-only and not
                consumed by live bots. Stored placeholder zeros on insufficient cells are
                intentionally hidden as “—”.
              </>
            ) : undefined
          }
        >
          {!matrixGrid ? (
            <p className="py-6 text-center text-xs text-text-2">
              12-cell composite regime matrix is not attached to this snapshot (v2.5 Shadow).
            </p>
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-hairline-strong text-text-2">
                      <th className="py-2 pr-3 text-left uppercase font-normal">Market \ Stress</th>
                      {matrixGrid.stressLevels.map((stress) => (
                        <th key={stress} className="px-2.5 py-2 text-left uppercase font-normal">
                          {stress}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matrixGrid.marketRegimes.map((mr) => (
                      <tr key={mr} className="border-b border-hairline">
                        <th
                          scope="row"
                          className="py-2.5 pr-3 text-left font-medium uppercase text-text"
                        >
                          {mr}
                        </th>
                        {matrixGrid.stressLevels.map((stress) => {
                          const cell = matrixGrid.cellMap.get(`${mr}|${stress}`);
                          const isInsuff =
                            !cell ||
                            cell.n_trades === 0 ||
                            cell.status === 'insufficient_sample';
                          const cellTip = {
                            title: `${mr.toUpperCase()} · ${stress.toUpperCase()}`,
                            subtitle: 'v2.5 Shadow (not live authority)',
                            rows: isInsuff
                              ? [
                                  { label: 'Status', value: 'Insufficient (n < 30)', tone: 'warn' as const },
                                  { label: 'Closed Trades', value: String(cell?.n_trades ?? 0) },
                                ]
                              : [
                                  {
                                    label: 'Status',
                                    value: cell.qualified ? 'Qualified' : 'Unqualified',
                                    tone: cell.qualified ? ('good' as const) : ('bad' as const),
                                  },
                                  { label: 'Sharpe / Win Rate', value: `${fmtNum(cell.sharpe, 2)} / ${fmtPct(cell.win_rate * 100, 0, false)}` },
                                  { label: 'Avg Ret / Max Pos', value: `${fmtPct(cell.avg_return_pct, 2)} / ${(cell.max_position_pct * 100).toFixed(0)}%` },
                                  { label: 'Trades (n)', value: String(cell.n_trades) },
                                ],
                            context: isInsuff
                              ? 'Hatched cell lacks sufficient sample depth; placeholder zeros are masked so sparse regimes are not misread.'
                              : cell.qualification_reason || 'Read-only composite cell evidence; live bots still follow 4-state stress rules.',
                          };
                          return (
                            <td
                              key={stress}
                              onMouseEnter={(e) => showMatrixTooltip(e, cellTip)}
                              onMouseMove={(e) => moveMatrixTooltip(e, cellTip)}
                              onMouseLeave={hideMatrixTooltip}
                              onClick={() => toggle12CellRow(`${mr.toLowerCase()}.${stress.toLowerCase()}`)}
                              className={`border-l border-hairline px-2.5 py-2.5 align-top transition-colors hover:bg-surface-2/60 cursor-pointer ${
                                isInsuff ? 'bg-bg-2/70' : 'bg-surface'
                              }`}
                              style={isInsuff ? HATCHED_BG_STYLE : undefined}
                            >
                              {isInsuff ? (
                                <div className="space-y-0.5">
                                  <div className="flex items-baseline justify-between gap-2">
                                    <StatusWord tone="muted">Insufficient</StatusWord>
                                    <span className="text-[10px] text-text-3">
                                      n={cell?.n_trades ?? 0}
                                    </span>
                                  </div>
                                  <div className="text-xs text-text-3">—</div>
                                </div>
                              ) : (
                                <div className="space-y-0.5">
                                  <div className="flex items-baseline justify-between gap-2">
                                    <StatusWord tone={cell.qualified ? 'good' : 'bad'}>
                                      {cell.qualified ? 'Qualified' : 'Unqualified'}
                                    </StatusWord>
                                    <span className="text-[10px] text-text-2">
                                      n={cell.n_trades}
                                    </span>
                                  </div>
                                  <div className="text-xs font-medium text-text">
                                    Sharpe {fmtNum(cell.sharpe, 2)} ·{' '}
                                    {fmtPct(cell.win_rate * 100, 0, false)}
                                  </div>
                                  <div className="text-[10px] text-text-3">
                                    Avg {fmtPct(cell.avg_return_pct, 2)} · Pos{' '}
                                    {(cell.max_position_pct * 100).toFixed(0)}%
                                  </div>
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-hairline border-y border-hairline">
                {matrixGrid.marketRegimes.map((mr) => (
                  <div key={mr} className="py-3 space-y-2">
                    <div className="font-mono text-xs font-medium uppercase text-text">{mr}</div>
                    <dl className="divide-y divide-hairline font-mono text-[11px] tabular-nums">
                      {matrixGrid.stressLevels.map((stress) => {
                        const cell = matrixGrid.cellMap.get(`${mr}|${stress}`);
                        const isInsuff =
                          !cell ||
                          cell.n_trades === 0 ||
                          cell.status === 'insufficient_sample';
                        return (
                          <div
                            key={stress}
                            className="py-1.5 flex items-baseline justify-between gap-3"
                          >
                            <dt className="uppercase text-[10px] text-text-2">{stress}</dt>
                            <dd className="text-right">
                              {isInsuff ? (
                                <span className="text-text-2">
                                  Insufficient (n={cell?.n_trades ?? 0}) · —
                                </span>
                              ) : (
                                <span className="text-text">
                                  <StatusWord
                                    tone={cell.qualified ? 'good' : 'bad'}
                                    className="mr-2"
                                  >
                                    {cell.qualified ? 'Qualified' : 'Unqualified'}
                                  </StatusWord>
                                  Sharpe {fmtNum(cell.sharpe, 2)} (n={cell.n_trades})
                                </span>
                              )}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  </div>
                ))}
              </div>
              <EditorialHoverTooltip tooltip={matrixTooltip} />

              {/* Expandable 12-Cell Composite Regime Performance & Episode Accordion */}
              <div
                className="mt-6 pt-5 border-t border-hairline space-y-3"
                data-testid="ch3-regime-12cell-accordion"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div>
                    <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-text">
                      12-Cell Composite Regime Performance &amp; Episode Accordions (v2.5 Shadow —
                      Research Preview, Not Live Trading Authority)
                    </div>
                    <p className="mt-0.5 text-[11px] text-text-2">
                      Expand any cell (or click a cell in the matrix above) for granular behavioral
                      metrics, consecutive-day spans, and full contiguous episode date ranges.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <ToggleTextButton
                      active={!showAll12Cells}
                      onClick={() => setShowAll12Cells((v) => !v)}
                    >
                      {showAll12Cells ? 'Occupied cells only' : 'Show all 12 cells'}
                    </ToggleTextButton>
                    <ToggleTextButton active={all12CellExpanded} onClick={toggleAll12Cell}>
                      {all12CellExpanded ? 'Collapse all cells' : 'Expand all cells'}
                    </ToggleTextButton>
                  </div>
                </div>

                <div className="er-table-scroll overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">
                        <th className="sticky left-0 z-10 bg-surface py-2 pr-2 font-normal">
                          Composite Cell
                        </th>
                        <th className="py-2 px-2 text-right font-normal">Status</th>
                        <th className="py-2 px-2 text-right font-normal">
                          Episodes / Days <GlossaryTerm termKey="regime_episode_span" iconOnly />
                        </th>
                        <th className="py-2 px-2 text-right font-normal">Trades</th>
                        <th className="py-2 px-2 text-right font-normal">Win Rate</th>
                        <th className="py-2 px-2 text-right font-normal">Mean Return %</th>
                        <th className="py-2 px-2 text-right font-normal">Sharpe</th>
                        <th className="py-2 pl-2 text-right font-normal">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline font-mono text-[11px] tabular-nums">
                      {visible12CellRows.map((row) => {
                        const isExpanded = Boolean(expanded12Cell[row.key]);
                        const panelId = `ch3-12cell-panel-${row.key.replace(/[^a-z0-9]/gi, '-')}`;
                        const accent = colorForStateKey(row.stressLevel ?? row.key);
                        const scaledPnl = row.netPnlUsd * capitalScale;
                        return (
                          <Fragment key={row.key}>
                            <tr className={isExpanded ? 'bg-surface-2/40' : undefined}>
                              <td className="sticky left-0 z-10 bg-surface py-2 pr-2">
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  aria-controls={panelId}
                                  onClick={() => toggle12CellRow(row.key)}
                                  className="group flex w-full items-center gap-x-1.5 text-left focus-visible:outline-none focus-visible:underline"
                                >
                                  <span
                                    className="inline-block w-3 shrink-0 text-[10px] text-text-3 group-hover:text-text"
                                    aria-hidden="true"
                                  >
                                    {isExpanded ? '▾' : '▸'}
                                  </span>
                                  <span
                                    className="inline-block h-2.5 w-2.5 shrink-0"
                                    style={{ backgroundColor: accent, opacity: 0.75 }}
                                    aria-hidden="true"
                                  />
                                  <span className="font-medium text-text group-hover:underline">
                                    {row.key}
                                  </span>
                                </button>
                              </td>
                              <td className="py-2 px-2 text-right">
                                {row.insufficient ? (
                                  <StatusWord tone="muted">Insufficient</StatusWord>
                                ) : (
                                  <StatusWord tone={row.qualified ? 'good' : 'bad'}>
                                    {row.qualified ? 'Qualified' : 'Unqualified'}
                                  </StatusWord>
                                )}
                              </td>
                              <td className="py-2 px-2 text-right text-text-2">
                                <span className="text-text">{row.duration.episodeCount} ep</span>
                                <span className="block text-[9.5px] text-text-3">
                                  {row.duration.totalDays}d ({row.duration.occupancyPct.toFixed(1)}%)
                                </span>
                              </td>
                              <td className="py-2 px-2 text-right text-text">{row.nTrades}</td>
                              <td className="py-2 px-2 text-right text-text">
                                {row.winRate != null ? fmtPct(row.winRate * 100, 1, false) : '—'}
                              </td>
                              <td className="py-2 px-2 text-right text-text">
                                {row.meanReturnPct != null ? fmtPct(row.meanReturnPct, 2) : '—'}
                              </td>
                              <td className="py-2 px-2 text-right text-text-2">
                                {fmtNum(row.sharpe, 2)}
                              </td>
                              <td
                                className={`py-2 pl-2 text-right font-medium ${
                                  scaledPnl > 0
                                    ? 'text-mint'
                                    : scaledPnl < 0
                                      ? 'text-alert'
                                      : 'text-text-2'
                                }`}
                              >
                                {row.nTrades > 0 ? fmtUsd(scaledPnl, true) : '—'}
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr
                                id={panelId}
                                data-testid={`ch3-12cell-detail-${row.key.replace(/[^a-z0-9]/gi, '-')}`}
                              >
                                <td colSpan={8} className="p-0">
                                  <RegimeAccordionDetailPanel
                                    row={row}
                                    capitalScale={capitalScale}
                                    accentColor={accent}
                                    page={episodePages[`12cell:${row.key}`] ?? 1}
                                    onPageChange={(nextPage) =>
                                      setRegimeEpisodePage(`12cell:${row.key}`, nextPage)
                                    }
                                  />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch3_matrix12?.reading}
            crossReference={narrative.exhibits.ch3_matrix12?.cross_reference}
            collateralLinks={narrative.exhibits.ch3_matrix12?.collateralLinks}
          />
        </EditorialExhibit>
      </div>

      {/* Exhibit 6: Underlying Price + Strategy Equity Regime-Banded Chart (preserved v9) + Label-Lag Summary */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={narrative.exhibits.ch3_price_equity_regimes?.setup} />

        <EditorialExhibit
          id="er-exhibit-ch3_price_equity_regimes"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Underlying Price &amp; Strategy Equity Across Four Market-Stress Regimes</span>
              <GlossaryTerm termKey="split_adjusted_price" iconOnly />
            </span>
          }
          subtitle={`Two separate vertical scales sharing one trading-date axis. Bands come from regime model ${p?.regime_model_version ?? '1.0.0'}.`}
          actions={
            <>
              <ToggleTextButton
                active={horizonTable}
                onClick={() => setHorizonTable((v) => !v)}
              >
                {horizonTable ? 'View as chart' : 'View as table'}
              </ToggleTextButton>
              <LensLink
                lensId="ch3.regime_series"
                label="GREEN · T1"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            <>
              n = {bars.length.toLocaleString()} sessions ({bars[0]?.date ?? '—'} to{' '}
              {bars[bars.length - 1]?.date ?? '—'}), {contiguousBands.length} contiguous regime
              runs. {bundle.summary.ticker} close is shown in USD, pre-2020-split share basis;
              strategy equity (path 0) starts at 1.0 with ~10% of capital deployed per trade.
            </>
          }
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] text-text-2">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                <span>Regime bands (16% fill):</span>
                {REGIME_IDS.map((rid) => {
                  const pal = REGIME_PALETTE[rid];
                  return (
                    <span key={rid} className="inline-flex items-center gap-1.5 text-text">
                      <span
                        className="inline-block h-2.5 w-2.5 shrink-0"
                        style={{ backgroundColor: pal.color, opacity: 0.7 }}
                        aria-hidden="true"
                      />
                      <span className="font-semibold">{pal.code}</span>
                      <span className="text-text-2">{pal.name}</span>
                    </span>
                  );
                })}
              </div>
              <LensLink
                lensId="ch3.label_lag"
                label="Lag audit · YELLOW"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </div>

            {bars.length === 0 ? (
              <p className="py-10 text-center text-xs text-text-2">
                No market price or strategy equity series available.
              </p>
            ) : horizonTable ? (
              <div className="max-h-[380px] overflow-auto border-y border-hairline">
                <table className="w-full border-collapse text-left font-mono text-[11px] tabular-nums">
                  <thead className="sticky top-0 bg-bg border-b border-hairline-strong text-text-2">
                    <tr>
                      <th className="py-2 pr-3 font-normal">Start Date</th>
                      <th className="py-2 px-3 font-normal">End Date</th>
                      <th className="py-2 px-3 font-normal">Regime</th>
                      <th className="py-2 px-3 text-right font-normal">Bars</th>
                      <th className="py-2 px-3 text-right font-normal">End Close (USD)</th>
                      <th className="py-2 pl-3 text-right font-normal">End Equity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {contiguousBands.map((band, idx) => {
                      const pal = REGIME_PALETTE[band.regime];
                      return (
                        <tr key={`${band.startDate}-${idx}`}>
                          <td className="py-1.5 pr-3 text-text">{band.startDate}</td>
                          <td className="py-1.5 px-3 text-text">{band.endDate}</td>
                          <td className="py-1.5 px-3 text-text">
                            {pal.code} · {pal.name}
                          </td>
                          <td className="py-1.5 px-3 text-right text-text-2">{band.nBars}</td>
                          <td className="py-1.5 px-3 text-right text-text">
                            {band.endClose != null ? fmtUsd(band.endClose) : '—'}
                          </td>
                          <td className="py-1.5 pl-3 text-right text-text">
                            {band.endEquity != null ? band.endEquity.toFixed(4) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-text-2 tabular-nums">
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
                  <div className="h-[205px] w-full">
                    <ResponsiveContainer width="100%" height={205}>
                      <LineChart
                        data={bars}
                        syncId="ch3-horizon"
                        margin={{ top: 8, right: 16, left: 20, bottom: 8 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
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
                            color: 'var(--text)',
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

                <div className="pt-2 border-t border-hairline">
                  <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-text-2 tabular-nums">
                    <span>Strategy Equity — Start = 1.0 · ~10% capital deployed per trade</span>
                    <span>
                      End equity:{' '}
                      {bars[bars.length - 1]?.equity != null
                        ? bars[bars.length - 1].equity!.toFixed(4)
                        : '—'}
                    </span>
                  </div>
                  <div className="h-[210px] w-full">
                    <ResponsiveContainer width="100%" height={210}>
                      <LineChart
                        data={bars}
                        syncId="ch3-horizon"
                        margin={{ top: 8, right: 16, left: 20, bottom: 26 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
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
                            color: 'var(--text)',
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

            {/* Compact Markov Dwell & Label-Lag summary bar */}
            <div className="pt-4">
              <EditorialBand cols={4} hairlineGrid className="font-mono text-xs tabular-nums">
                <div className="bg-surface p-3">
                  <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                    Regime Switches
                  </div>
                  <div className="mt-0.5 text-sm font-medium text-text">
                    {transitions.nTransitions}
                  </div>
                </div>
                <div className="bg-surface p-3">
                  <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                    Median 3σ Shock Lag
                  </div>
                  <div className="mt-0.5 text-sm font-medium text-text">
                    {labelLag.medianLagBars != null ? `${fmtNum(labelLag.medianLagBars, 1)} bars` : '—'}
                  </div>
                </div>
                <div className="bg-surface p-3">
                  <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                    Shock Response Rate
                  </div>
                  <div className="mt-0.5 text-sm font-medium text-text">
                    {labelLag.responseRate != null
                      ? fmtPct(labelLag.responseRate * 100, 0, false)
                      : '—'}
                  </div>
                </div>
                <div className="bg-surface p-3">
                  <div className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                    3σ Shocks Audited
                  </div>
                  <div className="mt-0.5 text-sm font-medium text-text">
                    n = {labelLag.events.length}
                  </div>
                </div>
              </EditorialBand>
            </div>
            <ExhibitNarrativeReading
              reading={narrative.exhibits.ch3_price_equity_regimes?.reading}
              crossReference={narrative.exhibits.ch3_price_equity_regimes?.cross_reference}
              collateralLinks={narrative.exhibits.ch3_price_equity_regimes?.collateralLinks}
            />
          </div>
        </EditorialExhibit>
      </div>

      <ChapterSynthesisCard
        synthesis={narrative.chapter_synthesis}
        nextBridge={narrative.next_chapter_bridge}
        nextChapterId={narrative.next_chapter_id}
      />

      {/* Layer 3: Technical Appendix Drawer (Uncalibrated stress-transition hazard, Markov Matrix, 3σ Shock Table) */}
      <AppendixDrawer
        title="Technical Appendix · Uncalibrated Hazard Audit, Markov Transitions & 3σ Lag"
        summary="Raw stress-transition hazard Brier calibration warning, 4×4 Markov transition probabilities, and shock-response log"
        countLabel={`${transitions.nTransitions} switches · ${labelLag.events.length} shocks`}
        evidenceMode={isEvidence}
      >
        <div className="space-y-8">
          {/* Uncalibrated stress-transition hazard disclosure */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-hairline">
              <h4 className="font-mono text-[11px] uppercase tracking-[0.06em] text-text">
                {V8_RELABELS.hazardScore}
              </h4>
              <LensLink
                lensId="ch3.hazard"
                label="AMBER · T2"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </div>

            {hasV25Hazard ? (
              <EditorialNote label="Uncalibrated v2.5 hazard reading:" tone="warn">
                Latest raw stress-transition hazard score is{' '}
                <span className="font-mono text-text tabular-nums">
                  {bundle.v25Climate?.hazard_p01 != null
                    ? bundle.v25Climate.hazard_p01.toFixed(4)
                    : 'attached in series'}
                </span>
                . Engine assurance measured Brier 0.1227 &gt; base rate 0.1197, so treat this
                strictly as an uncalibrated warning score rather than a calibrated probability.
              </EditorialNote>
            ) : (
              <EditorialNote label="Not captured in AB-413.">
                No calibrated or raw stress-transition hazard series is persisted in these artifacts.
                No synthetic curve is fabricated. Note also from engine assurance that the raw
                stress-transition hazard model scored Brier 0.1227 vs. base rate 0.1197
                (uncalibrated).
              </EditorialNote>
            )}

            {bundle.matrix12?.transition_phase_totals && (
              <div className="pt-2 space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                  Persisted Transition Phase Totals
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-1.5 border-y border-hairline py-2 font-mono text-[11px] tabular-nums">
                  {Object.entries(bundle.matrix12.transition_phase_totals).map(
                    ([phase, count]) => (
                      <div key={phase} className="flex justify-between gap-2">
                        <dt className="text-text-2">{phase}</dt>
                        <dd className="text-text font-medium">{count}</dd>
                      </div>
                    ),
                  )}
                </dl>
              </div>
            )}
          </div>

          {/* 4x4 Empirical Markov Transition Matrix & 3σ Shock Lag Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-6 space-y-2.5">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Empirical Markov Transition Matrix &amp; Mean Dwell (bars)
              </div>
              <div className="overflow-x-auto border-y border-hairline">
                <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-hairline-strong text-text-2">
                      <th className="py-1.5 pr-2 text-left font-normal">From \ To</th>
                      {REGIME_IDS.map((rid) => (
                        <th key={rid} className="px-1.5 py-1.5 text-right font-normal">
                          {REGIME_PALETTE[rid].code}
                        </th>
                      ))}
                      <th className="pl-2 py-1.5 text-right font-normal">Dwell (b)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {REGIME_IDS.map((fromId) => (
                      <tr key={fromId}>
                        <th scope="row" className="py-2 pr-2 text-left font-medium text-text">
                          {REGIME_PALETTE[fromId].code} · {REGIME_PALETTE[fromId].name}
                        </th>
                        {REGIME_IDS.map((toId) => {
                          const prob = transitions.probabilities[fromId]?.[toId] ?? null;
                          const count = transitions.counts[fromId]?.[toId] ?? 0;
                          const alpha = prob != null ? Math.min(0.28, prob * 0.28) : 0;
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
                              {isEvidence && (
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
              <p className="text-[11px] text-text-2 leading-relaxed">
                Markov sample-size caveat: off-diagonal transition counts into Crisis are rare
                (n = {transitions.nTransitions} total switches across {bars.length.toLocaleString()}{' '}
                bars), so rare jump probabilities carry wide sampling uncertainty.
              </p>
            </div>

            <div className="lg:col-span-6 space-y-2.5">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Deduplicated ≥3σ Price Shocks &amp; Escalation Lag
              </div>
              {labelLag.events.length === 0 ? (
                <p className="text-xs text-text-2">
                  No ≥3σ price shocks detected after the 63-bar rolling volatility warmup.
                </p>
              ) : (
                <div className="max-h-[210px] overflow-auto border-y border-hairline">
                  <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                    <thead className="sticky top-0 bg-bg border-b border-hairline-strong text-text-2">
                      <tr>
                        <th className="py-1.5 pr-2 text-left font-normal">Shock Date</th>
                        <th className="py-1.5 px-2 text-right font-normal">1d Return</th>
                        <th className="py-1.5 pl-2 text-right font-normal">Label Lag</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {labelLag.events.map((ev) => (
                        <tr key={ev.date}>
                          <td className="py-1.5 pr-2 text-text">{ev.date}</td>
                          <td
                            className={`py-1.5 px-2 text-right ${
                              ev.returnPct >= 0 ? 'text-mint' : 'text-alert'
                            }`}
                          >
                            {fmtPct(ev.returnPct, 2)}
                          </td>
                          <td className="py-1.5 pl-2 text-right text-text-2">
                            {ev.lagBars != null ? `${ev.lagBars} bars` : 'No response'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-[11px] text-text-2 leading-relaxed">
                Deduplicated shocks (|ln(Cₜ/Cₜ₋₁)| ≥ 3σ using prior 63-bar rolling σ excluding t;
                min 10-bar spacing; search window h = 0..10 bars).
              </p>
            </div>
          </div>
        </div>
      </AppendixDrawer>
    </div>
  );
}

function RegimeViolinPlot({ rows }: { rows: readonly RegimeViolinRow[] }) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const { tooltip, showTooltip, moveTooltip, hideTooltip } = useFloatingTooltip();

  const populated = rows.filter((r) => r.n > 0);
  if (populated.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-text-2">
        No closed trades with percentage returns available for violin density estimation.
      </p>
    );
  }

  // Global x-domain across all populated rows
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  for (const r of populated) {
    if (r.min != null) minX = Math.min(minX, r.min);
    if (r.max != null) maxX = Math.max(maxX, r.max);
    for (const pt of r.kde) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
    }
  }
  minX = Math.min(minX, -1);
  maxX = Math.max(maxX, 1);
  const span = Math.max(1, maxX - minX);
  const domLo = minX - span * 0.05;
  const domHi = maxX + span * 0.05;

  const w = 480;
  const padL = 82;
  const padR = 18;
  const padT = 14;
  const rowH = 58;
  const h = padT + rows.length * rowH + 26;
  const innerW = w - padL - padR;

  const toX = (v: number) => padL + ((v - domLo) / (domHi - domLo)) * innerW;
  const zeroX = toX(0);

  return (
    <div className="space-y-3">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label="Per-regime Silverman KDE violin and interquartile range plot"
        onMouseLeave={() => {
          setHoveredKey(null);
          hideTooltip();
        }}
      >
        {/* Zero vertical reference hairline */}
        <line
          x1={zeroX}
          x2={zeroX}
          y1={padT}
          y2={h - 20}
          stroke="var(--hairline-strong)"
          strokeDasharray="3 3"
          strokeWidth={1}
        />

        {rows.map((row, idx) => {
          const cy = padT + idx * rowH + rowH / 2;
          const color = colorForStateKey(row.key);
          const maxDens = row.kde.reduce((m, pt) => (pt.y > m ? pt.y : m), 0);
          const maxHalfH = 19;
          const isHovered = hoveredKey === row.key;

          let violinD = '';
          if (row.kde.length >= 2 && maxDens > 0) {
            const topPts = row.kde.map(
              (pt) => `${toX(pt.x).toFixed(1)},${(cy - (pt.y / maxDens) * maxHalfH).toFixed(1)}`,
            );
            const botPts = [...row.kde]
              .reverse()
              .map(
                (pt) =>
                  `${toX(pt.x).toFixed(1)},${(cy + (pt.y / maxDens) * maxHalfH).toFixed(1)}`,
              );
            violinD = `M${topPts.join(' L')} L${botPts.join(' L')} Z`;
          }

          const rowTip = {
            title: `${row.label} Regime Returns`,
            subtitle: `n = ${row.n} closed trade${row.n === 1 ? '' : 's'}${row.insufficient ? ' · Flagged n < 30' : ''}`,
            rows:
              row.n > 0
                ? [
                    {
                      label: 'Median',
                      value: fmtPct(row.median, 2),
                      tone: (row.median ?? 0) >= 0 ? ('good' as const) : ('bad' as const),
                    },
                    { label: 'IQR (Q1 – Q3)', value: `${fmtPct(row.q1, 1)} to ${fmtPct(row.q3, 1)}` },
                    { label: 'P10 – P90 Range', value: `${fmtPct(row.p10, 1)} to ${fmtPct(row.p90, 1)}` },
                  ]
                : [{ label: 'Observations', value: '0 closed trades' }],
            context:
              row.n === 0
                ? 'No trades entered under this market stress state.'
                : row.insufficient
                  ? 'Dashed outline indicates fewer than 30 trades; treat tail shape as directional only.'
                  : 'Silverman KDE envelope overlaid with P10–P90 whisker, Q1–Q3 core box, and white median tick.',
          };

          return (
            <g
              key={row.key}
              className="cursor-default"
              onMouseEnter={(e) => {
                setHoveredKey(row.key);
                showTooltip(e, rowTip);
              }}
              onMouseMove={(e) => moveTooltip(e, rowTip)}
            >
              {/* Invisible full-row hover hit area */}
              <rect
                x={0}
                y={cy - rowH / 2}
                width={w}
                height={rowH}
                fill={isHovered ? 'var(--surface-2)' : 'transparent'}
                fillOpacity={isHovered ? 0.55 : 0}
              />

              {/* Horizontal row baseline */}
              <line
                x1={padL}
                x2={w - padR}
                y1={cy}
                y2={cy}
                stroke="var(--hairline)"
                strokeWidth={0.8}
              />

              {/* Regime label */}
              <text
                x={padL - 10}
                y={cy - 2}
                textAnchor="end"
                fontSize="11"
                fill="var(--text)"
                fontFamily="var(--f-mono)"
              >
                {row.label}
              </text>
              <text
                x={padL - 10}
                y={cy + 11}
                textAnchor="end"
                fontSize="10.5"
                fill="var(--text-3)"
                fontFamily="var(--f-mono)"
              >
                n={row.n}
              </text>

              {row.n === 0 ? (
                <text
                  x={padL + 10}
                  y={cy + 4}
                  fontSize="10.5"
                  fill="var(--text-3)"
                  fontFamily="var(--f-mono)"
                >
                  No closed trades
                </text>
              ) : (
                <>
                  {/* Silverman KDE violin silhouette */}
                  {violinD && (
                    <path
                      d={violinD}
                      fill={color}
                      fillOpacity={isHovered ? 0.4 : row.insufficient ? 0.16 : 0.28}
                      stroke={color}
                      strokeOpacity={0.88}
                      strokeWidth={isHovered ? 1.4 : 1.1}
                      strokeDasharray={row.insufficient ? '3 2' : undefined}
                    />
                  )}

                  {/* P10-P90 whisker */}
                  {row.p10 != null && row.p90 != null && (
                    <line
                      x1={toX(row.p10)}
                      x2={toX(row.p90)}
                      y1={cy}
                      y2={cy}
                      stroke="var(--text-2)"
                      strokeWidth={1.3}
                    />
                  )}

                  {/* Q1-Q3 IQR solid bar */}
                  {row.q1 != null && row.q3 != null && (
                    <rect
                      x={toX(row.q1)}
                      y={cy - 4}
                      width={Math.max(2, toX(row.q3) - toX(row.q1))}
                      height={8}
                      fill="var(--text)"
                      fillOpacity={0.75}
                    />
                  )}

                  {/* Median vertical tick */}
                  {row.median != null && (
                    <line
                      x1={toX(row.median)}
                      x2={toX(row.median)}
                      y1={cy - 7}
                      y2={cy + 7}
                      stroke="var(--surface)"
                      strokeWidth={1.8}
                    />
                  )}
                </>
              )}
            </g>
          );
        })}

        {/* X-axis tick labels */}
        <text
          x={padL}
          y={h - 5}
          textAnchor="start"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          {domLo.toFixed(1)}%
        </text>
        <text
          x={zeroX}
          y={h - 5}
          textAnchor="middle"
          fontSize="10.5"
          fill="var(--text-2)"
          fontFamily="var(--f-mono)"
        >
          0.0%
        </text>
        <text
          x={w - padR}
          y={h - 5}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          +{domHi.toFixed(1)}%
        </text>
      </svg>
      <EditorialHoverTooltip tooltip={tooltip} />

      {/* Compact quantile summary table */}
      <div className="overflow-x-auto border-t border-hairline pt-2.5">
        <table className="w-full border-collapse font-mono text-[10.5px] tabular-nums">
          <thead>
            <tr className="border-b border-hairline text-text-3">
              <th className="py-1 pr-2 text-left font-normal">Regime</th>
              <th className="py-1 px-1.5 text-right font-normal">P10</th>
              <th className="py-1 px-1.5 text-right font-normal">Q1</th>
              <th className="py-1 px-1.5 text-right font-normal">Med</th>
              <th className="py-1 px-1.5 text-right font-normal">Q3</th>
              <th className="py-1 pl-1.5 text-right font-normal">P90</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-1 pr-2 text-text">
                  {r.label} <span className="text-text-3">({r.n})</span>
                </td>
                <td className="py-1 px-1.5 text-right text-text-2">{fmtPct(r.p10, 1)}</td>
                <td className="py-1 px-1.5 text-right text-text-2">{fmtPct(r.q1, 1)}</td>
                <td className="py-1 px-1.5 text-right font-medium text-text">
                  {fmtPct(r.median, 2)}
                </td>
                <td className="py-1 px-1.5 text-right text-text-2">{fmtPct(r.q3, 1)}</td>
                <td className="py-1 pl-1.5 text-right text-text-2">{fmtPct(r.p90, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RegimeAccordionDetailPanel({
  row,
  capitalScale,
  accentColor,
  page,
  onPageChange,
}: {
  row: RegimeAccordionRow;
  capitalScale: number;
  accentColor: string;
  page: number;
  onPageChange: (nextPage: number) => void;
}) {
  const exitEntries = Object.entries(row.exitReasonMix).sort((a, b) => b[1] - a[1]);
  const driftEntries = Object.entries(row.entryToExitDrift.transitions)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const maxSpan = Math.max(1, row.duration.maxDays ?? 1);
  const totalEpDays = Math.max(1, row.duration.totalDays);

  const tradedEpisodes = row.episodes.filter((ep) => ep.nTrades > 0);
  const omittedZeroTradeCount = row.episodes.length - tradedEpisodes.length;
  const totalPages = Math.max(1, Math.ceil(tradedEpisodes.length / EPISODE_PAGE_SIZE));
  const safePage = Math.max(1, Math.min(page, totalPages));
  const startIdx = (safePage - 1) * EPISODE_PAGE_SIZE;
  const pageEpisodes = tradedEpisodes.slice(startIdx, startIdx + EPISODE_PAGE_SIZE);
  const showingStart = tradedEpisodes.length > 0 ? startIdx + 1 : 0;
  const showingEnd = startIdx + pageEpisodes.length;

  return (
    <div className="bg-bg-2/40 border-y border-hairline px-4 py-4 space-y-5 font-sans text-xs">
      {/* Header & Shadow/Sample Caveat */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-hairline">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.05em] text-text">
            {row.label} — Granular Performance &amp; Behavior Scorecard
          </span>
          {row.insufficient && (
            <StatusWord tone="warn">Insufficient Sample (n = {row.nTrades} &lt; 30)</StatusWord>
          )}
        </div>
        {row.kind === '12cell' && (
          <span className="font-mono text-[10px] text-text-2">
            v2.5 Shadow (Research Preview — Not Live Trading Authority)
          </span>
        )}
      </div>

      {/* Part 1: Granular Behavioral Scorecard (10-cell hairline grid) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Profit Factor / Payoff</div>
          <div className="mt-0.5 text-text font-medium">
            {fmtNum(row.profitFactor, 2)} ·{' '}
            {row.payoffRatio != null ? `${row.payoffRatio.toFixed(2)}×` : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">Gross win/loss · Avg win/loss</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Expectancy / Net P&amp;L</div>
          <div
            className={`mt-0.5 font-medium ${
              (row.expectancy ?? 0) > 0
                ? 'text-mint'
                : (row.expectancy ?? 0) < 0
                  ? 'text-alert'
                  : 'text-text'
            }`}
          >
            {fmtPct(row.expectancy, 2)} ·{' '}
            {row.nTrades > 0 ? fmtUsd(row.netPnlUsd * capitalScale, true) : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">Mean trade % · Scaled USD</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Sortino / Sharpe</div>
          <div className="mt-0.5 text-text font-medium">
            {fmtNum(row.sortino, 2)} · {fmtNum(row.sharpe, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">Conditional daily ratio</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Daily VaR-95 / CVaR-95</div>
          <div className="mt-0.5 text-alert font-medium">
            {fmtPct(row.var95Pct, 2)} / {fmtPct(row.cvar95Pct, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">5th pct day / tail mean</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">MAE (Avg / Worst)</div>
          <div className="mt-0.5 text-alert font-medium">
            {fmtPct(row.avgMaePct, 2)} / {fmtPct(row.worstMaePct, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">Max adverse excursion</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">MFE (Avg / Best)</div>
          <div className="mt-0.5 text-mint font-medium">
            {fmtPct(row.avgMfePct, 2)} / {fmtPct(row.bestMfePct, 2)}
          </div>
          <div className="text-[9.5px] text-text-3">Max favorable excursion</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Hold Bars (Avg / Med / P95)</div>
          <div className="mt-0.5 text-text font-medium">
            {fmtNum(row.avgHoldBars, 1)} / {fmtNum(row.medHoldBars, 1)} /{' '}
            {fmtNum(row.p95HoldBars, 1)}
          </div>
          <div className="text-[9.5px] text-text-3">Trading sessions open</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Streaks (Win / Loss)</div>
          <div className="mt-0.5 text-text font-medium">
            {row.maxWinStreak}W / {row.maxLossStreak}L
          </div>
          <div className="text-[9.5px] text-text-3">Longest consecutive run</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Fee Drag (Tier 0–2)</div>
          <div className="mt-0.5 text-text font-medium">
            {row.feeDragUsd != null ? fmtUsd(row.feeDragUsd * capitalScale) : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">Single-counted friction</div>
        </div>
        <div className="bg-surface p-2.5">
          <div className="text-[9.5px] uppercase text-text-3">Kelly / Max Position Cap</div>
          <div className="mt-0.5 text-text font-medium">
            {row.kellyFraction != null ? fmtPct(row.kellyFraction * 100, 1, false) : '—'} /{' '}
            {row.maxPositionPct != null ? fmtPct(row.maxPositionPct * 100, 1, false) : '—'}
          </div>
          <div className="text-[9.5px] text-text-3">Passport regime rule</div>
        </div>
      </div>

      {/* Exit Reason Mix & Entry-to-Exit Regime Drift */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[11px]">
        <div className="space-y-1.5">
          <div className="font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
            Exit Reason Mix
          </div>
          {exitEntries.length === 0 ? (
            <p className="text-text-2">No closed trades recorded in this regime.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5 font-mono text-[10.5px] tabular-nums">
              {exitEntries.map(([reason, count]) => (
                <span
                  key={reason}
                  className="border border-hairline bg-surface px-2 py-0.5 text-text"
                >
                  {reason}: <span className="font-medium">{count}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
            Entry-to-Exit Regime Drift
          </div>
          {row.entryToExitDrift.stayedPct == null ? (
            <p className="text-text-2">No entry-to-exit transitions tracked.</p>
          ) : (
            <div className="space-y-1 font-mono text-[10.5px] tabular-nums text-text-2">
              <div>
                Stayed{' '}
                <span className="text-text font-medium">
                  {row.entryToExitDrift.stayedPct.toFixed(0)}%
                </span>{' '}
                ({row.entryToExitDrift.stayedCount}) · Escalated{' '}
                <span className="text-alert">{row.entryToExitDrift.escalatedCount}</span> · Cooled{' '}
                <span className="text-mint">{row.entryToExitDrift.cooledCount}</span>
              </div>
              {driftEntries.length > 0 && (
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-text-3">
                  {driftEntries.map(([trans, cnt]) => (
                    <span key={trans}>
                      {trans} ({cnt})
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Part 2: Consecutive-Day Spans & Contiguous Episode Date-Range Table */}
      <div className="space-y-3 pt-2 border-t border-hairline">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="inline-flex items-baseline gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.05em] text-text">
            <span>Consecutive-Day Spans &amp; Contiguous Active Episodes</span>
            <GlossaryTerm termKey="regime_episode_span" iconOnly />
          </span>
          <span className="font-mono text-[10px] text-text-3 tabular-nums">
            {row.duration.episodeCount} episode{row.duration.episodeCount === 1 ? '' : 's'} ·{' '}
            {row.duration.totalDays} total trading days ({row.duration.occupancyPct.toFixed(1)}% of
            discovery)
          </span>
        </div>

        {/* Duration distribution strip */}
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
          <div className="bg-surface p-2">
            <div className="text-[9.5px] uppercase text-text-3">Episodes</div>
            <div className="text-text font-medium">{row.duration.episodeCount}</div>
          </div>
          <div className="bg-surface p-2">
            <div className="text-[9.5px] uppercase text-text-3">Total Days</div>
            <div className="text-text font-medium">{row.duration.totalDays}d</div>
          </div>
          <div className="bg-surface p-2">
            <div className="text-[9.5px] uppercase text-text-3">Min Span</div>
            <div className="text-text">
              {row.duration.minDays != null ? `${row.duration.minDays}d` : '—'}
            </div>
          </div>
          <div className="bg-surface p-2">
            <div className="text-[9.5px] uppercase text-text-3">Median Span</div>
            <div className="text-text font-medium">
              {row.duration.medianDays != null ? `${fmtNum(row.duration.medianDays, 1)}d` : '—'}
            </div>
          </div>
          <div className="bg-surface p-2">
            <div className="text-[9.5px] uppercase text-text-3">Average Span</div>
            <div className="text-text">
              {row.duration.avgDays != null ? `${fmtNum(row.duration.avgDays, 1)}d` : '—'}
            </div>
          </div>
          <div className="bg-surface p-2">
            <div className="text-[9.5px] uppercase text-text-3">Max Span</div>
            <div className="text-text font-medium">
              {row.duration.maxDays != null ? `${row.duration.maxDays}d` : '—'}
            </div>
          </div>
        </div>

        {/* Horizontal Consecutive-Day Span Strip */}
        {row.episodes.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between font-mono text-[9.5px] text-text-3">
              <span>Proportional Episode Span Strip (chronological left → right)</span>
              <span>Longest streak: {maxSpan} consecutive trading days</span>
            </div>
            <div
              className="flex h-3 w-full gap-px bg-hairline border border-hairline overflow-hidden"
              role="img"
              aria-label={`Horizontal consecutive-day span strip across ${row.episodes.length} episodes in ${row.label}`}
            >
              {row.episodes.map((ep) => {
                const widthPct = Math.max(0.6, (ep.consecutiveDays / totalEpDays) * 100);
                const opacity =
                  ep.nTrades > 0 ? 0.85 : 0.35 + (ep.consecutiveDays / maxSpan) * 0.35;
                return (
                  <span
                    key={`${ep.startDate}-${ep.endDate}`}
                    title={`#${ep.episodeIndex}: ${ep.startDate} – ${ep.endDate} (${ep.consecutiveDays}d, Ret ${fmtPct(ep.episodeReturnPct, 2)}, ${ep.nTrades} trades)`}
                    style={{
                      width: `${widthPct.toFixed(2)}%`,
                      backgroundColor: accentColor,
                      opacity: Math.min(0.95, opacity),
                    }}
                    className="block h-full shrink-0"
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* Quiet filter note: ALL spans counted above; table shows traded episodes only */}
        {row.episodes.length > 0 && (
          <p className="font-mono text-[10.5px] text-text-2 tabular-nums">
            Showing {tradedEpisodes.length} traded episode
            {tradedEpisodes.length === 1 ? '' : 's'} ({omittedZeroTradeCount} zero-trade span
            {omittedZeroTradeCount === 1 ? '' : 's'} omitted)
          </p>
        )}

        {/* Traded-Only Paginated Episode Date-Range Table (EPISODE_PAGE_SIZE = 10) */}
        {row.episodes.length === 0 ? (
          <p className="py-3 text-text-2">
            No contiguous sessions recorded for this regime state during discovery.
          </p>
        ) : tradedEpisodes.length === 0 ? (
          <p className="py-3 font-mono text-[11px] text-text-2">
            No closed trades entered across these {row.episodes.length} active span
            {row.episodes.length === 1 ? '' : 's'}.
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="er-table-scroll overflow-x-auto border-y border-hairline">
              <table
                className="w-full border-collapse text-left font-mono text-[10.5px] tabular-nums"
                data-testid={`ch3-episode-table-${row.kind}-${row.key.replace(/[^a-z0-9]/gi, '-').toLowerCase()}`}
              >
                <thead className="bg-surface border-b border-hairline-strong text-text-2">
                  <tr>
                    <th className="sticky left-0 z-10 bg-surface py-1.5 pr-3 font-normal">
                      Episode Date Range (Start – End)
                    </th>
                    <th className="py-1.5 px-2 text-right font-normal">Days</th>
                    <th className="py-1.5 px-2 text-right font-normal">Return</th>
                    <th className="py-1.5 px-2 text-right font-normal">Max DD</th>
                    <th className="py-1.5 px-2 text-right font-normal">Trades</th>
                    <th className="py-1.5 px-2 text-right font-normal">Win Rate</th>
                    <th className="py-1.5 px-2 text-right font-normal">Avg Ret</th>
                    <th className="py-1.5 pl-2 text-right font-normal">Peak Stress Hazard</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline bg-surface">
                  {pageEpisodes.map((ep) => (
                    <tr key={`${ep.episodeIndex}-${ep.startDate}`}>
                      <td className="sticky left-0 z-10 bg-surface py-1.5 pr-3 whitespace-nowrap text-text">
                        <span className="text-text-3 mr-1.5">#{ep.episodeIndex}</span>
                        {ep.startDate} – {ep.endDate}
                      </td>
                      <td className="py-1.5 px-2 text-right text-text">{ep.consecutiveDays}</td>
                      <td
                        className={`py-1.5 px-2 text-right font-medium ${
                          (ep.episodeReturnPct ?? 0) > 0
                            ? 'text-mint'
                            : (ep.episodeReturnPct ?? 0) < 0
                              ? 'text-alert'
                              : 'text-text-2'
                        }`}
                      >
                        {fmtPct(ep.episodeReturnPct, 2)}
                      </td>
                      <td className="py-1.5 px-2 text-right text-alert">
                        {ep.episodeMaxDdPct != null ? `-${ep.episodeMaxDdPct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-right text-text">{ep.nTrades}</td>
                      <td className="py-1.5 px-2 text-right text-text-2">
                        {ep.winRate != null ? fmtPct(ep.winRate * 100, 0, false) : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-right text-text-2">
                        {fmtPct(ep.avgTradeReturnPct, 2)}
                      </td>
                      <td className="py-1.5 pl-2 text-right text-text-2">
                        {ep.peakStressHazard != null ? ep.peakStressHazard.toFixed(3) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {tradedEpisodes.length > EPISODE_PAGE_SIZE ? (
              <div
                className="flex flex-wrap items-center justify-between gap-2 pt-1 font-mono text-[11px] tabular-nums text-text-2"
                aria-label={`${row.label} episode table pagination`}
              >
                <button
                  type="button"
                  onClick={() => onPageChange(safePage - 1)}
                  disabled={safePage <= 1}
                  className="er-tap-target border border-hairline-strong bg-surface px-3 py-1.5 text-text transition-colors hover:border-text disabled:cursor-not-allowed disabled:opacity-40"
                >
                  ← Previous
                </button>
                <span>
                  Page {safePage} of {totalPages} (showing {showingStart}–{showingEnd} of{' '}
                  {tradedEpisodes.length} traded episodes)
                </span>
                <button
                  type="button"
                  onClick={() => onPageChange(safePage + 1)}
                  disabled={safePage >= totalPages}
                  className="er-tap-target border border-hairline-strong bg-surface px-3 py-1.5 text-text transition-colors hover:border-text disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next →
                </button>
              </div>
            ) : (
              <div className="font-mono text-[10.5px] text-text-3 tabular-nums">
                Showing all {tradedEpisodes.length} traded episode
                {tradedEpisodes.length === 1 ? '' : 's'}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
