import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  aggregateMonthlyPnl,
  buildComputedWall,
  buildCumulativeTradeWaterfall,
  buildGateRows,
  computeDropBestK,
  renderChapter1Verdict,
  renderChapter2Narrative,
  renderMetricDeltaLabel,
  selectMedianTrade,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import { buildResubmitRequest, FALLBACK_KNOBS } from '@/lib/equityReportApi';
import type {
  AB413Receipt,
  BacktestDiagnosticsSnapshot,
  EquityReportBundle,
  EquityTradeRecord,
  HoldoutSummarySnapshot,
  SensitivityGridData,
  SetupAttributionEntry,
  StrategyPassportSnapshot,
} from '@/types/equityReport';
import type { BacktestJobSummary, CPCVChartData, EquityFanPoint } from '@/types/api';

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
  const receiptStrategy =
    receipt.strategies.find((s) => s.strategy_id === strategyId) ?? null;

  return {
    dataSource: 'fixture',
    summary,
    passport,
    trades: read<EquityTradeRecord[]>('trades.json'),
    chartData: read<CPCVChartData>('chart_data.json'),
    mcFan: read<EquityFanPoint[]>('mc_fan.json'),
    diagnostics: read<BacktestDiagnosticsSnapshot>('diagnostics.json'),
    setupAttribution: read<SetupAttributionEntry[]>('setup_attribution.json'),
    setupAttributionTotal: receiptStrategy?.setup_attributions ?? null,
    sensitivityGrid: read<SensitivityGridData>('sensitivity_grid.json'),
    holdoutSummary: read<HoldoutSummarySnapshot>('holdout_summary.json'),
    matrix12: null,
    receiptStrategy,
    receipt,
    holdoutStatus: {
      job_id: summary.job_id,
      strategy_id: summary.strategy_id,
      status: 'pristine',
      cumulative_trials: receiptStrategy?.dsr_trials ?? 0,
      abandoned_trials: 0,
      blind_hunt: false,
      parent_passport_id: null,
      passport_version: passport.passport_version,
      abandoned_at: null,
      abandon_lesson: null,
      recent_lessons: [],
    },
  };
}

