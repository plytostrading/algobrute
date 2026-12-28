import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildWeatherSeries,
  computeCrashEpisodeSlices,
  computeForwardClimateMix,
  computeFullRiskScorecard,
  computeNormalQQ,
  computeRegimeViolinStats,
  computeReturnHistogramAndKde,
  computeRiskCushionGrid,
  computeRollingDriftAndPsi,
  computeShockBreakingPoint,
  computeStationaryBlockBootstrap3Y,
  computeTailRibbon,
  computeThreeStrategyFrontier,
  computeTradeProfitLorenz,
  CRASH_EPISODES,
  dailyReturns,
  exportFullTradesCsv,
  GLOSSARY_BY_KEY,
  GLOSSARY_CATEGORIES,
  GLOSSARY_TERMS,
  MBB_BOOTSTRAP_DRAWS,
  normInv,
  simulateEdgeDecayBrake,
  WATERCOLOR_AVATARS,
  type ClimateDayObservation,
  type DatedValue,
  type GlossaryCategoryId,
} from '@/lib/equityReportAnalytics';
import type { BacktestJobSummary, CPCVChartData, EquityFanPoint } from '@/types/api';
import type {
  AB413Receipt,
  BacktestDiagnosticsSnapshot,
  EquityReportBundle,
  EquityTradeRecord,
  HoldoutSummarySnapshot,
  Passport12CellMatrix,
  ReportChapterId,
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

describe('equityReportAnalytics v10 expansion', () => {
  const donchian = loadBundle('ref_trend_donchian_55_20');
  const connors = loadBundle('ref_mr_connors_rsi2');
  const dualSma = loadBundle('ref_mom_dual_sma_50_200');
  const dRet = dailyReturns(donchian.chartData);
  const cRet = dailyReturns(connors.chartData);

  // -------------------------------------------------------------------------
  // 1. Full Risk Scorecard
  // -------------------------------------------------------------------------

  describe('computeFullRiskScorecard', () => {
    it('computes complete risk scorecard on real AB-413 Donchian and Connors payloads', () => {
      const score = computeFullRiskScorecard(
        dRet,
        donchian.chartData?.market_price_curve,
        donchian.trades,
      );

      expect(score.nDays).toBe(1685);
      expect(score.nTrades).toBe(35);
      expect(score.sharpe).toBeCloseTo(1.0373, 3);
      expect(score.sortino).not.toBeNull();
      expect(score.omega).toBeGreaterThan(1.0);
      expect(score.profitFactor).toBeGreaterThan(1.0);
      expect(score.winRate).toBeCloseTo(donchian.passport!.backtest_win_rate, 4);
      expect(score.payoffRatio).toBeCloseTo(donchian.passport!.backtest_payoff_ratio, 3);
      expect(score.expectancyPct).toBeCloseTo(donchian.passport!.backtest_avg_return, 3);
      expect(score.maxLossStreak).toBeGreaterThanOrEqual(1);
      expect(score.cagrPct).not.toBeNull();
      expect(score.maxDdPct).toBeGreaterThan(0);
      expect(score.calmar).toBeCloseTo(score.cagrPct! / score.maxDdPct!, 6);
      expect(score.nAlignedMarketDays).toBe(1685);
      expect(score.beta).not.toBeNull();
      expect(score.alpha).not.toBeNull();
      expect(score.rSquared).toBeGreaterThanOrEqual(0);
      expect(score.rSquared).toBeLessThanOrEqual(1);
    });

    it('recovers exact OLS alpha, beta, and R^2 on synthetic linear returns', () => {
      const mktRets = [0.01, -0.02, 0.015, -0.005, 0.025, -0.01, 0.008, -0.012, 0.018, -0.004];
      const marketCurve: { date: string; close: number }[] = [
        { date: '2024-01-01', close: 100 },
      ];
      let px = 100;
      const stratRets: DatedValue[] = [];
      for (let i = 0; i < mktRets.length; i++) {
        px *= 1 + mktRets[i];
        const date = `2024-01-${String(i + 2).padStart(2, '0')}`;
        marketCurve.push({ date, close: px });
        stratRets.push({ date, value: 0.001 + 1.5 * mktRets[i] });
      }

      const res = computeFullRiskScorecard(stratRets, marketCurve, []);
      expect(res.beta).toBeCloseTo(1.5, 8);
      expect(res.alpha).toBeCloseTo(0.001 * 252, 8);
      expect(res.alphaPct).toBeCloseTo(0.001 * 252 * 100, 8);
      expect(res.rSquared).toBeCloseTo(1.0, 8);
      // Edge case: 0 trades -> null trade ratios, 0 loss streak
      expect(res.profitFactor).toBeNull();
      expect(res.winRate).toBeNull();
      expect(res.payoffRatio).toBeNull();
      expect(res.expectancyPct).toBeNull();
      expect(res.maxLossStreak).toBe(0);
    });

    it('handles zero-variance returns and empty market curve safely', () => {
      const flatRets: DatedValue[] = Array.from({ length: 10 }, (_, i) => ({
        date: `2024-01-${String(i + 1).padStart(2, '0')}`,
        value: 0,
      }));
      const res = computeFullRiskScorecard(flatRets, [], []);
      expect(res.sharpe).toBeNull();
      expect(res.sortino).toBeNull();
      expect(res.omega).toBeNull();
      expect(res.calmar).toBeNull();
      expect(res.alpha).toBeNull();
      expect(res.beta).toBeNull();
      expect(res.rSquared).toBeNull();
      expect(res.maxDdPct).toBe(0);
      expect(res.maxRecoveryDays).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // 2. Histogram & Silverman KDE
  // -------------------------------------------------------------------------

  describe('computeReturnHistogramAndKde', () => {
    it('uses Freedman-Diaconis bins, valid Silverman KDE density, and exact wins/losses split', () => {
      const tradePcts = connors.trades
        .map((t) => t.realized_pnl_pct)
        .filter((v): v is number => v != null);
      const res = computeReturnHistogramAndKde(tradePcts);

      expect(res.ruleUsed).toBe('freedman_diaconis');
      expect(res.n).toBe(tradePcts.length);
      expect(res.bins.reduce((s, b) => s + b.count, 0)).toBe(tradePcts.length);
      expect(res.bins.reduce((s, b) => s + b.winCount + b.lossCount, 0)).toBe(tradePcts.length);
      expect(res.winsCount + res.lossesCount).toBe(tradePcts.length);
      expect(res.kde.length).toBeGreaterThanOrEqual(16);
      expect(res.kde.every((pt) => pt.y >= 0 && Number.isFinite(pt.y))).toBe(true);

      // Trapezoidal integral of Silverman KDE over support should be close to 1
      let area = 0;
      for (let i = 1; i < res.kde.length; i++) {
        area +=
          0.5 *
          (res.kde[i].y + res.kde[i - 1].y) *
          (res.kde[i].x - res.kde[i - 1].x);
      }
      expect(area).toBeGreaterThan(0.85);
      expect(area).toBeLessThan(1.05);
    });

    it('falls back to Sturges rule when IQR is zero and guards empty/constant inputs', () => {
      const mostlyZero = [...Array(20).fill(0), -2, 3];
      const sturgesRes = computeReturnHistogramAndKde(mostlyZero);
      expect(sturgesRes.ruleUsed).toBe('sturges');
      expect(sturgesRes.bins.reduce((s, b) => s + b.count, 0)).toBe(22);

      const empty = computeReturnHistogramAndKde([]);
      expect(empty.ruleUsed).toBe('empty');
      expect(empty.bins).toEqual([]);
      expect(empty.kde).toEqual([]);

      const single = computeReturnHistogramAndKde([1.5, 1.5, 1.5]);
      expect(single.ruleUsed).toBe('single_value');
      expect(single.bins).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------
  // 3. Normal Q-Q Plot
  // -------------------------------------------------------------------------

  describe('computeNormalQQ', () => {
    it('preserves exact symmetry on symmetric data and achieves R^2 > 0.99 on Gaussian quantiles', () => {
      const sym = [-3, -2, -1, 0, 1, 2, 3];
      const symQQ = computeNormalQQ(sym);
      expect(symQQ.points).toHaveLength(7);
      expect(symQQ.intercept).toBeCloseTo(0, 10);
      for (let i = 0; i < 3; i++) {
        const left = symQQ.points[i];
        const right = symQQ.points[6 - i];
        expect(left.theoretical).toBeCloseTo(-right.theoretical, 10);
        expect(left.sampleStandardized).toBeCloseTo(-right.sampleStandardized, 10);
      }

      const normalSample = Array.from({ length: 100 }, (_, i) =>
        normInv((i + 1 - 0.375) / (100 + 0.25))!,
      );
      const normQQ = computeNormalQQ(normalSample);
      expect(normQQ.rSquared).toBeGreaterThan(0.999);
      expect(normQQ.slope).toBeCloseTo(1, 2);
      expect(normQQ.intercept).toBeCloseTo(0, 2);

      // Constant / insufficient input
      expect(computeNormalQQ([5, 5, 5]).points).toEqual([]);
      expect(computeNormalQQ([5]).slope).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // 4. Tail Ribbon
  // -------------------------------------------------------------------------

  describe('computeTailRibbon', () => {
    it('satisfies CVaR <= VaR ordering and handles nullable MFE/MAE accurately', () => {
      const tail = computeTailRibbon(dRet, donchian.trades);
      expect(tail.var95Pct).not.toBeNull();
      expect(tail.var99Pct).not.toBeNull();
      expect(tail.cvar95Pct).not.toBeNull();
      expect(tail.cvar99Pct).not.toBeNull();
      expect(tail.cvar95Pct!).toBeLessThanOrEqual(tail.var95Pct! + 1e-12);
      expect(tail.cvar99Pct!).toBeLessThanOrEqual(tail.var99Pct! + 1e-12);
      expect(tail.var99Pct!).toBeLessThanOrEqual(tail.var95Pct! + 1e-12);
      expect(tail.skewness).not.toBeNull();
      expect(tail.excessKurtosis).not.toBeNull();
      expect(tail.p95WinnerPct).toBeGreaterThan(0);
      // Tier 1 fixture trades carry 100% populated real MFE/MAE (Commit 7 M7 intraday fill censoring)
      expect(tail.avgMfePct).not.toBeNull();
      expect(tail.avgMfePct!).toBeCloseTo(7.13341, 4);
      expect(tail.avgMaePct).not.toBeNull();
      expect(tail.avgMaePct!).toBeCloseTo(-2.97857, 4);

      // Nullable MFE/MAE fallback guard
      const nullExcursion: EquityTradeRecord[] = [
        { ...donchian.trades[0], mfe_pct: null, mae_pct: null },
        { ...donchian.trades[1], mfe_pct: null, mae_pct: null },
      ];
      const tailNullEx = computeTailRibbon(dRet, nullExcursion);
      expect(tailNullEx.avgMfePct).toBeNull();
      expect(tailNullEx.avgMaePct).toBeNull();

      // Populated synthetic MFE/MAE exact mean check
      const withExcursion: EquityTradeRecord[] = [
        { ...donchian.trades[0], mfe_pct: 4.0, mae_pct: -1.0 },
        { ...donchian.trades[1], mfe_pct: 2.0, mae_pct: -3.0 },
      ];
      const tailWithEx = computeTailRibbon(dRet, withExcursion);
      expect(tailWithEx.avgMfePct).toBeCloseTo(3.0, 8);
      expect(tailWithEx.avgMaePct).toBeCloseTo(-2.0, 8);
    });
  });

  // -------------------------------------------------------------------------
  // 5. Historical Crash Episode Slices
  // -------------------------------------------------------------------------

  describe('computeCrashEpisodeSlices', () => {
    it('slices exact 2020 COVID, 2022 Rate Bear, and 2025 Tariff Shock windows with start=1.0', () => {
      const slices = computeCrashEpisodeSlices(
        donchian.chartData?.mean_curve,
        donchian.chartData?.market_price_curve,
        donchian.trades,
      );
      expect(slices).toHaveLength(3);
      expect(slices.map((s) => s.label)).toEqual(CRASH_EPISODES.map((e) => e.label));

      for (const s of slices) {
        expect(s.inCoverage).toBe(true);
        expect(s.strategyCurve.length).toBeGreaterThan(5);
        expect(s.benchmarkCurve.length).toBeGreaterThan(5);
        expect(s.strategyCurve[0].value).toBeCloseTo(1.0, 12);
        expect(s.benchmarkCurve[0].value).toBeCloseTo(1.0, 12);
        expect(s.strategyCurve.every((p) => p.date >= s.startDate && p.date <= s.endDate)).toBe(
          true,
        );
        expect(s.pctSessionsFlatInCash).toBeGreaterThanOrEqual(0);
        expect(s.pctSessionsFlatInCash).toBeLessThanOrEqual(100);
        expect(s.note).toMatch(/CPCV OOS daily series/);
      }

      // 2020 COVID benchmark fell substantially
      const covid = slices[0];
      expect(covid.benchmarkReturnPct!).toBeLessThan(-15);

      // Out-of-coverage guard
      const emptySlices = computeCrashEpisodeSlices([], [], []);
      expect(emptySlices.every((s) => !s.inCoverage && s.episodeReturnPct === null)).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 6. Forward Climate Mix & Markov Conservation
  // -------------------------------------------------------------------------

  describe('computeForwardClimateMix', () => {
    it('conserves Markov transition row sums, all 4 mix sums, and computes exact break-even crisis share', () => {
      const bars = buildWeatherSeries(connors.chartData);
      const res = computeForwardClimateMix(cRet, bars, connors.trades);

      expect(res.cells).toHaveLength(4);
      expect(res.mixes).toHaveLength(4);
      expect(res.mixes.map((m) => m.label)).toEqual([
        'Historical Discovery Mix',
        'Trailing 63d Current Mix',
        '1-Year Markov Forward Mix',
        'Adverse Bear-Stress Mix',
      ]);

      // Row-sum conservation on Markov transition matrix P
      for (const row of res.transitionMatrix) {
        expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 10);
      }

      // Weight conservation across all 4 forward mixes
      for (const mix of res.mixes) {
        const sumW = Object.values(mix.weights).reduce((a, b) => a + b, 0);
        expect(sumW).toBeCloseTo(1.0, 10);
      }

      // Adverse Bear-Stress increases Elevated+Crisis combined weight vs Historical Discovery
      const hist = res.mixes[0].weights;
      const stress = res.mixes[3].weights;
      expect((stress.ELEVATED ?? 0) + (stress.CRISIS ?? 0)).toBeGreaterThan(
        (hist.ELEVATED ?? 0) + (hist.CRISIS ?? 0),
      );

      // Synthetic exact break-even crisis share: non-crisis +10%/yr, crisis -30%/yr => pi* = 0.25
      const synthClimate: ClimateDayObservation[] = [];
      const synthRets: DatedValue[] = [];
      for (let i = 0; i < 100; i++) {
        const date = `2024-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`;
        const isCrisis = i >= 80;
        synthClimate.push({ date, regime: isCrisis ? 'bear.crisis' : 'bull.calm' });
        synthRets.push({ date, value: isCrisis ? -0.3 / 252 : 0.1 / 252 });
      }
      const synthMix = computeForwardClimateMix(synthRets, synthClimate, []);
      expect(synthMix.breakEvenCrisisShare).toBeCloseTo(0.25, 6);
      expect(synthMix.cells.every((c) => c.verdict === 'Insufficient n<30')).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 7. Rolling Drift, Regime PSI, Variance CUSUM, Payoff SPRT, Cost Bps
  // -------------------------------------------------------------------------

  describe('computeRollingDriftAndPsi', () => {
    it('computes rolling Sharpe/z-score, regime PSI, Variance CUSUM, Payoff SPRT, and trade cost bps', () => {
      const drift = computeRollingDriftAndPsi(
        dRet,
        donchian.chartData,
        donchian.trades,
        donchian.passport,
      );

      expect(drift.rollingSeries).toHaveLength(1685);
      // Warmup boundaries: 63d needs index >= 62, 126d needs index >= 125
      expect(drift.rollingSeries[61].sharpe63).toBeNull();
      expect(drift.rollingSeries[61].zScore63).toBeNull();
      expect(drift.rollingSeries[62].zScore63).not.toBeNull();
      // Donchian-55 is flat during its initial 55-bar warmup; active windows yield finite Sharpe
      expect(drift.rollingSeries.some((r) => r.sharpe63 != null)).toBe(true);
      expect(drift.rollingSeries[124].sharpe126).toBeNull();
      expect(drift.rollingSeries[124].zScore126).toBeNull();
      expect(drift.rollingSeries[125].zScore126).not.toBeNull();
      expect(drift.rollingSeries[125].sharpe126).not.toBeNull();
      expect(drift.psi126.value).not.toBeNull();
      expect(['stable', 'moderate', 'severe']).toContain(drift.psi126.status);
      expect(drift.varianceCusum).toHaveLength(35);
      expect(drift.payoffSprt).not.toBeNull();
      expect(drift.costBpsSeries).toHaveLength(35);
      expect(drift.meanCostBps).toBeGreaterThan(0);

      // Exact cost bps on first trade: (entry_fees_usd + exit_fees_usd) / (entry_price * quantity) * 1e4
      const t0 = donchian.trades[0];
      const expectedBps0 =
        ((t0.entry_fees_usd! + t0.exit_fees_usd!) / (t0.entry_price * t0.quantity)) * 1e4;
      expect(drift.costBpsSeries[0].costBps).toBeCloseTo(expectedBps0, 6);

      // Null-safe Payoff SPRT when passport is absent
      const noPassport = computeRollingDriftAndPsi(dRet, donchian.chartData, donchian.trades, null);
      expect(noPassport.payoffSprt).toBeNull();
    });

    it('detects severe PSI regime shift, Variance CUSUM alarm, and degraded Payoff SPRT', () => {
      // Severe PSI: 300 days CALM followed by 126 days CRISIS
      const shiftedClimate: ClimateDayObservation[] = Array.from({ length: 426 }, (_, i) => ({
        date: `2024-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
        regime: i < 300 ? 0 : 3,
      }));
      const dummyRets: DatedValue[] = shiftedClimate.map((c, i) => ({
        date: c.date,
        value: (i % 2 === 0 ? 1 : -1) * 0.005,
      }));

      // Shocked variance & degraded winning payoffs to trip both Variance CUSUM and Payoff SPRT
      // (large losses drive Variance CUSUM up without pushing winning payoff above mu0=2.0)
      const template = donchian.trades[0];
      const shockedTrades: EquityTradeRecord[] = Array.from({ length: 24 }, (_, i) => ({
        ...template,
        trade_id: `shock-${i}`,
        exit_date: `2024-02-${String((i % 28) + 1).padStart(2, '0')}`,
        realized_pnl: i % 2 === 0 ? -800 : 25,
        realized_pnl_pct: i % 2 === 0 ? -8.0 : 0.25,
      }));

      const res = computeRollingDriftAndPsi(
        dummyRets,
        shiftedClimate,
        shockedTrades,
        {
          ...donchian.passport!,
          backtest_avg_return: 0,
          backtest_return_std: 1.0,
          backtest_avg_loss_pct: 1.0,
          backtest_payoff_ratio: 2.0,
          backtest_payoff_std: 0.5,
        },
      );

      expect(res.psi126.status).toBe('severe');
      expect(res.psi126.value!).toBeGreaterThan(0.25);
      expect(res.varianceAlarmCount).toBeGreaterThan(0);
      expect(res.payoffSprt).not.toBeNull();
      expect(res.payoffSprt!.points.some((p) => p.state === 'degraded')).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 8. Edge-Decay Brake Simulator
  // -------------------------------------------------------------------------

  describe('simulateEdgeDecayBrake', () => {
    it('trips brake earlier under higher decay and avoids drawdown', () => {
      const sim0 = simulateEdgeDecayBrake(connors.trades, connors.passport, 0);
      const sim30 = simulateEdgeDecayBrake(connors.trades, connors.passport, 30);
      const sim70 = simulateEdgeDecayBrake(connors.trades, connors.passport, 70);

      expect(sim0.decayPct).toBe(0);
      expect(sim30.decayPct).toBe(30);
      expect(sim70.decayPct).toBe(70);
      expect(sim70.brakeZone).toBe('Brake Triggered');
      expect(sim70.tripIndex).not.toBeNull();
      expect(sim70.avoidedDrawdownPct).toBeGreaterThan(0);
      expect(sim70.finalReturnUnbrakedPct).toBeLessThan(sim30.finalReturnUnbrakedPct);
      expect(sim30.finalReturnUnbrakedPct).toBeLessThan(sim0.finalReturnUnbrakedPct);
      expect(sim70.finalEquityBraked).toBeGreaterThan(sim70.finalEquityUnbraked);

      // Clamping & empty guards
      expect(simulateEdgeDecayBrake([], null, 120).decayPct).toBe(70);
      expect(simulateEdgeDecayBrake([], null, -10).decayPct).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // 9. Politis–Romano Stationary Block Bootstrap 3Y
  // -------------------------------------------------------------------------

  describe('computeStationaryBlockBootstrap3Y', () => {
    it('is bit-exact deterministic for identical seed and respects quantile ordering & custom horizons', () => {
      const b1 = computeStationaryBlockBootstrap3Y(dRet, {
        avgBlock: 15,
        horizon: 756,
        nPaths: 400,
        seed: 413,
      });
      const b2 = computeStationaryBlockBootstrap3Y(dRet, {
        avgBlock: 15,
        horizon: 756,
        nPaths: 400,
        seed: 413,
      });
      const bDiffSeed = computeStationaryBlockBootstrap3Y(dRet, {
        avgBlock: 15,
        horizon: 756,
        nPaths: 400,
        seed: 999,
      });

      expect(b1).toEqual(b2);
      expect(b1.terminalQuantilesPct!.p50).not.toBe(bDiffSeed.terminalQuantilesPct!.p50);
      expect(b1.checkpoints[0].step).toBe(0);
      expect(b1.checkpoints[0].p50).toBe(1.0);
      expect(b1.checkpoints[b1.checkpoints.length - 1].step).toBe(756);

      for (const cp of b1.checkpoints) {
        expect(cp.p5).toBeLessThanOrEqual(cp.p10);
        expect(cp.p10).toBeLessThanOrEqual(cp.p25);
        expect(cp.p25).toBeLessThanOrEqual(cp.p50);
        expect(cp.p50).toBeLessThanOrEqual(cp.p75);
        expect(cp.p75).toBeLessThanOrEqual(cp.p90);
        expect(cp.p90).toBeLessThanOrEqual(cp.p95);
      }

      const custom1Y = computeStationaryBlockBootstrap3Y(dRet, {
        horizon: 252,
        nPaths: 200,
        seed: 413,
      });
      expect(custom1Y.horizon).toBe(252);
      expect(custom1Y.checkpoints[custom1Y.checkpoints.length - 1].step).toBe(252);
      expect(custom1Y.pPositive).toBeGreaterThanOrEqual(0);
      expect(custom1Y.pPositive).toBeLessThanOrEqual(1);
    });
  });

  // -------------------------------------------------------------------------
  // 10. Per-Regime Violins, Shock Breakpoint, Cushion Grid & Frontier
  // -------------------------------------------------------------------------

  describe('Violins, shock breaking point, 5x5 cushion grid & strategy frontier', () => {
    it('computes per-regime violin densities and ordered quantiles', () => {
      const violins = computeRegimeViolinStats(connors.trades);
      expect(violins.map((v) => v.key)).toEqual(['CALM', 'NORMAL', 'ELEVATED', 'CRISIS']);
      for (const v of violins) {
        expect(v.n).toBeGreaterThan(0);
        expect(v.min!).toBeLessThanOrEqual(v.p10!);
        expect(v.p10!).toBeLessThanOrEqual(v.q1!);
        expect(v.q1!).toBeLessThanOrEqual(v.median!);
        expect(v.median!).toBeLessThanOrEqual(v.q3!);
        expect(v.q3!).toBeLessThanOrEqual(v.p90!);
        expect(v.p90!).toBeLessThanOrEqual(v.max!);
        expect(v.kde.length).toBeGreaterThan(0);
      }
    });

    it('locates exact cost and combined shock breaking-point multipliers', () => {
      const shock = computeShockBreakingPoint(donchian.trades, dRet);
      expect(shock.sweep).toHaveLength(21);
      expect(shock.sweep[0].multiplier).toBe(1.0);
      expect(shock.sweep[20].multiplier).toBe(3.0);
      expect(shock.sweep[0].costOnlyNetUsd).toBeCloseTo(shock.baselineNetUsd, 2);
      expect(shock.sweep[0].combinedNetUsd).toBeCloseTo(shock.baselineNetUsd, 1);
      expect(shock.costBreakevenMult).toBeGreaterThan(1.0);
      expect(shock.combinedBreakevenMult).toBeGreaterThan(1.0);
      // Cost-only breaking point satisfies baselineNet - (m - 1)*cost = 0
      expect(
        shock.baselineNetUsd - (shock.costBreakevenMult! - 1) * shock.baselineCostUsd,
      ).toBeCloseTo(0, 6);
    });

    it('builds 5x5 risk cushion grid ready for Surface3DCanvas with monotonic drawdown scaling', () => {
      const grid = computeRiskCushionGrid(connors.chartData ? cRet : [], connors.trades);
      expect(grid.positionScales).toEqual([0.2, 0.4, 0.6, 0.8, 1.0]);
      expect(grid.shockMults).toEqual([1.0, 1.5, 2.0, 2.5, 3.0]);
      expect(grid.maxDdMatrix).toHaveLength(5);
      expect(grid.netReturnMatrix).toHaveLength(5);
      expect(grid.surfaceGrid.param_names).toEqual(['position_scale', 'shock_multiplier']);
      expect(grid.surfaceGrid.sharpe_matrix).toHaveLength(5);

      // Larger position scale and higher adverse shock produce deeper max drawdown
      expect(grid.maxDdMatrix[4][4]).toBeGreaterThan(grid.maxDdMatrix[0][0]);
      expect(grid.maxDdMatrix[0][4]).toBeGreaterThan(grid.maxDdMatrix[0][0]);
      expect(grid.maxDdMatrix[4][2]).toBeGreaterThan(grid.maxDdMatrix[0][2]);
    });

    it('computes multi-strategy frontier, Sharpe isolines, Lorenz curve, and exact Gini bounds', () => {
      const frontier = computeThreeStrategyFrontier([donchian, connors, dualSma]);
      expect(frontier.points).toHaveLength(3);
      expect(frontier.isolines).toHaveLength(5);
      expect(frontier.paretoFrontierIds.length).toBeGreaterThanOrEqual(1);
      for (const iso of frontier.isolines) {
        const end = iso.points[1];
        expect(end.retPct / end.volPct).toBeCloseTo(iso.sharpe, 8);
      }

      // Equal profits => Gini === 0
      const eqTrades: EquityTradeRecord[] = [1, 2, 3, 4].map((i) => ({
        ...donchian.trades[0],
        trade_id: `eq-${i}`,
        realized_pnl: 100,
      }));
      expect(computeTradeProfitLorenz(eqTrades).gini).toBeCloseTo(0, 10);

      // Highly concentrated profits => high Gini > 0.7
      const concTrades: EquityTradeRecord[] = [1, 1, 1, 1, 1, 1, 1, 1, 1, 991].map((pnl, i) => ({
        ...donchian.trades[0],
        trade_id: `c-${i}`,
        realized_pnl: pnl,
      }));
      const conc = computeTradeProfitLorenz(concTrades);
      expect(conc.gini!).toBeGreaterThan(0.8);
      expect(conc.top10PctProfitShare!).toBeCloseTo(0.991, 3);
      expect(conc.lorenzCurve[0]).toEqual({ tradeShare: 0, profitShare: 0 });
      expect(conc.lorenzCurve[conc.lorenzCurve.length - 1]).toEqual({
        tradeShare: 1,
        profitShare: 1,
      });
    });
  });

  // -------------------------------------------------------------------------
  // 11. Full Trades CSV Formula-Injection Escaping, Glossary & Avatars
  // -------------------------------------------------------------------------

  describe('exportFullTradesCsv, GLOSSARY_TERMS & WATERCOLOR_AVATARS', () => {
    it('neutralizes all RFC 4180 formula-injection prefixes (= + - @ \\t \\r) with CRLF endings', () => {
      const injected: EquityTradeRecord[] = [
        { ...donchian.trades[0], trade_id: '=CMD()', ticker: '+AAPL', exit_reason: '-drop' },
        { ...donchian.trades[1], trade_id: '@SUM(A1)', ticker: '\tTAB', exit_reason: '\rCR' },
      ];
      const csv = exportFullTradesCsv(injected);
      expect(csv).toContain('\r\n');
      expect(csv).toContain("'=CMD()");
      expect(csv).toContain("'+AAPL");
      expect(csv).toContain("'-drop");
      expect(csv).toContain("'@SUM(A1)");
      expect(csv).toContain("'\tTAB");
      expect(csv).toContain(`"'\rCR"`);
      expect(csv.split('\r\n')).toHaveLength(3);
    });

    it('exports all 62 4-part plain-English glossary terms across 5 categories and chapter 0..8 watercolor avatars', () => {
      expect(GLOSSARY_TERMS).toHaveLength(62);
      expect(GLOSSARY_CATEGORIES).toHaveLength(5);
      expect(GLOSSARY_CATEGORIES.map((c) => c.id)).toEqual([
        'returns_risk',
        'statistical_proof',
        'market_weather',
        'execution_costs',
        'sizing_live_bot',
      ]);

      const expectedByCategory: Record<GlossaryCategoryId, readonly string[]> = {
        returns_risk: [
          'sharpe',
          'sortino',
          'calmar',
          'omega',
          'cagr',
          'max_drawdown',
          'volatility',
          'alpha_beta',
          'buy_and_hold',
          'time_in_market',
          'pnl',
          'basis_points',
          'ulcer_index',
        ],
        statistical_proof: [
          'dsr',
          'psr',
          'min_trl',
          'pbo',
          'cpcv',
          'out_of_sample',
          'bootstrap_ci',
          'stationary_block_bootstrap',
          'moving_block_bootstrap',
          'wilson_ci',
          'student_t_ci',
          'spa_mcs',
          'normal_qq_kde',
          'walk_forward_optimization',
          'walk_forward_efficiency',
          'parameter_drift',
          'path_consistency',
          'martingale_null_benchmark',
          'n_eff',
          'dpf_vs_rand',
        ],
        market_weather: [
          'market_regime',
          'v25_shadow_matrix',
          'stress_episode_replay',
          'climate_mix',
          'markov_regime_sim',
          'split_adjusted_price',
          'regime_episode_span',
        ],
        execution_costs: [
          'profit_factor',
          'expectancy',
          'payoff_ratio',
          'mae',
          'mfe',
          'tier0_regulatory',
          'tier1_spread',
          'tier2_impact',
          'adv_liquidity',
          'lorenz_gini',
          'pf_ex_top5',
        ],
        sizing_live_bot: [
          'var_cvar',
          'kelly_sizing',
          'shock_breaking_point',
          'cusum',
          'sprt',
          'psi',
          'mark_to_market',
          'circuit_breaker_counterfactual',
          'promotion_gates',
          'technical_indicators',
          'decision_lens',
        ],
      };

      const allExpectedKeys = Object.values(expectedByCategory).flat();
      expect(allExpectedKeys).toHaveLength(62);
      expect(new Set(GLOSSARY_TERMS.map((g) => g.key)).size).toBe(62);

      const seenAbbreviations = new Set<string>();
      for (const [catId, keys] of Object.entries(expectedByCategory) as Array<
        [GlossaryCategoryId, readonly string[]]
      >) {
        const catEntries = GLOSSARY_TERMS.filter((g) => g.category === catId);
        expect(catEntries).toHaveLength(keys.length);

        for (const k of keys) {
          const entry = GLOSSARY_BY_KEY[k];
          expect(entry, `Missing glossary key ${k}`).toBeDefined();
          expect(entry.category).toBe(catId);
          expect(entry.term.length).toBeGreaterThan(3);
          expect(entry.shortLabel.length).toBeGreaterThan(2);
          expect(entry.whatItIs.length).toBeGreaterThan(30);
          expect(entry.whyItMatters.length).toBeGreaterThan(30);
          expect(entry.howItIsUsed.length).toBeGreaterThan(30);
          expect(entry.decisionImpact.length).toBeGreaterThan(30);
          expect(entry.plainEnglish).toBe(entry.whatItIs);
          expect(entry.formulaHint.length).toBeGreaterThan(5);
          expect(entry.goodRange.length).toBeGreaterThan(5);
          expect(entry.chapterRef).toBeGreaterThanOrEqual(0);
          expect(entry.chapterRef).toBeLessThanOrEqual(8);
          if (entry.abbreviation) {
            expect(seenAbbreviations.has(entry.abbreviation)).toBe(false);
            seenAbbreviations.add(entry.abbreviation);
          }
        }
      }
      expect(seenAbbreviations.size).toBeGreaterThanOrEqual(25);

      // v10.3 audit invariants: P&L dividends, Sortino downside RMS, shock threshold, canonical chapterRef, MBB=2000
      expect(MBB_BOOTSTRAP_DRAWS).toBe(2000);
      expect(GLOSSARY_BY_KEY.pnl.formulaHint).toContain('+ Dividends');
      expect(GLOSSARY_BY_KEY.sortino.formulaHint).toContain('min(r, 0)');
      expect(GLOSSARY_BY_KEY.shock_breaking_point.goodRange).toContain('≥ 1.5×');
      expect(GLOSSARY_BY_KEY.time_in_market.chapterRef).toBe(1);
      expect(GLOSSARY_BY_KEY.basis_points.chapterRef).toBe(5);
      expect(GLOSSARY_BY_KEY.split_adjusted_price.chapterRef).toBe(2);

      const chapters: ReportChapterId[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
      const uniqueImages = new Set<string>();
      for (const ch of chapters) {
        const av = WATERCOLOR_AVATARS[ch];
        expect(av).toBeDefined();
        expect(av.imagePath).toMatch(/^\/images\/equity-report\/(owl|heron|badger|hedgehog|bear|pelican)\.webp$/);
        uniqueImages.add(av.imagePath);
      }
      expect(uniqueImages.size).toBe(6);
    });
  });
});
