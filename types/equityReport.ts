import type {
  BacktestExportBootstrap,
  BacktestExportCPCV,
  BacktestExportMonteCarlo,
  BacktestExportTradeAnalytics,
  BacktestJobSummary,
  BacktestRequest,
  CPCVChartData,
  EquityCurvePoint,
  EquityFanPoint,
  TradeRecord,
} from '@/types/api';

// ---------------------------------------------------------------------------
// Step 1C extended TradeRecord (all cost/attribution fields optional for
// backward compatibility with legacy API responses)
// ---------------------------------------------------------------------------

export interface EquityTradeRecord extends TradeRecord {
  entry_stress?: string | null;
  exit_stress?: string | null;
  setup_id?: number | null;
  realized_wait_bars?: number | null;
  gross_pnl_usd?: number | null;
  entry_fees_usd?: number | null;
  exit_fees_usd?: number | null;
  borrow_cost_usd?: number | null;
  dividend_usd?: number | null;
  tier0_regulatory_usd?: number | null;
  tier1_spread_usd?: number | null;
  tier2_impact_usd?: number | null;
  entry_target_price?: number | null;
  stop_price?: number | null;
  target_price?: number | null;
  time_stop_bars?: number | null;
  protective_stop_order_id?: string | null;
  exit_order_id?: string | null;
  entry_order_id?: string | null;
  pnl_path_pct?: number[] | null;
}

// ---------------------------------------------------------------------------
// Backend contracts mirroring algobrute/contracts/delta_packet.py
// ---------------------------------------------------------------------------

export type KnobValueType = 'int' | 'float' | 'enum' | 'bool';

export interface KnobRegistryEntry {
  knob_id: string;
  label: string;
  category: string;
  value_type: KnobValueType;
  default_value: string | number | boolean;
  min_value?: number | null;
  max_value?: number | null;
  allowed_values: string[];
  requires_rebacktest: boolean;
  description: string;
}

export interface MetricDelta {
  metric_name: string;
  baseline: number | null;
  candidate: number | null;
  delta: number | null;
  delta_ci95: [number, number] | null;
  distinguishable: boolean;
  n_aligned_obs: number;
  note?: string | null;
}

export interface TradeDiffSummary {
  baseline_trade_count: number;
  candidate_trade_count: number;
  matched_trades: number;
  added_trades: number;
  removed_trades: number;
  exit_reason_changes: number | null;
  net_pnl_delta_usd: number;
  total_cost_delta_usd: number | null;
  mean_hold_bars_delta: number;
}

export interface CausalChainEdge {
  source: string;
  target: string;
  factor: string;
  direction: 'increase' | 'decrease' | 'shift' | 'unchanged';
  magnitude: number | null;
  detail: string;
}

export interface GateFlip {
  gate_name: string;
  baseline_passed: boolean | null;
  candidate_passed: boolean | null;
  direction: 'flipped_pass' | 'flipped_fail' | 'unchanged';
}

export interface BotImpactSummary {
  sizing_scale_delta_pct: number | null;
  qualified_regime_added: string[];
  qualified_regime_removed: string[];
  deployment_approval_changed: boolean;
  requires_passport_swap: boolean;
  summary: string;
}

export interface AbandonedLessonSummary {
  job_id: string;
  strategy_id: string | null;
  abandoned_at: string;
  lesson: string;
}

export interface DeltaPacket {
  baseline_job_id: string;
  candidate_job_id: string;
  baseline_passport_id: string | null;
  candidate_passport_id: string | null;
  strategy_id: string | null;
  ticker: string | null;
  parameter_diffs: Record<string, Record<string, unknown>>;
  metric_deltas: MetricDelta[];
  distinguishable: boolean;
  trade_diff: TradeDiffSummary;
  passport_diff: Record<string, Record<string, unknown>>;
  gate_flips: GateFlip[];
  causal_chain: CausalChainEdge[];
  bot_impact: BotImpactSummary;
  packet_hash: string;
  generated_at: string;
}

export interface DeltaPacketRequest {
  baseline_job_id: string;
  candidate_job_id: string;
  n_bootstrap?: number;
  seed?: number;
}

export interface CompareJobsRequest {
  job_ids: string[];
  n_bootstrap?: number;
  seed?: number;
}

export interface CompareJobsResponse {
  baseline_job_id: string;
  comparisons: DeltaPacket[];
}

export type HoldoutContaminationStatus = 'pristine' | 'reused' | 'blind_hunt';

export interface HoldoutStatusResponse {
  job_id: string;
  strategy_id: string | null;
  status: HoldoutContaminationStatus;
  cumulative_trials: number;
  abandoned_trials: number;
  blind_hunt: boolean;
  parent_passport_id: string | null;
  passport_version: number | null;
  abandoned_at: string | null;
  abandon_lesson: string | null;
  recent_lessons: AbandonedLessonSummary[];
}

export interface AbandonJobRequest {
  lesson: string;
}

export interface AbandonJobResponse {
  job_id: string;
  abandoned_at: string;
  lesson: string;
  cumulative_trials: number;
  abandoned_trials: number;
}