describe('speed1Prose (real AB-413 payloads)', () => {
  const donchian = loadBundle('ref_trend_donchian_55_20');
  const connors = loadBundle('ref_mr_connors_rsi2');

  it('computes exact drop-best-k fragility from Donchian trades', () => {
    const rows = computeDropBestK(donchian.trades, [0, 1, 3, 5]);
    expect(rows).toHaveLength(4);
    expect(rows[0].remainingTrades).toBe(35);
    const total = donchian.trades.reduce((s, t) => s + (t.realized_pnl ?? 0), 0);
    expect(rows[0].netPnlUsd).toBeCloseTo(total, 6);
    const best = Math.max(...donchian.trades.map((t) => t.realized_pnl ?? -Infinity));
    expect(rows[1].netPnlUsd).toBeCloseTo(total - best, 6);
    expect(rows[1].remainingTrades).toBe(34);
    expect(rows[3].remainingTrades).toBe(30);
    expect(rows[3].netPnlUsd).toBeLessThanOrEqual(rows[1].netPnlUsd);
  });

  it('selects real median trade and aggregates monthly + waterfall series', () => {
    const med = selectMedianTrade(donchian.trades);
    expect(med).not.toBeNull();
    expect(med?.exit_reason).toBeTruthy();
    expect(med?.tier0_regulatory_usd).not.toBeNull();
    expect(med?.mfe_pct).not.toBeNull();
    expect(med?.mae_pct).not.toBeNull();

    const monthly = aggregateMonthlyPnl(donchian.trades);
    const monthlySum = monthly.reduce((s, m) => s + m.pnlUsd, 0);
    const total = donchian.trades.reduce((s, t) => s + (t.realized_pnl ?? 0), 0);
    expect(monthlySum).toBeCloseTo(total, 1);

    const wf = buildCumulativeTradeWaterfall(donchian.trades);
    expect(wf).toHaveLength(35);
    expect(wf[wf.length - 1].cumulativePnlUsd).toBeCloseTo(total, 1);
  });

  it('strictly separates 10 evidence checks and 9 promotion gates (no fake pass)', () => {
    const rows = buildGateRows(donchian);
    const ev = rows.filter((g) => g.group === 'evidence');
    const pg = rows.filter((g) => g.group === 'promotion');
    expect(ev).toHaveLength(10);
    expect(pg).toHaveLength(9);
    // AB-413 discovery runs have stage2_certification_verdict === null → no gate should fake pass
    expect(pg.every((g) => g.passed === null)).toBe(true);
    expect(pg.every((g) => g.displayValue === 'Not evaluated' || g.displayValue === V8_RELABELS.pendingLeg2)).toBe(true);
  });

  it('builds 8 computed wall tiles and enforces distinct Sharpe labels', () => {
    const wall = buildComputedWall(donchian);
    expect(wall).toHaveLength(8);
    expect(wall[0].label).toBe(V8_RELABELS.meanCpcvSharpeLabel);

    expect(
      renderMetricDeltaLabel({
        metric_name: 'aligned_sharpe',
        baseline: 0.2,
        candidate: 0.4,
        delta: 0.2,
        delta_ci95: [0.05, 0.35],
        distinguishable: true,
        n_aligned_obs: 1000,
      }),
    ).toBe(V8_RELABELS.alignedSharpeLabel);

    expect(
      renderMetricDeltaLabel({
        metric_name: 'sharpe_mean',
        baseline: 0.2,
        candidate: 0.4,
        delta: 0.2,
        delta_ci95: null,
        distinguishable: false,
        n_aligned_obs: 15,
      }),
    ).toBe(V8_RELABELS.meanCpcvSharpeLabel);
  });

  it('produces honest Speed-1 narrative for Donchian and Connors', () => {
    const dVerdict = renderChapter1Verdict(donchian);
    const cVerdict = renderChapter1Verdict(connors);
    expect(dVerdict.headline).toContain('Pending second-stage holdout verification');
    // Donchian Tier 1 clears DSR >= 0.50 and bootstrap CI > 0 -> warn (pending second-stage holdout), while Connors stays alert
    expect(dVerdict.tone).toBe('warn');
    expect(cVerdict.tone).toBe('alert');
    expect(cVerdict.body).toContain('rsi_entry_threshold');

    const dIdea = renderChapter2Narrative(donchian);
    expect(dIdea).toContain('10 risk rule(s) are embedded in the passport.');
    expect(dIdea).toContain('TouchDiagnostic');

    // Empty risk_rules guard still warns explicitly
    const noRiskIdea = renderChapter2Narrative({
      ...donchian,
      passport: { ...donchian.passport!, risk_rules: {} },
    });
    expect(noRiskIdea).toContain('No explicit risk_rules');
  });

  it('validates knob values against BacktestRequest enums and bounds', () => {
    const knobIds = FALLBACK_KNOBS.map((k) => k.knob_id);
    expect(knobIds).toContain('profile');
    expect(knobIds).toContain('wait_overlap_policy');
    expect(knobIds).toContain('blind_hunt');

    const bad = buildResubmitRequest({
      baseSummary: donchian.summary,
      basePassportId: donchian.passport?.passport_id ?? null,
      knobValues: {
        initial_capital: 500,
        profile: 'ultra',
        max_wait_bars: 40,
        wait_overlap_policy: 'Bogus',
        validation_simulation_days: 10,
        blind_hunt: true,
      },
      blindHunt: true,
    });
    expect(bad.request).toBeUndefined();
    expect(bad.errors).toHaveLength(5);

    const good = buildResubmitRequest({
      baseSummary: donchian.summary,
      basePassportId: donchian.passport?.passport_id ?? null,
      knobValues: {
        initial_capital: 250000,
        profile: 'thorough',
        max_wait_bars: 3,
        wait_overlap_policy: 'RefreshTimer',
        validation_simulation_days: 252,
        blind_hunt: false,
      },
      blindHunt: true,
    });
    expect(good.errors).toEqual([]);
    expect(good.request?.parent_run_id).toBe(donchian.summary.job_id);
    expect(good.request?.parent_passport_id).toBe(donchian.passport?.passport_id);
    expect(good.request?.blind_hunt).toBe(true);
    expect(good.request?.profile).toBe('thorough');
    expect(good.request?.wait_overlap_policy).toBe('RefreshTimer');
  });
});
