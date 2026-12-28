import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PortfolioPassportV2Exhibit,
  Stage2TwoLayerLensExhibit,
} from '@/components/equity-report/Stage2LensAndPortfolioPanel';
import { resolveBundlePbo } from '@/lib/equityReportAnalytics';
import {
  fetchLiveEquityReportBundle,
  normalizeExportValidationSnapshot,
} from '@/lib/equityReportApi';
import {
  DEFAULT_USER_DECISION_LENS,
  evaluateTwoLayerLens,
  extractStage2Snapshot,
} from '@/lib/stage2LensAnalytics';
import type { BacktestJobSummary } from '@/types/api';
import type { EquityReportBundle } from '@/types/equityReport';

function makeSummary(): BacktestJobSummary {
  return {
    job_id: 'job-track-c-001',
    status: 'complete',
    strategy_id: 'b1_sec_sue_steady_126d',
    strategy_name: 'SEC SUE Steady 126d',
    ticker: 'PORTFOLIO',
    start_date: '2020-01-02',
    end_date: '2025-09-16',
    passport_id: null,
    sharpe_ratio: 1.38,
    total_return_pct: 42.5,
    validation_window: null,
    validation_ready: false,
    progress_phase: null,
    created_at: '2026-12-27T20:00:00Z',
    updated_at: '2026-12-27T20:05:00Z',
  };
}

function makeLiveBundle(overrides?: Partial<EquityReportBundle>): EquityReportBundle {
  const rawExport = {
    metadata: {
      report_version: '2.0',
      generated_at: '2026-12-27T20:05:00Z',
      job_id: 'job-track-c-001',
      strategy_id: 'b1_sec_sue_steady_126d',
      ticker: 'PORTFOLIO',
    },
    executive_summary: {
      profit_factor: 1.58,
      max_drawdown_pct: 14.2,
      n_trades: 251,
      reliability_score: 0.84,
      reliability_passed: true,
      ulcer_index: 4.92,
      dpf_vs_rand: 0.23,
      pf_ex_top5: 1.38,
      half_a_pf: 1.38,
      half_b_pf: 1.77,
      universe_id: 'pit_discovery_2857',
      n_tickers: 183,
      n_eff: 59.6,
      rho_same_date: 0.214,
    },
    cpcv_analysis: {
      n_splits: 6,
      n_test_groups: 2,
      n_paths: 15,
      sufficient_paths: 15,
      total_paths: 15,
      purge_days: 10,
      embargo_days: 5,
      regime_label_source: 'v25',
      mean_sharpe: 1.25,
      std_sharpe: 0.31,
      min_sharpe: 0.72,
      pbo_probability: 0.14,
      path_consistency: 0.87,
      path_sharpes: [0.72, 1.1, 1.25, 1.4, 1.6],
      trades_per_path: [20, 22, 18, 21, 19],
    },
    bootstrap_analysis: {
      observed_sharpe: 1.25,
      bootstrap_mean: 1.22,
      bootstrap_std: 0.41,
      ci_lower: 0.32,
      ci_upper: 1.98,
      ci_width: 1.66,
      confidence_level: 0.95,
      n_replicates: 1000,
      optimal_block_length: 12,
      ci_excludes_zero: true,
    },
    monte_carlo_analysis: {
      overall_p_value: 0.015,
      variants: [],
    },
    trade_bootstrap_analysis: {
      observed_sharpe: 1.2,
      bootstrap_mean: 1.18,
      bootstrap_std: 0.39,
      ci_lower: 0.25,
      ci_upper: 1.85,
      ci_width: 1.6,
      confidence_level: 0.95,
      n_replicates: 1000,
      optimal_block_length: 8,
      ci_excludes_zero: true,
    },
    passport: {
      passport_id: 'pp-track-c-001',
      passport_version: 2,
      strategy_id: 'b1_sec_sue_steady_126d',
      reliability_overall: 0.84,
      reliability_passed: true,
      reliability_hard_failures: [],
      universe_id: 'pit_discovery_2857',
      n_tickers: 183,
      n_eff: 59.6,
      rho_same_date: 0.214,
      pf_ex_top5: 1.38,
      dpf_vs_rand: 0.23,
      portfolio_half_a_pf: 1.38,
      portfolio_half_b_pf: 1.77,
      portfolio_cpu_fp64_receipt_sha256: '9ed66a7da3f0123456789abcdef0123456789abcdef0123456789abcdef01234',
      ulcer_index: 4.92,
      evaluation_instrument: 'equity_cash',
      evaluation_horizon: 'position_investing',
      viability_class: 'event_driven',
      evaluation_profile_sha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
      gate_profile_id: 'live_equity_investing_v1',
      gate_profile_sha256: '123456abcdef7890123456abcdef7890123456abcdef7890123456abcdef7890',
      is_pooled_ml_strategy: true,
      entity_split_oos_passed: true,
    },
  };

  return {
    dataSource: 'live',
    summary: makeSummary(),
    passport: null,
    trades: [],
    chartData: null,
    mcFan: [],
    diagnostics: null,
    setupAttribution: [],
    setupAttributionTotal: null,
    sensitivityGrid: null,
    matrix12: null,
    holdoutSummary: null,
    receiptStrategy: null,
    receipt: null,
    holdoutStatus: null,
    exportValidation: normalizeExportValidationSnapshot(rawExport),
    ...overrides,
  };
}

