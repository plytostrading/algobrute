import type { RealityLensEntry, RealityLensLevel } from '@/types/equityReport';

/**
 * Reality Lens registry for the Equity Report (App Shell chrome + Chapters 1–8).
 *
 * Strictly reflects verified backend provenance and v8 relabel rules:
 *   - OFF by default in the UI so users read clean narrative prose first.
 *   - GREEN  = exact live/verified metric from backend artifacts or DB.
 *   - YELLOW = shadow/diagnostic/derived metric or explicit fixture preview.
 *   - AMBER  = un-evaluated gate, legacy-only placeholder, or missing input.
 */
export const REALITY_LENS_ENTRIES: Record<string, RealityLensEntry> = {
  'chrome.trust_pill': {
    id: 'chrome.trust_pill',
    widget: 'Trust & Certification Pill',
    chapter: 0,
    level: 'YELLOW',
    precisionTier: 'T2',
    sourcePaths: ['passport.json#certification_state', 'passport.json#deployment_approved'],
    caveat:
      'AB-413 runs are discovery snapshots awaiting second-stage holdout walk-forward replay. Badge displays Draft / Pending second-stage holdout verification — never Certified.',
    relabelApplied: 'Pending second-stage holdout verification',
    ticket: 'AB-415',
  },
  'chrome.holdout_badge': {
    id: 'chrome.holdout_badge',
    widget: 'Holdout Contamination Badge',
    chapter: 0,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['/api/backtest/{job_id}/holdout-status', 'ab413_receipt.json#strategies'],
    caveat:
      'Backed by live holdout-status endpoint in API mode; in AB-413 Fixture Preview mode defaults to Pristine (37 cumulative trials in DSR denominator).',
    ticket: 'AB-425',
  },
  'chrome.wall': {
    id: 'chrome.wall',
    widget: '4×2 Computed-Answer Wall',
    chapter: 0,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['passport.json', 'trades.json', 'holdout_summary.json'],
    caveat:
      'All 8 tiles compute directly from passport/trades/holdout JSON with zero hardcoded numbers. Mean CPCV Sharpe and OOS aligned Sharpe are explicitly distinguished.',
    relabelApplied: '9 promotion gates, separate from evidence checks',
    ticket: 'AB-415',
  },
  'chrome.shortlist_drawer': {
    id: 'chrome.shortlist_drawer',
    widget: 'Draft Shortlist & Resubmit Drawer',
    chapter: 0,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['/api/backtest/knobs', 'POST /api/backtest/run', 'POST /api/backtest/{id}/abandon'],
    caveat:
      'Uses server knob registry (fallback schema matches BacktestRequest in Fixture Preview). Resubmit passes parent_passport_id, parent_run_id, and blind_hunt.',
    ticket: 'AB-426',
  },
  'ch1.verdict': {
    id: 'ch1.verdict',
    widget: 'Breaking-Point Verdict',
    chapter: 1,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: ['passport.json#dsr', 'passport.json#bootstrap_sharpe_ci_lower', 'trades.json'],
    caveat:
      'Derived deterministically from DSR (37 trials), bootstrap Sharpe CI, and cost drag. Never recommends live sizing while reliability_passed is false.',
    ticket: 'AB-416',
  },
  'ch1.fragility': {
    id: 'ch1.fragility',
    widget: 'Drop-Best-k Trade Fragility Table',
    chapter: 1,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['trades.json#realized_pnl', 'trades.json#realized_pnl_pct'],
    caveat:
      'Exact client-side drop-best-k calculation over persisted discovery trades (k = 0, 1, 3, 5). No smoothing or synthetic trades.',
    ticket: 'AB-416',
  },
  'ch1.gates': {
    id: 'ch1.gates',
    widget: 'Evidence Checks vs. 9 Promotion Gates',
    chapter: 1,
    level: 'AMBER',
    precisionTier: 'T2',
    sourcePaths: ['passport.json#assurance_decisions', 'services/paper_to_live.py:163-467'],
    caveat:
      'Paper-to-live promotion gates are strictly separated from statistical evidence checks. Unevaluated gates render "Not evaluated" — never fake green checks.',
    relabelApplied: '9 promotion gates, separate from evidence checks',
    ticket: 'AB-416',
  },
  'ch1.monthly_pnl': {
    id: 'ch1.monthly_pnl',
    widget: 'Monthly P&L Bar Chart',
    chapter: 1,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['trades.json#exit_date', 'trades.json#realized_pnl'],
    caveat:
      'Aggregated by exit_date calendar month from real closed discovery trades (USD net of Tier 0–2 fees).',
    ticket: 'AB-416',
  },
  'ch1.trade_waterfall': {
    id: 'ch1.trade_waterfall',
    widget: 'Cumulative Trade P&L Waterfall',
    chapter: 1,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['trades.json#realized_pnl'],
    caveat:
      'Ordered chronologically by exit_date showing each trade contribution and running net P&L in USD.',
    ticket: 'AB-416',
  },
  'ch2.strategy_dna': {
    id: 'ch2.strategy_dna',
    widget: 'Dynamic Strategy DNA & Rule Sheet',
    chapter: 2,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: ['passport.json#strategy_parameters', 'passport.json#risk_rules'],
    caveat:
      'Read-only display of actual strategy_parameters and risk_rules. Empty risk_rules {} is surfaced honestly rather than inventing stop/size rules.',
    ticket: 'AB-416',
  },
  'ch2.worked_trade': {
    id: 'ch2.worked_trade',
    widget: 'Worked Median Trade Walkthrough',
    chapter: 2,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: [
      'trades.json#exit_reason',
      'trades.json#tier0_regulatory_usd',
      'trades.json#tier1_spread_usd',
      'trades.json#tier2_impact_usd',
      'trades.json#pnl_path_pct',
    ],
    caveat:
      'Walks the median realized_pnl trade with real entry/exit prices, exit_reason, and Tier 0/1/2 costs. When pnl_path_pct is absent, explicitly states intraday path unavailable.',
    ticket: 'AB-416',
  },
  'ch2.provenance': {
    id: 'ch2.provenance',
    widget: 'Data-Integrity & Provenance Panel',
    chapter: 2,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['passport.json#data_hash', 'diagnostics.json#output_summary', 'ab413_receipt.json'],
    caveat:
      'Verifies custody_0400_touched=false, options_dependencies=0, and surfaces TouchDiagnostic stress fill mode openly (equities_pit.parquet omits transactions).',
    ticket: 'AB-416',
  },

  // -------------------------------------------------------------------------
  // Chapter 3 · The Weather (AB-417)
  // -------------------------------------------------------------------------
  'ch3.regime_series': {
    id: 'ch3.regime_series',
    widget: 'Price, Equity & Regime Horizon Strip',
    chapter: 3,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: [
      'chart_data.json#market_price_curve',
      'chart_data.json#paths[0]',
      'chart_data.json#regime_bands',
    ],
    caveat:
      'AAPL close is in USD on a pre-2020-split share basis. Equity uses path_id=0 with ~10% capital deployed per trade; 4-state bands come from regime model 1.0.0.',
    ticket: 'AB-417',
  },
  'ch3.regime_metrics': {
    id: 'ch3.regime_metrics',
    widget: 'Per-Regime Performance & Transition Matrix',
    chapter: 3,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: [
      'trades.json#entry_regime',
      'passport.json#n_trades_per_regime',
      'chart_data.json#regime_bands',
    ],
    caveat:
      'Intervals are suppressed when n < 2 and buckets with n < 30 are marked insufficient. Missing regime keys in passport (such as ELEVATED on Donchian) indicate zero trades.',
    ticket: 'AB-417',
  },
  'ch3.label_lag': {
    id: 'ch3.label_lag',
    widget: 'Regime Label Lag on 3σ Price Shocks',
    chapter: 3,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: ['chart_data.json#market_price_curve', 'chart_data.json#regime_bands'],
    caveat:
      'Client-derived shock lag using 63-bar prior rolling log-return σ (excluding t), deduplicated within 10 bars, measuring bars until regime exceeds the prior bar regime.',
    ticket: 'AB-417',
  },
  'ch3.matrix12': {
    id: 'ch3.matrix12',
    widget: '12-Cell Composite Regime Matrix',
    chapter: 3,
    level: 'AMBER',
    precisionTier: 'T2',
    sourcePaths: [
      'passport_12cell_matrix.json',
      '/api/backtest/by-passport/{passport_id}/12cell-matrix',
    ],
    caveat:
      'Read-only shadow diagnostic (3 market regimes × 4 stress levels). All 12 AB-413 cells are insufficient_sample (n=0); stored 0.0 Sharpe and win_rate placeholders are hidden.',
    relabelApplied: 'v2.5 Shadow, not used by live bots',
    ticket: 'AB-417',
  },
  'ch3.hazard': {
    id: 'ch3.hazard',
    widget: 'Regime Transition Hazard Diagnostic',
    chapter: 3,
    level: 'AMBER',
    precisionTier: 'T2',
    sourcePaths: ['passport_12cell_matrix.json#transition_phase_totals'],
    caveat:
      'No stress-transition hazard time series is persisted in AB-413 artifacts and transition_phase_totals are all zero. Displayed as a labeled empty state with no synthetic series.',
    relabelApplied: 'Raw stress-transition hazard score, uncalibrated',
    ticket: 'AB-417',
  },

  // -------------------------------------------------------------------------
  // Chapter 4 · The Proof (AB-418)
  // -------------------------------------------------------------------------
  'ch4.surface': {
    id: 'ch4.surface',
    widget: '2D Parameter Sensitivity Surface',
    chapter: 4,
    level: 'YELLOW',
    precisionTier: 'T2',
    sourcePaths: [
      'sensitivity_grid.json',
      'passport.json#sensitivity_scores',
      'passport.json#fragile_parameters',
    ],
    caveat:
      'Oriented sharpe_matrix[yIdx][xIdx]. On Donchian, exit_band_atr is inert across all slices (5 distinct values in 25 cells), inflating overall robustness from 0.534 to 0.767. Grid center differs from headline passport Sharpe.',
    ticket: 'AB-418',
  },
  'ch4.dsr_curve': {
    id: 'ch4.dsr_curve',
    widget: 'Deflated Sharpe Decay Curve (Bailey & López de Prado 2014)',
    chapter: 4,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: [
      'passport.json#psr',
      'passport.json#dsr',
      'passport.json#actual_trl_observations',
      'ab413_receipt.json#dsr_trials',
    ],
    caveat:
      'Anchored Bailey & López de Prado (2014) curve passing through PSR at N=1 and passport DSR at N=37. Skew/kurtosis are not persisted; their combined factor V is recovered from stored PSR and reproduces MinTRL.',
    ticket: 'AB-418',
  },
  'ch4.mc_fan': {
    id: 'ch4.mc_fan',
    widget: 'Resampled Equity Fan (First 252 Bars)',
    chapter: 4,
    level: 'AMBER',
    precisionTier: 'T2',
    sourcePaths: [
      'mc_fan.json',
      'passport.json#mc_variant_a_p_value',
      'passport.json#mc_null_sharpe_95th',
    ],
    caveat:
      'Covers only the first 252 of 1,686 bars (2019) and resamples strategy returns rather than a zero-edge null. All four MC variant p-values are 1.0 with null 95th and rank 0.0 — shown as "Not evaluated" with no skill claim.',
    ticket: 'AB-418',
  },
  'ch4.cpcv_hist': {
    id: 'ch4.cpcv_hist',
    widget: 'CPCV Split Sharpe Distribution',
    chapter: 4,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: ['passport.json#sharpe_distribution', 'passport.json#n_trades_per_cpcv_path'],
    caveat:
      '15 overlapping C(6,2) splits (5 full paths) are not independent samples; never use std/√15 as a standard error. Zeros in n_trades_per_cpcv_path reflect first-split deduplication.',
    ticket: 'AB-418',
  },
  'ch4.holdout': {
    id: 'ch4.holdout',
    widget: 'Discovery vs. Holdout Sharpe Comparison',
    chapter: 4,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: ['holdout_summary.json', 'passport.json#sharpe_mean'],
    caveat:
      'Holdout spans ~316 sessions (annualized Sharpe SE ≈ 0.89), so neither strategy gap is statistically informative. Choosing strategies on holdout consumes holdout pristineness.',
    ticket: 'AB-418',
  },
  'ch4.mcs_pbo_spa': {
    id: 'ch4.mcs_pbo_spa',
    widget: 'Multiple-Testing Panel (MCS, PBO & SPA)',
    chapter: 4,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: [
      'passport.json#mcs_included',
      'passport.json#pbo',
      'passport.json#spa_ran',
      'passport.json#spa_p_value',
    ],
    caveat:
      'SPA displays "Not evaluated" when spa_ran is false. MCS carries no explicit ran flag when mcs_included is false and represents pairwise comparison with the best strategy.',
    relabelApplied: 'Pairwise comparison with the best strategy',
    ticket: 'AB-418',
  },

  // -------------------------------------------------------------------------
  // Chapter 5 · The Trade (AB-419)
  // -------------------------------------------------------------------------
  'ch5.cost_waterfall': {
    id: 'ch5.cost_waterfall',
    widget: 'Gross-to-Net Transaction Cost Waterfall',
    chapter: 5,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: [
      'trades.json#gross_pnl_usd',
      'trades.json#tier0_regulatory_usd',
      'trades.json#tier1_spread_usd',
      'trades.json#tier2_impact_usd',
      'trades.json#realized_pnl',
    ],
    caveat:
      'Exact identity gross − tier0 − tier1 − tier2 − borrow + dividend = realized_pnl. entry_fees_usd + exit_fees_usd equals Tiers 0+1+2 and is never double-counted.',
    ticket: 'AB-419',
  },
  'ch5.setup_funnel': {
    id: 'ch5.setup_funnel',
    widget: 'Setup-to-Fill Attribution Funnel',
    chapter: 5,
    level: 'YELLOW',
    precisionTier: 'T2',
    sourcePaths: ['setup_attribution.json', 'ab413_receipt.json#setup_attributions'],
    caveat:
      'Payload is capped at 500 rows (of 681/636 total). Filtered to backtest_path_id ≤ N−k and deduplicated on (symbol, original_t0_session_date) across CPCV folds; expiration reason is not recorded and opportunity_id is never exposed.',
    ticket: 'AB-419',
  },
  'ch5.exit_reasons': {
    id: 'ch5.exit_reasons',
    widget: 'Exit Reason & Holding Horizon Breakdown',
    chapter: 5,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: [
      'trades.json#exit_reason',
      'trades.json#holding_bars',
      'trades.json#realized_pnl_pct',
    ],
    caveat:
      'Exact counts over persisted closed trades. Single-category exit reasons (e.g., all trades HoldingHorizon at holding_bars=2) render as declarative prose and seeded strip plot.',
    ticket: 'AB-419',
  },
  'ch5.what_if': {
    id: 'ch5.what_if',
    widget: 'Ex-Post Stop / Target What-If Preview',
    chapter: 5,
    level: 'AMBER',
    precisionTier: 'T2',
    sourcePaths: [
      'trades.json#realized_pnl_pct',
      'trades.json#mfe_pct',
      'trades.json#mae_pct',
      'trades.json#pnl_path_pct',
    ],
    caveat:
      'mfe_pct, mae_pct, and pnl_path_pct are null in AB-413 trades; clamping final returns is optimistic for stop-only, conservative for target-only, and unknown for both. Requires full engine re-backtest.',
    relabelApplied: 'Linear Ex-Post Preview — requires re-backtest',
    ticket: 'AB-419',
  },

  // -------------------------------------------------------------------------
  // Chapter 6 · The Size (AB-420)
  // -------------------------------------------------------------------------
  'ch6.capital_scaling': {
    id: 'ch6.capital_scaling',
    widget: 'Square-Root Impact Capital Scaling Curve',
    chapter: 6,
    level: 'YELLOW',
    precisionTier: 'T2',
    sourcePaths: [
      'trades.json#tier2_impact_usd',
      'trades.json#quantity',
      'trades.json#entry_price',
    ],
    caveat:
      'Only $100K at 10% notional is Measured; all other points are Modeled under a square-root impact model (√s bps / s^1.5 dollar impact). Volume participation is unavailable, and edge 95% CI includes zero so capacity is not established.',
    ticket: 'AB-420',
  },
  'ch6.kelly': {
    id: 'ch6.kelly',
    widget: 'Kelly & Risk-Based Position Sizing',
    chapter: 6,
    level: 'YELLOW',
    precisionTier: 'T2',
    sourcePaths: [
      'passport.json#backtest_win_rate',
      'passport.json#backtest_payoff_ratio',
      'passport.json#backtest_avg_loss_pct',
      'passport.json#median_trade_notional',
      'passport.json#bootstrap_max_dd_ci_upper',
    ],
    caveat:
      'Unpopulated passport fields (median_trade_notional=0, breakeven_slippage_bps=0, bootstrap_max_dd_ci_upper=0) are derived client-side from trades and chartData. With stop_price null, risk uses average losing trade %; Full/Half-Kelly are capped at 100% notional (no leverage).',
    ticket: 'AB-420',
  },

  // -------------------------------------------------------------------------
  // Chapter 7 · The Bot (AB-421)
  // -------------------------------------------------------------------------
  'ch7.monitors': {
    id: 'ch7.monitors',
    widget: 'Causal Replay, CUSUM & Bernoulli SPRT Monitors',
    chapter: 7,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: [
      'chart_data.json',
      'trades.json',
      'passport.json#backtest_avg_return',
      'passport.json#backtest_return_std',
      'passport.json#backtest_win_rate',
    ],
    caveat:
      'In-sample causal replay over discovery trades. CUSUM standardizes against passport mean/std (k=0.5, h=5.0); Bernoulli SPRT tests H0=backtest win rate vs H1=breakeven 1/(1+b) at α=0.05, β=0.10.',
    ticket: 'AB-421',
  },
  'ch7.breakers': {
    id: 'ch7.breakers',
    widget: 'Circuit Breaker Latch & Throttle Strip',
    chapter: 7,
    level: 'AMBER',
    precisionTier: 'T2',
    sourcePaths: ['passport.json#risk_rules', 'passport.json#monitoring_thresholds'],
    caveat:
      'Passports carry empty risk_rules {} and null monitoring_thresholds, so shown breaker thresholds are Illustrative. Permanent latch breakers halt until an operator acts.',
    relabelApplied: 'Permanent latch: halts until an operator acts',
    ticket: 'AB-421',
  },
  'ch7.sh_map': {
    id: 'ch7.sh_map',
    widget: 'Self-Healing Capability Map (SH-001 to SH-008)',
    chapter: 7,
    level: 'AMBER',
    precisionTier: 'T2',
    sourcePaths: ['algobrute-engine/src/algobrute/contracts/self_healing.py'],
    caveat:
      'Sourced from SelfHealingEventType: SH-002 deleted 2026-08-06 (enum kept for ledger deserialization), SH-003 retired in favor of operator latch recovery, and SH-005 has no enum member (Source needed).',
    ticket: 'AB-421',
  },

  // -------------------------------------------------------------------------
  // Chapter 8 · The Handoff (AB-422)
  // -------------------------------------------------------------------------
  'ch8.delta_packet': {
    id: 'ch8.delta_packet',
    widget: 'Paired Comparison & Delta Packet',
    chapter: 8,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: [
      '/api/backtest/{id}/diff-parent',
      'POST /api/backtest/compare',
      'chart_data.json#paths[0]',
      'trades.json',
    ],
    caveat:
      'Keeps OOS Aligned Sharpe (MBB 95% CI, L=12, B=2000, seed=413) strictly separate from Mean CPCV Path Sharpe (point delta). Fixture peer mode compares Donchian vs. Connors — not parent/child lineage.',
    relabelApplied: 'OOS Aligned Sharpe (MBB 95% CI)',
    ticket: 'AB-422',
  },
  'ch8.signoff': {
    id: 'ch8.signoff',
    widget: 'Promotion Gate Sign-Off & Handoff Export',
    chapter: 8,
    level: 'AMBER',
    precisionTier: 'T2',
    sourcePaths: [
      'passport.json#deployment_approved',
      'passport.json#stage2_certification_verdict',
      'services/paper_to_live.py:163-467',
    ],
    caveat:
      'Separates 9 promotion gates from statistical evidence checks. AB-413 discovery runs remain Pending second-stage holdout verification with signing disabled; exports carry provenance, seed, and caveats.',
    relabelApplied: 'Pending second-stage holdout verification · 9 promotion gates, separate from evidence checks',
    ticket: 'AB-422',
  },
};

export const REALITY_LENS_LEVEL_META: Record<
  RealityLensLevel,
  { label: string; description: string; badgeClass: string }
> = {
  GREEN: {
    label: 'Verified',
    description: 'Computed directly from persisted backend records or artifacts.',
    badgeClass: 'border-mint/40 bg-mint/10 text-mint',
  },
  YELLOW: {
    label: 'Diagnostic',
    description: 'Derived summary, shadow signal, or explicit fixture snapshot preview.',
    badgeClass: 'border-warn/40 bg-warn/10 text-warn',
  },
  AMBER: {
    label: 'Incomplete',
    description: 'Contains unevaluated promotion gates or inputs not yet captured.',
    badgeClass: 'border-alert/40 bg-alert/10 text-alert',
  },
};

export function getRealityLensEntriesForChapter(chapter: number): RealityLensEntry[] {
  return Object.values(REALITY_LENS_ENTRIES).filter(
    (entry) => entry.chapter === chapter || (chapter === 0 && entry.chapter === 0),
  );
}
