import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  annualizedSharpe,
  bilinearSample,
  buildBotFrames,
  buildDsrCurve,
  buildFixturePeerPacket,
  buildWeatherSeries,
  CAPITAL_STEPS,
  closedTradesByExit,
  computeCapacity,
  computeCostWaterfall,
  computeCusum,
  computeExitReasons,
  computeGateFlips,
  computeLabelLag,
  computeMeanCurveMaxDdPct,
  computeMedianTradeNotionalUsd,
  computeObservedTier2Bps,
  computeRegimeMetrics,
  computeRegimeTransitions,
  computeSetupFunnel,
  computeSprt,
  computeTotalTradeNotionalUsd,
  dailyReturns,
  diagnoseGrid,
  diffPassports,
  diffTrades,
  escapeCsvCell,
  expectedMaxZ,
  histogram,
  isMcNullEvaluated,
  mulberry32,
  normCdf,
  normInv,
  pairedSharpeBootstrap,
  previewStopTarget,
  REGIME_PALETTE,
  resolveSizing,
  scaleCapital,
  serializeHandoff,
  SERIES_PALETTE,
  SH_CAPABILITIES,
  sharpeStandardError,
  viridis,
  wilsonInterval,
} from '@/lib/equityReportAnalytics';
import {
  fetchAB413Bundle,
  fetchAllAB413Bundles,
  fetchLiveEquityReportBundle,
} from '@/lib/equityReportApi';
import { getRealityLensEntriesForChapter, REALITY_LENS_ENTRIES } from '@/lib/realityLens';
import {
  buildGateRows,
  renderCapitalWhatIfNarrative,
  renderChapter3Narrative,
  renderChapter4Narrative,
  renderChapter5Narrative,
  renderChapter6Narrative,
  renderChapter7Narrative,
  renderChapter8Narrative,
  renderPlaybackFrameNarrative,
  REPORT_CHAPTERS,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import type { BacktestJobSummary, CPCVChartData, EquityFanPoint } from '@/types/api';
import type {
  AB413Receipt,
  BacktestDiagnosticsSnapshot,
  EquityReportBundle,
  EquityTradeRecord,
  HoldoutSummarySnapshot,
  Passport12CellMatrix,
  SensitivityGridData,
  SetupAttributionEntry,
  StrategyPassportSnapshot,
} from '@/types/equityReport';

function loadBundle(strategyId: string): EquityReportBundle {
  const root = path.resolve(process.cwd(), 'public/fixtures/ab413');
  const receipt = JSON.parse(
    fs.readFileSync(path.join(root, 'ab413_receipt.json'), 'utf8'),
  ) as AB413Receipt;
  const dir = path.join(root, strategyId);
  const read = <T,>(file: string): T =>
    JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as T;
  const passport = read<StrategyPassportSnapshot>('passport.json');
  const summary = read<BacktestJobSummary>('by_passport.json');
  const diagnostics = read<BacktestDiagnosticsSnapshot>('diagnostics.json');
  const receiptStrategy =
    receipt.strategies.find((s) => s.strategy_id === strategyId) ?? null;

  return {
    dataSource: 'fixture',
    summary,
    passport,
    trades: read<EquityTradeRecord[]>('trades.json'),
    chartData: read<CPCVChartData>('chart_data.json'),
    mcFan: read<EquityFanPoint[]>('mc_fan.json'),
    diagnostics,
    setupAttribution: read<SetupAttributionEntry[]>('setup_attribution.json'),
    setupAttributionTotal:
      receiptStrategy?.setup_attributions ??
      diagnostics?.output_summary?.setup_attributions ??
      null,
    sensitivityGrid: read<SensitivityGridData>('sensitivity_grid.json'),
    matrix12: read<Passport12CellMatrix>('passport_12cell_matrix.json'),
    holdoutSummary: read<HoldoutSummarySnapshot>('holdout_summary.json'),
    receiptStrategy,
    receipt,
    holdoutStatus: {
      job_id: summary.job_id,
      strategy_id: summary.strategy_id,
      status: 'pristine',
      cumulative_trials: receiptStrategy?.dsr_trials ?? 0,
      abandoned_trials: 0,
      blind_hunt: false,
      parent_passport_id: passport.parent_passport_id,
      passport_version: passport.passport_version,
      abandoned_at: null,
      abandon_lesson: null,
      recent_lessons: [],
    },
  };
}

describe('equityReportAnalytics (real AB-413 payloads)', () => {
  const donchian = loadBundle('ref_trend_donchian_55_20');
  const connors = loadBundle('ref_mr_connors_rsi2');

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // -------------------------------------------------------------------------
  // Shared math & distributions
  // -------------------------------------------------------------------------

  describe('Shared math, distributions & palettes', () => {
    it('computes normCdf and Acklam normInv to < 1.2e-9 accuracy across tails and center', () => {
      expect(normCdf(0)).toBeCloseTo(0.5, 12);
      expect(normCdf(1.959963984540054)).toBeCloseTo(0.975, 10);
      expect(normCdf(-3)).toBeCloseTo(0.0013498980316300933, 12);
      expect(normCdf(5)).toBeCloseTo(0.9999997133484281, 12);
      expect(normCdf(-6)).toBeCloseTo(9.86587645037698e-10, 14);
      expect(normCdf(Number.POSITIVE_INFINITY)).toBe(1);
      expect(normCdf(Number.NEGATIVE_INFINITY)).toBe(0);

      expect(normInv(0)).toBeNull();
      expect(normInv(1)).toBeNull();
      expect(normInv(-0.1)).toBeNull();
      expect(normInv(1.1)).toBeNull();
      expect(normInv(Number.NaN)).toBeNull();

      const probs = [
        1e-6,
        0.001,
        0.015620550207522005,
        0.02425,
        0.025,
        0.1,
        0.5,
        0.7184731831480738,
        0.8984206900939319,
        0.975,
        0.999,
        1 - 1e-6,
      ];
      for (const p of probs) {
        const z = normInv(p);
        expect(z).not.toBeNull();
        expect(Math.abs(normCdf(z!) - p)).toBeLessThan(1.2e-9);
      }
    });

    it('provides deterministic PRNG, Wilson intervals, palettes, and daily returns', () => {
      const r1 = mulberry32(413);
      const r2 = mulberry32(413);
      expect(Array.from({ length: 10 }, () => r1())).toEqual(
        Array.from({ length: 10 }, () => r2()),
      );

      const ci = wilsonInterval(57, 100);
      expect(ci).not.toBeNull();
      expect(ci![0]).toBeGreaterThan(0.47);
      expect(ci![1]).toBeLessThan(0.67);
      expect(wilsonInterval(0, 0)).toBeNull();

      expect(Object.keys(REGIME_PALETTE)).toEqual(['0', '1', '2', '3']);
      expect(SERIES_PALETTE).toEqual({ strategy: '#0072B2', peer: '#CC79A7' });
      expect(CAPITAL_STEPS).toEqual([
        50_000, 100_000, 250_000, 500_000, 1_000_000, 5_000_000, 25_000_000,
      ]);

      const dRet = dailyReturns(donchian.chartData);
      const cRet = dailyReturns(connors.chartData);
      expect(dRet).toHaveLength(1685);
      expect(cRet).toHaveLength(1685);
      expect(annualizedSharpe(dRet.map((r) => r.value))).toBeCloseTo(0.2685, 3);
      expect(annualizedSharpe(cRet.map((r) => r.value))).toBeCloseTo(0.3673, 3);
      expect(closedTradesByExit(donchian.trades)).toHaveLength(103);
    });
  });

  // -------------------------------------------------------------------------
  // Chapter 3 · The Weather
  // -------------------------------------------------------------------------

  describe('Ch. 3 · Weather series, regime metrics, transitions & label lag', () => {
    it('builds 1,686 aligned weather bars and handles missing ELEVATED key cleanly', () => {
      const dBars = buildWeatherSeries(donchian.chartData);
      expect(dBars).toHaveLength(1686);
      expect(dBars[0].date).toBe('2019-01-02');
      expect(dBars[dBars.length - 1].date).toBe('2025-09-16');
      expect(dBars.every((b) => b.regime != null && b.close != null && b.equity != null)).toBe(
        true,
      );

      const dMetrics = computeRegimeMetrics(donchian.trades, donchian.passport, dBars);
      expect(dMetrics).toHaveLength(4);
      expect(dMetrics.map((m) => m.nTrades)).toEqual([72, 29, 0, 2]);
      expect(dMetrics.map((m) => m.passportCount)).toEqual([72, 29, 0, 2]);
      // Missing ELEVATED key must not produce NaN anywhere
      const elevated = dMetrics[2];
      expect(elevated.name).toBe('ELEVATED');
      expect(elevated.winRate).toBeNull();
      expect(elevated.winRateCi).toBeNull();
      expect(elevated.meanReturnPct).toBeNull();
      expect(elevated.meanReturnCi).toBeNull();
      expect(elevated.insufficient).toBe(true);
      expect(Number.isNaN(elevated.tradesPer100Bars ?? 0)).toBe(false);

      // CALM has 72 trades (>=30 -> sufficient), NORMAL 29 (<30 -> insufficient)
      expect(dMetrics[0].insufficient).toBe(false);
      expect(dMetrics[1].insufficient).toBe(true);

      // Suppress CIs when n < 2
      const singleTradeMetrics = computeRegimeMetrics(
        donchian.trades.slice(0, 1),
        donchian.passport,
        dBars,
      );
      const singleRow = singleTradeMetrics.find((r) => r.nTrades === 1)!;
      expect(singleRow.winRateCi).toBeNull();
      expect(singleRow.meanReturnCi).toBeNull();

      // Connors regime distribution: 32 / 49 / 12 / 11
      const cBars = buildWeatherSeries(connors.chartData);
      const cMetrics = computeRegimeMetrics(connors.trades, connors.passport, cBars);
      expect(cMetrics.map((m) => m.nTrades)).toEqual([32, 49, 12, 11]);
      expect(cMetrics.map((m) => m.passportCount)).toEqual([32, 49, 12, 11]);
    });

    it('computes Markov regime transitions, dwell times, and 3-sigma shock label lag', () => {
      const bars = buildWeatherSeries(donchian.chartData);
      const trans = computeRegimeTransitions(bars);
      expect(trans.nTransitions).toBe(182);
      for (let i = 0; i < 4; i++) {
        const rowSum = trans.probabilities[i].reduce<number>((acc, p) => acc + (p ?? 0), 0);
        expect(rowSum).toBeCloseTo(1, 10);
        expect(trans.meanDwellBars[i]).toBeGreaterThan(1);
      }

      // Merging equal adjacent runs: [0,0,0,1,1] has 1 transition, dwell [3, 2]
      const synth = [0, 0, 0, 1, 1].map((r, idx) => ({
        idx,
        date: `2024-01-0${idx + 1}`,
        close: 100 + idx,
        equity: 1,
        regime: r as 0 | 1,
      }));
      const synthTrans = computeRegimeTransitions(synth);
      expect(synthTrans.nTransitions).toBe(1);
      expect(synthTrans.meanDwellBars[0]).toBe(3);
      expect(synthTrans.meanDwellBars[1]).toBe(2);
      expect(synthTrans.meanDwellBars[2]).toBeNull();

      const lag = computeLabelLag(bars);
      // 2 of 22 3-sigma shocks start while already in CRISIS (cannot escalate further).
      expect(lag.events.length).toBe(20);
      expect(lag.medianLagBars).toBe(0.5);
      expect(lag.responseRate).toBeCloseTo(12 / 20, 6);
    });
  });

  // -------------------------------------------------------------------------
  // Chapter 4 · The Proof
  // -------------------------------------------------------------------------

  describe('Ch. 4 · Sensitivity surface, anchored DSR curve, MC null & CPCV histogram', () => {
    it('flags exit_band_atr as inert for Donchian only and interpolates sparse grids safely', () => {
      const dDiag = diagnoseGrid(donchian.sensitivityGrid!);
      expect(dDiag.inertParams).toEqual(['exit_band_atr']);
      expect(dDiag.distinctCells).toBe(5);
      expect(dDiag.center).toBeCloseTo(0.1814545, 6);
      expect(dDiag.max - dDiag.min).toBeCloseTo(0.160984, 5);

      const cDiag = diagnoseGrid(connors.sensitivityGrid!);
      expect(cDiag.inertParams).toEqual([]);
      expect(cDiag.distinctCells).toBe(16);
      expect(cDiag.center).toBeCloseTo(0.3522626, 6);

      // Exact corner & midpoint bilinear sampling
      const g = connors.sensitivityGrid!;
      expect(bilinearSample(g, 0, 0)).toBeCloseTo(g.sharpe_matrix[0][0]!, 10);
      expect(bilinearSample(g, 2, 2)).toBeCloseTo(g.sharpe_matrix[2][2]!, 10);
      const midExpected =
        0.25 *
        (g.sharpe_matrix[0][0]! +
          g.sharpe_matrix[0][1]! +
          g.sharpe_matrix[1][0]! +
          g.sharpe_matrix[1][1]!);
      expect(bilinearSample(g, 0.5, 0.5)).toBeCloseTo(midExpected, 10);

      // Sparse null grid does not produce NaN
      const sparse: SensitivityGridData = {
        param_names: ['a', 'b'],
        x_values: [1, 2],
        y_values: [1, 2],
        sharpe_matrix: [
          [0.5, null],
          [null, 1.5],
        ],
        trade_count_matrix: [
          [10, 0],
          [0, 12],
        ],
      };
      expect(bilinearSample(sparse, 0.5, 0.5)).toBeCloseTo(1.0, 10);
      expect(diagnoseGrid(sparse).distinctCells).toBe(2);

      // Viridis endpoints
      expect(viridis(0)).toBe('#440154');
      expect(viridis(1)).toBe('#fde725');
      expect(viridis(0.5)).toMatch(/^#[0-9a-f]{6}$/);
    });

    it('reproduces MinTRL (13,633 & 2,816), DSR(1)=PSR, and DSR(37)=passport.dsr within 1e-6', () => {
      expect(expectedMaxZ(1)).toBe(0);
      expect(expectedMaxZ(37)).toBeGreaterThan(2.0);

      const dCurve = buildDsrCurve(donchian.passport!, donchian.receiptStrategy!.dsr_trials);
      expect(dCurve).not.toBeNull();
      expect(dCurve!.minTrl).toBe(13633);
      expect(dCurve!.impliedV).toBeCloseTo(1.013, 3);
      expect(dCurve!.kappa).toBeCloseTo(1.266, 3);
      expect(dCurve!.points[0].dsr).toBeCloseTo(donchian.passport!.psr, 6);
      expect(dCurve!.points[1].dsr).toBeCloseTo(0.4683, 3);
      expect(dCurve!.points[9].dsr).toBeCloseTo(0.0786, 3);
      expect(Math.abs(dCurve!.points[36].dsr - donchian.passport!.dsr)).toBeLessThan(1e-6);
      expect(dCurve!.firstNBelowHalf).toBe(2);

      const cCurve = buildDsrCurve(connors.passport!, connors.receiptStrategy!.dsr_trials);
      expect(cCurve).not.toBeNull();
      expect(cCurve!.minTrl).toBe(2816);
      expect(cCurve!.impliedV).toBeCloseTo(1.093, 3);
      expect(cCurve!.kappa).toBeCloseTo(1.579, 3);
      expect(cCurve!.points[0].dsr).toBeCloseTo(connors.passport!.psr, 6);
      expect(cCurve!.points[1].dsr).toBeCloseTo(0.6744, 3);
      expect(cCurve!.points[2].dsr).toBeCloseTo(0.4707, 3);
      expect(Math.abs(cCurve!.points[36].dsr - connors.passport!.dsr)).toBeLessThan(1e-6);
      expect(cCurve!.firstNBelowHalf).toBe(3);

      // Edge guards
      expect(buildDsrCurve(donchian.passport!, 1)).toBeNull();
      expect(buildDsrCurve(donchian.passport!, null)).toBeNull();
      expect(
        buildDsrCurve({ ...donchian.passport!, sharpe_mean: -0.1 }, 37),
      ).toBeNull();
      expect(buildDsrCurve({ ...donchian.passport!, psr: 1.0 }, 37)).toBeNull();
    });

    it('detects unevaluated MC null defaults and builds anchored CPCV histograms', () => {
      expect(isMcNullEvaluated(donchian.passport!)).toBe(false);
      expect(isMcNullEvaluated(connors.passport!)).toBe(false);
      expect(
        isMcNullEvaluated({ ...donchian.passport!, mc_variant_a_p_value: 0.04 }),
      ).toBe(true);

      expect(sharpeStandardError(317)).toBeCloseTo(0.893, 3);
      expect(sharpeStandardError(1686, 1.013)).toBeCloseTo(0.389, 3);
      expect(sharpeStandardError(1)).toBeNull();

      const bins = histogram(donchian.passport!.sharpe_distribution, 0.25);
      expect(bins.reduce((acc, b) => acc + b.count, 0)).toBe(15);
      expect(bins.every((b) => Math.abs((b.x1 - b.x0) - 0.25) < 1e-9)).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Chapter 5 · The Trade
  // -------------------------------------------------------------------------

  describe('Ch. 5 · Cost waterfall, setup funnel, exit reasons & ex-post what-if', () => {
    it('reconciles exact gross-to-net cost waterfall to the cent for Donchian and Connors', () => {
      const dWf = computeCostWaterfall(donchian.trades)!;
      expect(dWf.nUsed).toBe(103);
      expect(dWf.nTotal).toBe(103);
      expect(dWf.grossUsd).toBeCloseTo(1814.57, 2);
      expect(dWf.tier0Usd + dWf.tier1Usd + dWf.tier2Usd).toBeCloseTo(608.84, 2);
      expect(dWf.netUsd).toBeCloseTo(1205.73, 2);
      expect(Math.abs(dWf.residualUsd)).toBeLessThan(0.01);

      const cWf = computeCostWaterfall(connors.trades)!;
      expect(cWf.nUsed).toBe(104);
      expect(cWf.nTotal).toBe(104);
      expect(cWf.grossUsd).toBeCloseTo(3439.48, 2);
      expect(cWf.tier0Usd + cWf.tier1Usd + cWf.tier2Usd).toBeCloseTo(429.56, 2);
      expect(cWf.netUsd).toBeCloseTo(3009.92, 2);
      expect(Math.abs(cWf.residualUsd)).toBeLessThan(0.01);
    });

    it('deduplicates setup funnel across CPCV folds without touching opportunity_id', () => {
      const dFunnel = computeSetupFunnel(
        donchian.setupAttribution,
        donchian.setupAttributionTotal,
        donchian.passport!.cpcv_n_splits,
        donchian.passport!.cpcv_k_groups,
        donchian.trades.length,
      );
      expect(dFunnel).toEqual({
        rawRows: 500,
        totalAvailable: 681,
        uniqueSetups: 132,
        filled: 103,
        expired: 29,
        other: 0,
        stateConflicts: 1,
        matchesTradeCount: true,
      });

      const cFunnel = computeSetupFunnel(
        connors.setupAttribution,
        connors.setupAttributionTotal,
        connors.passport!.cpcv_n_splits,
        connors.passport!.cpcv_k_groups,
        connors.trades.length,
      );
      expect(cFunnel).toEqual({
        rawRows: 500,
        totalAvailable: 636,
        uniqueSetups: 125,
        filled: 104,
        expired: 21,
        other: 0,
        stateConflicts: 0,
        matchesTradeCount: true,
      });

      // Prove opportunity_id is never used
      const corruptedOppId = donchian.setupAttribution.map((e) => ({
        ...e,
        opportunity_id: Number.NaN,
      }));
      expect(
        computeSetupFunnel(corruptedOppId, 681, 6, 2, donchian.trades.length),
      ).toEqual(dFunnel);
    });

    it('summarizes exit reasons and labels ex-post stop/target bias accurately', () => {
      const dExits = computeExitReasons(donchian.trades);
      expect(dExits).toHaveLength(1);
      expect(dExits[0].reason).toBe('HoldingHorizon');
      expect(dExits[0].n).toBe(103);
      expect(dExits[0].netUsd).toBeCloseTo(1205.73, 2);

      const noneRes = previewStopTarget(donchian.trades, null, null);
      expect(noneRes.bias).toBe('none');
      expect(noneRes.deltaUsd).toBeCloseTo(0, 8);
      expect(noneRes.nStopped).toBe(0);
      expect(noneRes.nTargeted).toBe(0);

      const stopOnly = previewStopTarget(donchian.trades, 1.0, null);
      expect(stopOnly.bias).toBe('optimistic');
      expect(stopOnly.nStopped).toBeGreaterThan(0);
      expect(stopOnly.deltaUsd).toBeGreaterThan(0);

      const targetOnly = previewStopTarget(donchian.trades, null, 1.0);
      expect(targetOnly.bias).toBe('conservative');
      expect(targetOnly.nTargeted).toBeGreaterThan(0);
      expect(targetOnly.deltaUsd).toBeLessThan(0);

      const both = previewStopTarget(donchian.trades, 1.0, 1.0);
      expect(both.bias).toBe('unknown');
    });
  });

  // -------------------------------------------------------------------------
  // Chapter 6 · The Size
  // -------------------------------------------------------------------------

  describe('Ch. 6 · Kelly sizing, square-root impact scaling & capacity uncertainty', () => {
    it('enforces s^1.5 dollar impact and sqrt(s) bps scaling from $100K to $25M', () => {
      const dWf = computeCostWaterfall(donchian.trades)!;
      const obsNotional = computeTotalTradeNotionalUsd(donchian.trades);

      const pt100k = scaleCapital(dWf, obsNotional, 100_000, 0.1);
      const pt25m = scaleCapital(dWf, obsNotional, 25_000_000, 0.1);

      expect(pt100k.basis).toBe('measured');
      expect(pt100k.scale).toBeCloseTo(1, 10);
      expect(pt100k.impactUsd).toBeCloseTo(dWf.tier2Usd, 8);
      expect(pt100k.netUsd).toBeCloseTo(dWf.netUsd, 6);

      expect(pt25m.basis).toBe('modeled');
      expect(pt25m.scale).toBeCloseTo(250, 10);
      expect(pt25m.impactUsd / pt100k.impactUsd).toBeCloseTo(Math.pow(250, 1.5), 6);
      expect(pt25m.impactBps / pt100k.impactBps).toBeCloseTo(Math.sqrt(250), 6);

      const obsBps = computeObservedTier2Bps(donchian.trades);
      expect(obsBps).toBeCloseTo(pt100k.impactBps, 6);
    });

    it('caps Full/Half-Kelly at 1x notional, flags unestablished capacity, and derives fallback DD/notional', () => {
      const dAsTested = resolveSizing(donchian.passport!, { kind: 'as_tested' })!;
      expect(dAsTested).toEqual({
        riskFraction: null,
        requestedNotional: 0.1,
        appliedNotional: 0.1,
        capped: false,
      });

      const dKelly = resolveSizing(donchian.passport!, { kind: 'kelly' })!;
      expect(dKelly.riskFraction).toBeCloseTo(0.1038, 3);
      expect(dKelly.requestedNotional).toBeCloseTo(8.34, 1);
      expect(dKelly.appliedNotional).toBe(1.0);
      expect(dKelly.capped).toBe(true);

      const dHalf = resolveSizing(donchian.passport!, { kind: 'half_kelly' })!;
      expect(dHalf.requestedNotional).toBeCloseTo(4.17, 1);
      expect(dHalf.appliedNotional).toBe(1.0);
      expect(dHalf.capped).toBe(true);

      const cKelly = resolveSizing(connors.passport!, { kind: 'kelly' })!;
      expect(cKelly.riskFraction).toBeCloseTo(0.1501, 3);
      expect(cKelly.requestedNotional).toBeCloseTo(7.2, 1);
      expect(cKelly.appliedNotional).toBe(1.0);
      expect(cKelly.capped).toBe(true);

      const dCap = computeCapacity(computeCostWaterfall(donchian.trades)!, donchian.trades, 0.1);
      expect(dCap.established).toBe(false);
      expect(dCap.edgeCiPct![0]).toBeLessThan(0);
      expect(dCap.edgeCiPct![1]).toBeGreaterThan(0);
      expect(dCap.maxDollarUsd).toBeCloseTo((4 / 9) * dCap.breakevenUsd!, 4);

      expect(computeMeanCurveMaxDdPct(donchian.chartData)).toBeCloseTo(0.9816, 3);
      expect(computeMeanCurveMaxDdPct(connors.chartData)).toBeCloseTo(2.4566, 3);
      expect(computeMedianTradeNotionalUsd(donchian.trades)).toBeCloseTo(9828.64, 1);
      expect(computeMedianTradeNotionalUsd(connors.trades)).toBeCloseTo(9758.49, 1);
    });
  });

  // -------------------------------------------------------------------------
  // Chapter 7 · The Bot
  // -------------------------------------------------------------------------

  describe('Ch. 7 · CUSUM, Bernoulli SPRT, causal playback & SH capabilities', () => {
    it('computes CUSUM and Bernoulli SPRT matching exact theoretical bounds and Connors final LLR', () => {
      const dCusum = computeCusum(donchian.trades, {
        mean: donchian.passport!.backtest_avg_return,
        std: donchian.passport!.backtest_return_std,
      });
      expect(dCusum).toHaveLength(103);
      expect(dCusum[0].i).toBe(1);

      // Synthetic upward alarm resets sPos on next step
      const bigWin = donchian.trades[0];
      const syntheticTrades: EquityTradeRecord[] = [
        { ...bigWin, trade_id: 't1', exit_date: '2024-01-02', realized_pnl_pct: 10 },
        { ...bigWin, trade_id: 't2', exit_date: '2024-01-03', realized_pnl_pct: 0 },
      ];
      const alarmPts = computeCusum(syntheticTrades, { mean: 0, std: 1 }, 0.5, 5.0);
      expect(alarmPts[0].alarm).toBe('up');
      expect(alarmPts[1].sPos).toBe(0);

      const cP0 = connors.passport!.backtest_win_rate;
      const cP1 = 1 / (1 + connors.passport!.backtest_payoff_ratio);
      const cSprt = computeSprt(connors.trades, { p0: cP0, p1: cP1, alpha: 0.05, beta: 0.1 });
      expect(cSprt).not.toBeNull();
      expect(cSprt!.upperA).toBeCloseTo(2.8904, 3);
      expect(cSprt!.lowerB).toBeCloseTo(-2.2513, 3);
      expect(cSprt!.points).toHaveLength(104);
      expect(cSprt!.points[cSprt!.points.length - 1].llr).toBeCloseTo(-1.1165, 2);
      expect(cSprt!.points[cSprt!.points.length - 1].state).toBe('continue');

      // Invalid p1 >= p0 rejected
      expect(computeSprt(connors.trades, { p0: 0.5, p1: 0.6, alpha: 0.05, beta: 0.1 })).toBeNull();

      // Causal playback frames
      const dBars = buildWeatherSeries(donchian.chartData);
      const dP0 = donchian.passport!.backtest_win_rate;
      const dP1 = 1 / (1 + donchian.passport!.backtest_payoff_ratio);
      const dSprt = computeSprt(donchian.trades, { p0: dP0, p1: dP1, alpha: 0.05, beta: 0.1 });
      const frames = buildBotFrames(dBars, donchian.trades, dCusum, dSprt);
      expect(frames).toHaveLength(1686);
      expect(frames[0].tradesClosed).toBe(0);
      expect(frames[0].cusum).toBeNull();
      expect(frames[0].sprtLlr).toBe(0);
      expect(frames[frames.length - 1].tradesClosed).toBe(103);
      expect(frames[frames.length - 1].sprtLlr).toBeCloseTo(-0.5082, 2);
      // Verify monotonic closed trade count (strictly causal)
      for (let i = 1; i < frames.length; i++) {
        expect(frames[i].tradesClosed).toBeGreaterThanOrEqual(frames[i - 1].tradesClosed);
      }

      // SPRT unavailable returns null / 'unavailable' (never fake '0.00 · continue')
      const noSprtFrames = buildBotFrames(dBars.slice(0, 5), donchian.trades, dCusum, null);
      expect(noSprtFrames[0].sprtLlr).toBeNull();
      expect(noSprtFrames[0].sprtState).toBe('unavailable');

      // Absorbing SPRT state: once 'degraded' or 'healthy', subsequent reversals cannot revert
      const synthTrades = [
        ...Array.from({ length: 12 }, (_, idx) => ({
          ...donchian.trades[0],
          trade_id: `loss-${idx}`,
          exit_date: `2024-01-${String(idx + 1).padStart(2, '0')}`,
          realized_pnl: -10,
        })),
        ...Array.from({ length: 20 }, (_, idx) => ({
          ...donchian.trades[0],
          trade_id: `win-${idx}`,
          exit_date: `2024-02-${String(idx + 1).padStart(2, '0')}`,
          realized_pnl: 50,
        })),
      ];
      const latchSprt = computeSprt(synthTrades, { p0: 0.7, p1: 0.3, alpha: 0.05, beta: 0.1 });
      expect(latchSprt).not.toBeNull();
      const firstHit = latchSprt!.points.findIndex((pt) => pt.state !== 'continue');
      expect(firstHit).toBeGreaterThanOrEqual(0);
      const latched = latchSprt!.points[firstHit].state;
      expect(latchSprt!.points.slice(firstHit).every((pt) => pt.state === latched)).toBe(true);

      // Donchian CRISIS (n=2) uses Student-t critical value (12.706), not z=1.96
      const dRegime = computeRegimeMetrics(donchian.trades, donchian.passport, dBars);
      const crisisRow = dRegime.find((r) => r.regime === 3)!;
      expect(crisisRow.nTrades).toBe(2);
      const crisisReturns = donchian.trades
        .filter((t) => t.exit_date != null && t.entry_regime === 3)
        .map((t) => t.realized_pnl_pct!)
        .filter((v) => Number.isFinite(v));
      const mean = (crisisReturns[0] + crisisReturns[1]) / 2;
      const sd = Math.sqrt(
        ((crisisReturns[0] - mean) ** 2 + (crisisReturns[1] - mean) ** 2),
      );
      expect(crisisRow.meanReturnCi![1] - crisisRow.meanReturnCi![0]).toBeCloseTo(
        (2 * 12.706 * sd) / Math.sqrt(2),
        4,
      );

      // Self-healing contract map
      expect(SH_CAPABILITIES).toHaveLength(8);
      expect(SH_CAPABILITIES.find((s) => s.id === 'SH-002')?.status).toBe('deleted');
      expect(SH_CAPABILITIES.find((s) => s.id === 'SH-003')?.status).toBe('retired');
      expect(SH_CAPABILITIES.find((s) => s.id === 'SH-005')?.status).toBe('source_needed');
      expect(SH_CAPABILITIES.find((s) => s.id === 'SH-005')?.name).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // Chapter 8 · The Handoff + Reality Lens + Prose + API
  // -------------------------------------------------------------------------

  describe('Ch. 8 · Paired bootstrap, peer packet, exports, Reality Lens & Speed-1 prose', () => {
    it('runs deterministic paired MBB bootstrap and separates aligned_sharpe from sharpe_mean', () => {
      const baseRet = dailyReturns(donchian.chartData);
      const candRet = dailyReturns(connors.chartData);

      const mbb1 = pairedSharpeBootstrap(baseRet, candRet, { nBootstrap: 2000, seed: 413 });
      const mbb2 = pairedSharpeBootstrap(baseRet, candRet, { nBootstrap: 2000, seed: 413 });
      expect(mbb1).toEqual(mbb2);
      expect(mbb1.metric_name).toBe('aligned_sharpe');
      expect(mbb1.n_aligned_obs).toBe(1685);
      expect(mbb1.delta_ci95).not.toBeNull();
      expect(mbb1.delta_ci95![0]).toBeLessThan(mbb1.delta_ci95![1]);

      const packet = buildFixturePeerPacket(donchian, connors);
      expect(packet.causal_chain).toEqual([]);
      expect(packet.packet_hash).toMatch(/^local-fnv1a:[0-9a-f]{8}$/);
      expect(packet.generated_at).toBe(donchian.receipt!.generated_at_utc);
      expect(packet.metric_deltas.map((m) => m.metric_name)).toEqual([
        'aligned_sharpe',
        'sharpe_mean',
      ]);
      expect(packet.metric_deltas[1].delta_ci95).toBeNull();

      // Gate flips: exactly ev_sensitivity flips pass -> fail
      const flipped = packet.gate_flips.filter((g) => g.direction !== 'unchanged');
      expect(flipped).toEqual([
        {
          gate_name: 'ev_sensitivity',
          baseline_passed: true,
          candidate_passed: false,
          direction: 'flipped_fail',
        },
      ]);
      expect(packet.gate_flips).toEqual(
        computeGateFlips(buildGateRows(donchian), buildGateRows(connors)),
      );

      // pass -> null (not evaluated) must NOT be misclassified as flipped_fail
      const nullFlip = computeGateFlips(
        [{ id: 'ev_spa', label: 'SPA', group: 'evidence', passed: true, displayValue: '', detail: '' }],
        [{ id: 'ev_spa', label: 'SPA', group: 'evidence', passed: null, displayValue: '', detail: '' }],
      );
      expect(nullFlip[0].direction).toBe('unchanged');

      // Passport diff contains sharpe_mean and fragile_parameters
      const pDiff = diffPassports(donchian.passport!, connors.passport!);
      expect(pDiff.sharpe_mean).toBeDefined();
      expect(pDiff.fragile_parameters).toEqual({
        baseline: [],
        candidate: ['rsi_entry_threshold'],
      });

      // Trade diff missing exit_reason / cost guards
      const noCostTrade: EquityTradeRecord = {
        ...donchian.trades[0],
        exit_reason: null,
        tier0_regulatory_usd: null,
        tier1_spread_usd: null,
        tier2_impact_usd: null,
        entry_fees_usd: null,
        exit_fees_usd: null,
      };
      const tDiffMissing = diffTrades([noCostTrade], [noCostTrade]);
      expect(tDiffMissing.exit_reason_changes).toBeNull();
      expect(tDiffMissing.total_cost_delta_usd).toBeNull();
    });

    it('exports valid JSON, formula-safe RFC 4180 CSV, and Markdown handoff bundles', () => {
      const packet = buildFixturePeerPacket(donchian, connors);

      // Formula injection neutralization
      expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
      expect(escapeCsvCell('+1+1')).toBe("'+1+1");
      expect(escapeCsvCell('-2+3')).toBe("'-2+3");
      expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
      expect(escapeCsvCell('=HYPERLINK("a","b")')).toBe('"\'=HYPERLINK(""a"",""b"")"');
      expect(escapeCsvCell(-0.51)).toBe('-0.51');

      const injectedBundle: EquityReportBundle = {
        ...connors,
        summary: {
          ...connors.summary,
          strategy_name: '=SUM(A1:A5)',
        },
      };

      const jsonExp = serializeHandoff(packet, injectedBundle, 'json');
      expect(jsonExp.mime).toContain('application/json');
      const parsed = JSON.parse(jsonExp.content) as { provenance: { bootstrap_seed: number }; packet: { packet_hash: string } };
      expect(parsed.provenance.bootstrap_seed).toBe(413);
      expect(parsed.packet.packet_hash).toBe(packet.packet_hash);

      const csvExp = serializeHandoff(packet, injectedBundle, 'csv');
      expect(csvExp.mime).toContain('text/csv');
      expect(csvExp.content).toContain("'=SUM(A1:A5)");
      expect(csvExp.content).not.toContain(',=SUM(A1:A5)');

      const mdExp = serializeHandoff(packet, connors, 'md');
      expect(mdExp.mime).toContain('text/markdown');
      expect(mdExp.content).toContain(V8_RELABELS.alignedSharpeLabel);
      expect(mdExp.content).toContain(V8_RELABELS.meanCpcvSharpeLabel);
      expect(mdExp.content).toContain('ev_sensitivity');
    });

    it('registers all Wave 2 Reality Lens entries, unlocks REPORT_CHAPTERS, and renders honest prose', () => {
      expect(REPORT_CHAPTERS.every((c) => c.implemented === true)).toBe(true);

      const requiredIds = [
        'ch3.regime_series',
        'ch3.regime_metrics',
        'ch3.label_lag',
        'ch3.matrix12',
        'ch3.hazard',
        'ch4.surface',
        'ch4.dsr_curve',
        'ch4.mc_fan',
        'ch4.cpcv_hist',
        'ch4.holdout',
        'ch4.mcs_pbo_spa',
        'ch5.cost_waterfall',
        'ch5.setup_funnel',
        'ch5.exit_reasons',
        'ch5.what_if',
        'ch6.capital_scaling',
        'ch6.kelly',
        'ch7.monitors',
        'ch7.breakers',
        'ch7.sh_map',
        'ch8.delta_packet',
        'ch8.signoff',
      ] as const;

      for (const id of requiredIds) {
        expect(REALITY_LENS_ENTRIES[id]).toBeDefined();
      }
      expect(getRealityLensEntriesForChapter(3)).toHaveLength(5);
      expect(getRealityLensEntriesForChapter(4)).toHaveLength(6);
      expect(getRealityLensEntriesForChapter(5)).toHaveLength(4);
      expect(getRealityLensEntriesForChapter(6)).toHaveLength(2);
      expect(getRealityLensEntriesForChapter(7)).toHaveLength(3);
      expect(getRealityLensEntriesForChapter(8)).toHaveLength(2);

      const dBars = buildWeatherSeries(donchian.chartData);
      const dMetrics = computeRegimeMetrics(donchian.trades, donchian.passport, dBars);
      const p3 = renderChapter3Narrative(donchian, dBars, dMetrics);
      expect(p3).toContain(V8_RELABELS.regimeShadow);
      expect(p3).toContain('pre-2020-split');

      const dGrid = diagnoseGrid(donchian.sensitivityGrid!);
      const dDsr = buildDsrCurve(donchian.passport!, 37);
      const p4 = renderChapter4Narrative(donchian, dGrid, dDsr);
      expect(p4).toContain('Bailey & López de Prado (2014)');
      expect(p4).toContain('exit_band_atr');
      expect(p4).toContain('Not evaluated');
      expect(p4).toContain(V8_RELABELS.pairwiseComparison);

      const dWf = computeCostWaterfall(donchian.trades)!;
      const dFunnel = computeSetupFunnel(donchian.setupAttribution, 681, 6, 2, 103);
      const p5 = renderChapter5Narrative(donchian, dWf, dFunnel);
      expect(p5).toContain('$1,814.57');
      expect(p5).toContain('Linear Ex-Post Preview — requires re-backtest');

      const dCap = computeCapacity(dWf, donchian.trades, 0.1);
      const dPt = scaleCapital(dWf, computeTotalTradeNotionalUsd(donchian.trades), 100_000, 0.1);
      const dSizing = resolveSizing(donchian.passport!, { kind: 'kelly' });
      const p6 = renderChapter6Narrative(donchian, dPt, dCap, dSizing);
      expect(renderCapitalWhatIfNarrative).toBe(renderChapter6Narrative);
      expect(p6).toContain('Capacity not established');
      expect(p6).toContain('Measured');

      const dCusum = computeCusum(donchian.trades, {
        mean: donchian.passport!.backtest_avg_return,
        std: donchian.passport!.backtest_return_std,
      });
      const dSprt = computeSprt(donchian.trades, {
        p0: donchian.passport!.backtest_win_rate,
        p1: 1 / (1 + donchian.passport!.backtest_payoff_ratio),
        alpha: 0.05,
        beta: 0.1,
      });
      const frames = buildBotFrames(dBars, donchian.trades, dCusum, dSprt);
      const p7 = renderChapter7Narrative(donchian, frames[frames.length - 1], dSprt);
      expect(renderPlaybackFrameNarrative).toBe(renderChapter7Narrative);
      expect(p7).toContain('In-sample replay');
      expect(p7.toLowerCase()).toContain(V8_RELABELS.circuitBreakerLatch.toLowerCase());

      const packet = buildFixturePeerPacket(donchian, connors);
      const p8 = renderChapter8Narrative(connors, packet, true);
      expect(p8).toContain(V8_RELABELS.alignedSharpeLabel);
      expect(p8).toContain(V8_RELABELS.meanCpcvSharpeLabel);
      expect(p8).toContain(V8_RELABELS.pendingLeg2);
      expect(p8).toContain(V8_RELABELS.gatesSeparation);
    });

    it('loads matrix12, setupAttributionTotal, and all AB-413 bundles via fetchAB413 API', async () => {
      const publicRoot = path.resolve(process.cwd(), 'public');
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = typeof input === 'string' ? input : input.toString();
          const filePath = path.join(publicRoot, url.replace(/^\//, ''));
          return new Response(fs.readFileSync(filePath, 'utf8'), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }),
      );

      const single = await fetchAB413Bundle('ref_trend_donchian_55_20');
      expect(single.matrix12?.total_cells).toBe(12);
      expect(single.setupAttributionTotal).toBe(681);

      const all = await fetchAllAB413Bundles();
      expect(all).toHaveLength(2);
      expect(all.map((b) => b.summary.strategy_id)).toEqual([
        'ref_trend_donchian_55_20',
        'ref_mr_connors_rsi2',
      ]);
      expect(all[1].setupAttributionTotal).toBe(636);
      expect(all[1].matrix12?.insufficient_sample_count).toBe(12);
    });

    it('fetches 12cell-matrix and setupAttributionTotal in fetchLiveEquityReportBundle', async () => {
      const requestedUrls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = typeof input === 'string' ? input : input.toString();
          requestedUrls.push(url);
          if (url.endsWith('/12cell-matrix')) {
            return new Response(JSON.stringify(donchian.matrix12), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (url.includes('/setup-attribution')) {
            return new Response(
              JSON.stringify({
                job_id: donchian.summary.job_id,
                total_available: 681,
                returned_count: 500,
                entries: donchian.setupAttribution,
              }),
              {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              },
            );
          }
          if (url.endsWith('/trades')) {
            return new Response(JSON.stringify(donchian.trades), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify({ detail: 'Not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }),
      );

      const liveBundle = await fetchLiveEquityReportBundle(donchian.summary);
      expect(requestedUrls).toContain(
        `/api/backtest/by-passport/${donchian.summary.passport_id}/12cell-matrix`,
      );
      expect(liveBundle.dataSource).toBe('live');
      expect(liveBundle.matrix12?.total_cells).toBe(12);
      expect(liveBundle.setupAttributionTotal).toBe(681);
      expect(liveBundle.setupAttribution).toHaveLength(500);
    });
  });
});