describe('Track C MAJ-22 /export normalization & Stage 2 snapshot', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hydrates canonical keys from live BacktestExportReport *_analysis payloads', async () => {
    const bundleTemplate = makeLiveBundle();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/export')) {
          return new Response(
            JSON.stringify({
              metadata: {
                job_id: 'job-track-c-001',
                strategy_id: 'b1_sec_sue_steady_126d',
                generated_at: '2026-12-27T20:05:00Z',
              },
              executive_summary: bundleTemplate.exportValidation?.executive_summary,
              cpcv_analysis: bundleTemplate.exportValidation?.cpcv_analysis,
              bootstrap_analysis: bundleTemplate.exportValidation?.bootstrap_analysis,
              monte_carlo_analysis: bundleTemplate.exportValidation?.monte_carlo_analysis,
              trade_bootstrap_analysis:
                bundleTemplate.exportValidation?.trade_bootstrap_analysis,
              passport: bundleTemplate.exportValidation?.passport,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
      }),
    );

    const live = await fetchLiveEquityReportBundle(makeSummary());
    expect(live.exportValidation?.cpcv?.pbo_probability).toBeCloseTo(0.14, 6);
    expect(live.exportValidation?.bootstrap?.ci_lower).toBeCloseTo(0.32, 6);
    expect(live.exportValidation?.monte_carlo?.overall_p_value).toBeCloseTo(0.015, 6);
    expect(live.exportValidation?.trade_bootstrap?.n_replicates).toBe(1000);
    expect(live.exportValidation?.job_id).toBe('job-track-c-001');
    expect(live.exportValidation?.strategy_id).toBe('b1_sec_sue_steady_126d');
    expect(resolveBundlePbo(live)).toBeCloseTo(0.14, 6);

    const snap = extractStage2Snapshot(live);
    expect(snap.isMultiTicker).toBe(true);
    expect(snap.nEff).toBeCloseTo(59.6, 4);
    expect(snap.pfExTop5).toBeCloseTo(1.38, 4);
    expect(snap.dpfVsRand).toBeCloseTo(0.23, 4);
    expect(snap.ulcerIndex).toBeCloseTo(4.92, 4);
    expect(snap.gateProfileId).toBe('live_equity_investing_v1');
    expect(snap.entitySplitOosPassed).toBe(true);
    expect(snap.scientificPassed).toBe(true);
  });

  it('preserves explicit null pbo_probability from cpcv_analysis', () => {
    const normalized = normalizeExportValidationSnapshot({
      cpcv_analysis: {
        n_splits: 6,
        pbo_probability: null,
      },
    });
    expect(normalized?.cpcv).not.toBeNull();
    expect(normalized?.cpcv?.pbo_probability).toBeNull();
    expect(normalizeExportValidationSnapshot(null)).toBeNull();
    expect(normalizeExportValidationSnapshot('bad')).toBeNull();
  });
});