export interface SetupAttributionEntry {
  setup_id: number;
  opportunity_id?: number;
  symbol: string;
  permanent_security_id: string;
  original_t0_session_date: string;
  t0_idx: number;
  initial_t0_idx: number;
  effective_n_max: number;
  resolved_idx: number;
  realized_wait_bars: number | null;
  state: string;
  capital_committed_cents: number;
  baseline_capital_cents: number;
  realized_pnl_cents: number;
  net_economic_pnl_cents: number;
  baseline_net_economic_pnl_cents: number;
  cash_sweep_cents: number;
  baseline_cash_sweep_cents: number;
  purge_horizon_bars: number;
  ex_ante_risk_denom_cents: number;
  baseline_held_bars: number;
  adaptive_held_bars: number;
  backtest_path_id: number | null;
  block_idx?: number | null;
}

export interface SetupAttributionResponse {
  job_id: string;
  total_available: number;
  returned_count: number;
  offset?: number;
  captured?: boolean;
  entries: SetupAttributionEntry[];
}

export interface SensitivityGridData {
  param_names: string[];
  sharpe_matrix: (number | null)[][];
  trade_count_matrix: number[][];
  x_values: number[];
  y_values: number[];
  total_return_matrix?: (number | null)[][] | null;
  max_drawdown_matrix?: (number | null)[][] | null;
}

export interface SensitivityGridResponse extends SensitivityGridData {
  job_id: string;
}

export type WaitOverlapPolicy =
  | 'IgnoreWhilePending'
  | 'RefreshTimer'
  | 'CancelAndReplace';

export interface BacktestRunWithLineageRequest extends BacktestRequest {
  walk_forward_days?: number;
  skip_walk_forward?: boolean;
  refit_interval_days?: number;
  max_wait_bars?: number;
  wait_overlap_policy?: WaitOverlapPolicy;
  parent_passport_id?: string | null;
  parent_run_id?: string | null;
  blind_hunt?: boolean;
}

// ---------------------------------------------------------------------------
// Passport, Diagnostics & AB-413 Fixture Snapshot types
// ---------------------------------------------------------------------------

export interface AssuranceEvidenceRef {
  evidence_type: string;
  artifact_uri_or_path: string;
  generated_at: string;
  covers_method_version: string;
  summary: string;
  blocking_findings: string[];
}

export interface AssuranceDecision {
  method_key: string;
  status: string;
  severity: string;
  approved_scope: string[];
  blocking_reasons: string[];
  required_actions: string[];
  review_deadline: string | null;
  evidence_refs: AssuranceEvidenceRef[];
}

export interface StrategyPassportSnapshot {
  passport_id: string;
  passport_version: number;
  strategy_id: string;
  strategy_class: string;
  ticker: string;
  created_at: string;
  discovery_run_id: string;
  parent_passport_id: string | null;
  data_hash: string;
  data_start_date: string;
  data_end_date: string;
  strategy_parameters: Record<string, string | number | boolean>;
  regime_model_version: string;
  regime_labels_hash: string;
  n_regime_states: number;
  regime_names: Record<string, string>;
  cpcv_n_splits: number;
  cpcv_k_groups: number;
  cpcv_n_paths: number;
  sharpe_distribution: number[];
  sharpe_mean: number;
  sharpe_std: number;
  pbo: number | null;
  n_trades_total: number;
  n_observation_duplication_factor: number;
  time_in_market_pct: number | null;
  n_effective_observations: number;
  n_trades_per_regime: Record<string, number>;
  n_trades_per_cpcv_path: number[];
  backtest_win_rate: number;
  backtest_payoff_ratio: number;
  backtest_avg_return: number;
  backtest_return_std: number;
  backtest_avg_loss_pct: number;
  backtest_payoff_std: number;
  backtest_cost_pct_per_trade: number;
  backtest_cell_verdicts_costed: boolean;
  mc_variant_a_p_value: number;
  mc_variant_b_p_value: number;
  mc_variant_c_p_value: number;
  mc_variant_d_p_value: number;
  mc_null_sharpe_95th: number;
  mc_strategy_sharpe_rank: number;
  psr: number;
  dsr: number;
  mcs_included: boolean;
  bootstrap_sharpe_ci_lower: number;
  bootstrap_sharpe_ci_upper: number;
  bootstrap_max_dd_ci_upper: number;
  reliability_overall: number;
  reliability_passed: boolean;
  reliability_layer_scores: Record<string, number>;
  reliability_hard_failures: string[];
  risk_rules: Record<string, unknown>;
  monitoring_thresholds?: Record<string, unknown> | null;
  assurance_decisions: AssuranceDecision[];
  sensitivity_scores: Record<string, number>;
  fragile_parameters: string[];
  robust_parameters: string[];
  sensitivity_overall_robustness: number;
  detected_regimes: string[];
  regime_degraded: boolean;
  qualified_regime_coverage_pct: number;
  qualified_regime_coverage_health: string;
  median_trade_notional: number;
  sizing_health: string;
  paper_sizing_health: string;
  deployment_approved: boolean;
  deployment_approved_at: string | null;
  deployment_notes: string;
  breakeven_slippage_bps: number;
  slippage_sensitivity_ran: boolean;
  spa_p_value: number;
  spa_benchmark_ticker: string;
  spa_ran: boolean;
  min_trl_observations: number;
  actual_trl_observations: number;
  min_trl_passed: boolean;
  passport_schema_version: string;
  certification_state: string;
  stage2_certification_verdict: string | null;
  warped_stress_branches_evaluated: number | null;
  warped_stress_passed: boolean | null;
  // Track A Stage 2 / Portfolio Passport v2 optional fields (backward-compatible)
  universe_id?: string | null;
  n_tickers?: number | null;
  n_eff?: number | null;
  rho_same_date?: number | null;
  pf_ex_top5?: number | null;
  dpf_vs_rand?: number | null;
  portfolio_half_a_pf?: number | null;
  portfolio_half_b_pf?: number | null;
  portfolio_cpu_fp64_receipt_sha256?: string | null;
  portfolio_map_sha256?: string | null;
  ulcer_index?: number | null;
  half_a_pf?: number | null;
  half_b_pf?: number | null;
  viability_class?: string | null;
  threshold_profile_version?: string | null;
  evaluation_instrument?: string | null;
  evaluation_horizon?: string | null;
  evaluation_profile_sha256?: string | null;
  evaluation_mean_holding_bars?: number | null;
  is_pooled_ml_strategy?: boolean | null;
  entity_split_oos_passed?: boolean | null;
  entity_split_oos_summary?: Record<string, unknown> | null;
  gate_profile_id?: string | null;
  gate_profile_sha256?: string | null;
  content_hash: string;
}

export interface BacktestDiagnosticsSnapshot {
  job_id: string;
  status: string;
  strategy_id: string;
  strategy_name: string | null;
  ticker: string;
  profile: string;
  progress_phase: string | null;
  diagnostics_ref: string | null;
  generated_at: string;
  stage_timings_seconds: Record<string, number>;
  stage_cpu_seconds: Record<string, number>;
  output_summary: {
    trades?: number;
    non_null_exit_reasons?: number;
    setup_attributions?: number;
    daily_returns_rows?: number;
    sensitivity_grid_2d?: boolean;
    cost_pct_per_trade?: number;
    artifact_manifest_sha256?: string;
    [key: string]: unknown;
  };
  weak_signal: unknown;
  findings: Array<Record<string, unknown>>;
}

export interface HoldoutReplaySummary {
  sessions: number;
  trades: number;
  sharpe: number | null;
  cagr_pct: number | null;
  max_dd_pct: number | null;
  win_rate: number | null;
  expectancy_pct: number | null;
  cost_pct_per_trade?: number | null;
  start_date: string;
  end_date: string;
}

export interface HoldoutSummarySnapshot {
  ticker: string;
  holdout_start: string;
  holdout_end: string;
  sessions: number;
  trades: number;
  mean_sharpe: number | null;
  cost_pct_per_trade: number | null;
  replay_summary?: HoldoutReplaySummary | null;
  note: string;
}

export interface DailyReturnPoint {
  date: string;
  daily_return: number;
  equity?: number | null;
  drawdown?: number | null;
  regime?: number | string | null;
  benchmark_return?: number | null;
}

export interface V25ClimateSeriesPoint {
  date: string;
  market_regime?: string | null;
  stress_level?: string | null;
  cell_key?: string | null;
  transition_phase?: string | null;
  hazard_p01?: number | null;
}

export interface V25ClimateLatestState {
  date?: string | null;
  market_regime?: string | null;
  stress_level?: string | null;
  transition_phase?: string | null;
  p01_10d?: number | null;
  composite_key?: string | null;
}

export interface V25ClimateSnapshot {
  schema_version?: string | null;
  ticker?: string | null;
  as_of_date?: string | null;
  current_cell?: string | null;
  market_regime?: string | null;
  stress_level?: string | null;
  transition_phase?: string | null;
  hazard_p01?: number | null;
  cell_occupancy?: Record<string, number> | null;
  transition_matrix?: Record<string, Record<string, number>> | null;
  empirical_transition_matrix?: Record<string, Record<string, number>> | null;
  latest_state?: V25ClimateLatestState | null;
  dates?: string[] | null;
  p01_10d?: (number | null)[] | null;
  label?: string | null;
  series?: V25ClimateSeriesPoint[] | null;
  note?: string | null;
}

export interface HoldoutReplayBar {
  date: string;
  equity: number;
  close?: number | null;
  cash?: number | null;
  invested?: number | null;
  daily_return?: number | null;
  drawdown_pct?: number | null;
  regime?: number | string | null;
  market_regime?: string | null;
  transition_phase?: string | null;
  consecutive_losses?: number | null;
  dd_halt_proximity?: number | null;
  streak_proximity?: number | null;
  position?: number | null;
  position_open?: boolean | null;
  open_trade_id?: string | null;
  open_mtm_pct?: number | null;
  event_note?: string | null;
}

export interface HoldoutReplaySnapshot {
  ticker?: string | null;
  strategy_id?: string | null;
  holdout_start?: string | null;
  holdout_end?: string | null;
  sessions?: number | null;
  trades?: EquityTradeRecord[] | number | null;
  mean_sharpe?: number | null;
  total_return_pct?: number | null;
  max_drawdown_pct?: number | null;
  summary?: HoldoutReplaySummary | null;
  bars: HoldoutReplayBar[];
  note?: string | null;
}

export interface StressBranchSummary {
  branch_idx: number;
  final_return_pct: number;
  max_dd_pct: number;
  trades: number;
  sharpe: number;
}