describe('Two-Layer Decision Lens one-way ratchet', () => {
  it('enforces Layer 1 engine gate, Layer 2 mandate tightening, and exploratory mode', () => {
    const passingBundle = makeLiveBundle();
    const passSnap = extractStage2Snapshot(passingBundle);

    // 1. Engine passes + user passes + mandate_overlay -> Eligible
    const ok = evaluateTwoLayerLens(passSnap, DEFAULT_USER_DECISION_LENS);
    expect(ok.scientificPassed).toBe(true);
    expect(ok.userMandatePassed).toBe(true);
    expect(ok.exploratoryOnly).toBe(false);
    expect(ok.combinedLiveEligible).toBe(true);

    // 2. Engine passes + tightened user DD limit -> Blocked by mandate
    const tightened = evaluateTwoLayerLens(passSnap, {
      ...DEFAULT_USER_DECISION_LENS,
      maxDrawdownPct: 5,
    });
    expect(tightened.scientificPassed).toBe(true);
    expect(tightened.userMandatePassed).toBe(false);
    expect(tightened.combinedLiveEligible).toBe(false);

    // 3. Engine passes + user passes + exploratory_screening -> Not eligible
    const exploratory = evaluateTwoLayerLens(passSnap, {
      ...DEFAULT_USER_DECISION_LENS,
      mode: 'exploratory_screening',
    });
    expect(exploratory.exploratoryOnly).toBe(true);
    expect(exploratory.combinedLiveEligible).toBe(false);

    // 4. Engine fails + loose user thresholds -> Cannot override failed Layer 1 gate
    const failingSnap = {
      ...passSnap,
      scientificPassed: false,
      scientificStatusLabel: 'Failed',
      scientificBlockers: ['Entity-split out-of-sample gate failed'],
    };
    const loose = evaluateTwoLayerLens(failingSnap, {
      ...DEFAULT_USER_DECISION_LENS,
      maxDrawdownPct: 99,
      minProfitFactor: 0.1,
      minPfExTop5: 0.1,
      minTrades: 1,
      minHalfPf: 0.1,
      minEffectiveSamples: 1,
    });
    expect(loose.userMandatePassed).toBe(true);
    expect(loose.combinedLiveEligible).toBe(false);
  });
});

describe('Stage 2 editorial exhibits rendering & interactions', () => {
  it('renders Stage2TwoLayerLensExhibit and updates combined verdict interactively', () => {
    const bundle = makeLiveBundle();
    render(<Stage2TwoLayerLensExhibit bundle={bundle} />);

    expect(screen.getByTestId('ch1-stage2-two-layer-lens')).toBeInTheDocument();
    expect(screen.getByText(/Scientific Gate vs\. Your Decision Lens/)).toBeInTheDocument();
    expect(screen.getByText('Eligible')).toBeInTheDocument();

    // Tighten Max DD % below observed 14.2% -> Blocked by Your Mandate
    const ddInput = screen.getByLabelText('Max Drawdown %');
    fireEvent.change(ddInput, { target: { value: '5' } });
    expect(screen.getByText('Blocked by Your Mandate')).toBeInTheDocument();

    // Switch to Exploratory Screening -> Exploratory Only
    fireEvent.click(screen.getByRole('button', { name: 'Exploratory Screening' }));
    expect(screen.getByText('Exploratory Only')).toBeInTheDocument();
  });

  it('renders PortfolioPassportV2Exhibit for both multi-ticker and single-ticker runs', () => {
    const { rerender } = render(
      <PortfolioPassportV2Exhibit bundle={makeLiveBundle()} />,
    );
    expect(screen.getByTestId('ch4-portfolio-passport-v2')).toBeInTheDocument();
    expect(screen.getByText('183')).toBeInTheDocument();
    expect(screen.getByText('59.6')).toBeInTheDocument();
    expect(screen.getByText('+0.230')).toBeInTheDocument();
    expect(screen.getByText('4.92')).toBeInTheDocument();
    expect(screen.getByText('1.38 / 1.77')).toBeInTheDocument();
    expect(screen.queryByText(/Single-ticker run:/)).not.toBeInTheDocument();

    // Single-ticker / legacy run without Stage 2 passport fields
    const singleBundle = makeLiveBundle({ exportValidation: null, passport: null });
    rerender(<PortfolioPassportV2Exhibit bundle={singleBundle} />);
    expect(screen.getByText('Single')).toBeInTheDocument();
    expect(screen.getByText(/Single-ticker run:/)).toBeInTheDocument();
  });
});