export interface StressBranchEntry {
  branch_id: string;
  label?: string | null;
  kind?: string | null;
  sharpe?: number | null;
  total_return_pct?: number | null;
  max_drawdown_pct?: number | null;
  passed?: boolean | null;
  trades?: number | null;
  shock_multiplier?: number | null;
}

export interface StressBranchesSnapshot {
  strategy_id?: string | null;
  n_branches?: number | null;
  seed?: number | null;
  fill_mode?: string | null;
  warped_stress_passed?: boolean | null;
  quantiles?: Record<string, number> | null;
  branch_summaries?: StressBranchSummary[] | null;
  evaluated_count?: number | null;
  passed_count?: number | null;
  passed?: boolean | null;
  branches?: StressBranchEntry[] | null;
  note?: string | null;
}

// ---------------------------------------------------------------------------
// Tier 2 Engine-Native Snapshots (Milestone 2 JSONs & Live API Contracts)
// ---------------------------------------------------------------------------

export interface ForwardFanQuantilePoint {
  day: number;
  p5: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
}

export interface ForwardFanHistogramBin {
  bin_start: number;
  bin_end: number;
  count: number;
  fraction: number;
}

export interface ForwardProjectionFanSnapshot {
  job_id: string;
  quantiles_by_session: ForwardFanQuantilePoint[];
  terminal_return_quantiles: Record<string, number>;
  terminal_histogram: ForwardFanHistogramBin[];
  max_dd_quantiles: Record<string, number>;
  prob_positive_1y?: number | null;
  prob_positive_2y?: number | null;
  prob_positive_3y?: number | null;
  transition_matrix: Record<string, Record<string, number>>;
  starting_regime?: string | null;
  mode: 'regime_markov_conditioned' | 'stationary_block_bootstrap';
  avg_block_len: number;
  n_paths: number;
  horizon_sessions: number;
  seed: number;
  dd_halt_pct?: number | null;
}

export type BrakeCounterfactualLegLabel =
  | 'raw_unbraked'
  | 'live_braked_latch'
  | 'live_braked_cooldown';

export interface BrakeCounterfactualCheckpoint {
  date: string;
  equity: number;
  drawdown_pct?: number | null;
}

export interface BrakeCounterfactualLeg {
  label: BrakeCounterfactualLegLabel;
  total_return_pct: number;
  annualized_sharpe: number;
  max_dd_pct: number;
  n_trades: number;
  pct_sessions_halted: number;
  block_reason_counts: Record<string, number>;
  equity_checkpoints: BrakeCounterfactualCheckpoint[];
  avoided_dd_pct: number;
  forgone_return_pct: number;
}

export interface BrakeCounterfactualSnapshot {
  job_id: string;
  mode: 'kernel_paired' | 'post_hoc_overlay';
  dd_halt_pct: number;
  loss_streak_halt: number;
  cooldown_sessions: number;
  legs: BrakeCounterfactualLeg[];
}

export interface EpisodeCurvePoint {
  date: string;
  equity: number;
}

export interface StressEpisodeReplayItem {
  episode_id: string;
  label: string;
  start_date: string;
  trough_date: string;
  end_date: string;
  covered: boolean;
  n_sessions: number;
  strategy_curve: EpisodeCurvePoint[];
  benchmark_curve: EpisodeCurvePoint[];
  episode_return_pct: number;
  benchmark_return_pct: number;
  excess_protection_pct: number;
  max_dd_pct: number;
  benchmark_max_dd_pct: number;
  recovery_days: number | null;
  trades_active: number;
  pct_sessions_flat_cash: number;
  net_friction_usd: number;
  mode: 'fresh_capital_kernel_replay' | 'daily_returns_slice';
}

export interface StressEpisodesSnapshot {
  job_id: string;
  mode: 'fresh_capital_kernel_replay' | 'daily_returns_slice';
  episodes: StressEpisodeReplayItem[];
}

export interface ClimateCellMetrics {
  cell_key: string;
  market_regime: string | null;
  stress_level: string;
  n_sessions: number;
  occupancy_pct: number;
  annualized_return_pct: number | null;
  annualized_vol_pct: number | null;
  sharpe: number | null;
  trade_count: number;
  win_rate: number | null;
  wilson_ci95: [number, number] | null;
  student_t_ci95: [number, number] | null;
  verdict: 'Win' | 'Struggle' | 'Fail' | 'Insufficient n<30';
}

export interface ClimateScenarioMix {
  name: string;
  regime_weights: Record<string, number>;
  expected_annualized_return_pct: number;
  expected_annualized_vol_pct: number;
  expected_sharpe: number | null;
}

export interface ClimateOutlookSnapshot {
  job_id: string;
  cells_12: ClimateCellMetrics[];
  stress_marginals: ClimateCellMetrics[];
  transition_matrix: Record<string, Record<string, number>>;
  scenarios: ClimateScenarioMix[];
  breakeven_crisis_share: number | null;
  advisor_verdict: string;
  p01_calibration_warning: string;
  current_date: string | null;
  current_market_regime: string | null;
  current_stress_level: string | null;
  current_p01_raw: number | null;
  total_sessions: number;
  total_trades: number;
  label_source: string;
}

// ---------------------------------------------------------------------------
// Wave 2 Extended Validation Snapshots (404-tolerant; hydrated when present)
// ---------------------------------------------------------------------------

export interface CompositeRegimeBand {
  start_date: string;
  end_date: string;
  market_regime: string;
  stress_level: string;
  label: string;
}

export interface CPCVFoldCurve {
  fold_id: number;
  test_blocks?: number[];
  test_groups?: number[];
  sharpe?: number | null;
  is_sharpe?: number | null;
  oos_sharpe?: number | null;
  n_trades?: number | null;
  n_trades_pre_dedup?: number | null;
  win_rate_pre_dedup?: number | null;
  per_regime_win_rate?: Record<string, number | null> | null;
  points: EquityCurvePoint[];
}

export interface CPCVStitchedPath {
  path_id: number;
  sharpe?: number | null;
  n_trades?: number | null;
  points: EquityCurvePoint[];
}

export interface ExtendedCPCVChartData extends Omit<CPCVChartData, 'pbo_probability'> {
  pbo_probability: number | null;
  composite_bands?: CompositeRegimeBand[] | null;
  /** Canonical Wave 2 pre-dedup 15 fold curves */
  per_fold_curves?: CPCVFoldCurve[] | null;
  /** Canonical Wave 2 phi(6,2)=5 full-horizon stitched combinatorial paths */
  combinatorial_paths?: CPCVStitchedPath[] | null;
  /** Legacy aliases kept for compatibility with Wave 1 mocks */
  fold_curves?: CPCVFoldCurve[] | null;
  stitched_paths?: CPCVStitchedPath[] | null;
  purge_days?: number | null;
  embargo_days?: number | null;
  requested_purge_days?: number | null;
  effective_purge_days?: number | null;
  requested_embargo_days?: number | null;
  effective_embargo_days?: number | null;
  fold_count?: number | null;
  fold_consistency?: number | null;
  combinatorial_path_count?: number | null;
  combinatorial_path_consistency?: number | null;
  frozen_param_block_invariance?: boolean | null;
  frozen_param_block_invariance_note?: string | null;
  per_regime_path_win_rates?: Record<string, Array<number | null>> | null;
  regime_path_win_rates?: Record<string, Array<number | null>> | null;
}

export interface ValidationHistogramBin {
  bin_start: number;
  bin_end: number;
  count: number;
  fraction: number;
}

export interface ExportValidationCPCV
  extends Partial<Omit<BacktestExportCPCV, 'trades_per_path' | 'pbo_probability'>> {
  pbo_probability?: number | null;
  is_sharpes?: (number | null)[] | null;
  oos_sharpes?: (number | null)[] | null;
  trades_per_path?: number[] | null;
  fold_trades?: number[] | null;
  requested_purge_days?: number | null;
  effective_purge_days?: number | null;
  requested_embargo_days?: number | null;
  effective_embargo_days?: number | null;
  fold_count?: number | null;
  fold_consistency?: number | null;
  combinatorial_path_count?: number | null;
  combinatorial_path_consistency?: number | null;
  frozen_param_block_invariance?: boolean | null;
  frozen_param_block_invariance_note?: string | null;
  per_regime_path_win_rates?: Record<string, Array<number | null>> | null;
  regime_path_win_rates?: Record<string, Array<number | null>> | null;
}

export interface ExportValidationBootstrap extends Partial<BacktestExportBootstrap> {
  bias?: number | null;
  p_value_one_sided_gt?: number | null;
  prob_sharpe_le_zero?: number | null;
  /** Canonical PERCENT-scale (0..100) one-sided 95% upper drawdown bound */
  bootstrap_max_dd_ci_upper?: number | null;
  /** Legacy alias kept optional (PERCENT-scale 0..100) */
  max_dd_ci_upper?: number | null;
  observed_max_dd_pct?: number | null;
  bootstrap_max_dd_mean_pct?: number | null;
  sharpe_histogram?: ValidationHistogramBin[] | null;
  /** PERCENT-scale (0..100) 24-bin drawdown histogram */
  max_dd_histogram?: ValidationHistogramBin[] | null;
  method_note?: string | null;
  method?: string | null;
  studentized?: boolean | null;
  note?: string | null;
}

export interface ExportValidationMetadata {
  report_version?: string | null;
  generated_at?: string | null;
  job_id?: string | null;
  strategy_id?: string | null;
  strategy_name?: string | null;
  display_label?: string | null;
  ticker?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  initial_capital?: number | null;
  status?: string | null;
  created_at?: string | null;
  completed_at?: string | null;
  validation_ready?: boolean | null;
}

export interface ExportValidationSummary {
  sharpe_ratio?: number | null;
  total_return_pct?: number | null;
  max_drawdown_pct?: number | null;
  n_trades?: number | null;
  win_rate?: number | null;
  payoff_ratio?: number | null;
  profit_factor?: number | null;
  pbo_probability?: number | null;
  reliability_score?: number | null;
  reliability_passed?: boolean | null;
  deployment_approved?: boolean | null;
  sortino_ratio?: number | null;
  calmar_ratio?: number | null;
  ulcer_index?: number | null;
  dpf_vs_rand?: number | null;
  pf_ex_top5?: number | null;
  half_a_pf?: number | null;
  half_b_pf?: number | null;
  universe_id?: string | null;
  n_tickers?: number | null;
  n_eff?: number | null;
  rho_same_date?: number | null;
}

export interface ExportValidationPassport {
  passport_id?: string | null;
  passport_version?: number | null;
  strategy_id?: string | null;
  strategy_class?: string | null;
  ticker?: string | null;
  created_at?: string | null;
  data_start_date?: string | null;
  data_end_date?: string | null;
  reliability_overall?: number | null;
  reliability_passed?: boolean | null;
  reliability_hard_failures?: string[] | null;
  deployment_approved?: boolean | null;
  universe_id?: string | null;
  n_tickers?: number | null;
  n_eff?: number | null;
  rho_same_date?: number | null;
  pf_ex_top5?: number | null;
  dpf_vs_rand?: number | null;
  portfolio_half_a_pf?: number | null;
  portfolio_half_b_pf?: number | null;
  portfolio_cpu_fp64_receipt_sha256?: string | null;
  portfolio_map_sha256?: string | null;
  ulcer_index?: number | null;
  half_a_pf?: number | null;
  half_b_pf?: number | null;
  viability_class?: string | null;
  threshold_profile_version?: string | null;
  evaluation_instrument?: string | null;
  evaluation_horizon?: string | null;
  evaluation_profile_sha256?: string | null;
  evaluation_mean_holding_bars?: number | null;
  is_pooled_ml_strategy?: boolean | null;
  entity_split_oos_passed?: boolean | null;
  entity_split_oos_summary?: Record<string, unknown> | null;
  gate_profile_id?: string | null;
  gate_profile_sha256?: string | null;
  content_hash?: string | null;
}

export interface ExportValidationSnapshot {
  job_id?: string | null;
  strategy_id?: string | null;
  generated_at_utc?: string | null;
  metadata?: ExportValidationMetadata | null;
  executive_summary?: ExportValidationSummary | null;
  passport?: ExportValidationPassport | null;
  cpcv?: ExportValidationCPCV | null;
  bootstrap?: ExportValidationBootstrap | null;
  monte_carlo?: BacktestExportMonteCarlo | null;
  trade_bootstrap?: ExportValidationBootstrap | null;
  /** Raw engine /export keys preserved alongside normalized canonical keys (MAJ-22). */
  cpcv_analysis?: ExportValidationCPCV | null;
  bootstrap_analysis?: ExportValidationBootstrap | null;
  monte_carlo_analysis?: BacktestExportMonteCarlo | null;
  trade_bootstrap_analysis?: ExportValidationBootstrap | null;
  trade_analytics?: BacktestExportTradeAnalytics | null;
  combinatorial_path_audit?: Record<string, unknown> | null;
  hygiene?: Record<string, unknown> | null;
  note?: string | null;
}

export interface NullBenchmarkVariantEntry {
  variant_code?: string;
  variant_name: string;
  observed_sharpe?: number | null;
  real_sharpe?: number | null;
  null_sharpe_mean: number;
  null_sharpe_std: number;
  null_sharpe_95th?: number | null;
  z_score?: number | null;
  p_value: number | null;
  significant_at_95pct?: boolean | null;
  n_simulations?: number | null;
}

export interface GenericCoinFlipAudit {
  benchmark_type?: string | null;
  non_inferential?: boolean | null;
  cpcv_observed_sharpe?: number | null;
  n_draws?: number | null;
  entry_prob?: number | null;
  seed?: number | null;
  mean_return?: number | null;
  combined_hash_sha256?: string | null;
}

export interface NullBenchmarkSnapshot {
  job_id?: string | null;
  strategy_id?: string | null;
  ticker?: string | null;
  benchmark_type?: string | null;
  method?: string | null;
  method_note?: string | null;
  legacy_mc_retired?: boolean | null;
  distinct_from_layer3_warped_stress?: boolean | null;
  seed?: number | null;
  entry_prob?: number | null;
  n_simulations: number;
  observed_sharpe: number | null;
  null_sharpe_mean: number | null;
  null_sharpe_std: number | null;
  null_sharpe_95th: number | null;
  p_value: number | null;
  z_score: number | null;
  observed_percentile_rank?: number | null;
  significant_at_95pct: boolean | null;
  inferential?: boolean | null;
  non_inferential?: boolean | null;
  production_fitting_bias_note?: string | null;
  combined_hash_sha256?: string | null;
  generic_coin_flip_audit?: GenericCoinFlipAudit | null;
  null_sharpes?: number[] | null;
  null_sharpe_histogram?: ValidationHistogramBin[] | null;
  variants?: NullBenchmarkVariantEntry[] | Record<string, NullBenchmarkVariantEntry> | null;
  retired_legacy_variants_excluded?: boolean | null;
  note?: string | null;
}

export interface WalkForwardParameterDrift {
  unique_param_sets: number;
  normalized_drift_score: number | null;
  stability_verdict: string;
}

export interface WalkForwardOptFold {
  fold_id?: number;
  /** Legacy alias kept optional */
  fold_idx?: number;
  is_start: string;
  is_end: string;
  is_sessions?: number | null;
  oos_start: string;
  oos_end: string;
  oos_sessions?: number | null;
  purge_bars?: number | null;
  dominant_regime?: string | null;
  is_sharpe: number | null;
  oos_sharpe: number | null;
  frozen_oos_sharpe?: number | null;
  is_ann_return_pct?: number | null;
  oos_ann_return_pct?: number | null;
  oos_return_pct?: number | null;
  frozen_oos_return_pct?: number | null;
  oos_max_dd_pct?: number | null;
  oos_win_rate?: number | null;
  is_trades: number;
  oos_trades: number;
  wfe_ratio: number | null;
  sharpe_retention?: number | null;
  assessment?: string | null;
  selected_params: Record<string, number | string | boolean>;
  fallback_used?: boolean | null;
  fallback_reason?: string | null;
  /** Legacy alias kept optional */
  fallback_to_default?: boolean | null;
  oos_equity_curve?: EquityCurvePoint[] | null;
  note?: string | null;
}

export interface WalkForwardOptRunResult {
  job_id?: string | null;
  strategy_id?: string | null;
  ticker?: string | null;
  window_mode?: 'rolling' | 'anchored' | 'expanding' | string | null;
  discovery_start?: string | null;
  discovery_end?: string | null;
  oos_span_start?: string | null;
  oos_span_end?: string | null;
  is_sessions_config?: number | null;
  oos_sessions_config?: number | null;
  purge_bars: number;
  min_is_trades: number;
  grid_size?: number | null;
  param_names?: string[] | null;
  n_folds: number;
  additional_search_trials: number;
  wfo_additional_trials?: number | null;
  fallback_folds_count?: number | null;
  aggregate_wfe_ratio?: number | null;
  /** Legacy alias kept optional */
  wfe_ratio?: number | null;
  mean_is_sharpe?: number | null;
  mean_oos_sharpe?: number | null;
  sharpe_retention?: number | null;
  reopt_oos_sharpe: number | null;
  frozen_oos_sharpe: number | null;
  reopt_total_return_pct?: number | null;
  frozen_total_return_pct?: number | null;
  benchmark_total_return_pct?: number | null;
  reopt_max_dd_pct?: number | null;
  frozen_max_dd_pct?: number | null;
  oos_degradation_pct?: number | null;
  profitable_folds_pct?: number | null;
  parameter_drift: WalkForwardParameterDrift | number | null;
  parameter_drift_by_param?: Record<string, number> | null;
  param_grid_bounds?: Record<string, [number, number]> | null;
  folds: WalkForwardOptFold[];
  stitched_reopt_curve: EquityCurvePoint[];
  stitched_frozen_curve: EquityCurvePoint[];
  benchmark_curve?: EquityCurvePoint[] | null;
  holdout_excluded?: boolean | null;
  note?: string | null;
}

export interface WalkForwardOptBundle {
  strategy_id?: string | null;
  ticker?: string | null;
  default_window_mode?: 'rolling' | 'anchored' | string | null;
  rolling?: WalkForwardOptRunResult | null;
  anchored?: WalkForwardOptRunResult | null;
  distinct_grid_evaluations_across_modes?: number | null;
  wfo_additional_trials?: number | null;
  note?: string | null;
}

export type WalkForwardOptSnapshot = WalkForwardOptBundle | WalkForwardOptRunResult;

export interface CreateLiveJitSectionPayload {
  question: string;
  chapter_id?: number;
  chapter_scope?: number;
  chapterScope?: number;
  use_llm?: boolean;
  seed?: number;
}

export interface PatchLiveJitSectionPayload {
  pinned?: boolean;
  popped_out?: boolean;
  poppedOut?: boolean;
}

export interface AB413ReceiptStrategy {
  index: number;
  strategy_id: string;
  strategy_name?: string | null;
  job_id: string;
  passport_id: string;
  artifact_root_uri: string;
  artifact_manifest_sha256: string;
  disc_trades: number;
  non_null_exit_reasons: number;
  setup_attributions: number;
  daily_returns_rows: number;
  has_2d_grid: boolean;
  cost_pct_per_trade: number;
  mean_sharpe: number;
  max_drawdown_pct?: number | null;
  psr: number;
  dsr: number;
  dsr_trials: number;
  holdout_sharpe: number;
  wall_seconds: number;
  files: string[];
}

export interface AB413Receipt {
  generated_at_utc: string;
  ticker: string;
  total_wall_seconds: number;
  custody_0400_touched: boolean;
  options_dependencies: number;
  stress_fill_mode: string;
  stress_fill_mode_note: string;
  strategies: AB413ReceiptStrategy[];
}

export interface Passport12CellTransitionTag {
  phase: string;
  trade_count: number;
  size_multiplier: number;
  stop_tightening_pct: number;
  blackout_bars: number;
  exempt_from_haircut: boolean;
}

export interface Passport12CellEntry {
  cell_key: string;
  market_regime: string;
  stress_level: string;
  legacy_stress_key: string;
  status: string;
  qualified: boolean;
  qualification_reason: string;
  has_direct_cell_rule: boolean;
  has_cell_evidence: boolean;
  stats_projected_from: string | null;
  projected_stress_qualified: boolean | null;
  n_trades: number;
  n_events: number;
  sharpe: number;
  win_rate: number;
  payoff_ratio: number;
  avg_return_pct: number;
  cvar_95_pct: number;
  kelly_fraction: number;
  kelly_sufficient: boolean;
  max_position_pct: number;
  paper_position_pct: number | null;
  transition_phase_counts: Record<string, number>;
  dominant_transition_phase?: string;
  transition_phase_tags?: Passport12CellTransitionTag[];
}

export interface Passport12CellMatrix {
  schema_version: string;
  use_composite_state_surface: boolean;
  is_consumer_live: boolean;
  read_only_shadow_diagnostic: boolean;
  strategy_id: string;
  ticker: string;
  passport_id: string;
  passport_version: number;
  market_regimes: string[];
  stress_levels: string[];
  transition_phases: string[];
  total_cells: number;
  qualified_count: number;
  unqualified_count: number;
  insufficient_sample_count: number;
  qualified_cells: string[];
  unqualified_cells: string[];
  insufficient_sample_cells: string[];
  transition_phase_totals: Record<string, number>;
  cells: Passport12CellEntry[];
}

export interface EquityReportBundle {
  dataSource: 'fixture' | 'live';
  summary: BacktestJobSummary;
  passport: StrategyPassportSnapshot | null;
  trades: EquityTradeRecord[];
  chartData: ExtendedCPCVChartData | null;
  mcFan: EquityFanPoint[];
  diagnostics: BacktestDiagnosticsSnapshot | null;
  setupAttribution: SetupAttributionEntry[];
  setupAttributionTotal: number | null;
  sensitivityGrid: SensitivityGridData | null;
  matrix12: Passport12CellMatrix | null;
  holdoutSummary: HoldoutSummarySnapshot | null;
  receiptStrategy: AB413ReceiptStrategy | null;
  receipt: AB413Receipt | null;
  holdoutStatus: HoldoutStatusResponse | null;
  /** Optional Tier 1 extended fixtures (404-tolerant; null/undefined when absent). */
  dailyReturns?: DailyReturnPoint[] | null;
  v25Climate?: V25ClimateSnapshot | null;
  holdoutReplay?: HoldoutReplaySnapshot | null;
  stressBranches?: StressBranchesSnapshot | null;
  /** Optional Tier 2 engine-native snapshots (404-tolerant; null/undefined when absent). */
  forwardFan?: ForwardProjectionFanSnapshot | null;
  brakeCounterfactual?: BrakeCounterfactualSnapshot | null;
  stressEpisodes?: StressEpisodesSnapshot | null;
  climateOutlook?: ClimateOutlookSnapshot | null;
  /** Optional Wave 2 validation snapshots (404-tolerant; null/undefined when absent). */
  exportValidation?: ExportValidationSnapshot | null;
  nullBenchmark?: NullBenchmarkSnapshot | null;
  walkForwardOpt?: WalkForwardOptSnapshot | null;
}

// ---------------------------------------------------------------------------
// UI Shell, Chapters, Reality Lens & Draft Shortlist
// ---------------------------------------------------------------------------

export type ReportViewMode = 'story' | 'evidence';
export type ReportTrustState = 'Signed' | 'Draft' | 'Live';
export type ReportChapterId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface ReportChapterMeta {
  id: ReportChapterId;
  slug: string;
  shortLabel: string;
  title: string;
  question: string;
  wave: 1 | 2;
  implemented?: boolean;
  ticket?: string;
}

export type RealityLensLevel = 'GREEN' | 'YELLOW' | 'AMBER';

export interface RealityLensEntry {
  id: string;
  widget: string;
  chapter: ReportChapterId;
  level: RealityLensLevel;
  precisionTier: 'T1' | 'T2' | 'T3';
  sourcePaths: string[];
  caveat: string;
  relabelApplied?: string;
  ticket?: string;
}

export interface DraftShortlistItem {
  id: string;
  createdAt: string;
  label: string;
  baseStrategyId: string;
  baseJobId: string;
  basePassportId: string | null;
  ticker: string;
  knobValues: Record<string, string | number | boolean>;
  blindHunt: boolean;
  notes: string;
}

export interface ComputedWallMetric {
  id: string;
  label: string;
  value: string;
  sub: string;
  tone: 'neutral' | 'mint' | 'warn' | 'alert';
  lensId: string;
}

export interface DropBestKRow {
  k: number;
  remainingTrades: number;
  netPnlUsd: number;
  pctOfTotalPnl: number | null;
  avgTradePct: number | null;
  droppedTickersOrDates: string[];
}

export interface GateCheckRow {
  id: string;
  label: string;
  group: 'evidence' | 'promotion';
  passed: boolean | null;
  displayValue: string;
  detail: string;
}

// ---------------------------------------------------------------------------
// Two-Layer User Decision Lens (ADR 2026-12-27, Thin Track C)
// ---------------------------------------------------------------------------

export type UserDecisionLensMode = 'mandate_overlay' | 'exploratory_screening';

export interface UserDecisionLensCriteria {
  mode: UserDecisionLensMode;
  maxDrawdownPct: number;
  minProfitFactor: number;
  minPfExTop5: number;
  minTrades: number;
  minHalfPf: number;
  minEffectiveSamples: number;
}

export interface LensCheckRow {
  id: string;
  label: string;
  observed: number | null;
  observedDisplay: string;
  thresholdDisplay: string;
  passed: boolean | null;
}

export interface TwoLayerLensEvaluation {
  mode: UserDecisionLensMode;
  scientificPassed: boolean | null;
  scientificStatusLabel: string;
  scientificBlockers: string[];
  userMandatePassed: boolean;
  combinedLiveEligible: boolean;
  exploratoryOnly: boolean;
  checks: LensCheckRow[];
  userBlockers: string[];
}
