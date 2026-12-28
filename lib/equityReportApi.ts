import { apiFetch, HttpError, parseApiError, parseApiJson } from '@/lib/api';
import type {
  BacktestJobId,
  BacktestJobSummary,
  EquityFanPoint,
  PassportPromotionResponse,
} from '@/types/api';
import type {
  AB413Receipt,
  AbandonJobResponse,
  BacktestDiagnosticsSnapshot,
  BacktestRunWithLineageRequest,
  BrakeCounterfactualSnapshot,
  ClimateOutlookSnapshot,
  CompareJobsRequest,
  CompareJobsResponse,
  CreateLiveJitSectionPayload,
  DailyReturnPoint,
  DeltaPacket,
  DeltaPacketRequest,
  EquityReportBundle,
  EquityTradeRecord,
  ExportValidationSnapshot,
  ExtendedCPCVChartData,
  ForwardProjectionFanSnapshot,
  HoldoutReplaySnapshot,
  HoldoutStatusResponse,
  HoldoutSummarySnapshot,
  KnobRegistryEntry,
  NullBenchmarkSnapshot,
  Passport12CellMatrix,
  PatchLiveJitSectionPayload,
  SensitivityGridData,
  SensitivityGridResponse,
  SetupAttributionEntry,
  SetupAttributionResponse,
  StrategyPassportSnapshot,
  StressBranchesSnapshot,
  StressEpisodesSnapshot,
  V25ClimateLatestState,
  V25ClimateSeriesPoint,
  V25ClimateSnapshot,
  WaitOverlapPolicy,
  WalkForwardOptSnapshot,
} from '@/types/equityReport';
import type { JitReportSectionSpec } from '@/lib/jitLayoutEngine';
import type {
  ChapterNarrativeSpec,
  CollateralEdge,
  ExhibitNarrativeSlot,
  NarrativeChapterId,
} from '@/lib/chapterNarrativeEngine';
import type { ReportChapterId } from '@/types/equityReport';

/**
 * Mirrors `_KNOB_REGISTRY` in algobrute/services/delta_packet_service.py:46-109.
 * Used strictly as offline fallback in Fixture Preview mode or when /knobs is unreachable.
 */
export const FALLBACK_KNOBS: KnobRegistryEntry[] = [
  {
    knob_id: 'initial_capital',
    label: 'Initial Capital (USD)',
    category: 'capital',
    value_type: 'float',
    default_value: 100_000.0,
    min_value: 1_000.0,
    max_value: 50_000_000.0,
    allowed_values: [],
    requires_rebacktest: true,
    description: 'Starting portfolio cash equity before slippage and fees.',
  },
  {
    knob_id: 'profile',
    label: 'Backtest Depth Profile',
    category: 'engine',
    value_type: 'enum',
    default_value: 'standard',
    allowed_values: ['fast', 'standard', 'thorough'],
    requires_rebacktest: true,
    description: 'Controls CPCV path count, bootstrap draws, and sensitivity depth.',
  },
  {
    knob_id: 'max_wait_bars',
    label: 'Max Entry Wait Bars',
    category: 'execution',
    value_type: 'int',
    default_value: 0,
    min_value: 0.0,
    max_value: 30.0,
    allowed_values: [],
    requires_rebacktest: true,
    description: 'Maximum bars to wait for a pullback/confirmation fill before cancelling.',
  },
  {
    knob_id: 'wait_overlap_policy',
    label: 'Wait Overlap Policy',
    category: 'execution',
    value_type: 'enum',
    default_value: 'IgnoreWhilePending',
    allowed_values: ['IgnoreWhilePending', 'RefreshTimer', 'CancelAndReplace'],
    requires_rebacktest: true,
    description: 'How pending signals behave when a prior wait-order is already active.',
  },
  {
    knob_id: 'validation_simulation_days',
    label: 'Holdout Validation Window (Days)',
    category: 'validation',
    value_type: 'int',
    default_value: 252,
    min_value: 60.0,
    max_value: 1260.0,
    allowed_values: [],
    requires_rebacktest: true,
    description: 'Reserved trailing calendar window held out from discovery CPCV.',
  },
  {
    knob_id: 'blind_hunt',
    label: 'Blind Hunt Mode',
    category: 'governance',
    value_type: 'bool',
    default_value: false,
    allowed_values: [],
    requires_rebacktest: true,
    description: 'Flags repeated exploration against an already-observed holdout window.',
  },
];

const VALID_PROFILES = new Set(['fast', 'standard', 'thorough']);
const VALID_WAIT_POLICIES = new Set<WaitOverlapPolicy>([
  'IgnoreWhilePending',
  'RefreshTimer',
  'CancelAndReplace',
]);

/**
 * Validates knob overrides against BacktestRequest constraints and produces
 * a lineage-linked POST /api/backtest/run payload.
 */
export function buildResubmitRequest(params: {
  baseSummary: BacktestJobSummary;
  basePassportId: string | null;
  knobValues: Record<string, string | number | boolean>;
  blindHunt: boolean;
}): { request?: BacktestRunWithLineageRequest; errors: string[] } {
  const { baseSummary, basePassportId, knobValues, blindHunt } = params;
  const errors: string[] = [];

  const initialCapital = Number(knobValues.initial_capital ?? 100_000);
  if (!Number.isFinite(initialCapital) || initialCapital < 1_000 || initialCapital > 50_000_000) {
    errors.push('initial_capital must be between $1,000 and $50,000,000.');
  }

  const profileRaw = String(knobValues.profile ?? 'standard');
  if (!VALID_PROFILES.has(profileRaw)) {
    errors.push(`profile must be one of fast, standard, thorough (got "${profileRaw}").`);
  }

  const maxWaitBars = Number(knobValues.max_wait_bars ?? 0);
  if (!Number.isInteger(maxWaitBars) || maxWaitBars < 0 || maxWaitBars > 30) {
    errors.push('max_wait_bars must be an integer between 0 and 30.');
  }

  const waitPolicyRaw = String(
    knobValues.wait_overlap_policy ?? 'IgnoreWhilePending',
  ) as WaitOverlapPolicy;
  if (!VALID_WAIT_POLICIES.has(waitPolicyRaw)) {
    errors.push(
      `wait_overlap_policy must be IgnoreWhilePending, RefreshTimer, or CancelAndReplace (got "${waitPolicyRaw}").`,
    );
  }

  const validationDays = Number(knobValues.validation_simulation_days ?? 252);
  if (!Number.isInteger(validationDays) || validationDays < 60 || validationDays > 1260) {
    errors.push('validation_simulation_days must be an integer between 60 and 1260.');
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: [],
    request: {
      strategy_id: baseSummary.strategy_id,
      ticker: baseSummary.ticker,
      start_date: baseSummary.start_date,
      end_date: baseSummary.end_date,
      initial_capital: initialCapital,
      profile: profileRaw as 'fast' | 'standard' | 'thorough',
      validation_simulation_days: validationDays,
      max_wait_bars: maxWaitBars,
      wait_overlap_policy: waitPolicyRaw,
      parent_passport_id: basePassportId,
      parent_run_id: baseSummary.job_id,
      blind_hunt: blindHunt || Boolean(knobValues.blind_hunt),
    },
  };
}

// ---------------------------------------------------------------------------
// Live Backend API wrappers (exact routes in api/routers/backtest.py)
// ---------------------------------------------------------------------------

export async function fetchBacktestKnobs(): Promise<KnobRegistryEntry[]> {
  const res = await apiFetch('/api/backtest/knobs');
  if (!res.ok) {
    throw new HttpError(res.status, await parseApiError(res, 'Failed to fetch knobs'));
  }
  return parseApiJson<KnobRegistryEntry[]>(res);
}

export async function postDeltaPacket(body: DeltaPacketRequest): Promise<DeltaPacket> {
  const res = await apiFetch('/api/backtest/delta-packet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new HttpError(res.status, await parseApiError(res, 'Failed to compute delta packet'));
  }
  return parseApiJson<DeltaPacket>(res);
}

export async function postCompareJobs(body: CompareJobsRequest): Promise<CompareJobsResponse> {
  const res = await apiFetch('/api/backtest/compare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new HttpError(res.status, await parseApiError(res, 'Failed to compare jobs'));
  }
  return parseApiJson<CompareJobsResponse>(res);
}

export async function fetchDiffParent(jobId: string): Promise<DeltaPacket> {
  const res = await apiFetch(`/api/backtest/${jobId}/diff-parent`);
  if (!res.ok) {
    throw new HttpError(res.status, await parseApiError(res, 'Failed to diff parent job'));
  }
  return parseApiJson<DeltaPacket>(res);
}

export async function fetchHoldoutStatus(jobId: string): Promise<HoldoutStatusResponse> {
  const res = await apiFetch(`/api/backtest/${jobId}/holdout-status`);
  if (!res.ok) {
    throw new HttpError(res.status, await parseApiError(res, 'Failed to fetch holdout status'));
  }
  return parseApiJson<HoldoutStatusResponse>(res);
}

export async function postAbandonJob(
  jobId: string,
  lesson: string,
): Promise<AbandonJobResponse> {
  const res = await apiFetch(`/api/backtest/${jobId}/abandon`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lesson }),
  });
  if (!res.ok) {
    throw new HttpError(res.status, await parseApiError(res, 'Failed to abandon job'));
  }
  return parseApiJson<AbandonJobResponse>(res);
}

export async function fetchSetupAttribution(
  jobId: string,
  limit = 500,
): Promise<SetupAttributionResponse> {
  const res = await apiFetch(`/api/backtest/${jobId}/setup-attribution?limit=${limit}`);
  if (!res.ok) {
    throw new HttpError(
      res.status,
      await parseApiError(res, 'Failed to fetch setup attribution'),
    );
  }
  return parseApiJson<SetupAttributionResponse>(res);
}

export async function fetchSensitivityGrid(jobId: string): Promise<SensitivityGridResponse> {
  const res = await apiFetch(`/api/backtest/${jobId}/sensitivity-grid`);
  if (!res.ok) {
    throw new HttpError(
      res.status,
      await parseApiError(res, 'Failed to fetch sensitivity grid'),
    );
  }
  return parseApiJson<SensitivityGridResponse>(res);
}

export async function fetchJobByPassport(passportId: string): Promise<BacktestJobSummary> {
  const res = await apiFetch(`/api/backtest/by-passport/${passportId}`);
  if (!res.ok) {
    throw new HttpError(res.status, await parseApiError(res, 'Failed to fetch job by passport'));
  }
  return parseApiJson<BacktestJobSummary>(res);
}

export async function fetchPassport12CellMatrix(
  passportId: string,
): Promise<Passport12CellMatrix> {
  const res = await apiFetch(`/api/backtest/by-passport/${passportId}/12cell-matrix`);
  if (!res.ok) {
    throw new HttpError(
      res.status,
      await parseApiError(res, 'Failed to fetch 12-cell passport matrix'),
    );
  }
  return parseApiJson<Passport12CellMatrix>(res);
}

/**
 * Normalizes both live engine `BacktestExportReport` responses (`cpcv_analysis`,
 * `bootstrap_analysis`, `monte_carlo_analysis`, `trade_bootstrap_analysis`) and
 * legacy/AB-413 fixture snapshots (`cpcv`, `bootstrap`, `monte_carlo`) into a
 * single `ExportValidationSnapshot` shape while preserving explicit `null` values
 * (MAJ-22).
 */
export function normalizeExportValidationSnapshot(
  raw: unknown,
): ExportValidationSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const meta =
    obj.metadata && typeof obj.metadata === 'object' && !Array.isArray(obj.metadata)
      ? (obj.metadata as ExportValidationSnapshot['metadata'])
      : null;

  const hasKey = (k: string): boolean =>
    Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined;

  const cpcv = hasKey('cpcv')
    ? (obj.cpcv as ExportValidationSnapshot['cpcv'])
    : ((obj.cpcv_analysis as ExportValidationSnapshot['cpcv']) ?? null);
  const bootstrap = hasKey('bootstrap')
    ? (obj.bootstrap as ExportValidationSnapshot['bootstrap'])
    : ((obj.bootstrap_analysis as ExportValidationSnapshot['bootstrap']) ?? null);
  const monteCarlo = hasKey('monte_carlo')
    ? (obj.monte_carlo as ExportValidationSnapshot['monte_carlo'])
    : ((obj.monte_carlo_analysis as ExportValidationSnapshot['monte_carlo']) ?? null);
  const tradeBootstrap = hasKey('trade_bootstrap')
    ? (obj.trade_bootstrap as ExportValidationSnapshot['trade_bootstrap'])
    : ((obj.trade_bootstrap_analysis as ExportValidationSnapshot['trade_bootstrap']) ?? null);

  return {
    ...(obj as ExportValidationSnapshot),
    job_id:
      (obj.job_id as string | null | undefined) ??
      (meta?.job_id ?? null),
    strategy_id:
      (obj.strategy_id as string | null | undefined) ??
      (meta?.strategy_id ?? null),
    generated_at_utc:
      (obj.generated_at_utc as string | null | undefined) ??
      (meta?.generated_at ?? null),
    metadata: meta,
    executive_summary:
      (obj.executive_summary as ExportValidationSnapshot['executive_summary']) ?? null,
    passport: (obj.passport as ExportValidationSnapshot['passport']) ?? null,
    cpcv,
    bootstrap,
    monte_carlo: monteCarlo,
    trade_bootstrap: tradeBootstrap,
    cpcv_analysis:
      (obj.cpcv_analysis as ExportValidationSnapshot['cpcv_analysis']) ?? null,
    bootstrap_analysis:
      (obj.bootstrap_analysis as ExportValidationSnapshot['bootstrap_analysis']) ?? null,
    monte_carlo_analysis:
      (obj.monte_carlo_analysis as ExportValidationSnapshot['monte_carlo_analysis']) ?? null,
    trade_bootstrap_analysis:
      (obj.trade_bootstrap_analysis as ExportValidationSnapshot['trade_bootstrap_analysis']) ??
      null,
    trade_analytics:
      (obj.trade_analytics as ExportValidationSnapshot['trade_analytics']) ?? null,
    combinatorial_path_audit:
      (obj.combinatorial_path_audit as Record<string, unknown> | null | undefined) ?? null,
    hygiene: (obj.hygiene as Record<string, unknown> | null | undefined) ?? null,
    note: (obj.note as string | null | undefined) ?? null,
  };
}

export async function fetchExportValidation(
  jobId: string,
): Promise<ExportValidationSnapshot | null> {
  try {
    const res = await apiFetch(`/api/backtest/${encodeURIComponent(jobId)}/export`);
    if (!res.ok) return null;
    const raw = await parseApiJson<unknown>(res);
    return normalizeExportValidationSnapshot(raw);
  } catch {
    return null;
  }
}

export async function fetchNullBenchmark(
  jobId: string,
): Promise<NullBenchmarkSnapshot | null> {
  try {
    const res = await apiFetch(`/api/backtest/${encodeURIComponent(jobId)}/null-benchmark`);
    if (!res.ok) return null;
    return await parseApiJson<NullBenchmarkSnapshot>(res);
  } catch {
    return null;
  }
}

export async function fetchWalkForwardOpt(
  jobId: string,
): Promise<WalkForwardOptSnapshot | null> {
  try {
    const res = await apiFetch(`/api/backtest/${encodeURIComponent(jobId)}/walk-forward-opt`);
    if (!res.ok) return null;
    return await parseApiJson<WalkForwardOptSnapshot>(res);
  } catch {
    return null;
  }
}

export async function fetchLiveEquityReportBundle(
  summary: BacktestJobSummary,
): Promise<EquityReportBundle> {
  const jobId = summary.job_id;
  const safeJson = async <T>(url: string): Promise<T | null> => {
    try {
      const res = await apiFetch(url);
      if (!res.ok) return null;
      return await parseApiJson<T>(res);
    } catch {
      return null;
    }
  };

  const safePostJson = async <T>(url: string): Promise<T | null> => {
    try {
      const res = await apiFetch(url, { method: 'POST' });
      if (!res.ok) return null;
      return await parseApiJson<T>(res);
    } catch {
      return null;
    }
  };

  const [
    trades,
    chartData,
    mcFan,
    diagnostics,
    setupAttr,
    sensGrid,
    holdoutStatus,
    passportRes,
    matrix12,
    forwardFan,
    brakeCounterfactual,
    stressEpisodes,
    climateOutlook,
    exportValidation,
    nullBenchmark,
    walkForwardOpt,
  ] = await Promise.all([
    safeJson<EquityTradeRecord[]>(`/api/backtest/${jobId}/trades`),
    safeJson<ExtendedCPCVChartData>(`/api/backtest/${jobId}/chart-data`),
    safeJson<EquityFanPoint[]>(`/api/backtest/${jobId}/mc-fan`),
    safeJson<BacktestDiagnosticsSnapshot>(`/api/backtest/${jobId}/diagnostics`),
    safeJson<SetupAttributionResponse>(`/api/backtest/${jobId}/setup-attribution?limit=500`),
    safeJson<SensitivityGridResponse>(`/api/backtest/${jobId}/sensitivity-grid`),
    safeJson<HoldoutStatusResponse>(`/api/backtest/${jobId}/holdout-status`),
    summary.passport_id
      ? safePostJson<PassportPromotionResponse>(`/api/backtest/${jobId}/promote-to-passport`)
      : Promise.resolve(null),
    summary.passport_id
      ? safeJson<Passport12CellMatrix>(
          `/api/backtest/by-passport/${summary.passport_id}/12cell-matrix`,
        )
      : Promise.resolve(null),
    safeJson<ForwardProjectionFanSnapshot>(`/api/backtest/${jobId}/forward-fan`),
    safeJson<BrakeCounterfactualSnapshot>(`/api/backtest/${jobId}/brake-counterfactual`),
    safeJson<StressEpisodesSnapshot>(`/api/backtest/${jobId}/stress-episodes`),
    safeJson<ClimateOutlookSnapshot>(`/api/backtest/${jobId}/climate-outlook`),
    safeJson<unknown>(`/api/backtest/${jobId}/export`),
    safeJson<NullBenchmarkSnapshot>(`/api/backtest/${jobId}/null-benchmark`),
    safeJson<WalkForwardOptSnapshot>(`/api/backtest/${jobId}/walk-forward-opt`),
  ]);

  let passport: StrategyPassportSnapshot | null = null;
  if (passportRes?.passport_json) {
    try {
      passport = JSON.parse(passportRes.passport_json) as StrategyPassportSnapshot;
    } catch {
      passport = null;
    }
  }

  return {
    dataSource: 'live',
    summary,
    passport,
    trades: trades ?? [],
    chartData,
    mcFan: mcFan ?? [],
    diagnostics,
    setupAttribution: setupAttr?.entries ?? [],
    setupAttributionTotal: setupAttr?.total_available ?? null,
    sensitivityGrid: sensGrid,
    matrix12,
    holdoutSummary: null,
    receiptStrategy: null,
    receipt: null,
    holdoutStatus,
    forwardFan,
    brakeCounterfactual,
    stressEpisodes,
    climateOutlook,
    exportValidation: normalizeExportValidationSnapshot(exportValidation),
    nullBenchmark,
    walkForwardOpt,
  };
}

// ---------------------------------------------------------------------------
// Live JIT Section Persistence CRUD (404 / network-error tolerant)
// ---------------------------------------------------------------------------

function isValidLiveJitSection(value: unknown): value is JitReportSectionSpec {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    typeof v.question === 'string' &&
    Array.isArray(v.blocks) &&
    v.blocks.length > 0
  );
}

/**
 * Fetches persisted Option A JIT sections owned by the caller for a live job.
 * Returns `null` when the backend route returns 404/non-OK or is unreachable
 * so callers can cleanly keep local fallback persistence.
 */
export async function fetchLiveJitSections(
  jobId: string,
): Promise<JitReportSectionSpec[] | null> {
  try {
    const res = await apiFetch(
      `/api/backtest/${encodeURIComponent(jobId)}/jit-sections`,
    );
    if (!res.ok) return null;
    const parsed: unknown = await res.json();
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter(isValidLiveJitSection)
      .map((section) => ({ ...section, source: 'live_api' as const }));
  } catch {
    return null;
  }
}

/**
 * Generates and persists an Option A JIT section via the live backend API.
 * Returns `null` on 404/non-OK/network errors so callers can transparently fall
 * back to deterministic Tier A local computation.
 */
export async function createLiveJitSection(
  jobId: string,
  payload: CreateLiveJitSectionPayload,
): Promise<JitReportSectionSpec | null> {
  const chapterId =
    payload.chapter_id ?? payload.chapter_scope ?? payload.chapterScope ?? 0;
  try {
    const body: Record<string, unknown> = {
      chapter_id: chapterId,
      question: payload.question,
    };
    if (payload.use_llm !== undefined) body.use_llm = payload.use_llm;
    if (payload.seed !== undefined) body.seed = payload.seed;

    const res = await apiFetch(
      `/api/backtest/${encodeURIComponent(jobId)}/jit-section`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) return null;
    const parsed: unknown = await res.json();
    if (!isValidLiveJitSection(parsed)) return null;
    return { ...parsed, source: 'live_api' };
  } catch {
    return null;
  }
}

/**
 * Updates pin / pop-out state on a persisted live JIT section.
 * Returns the updated section on 2xx, or `null` on 404/non-OK/network error.
 */
export async function patchLiveJitSection(
  jobId: string,
  sectionId: string,
  patch: PatchLiveJitSectionPayload,
): Promise<JitReportSectionSpec | null> {
  const body: Record<string, boolean> = {};
  if (patch.pinned !== undefined) body.pinned = patch.pinned;
  const poppedOut =
    patch.popped_out !== undefined ? patch.popped_out : patch.poppedOut;
  if (poppedOut !== undefined) body.popped_out = poppedOut;

  try {
    const res = await apiFetch(
      `/api/backtest/${encodeURIComponent(jobId)}/jit-sections/${encodeURIComponent(sectionId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) return null;
    const parsed: unknown = await res.json();
    if (!isValidLiveJitSection(parsed)) return null;
    return { ...parsed, source: 'live_api' };
  } catch {
    return null;
  }
}

/**
 * Deletes a persisted live JIT section.
 * Returns `true` on 2xx (e.g. 204 No Content), `false` on 404/non-OK/network error.
 */
export async function deleteLiveJitSection(
  jobId: string,
  sectionId: string,
): Promise<boolean> {
  try {
    const res = await apiFetch(
      `/api/backtest/${encodeURIComponent(jobId)}/jit-sections/${encodeURIComponent(sectionId)}`,
      { method: 'DELETE' },
    );
    return res.ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Live Chapter Narrative API Client (404 / network-error tolerant)
// ---------------------------------------------------------------------------

/**
 * Canonical mapping from all 45 backend `CHAPTER_COLLATERAL_GRAPH` exhibit IDs
 * (`algobrute.annotation.templates.chapter_narrative`) to frontend DOM anchor IDs
 * (`EXHIBIT_ANCHORS_BY_CHAPTER`).
 */
export const BACKEND_TO_FRONTEND_EXHIBIT_IDS: Record<string, readonly string[]> = {
  // Chapter 1 (7)
  hero_equity: ['ch1_equity_drawdown'],
  risk_scorecard: ['ch1_risk_scorecard'],
  monthly_rhythm: ['ch1_monthly_rhythm'],
  trade_waterfall: ['ch1_trade_waterfall'],
  drop_best_k: ['ch1_drop_best_k'],
  gate_dumbbell: ['ch1_gate_clearance'],
  deployment_ladder: ['ch1_deployment_ladder'],
  // Chapter 2 (2)
  strategy_dna: ['ch2_strategy_dna'],
  worked_trade: ['ch2_worked_trade'],
  // Chapter 3 (6)
  crash_replays: ['ch3_crash_replay'],
  regime_ci_table: ['ch3_regime_table'],
  regime_violins: ['ch3_regime_violins'],
  matrix_12cell: ['ch3_matrix12'],
  climate_mix: ['ch3_climate_outlook'],
  regime_banded_equity: ['ch3_price_equity_regimes'],
  // Chapter 4 (9)
  discovery_holdout_strip: ['ch4_discovery_holdout'],
  bootstrap_ci_bar: ['ch4_bootstrap_ci'],
  dsr_decay: ['ch4_dsr_decay'],
  param_stability_3d: ['ch4_param_surface'],
  cpcv_splits: ['ch4_cpcv_splits'],
  tail_ribbon: ['ch4_tail_ribbon'],
  trade_histogram_kde: ['ch4_trade_portrait'],
  normal_qq: ['ch4_normal_qq'],
  daily_tail_vs_bell: ['ch4_tail_histogram'],
  // Chapter 5 (6)
  cost_waterfall: ['ch5_cost_bridge'],
  mae_mfe_scatter: ['ch5_mae_mfe'],
  holding_anatomy: ['ch5_holding_period'],
  exit_reasons: ['ch5_exit_reasons'],
  setup_funnel: ['ch5_setup_funnel'],
  trade_ledger: ['ch5_trade_ledger'],
  // Chapter 6 (5)
  sizing_desk: ['ch6_capacity_kelly'],
  impact_scaling: ['ch6_capital_curve'],
  kelly_table: ['ch6_capacity_kelly'],
  shock_breaking_point: ['ch6_shock_breaking'],
  risk_cushion_3d: ['ch6_risk_cushion'],
  // Chapter 7 (6)
  holdout_replay: ['ch7_replay_cockpit'],
  guardrail_meters: ['ch7_replay_cockpit'],
  cusum_sprt: ['ch7_cusum', 'ch7_sprt'],
  rolling_drift_psi: ['ch7_rolling_drift', 'ch7_psi'],
  brake_counterfactual: ['ch7_brake_counterfactual'],
  forward_fan_3y: ['ch7_forward_fan'],
  // Chapter 8 (4)
  peer_frontier: ['ch8_frontier_lorenz'],
  lorenz_gini: ['ch8_frontier_lorenz'],
  mbb_peer_diff: ['ch8_metric_deltas'],
  soak_cutover_gate: ['ch8_governance_handoff'],
};

const SECONDARY_BACKEND_EXHIBITS = new Set([
  'sizing_desk',
  'guardrail_meters',
  'lorenz_gini',
]);

const FRONTEND_EXHIBIT_META: Record<
  string,
  { chapter: NarrativeChapterId; label: string }
> = {
  // Chapter 1
  ch1_equity_drawdown: { chapter: 1, label: 'Ch. 1 · Growth & Drawdown' },
  ch1_gate_clearance: { chapter: 1, label: 'Ch. 1 · Evidence Gate Clearance' },
  ch1_risk_scorecard: { chapter: 1, label: 'Ch. 1 · 10-KPI Scorecard' },
  ch1_monthly_rhythm: { chapter: 1, label: 'Ch. 1 · Monthly Return Rhythm' },
  ch1_trade_waterfall: { chapter: 1, label: 'Ch. 1 · Trade Waterfall' },
  ch1_drop_best_k: { chapter: 1, label: 'Ch. 1 · Drop-Best-k Stress' },
  ch1_deployment_ladder: { chapter: 1, label: 'Ch. 1 · Deployment Ladder' },
  // Chapter 2
  ch2_strategy_dna: { chapter: 2, label: 'Ch. 2 · Strategy DNA' },
  ch2_worked_trade: { chapter: 2, label: 'Ch. 2 · Worked Median Trade' },
  // Chapter 3
  ch3_crash_replay: { chapter: 3, label: 'Ch. 3 · Crash Protection Replay' },
  ch3_regime_table: { chapter: 3, label: 'Ch. 3 · Entry Regime Table' },
  ch3_regime_violins: { chapter: 3, label: 'Ch. 3 · Return Violins & IQR' },
  ch3_climate_outlook: { chapter: 3, label: 'Ch. 3 · Climate-Mix Expectancy' },
  ch3_matrix12: { chapter: 3, label: 'Ch. 3 · 12-Cell Regime Matrix' },
  ch3_price_equity_regimes: { chapter: 3, label: 'Ch. 3 · Four Stress Regimes' },
  // Chapter 4
  ch4_discovery_holdout: { chapter: 4, label: 'Ch. 4 · Discovery → Holdout' },
  ch4_bootstrap_ci: { chapter: 4, label: 'Ch. 4 · Bootstrap 95% CI' },
  ch4_dsr_decay: { chapter: 4, label: 'Ch. 4 · DSR Trial Decay' },
  ch4_equity_fan: { chapter: 4, label: 'Ch. 4 · In-Period Equity Fan' },
  ch4_param_surface: { chapter: 4, label: 'Ch. 4 · Parameter Sensitivity Grid' },
  ch4_cpcv_splits: { chapter: 4, label: 'Ch. 4 · CPCV Split Dispersion' },
  ch4_tail_ribbon: { chapter: 4, label: 'Ch. 4 · Return Distribution Ribbon' },
  ch4_trade_portrait: { chapter: 4, label: 'Ch. 4 · Trade Return Portrait' },
  ch4_normal_qq: { chapter: 4, label: 'Ch. 4 · Normal Q-Q Tail Check' },
  ch4_tail_histogram: { chapter: 4, label: 'Ch. 4 · Tail Risk Histogram' },
  // Chapter 5
  ch5_cost_bridge: { chapter: 5, label: 'Ch. 5 · Gross-to-Net Cost Bridge' },
  ch5_mae_mfe: { chapter: 5, label: 'Ch. 5 · MAE vs. MFE Scatter' },
  ch5_holding_period: { chapter: 5, label: 'Ch. 5 · Holding-Period Anatomy' },
  ch5_stop_target: { chapter: 5, label: 'Ch. 5 · Stop / Target Preview' },
  ch5_setup_funnel: { chapter: 5, label: 'Ch. 5 · Setup-to-Fill Funnel' },
  ch5_exit_reasons: { chapter: 5, label: 'Ch. 5 · Exit Reasons' },
  ch5_long_short: { chapter: 5, label: 'Ch. 5 · Long vs. Short Split' },
  ch5_trade_ledger: { chapter: 5, label: 'Ch. 5 · Executed Trade Ledger' },
  // Chapter 6
  ch6_capital_curve: { chapter: 6, label: 'Ch. 6 · Capital Scaling Curve' },
  ch6_capacity_kelly: { chapter: 6, label: 'Ch. 6 · Capacity vs. Kelly Sizing' },
  ch6_shock_breaking: { chapter: 6, label: 'Ch. 6 · Shock Breaking Point' },
  ch6_risk_cushion: { chapter: 6, label: 'Ch. 6 · 3D Risk Cushion' },
  // Chapter 7
  ch7_replay_cockpit: { chapter: 7, label: 'Ch. 7 · Causal Replay Cockpit' },
  ch7_cusum: { chapter: 7, label: 'Ch. 7 · CUSUM Drift Monitor' },
  ch7_sprt: { chapter: 7, label: 'Ch. 7 · SPRT Likelihood Ratio' },
  ch7_rolling_drift: { chapter: 7, label: 'Ch. 7 · Rolling Drift' },
  ch7_psi: { chapter: 7, label: 'Ch. 7 · Regime PSI Monitor' },
  ch7_brake_counterfactual: { chapter: 7, label: 'Ch. 7 · Live-Brake Counterfactual' },
  ch7_edge_decay: { chapter: 7, label: 'Ch. 7 · Auto-Brake Simulator' },
  ch7_forward_fan: { chapter: 7, label: 'Ch. 7 · 3-Year Forward Fan' },
  // Chapter 8
  ch8_frontier_lorenz: { chapter: 8, label: 'Ch. 8 · Frontier & Lorenz' },
  ch8_metric_deltas: { chapter: 8, label: 'Ch. 8 · Aligned Metric Deltas' },
  ch8_trade_diff: { chapter: 8, label: 'Ch. 8 · Matched Trade Diff' },
  ch8_gate_flips: { chapter: 8, label: 'Ch. 8 · Gate Flips & Parameters' },
  ch8_governance_handoff: { chapter: 8, label: 'Ch. 8 · Promotion Gates & Sign-Off' },
};

function dedupeCollateralLinks(
  links: readonly CollateralEdge[],
  sourceFrontendId: string,
): CollateralEdge[] {
  const seen = new Set<string>();
  const out: CollateralEdge[] = [];
  for (const edge of links) {
    if (!edge.targetAnchor || edge.targetAnchor === sourceFrontendId) continue;
    const key = `${edge.targetChapter}:${edge.targetAnchor}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(edge);
  }
  return out;
}

function resolveCollateralRef(
  rawRef: unknown,
  sourceFrontendId: string,
): CollateralEdge | null {
  if (typeof rawRef !== 'string' || !rawRef.trim()) return null;
  const trimmed = rawRef.trim();
  const mappedTargets = BACKEND_TO_FRONTEND_EXHIBIT_IDS[trimmed];
  const targetAnchor = mappedTargets?.[0] ?? trimmed;
  if (targetAnchor === sourceFrontendId) return null;
  const meta = FRONTEND_EXHIBIT_META[targetAnchor];
  if (!meta) return null;
  return {
    label: meta.label,
    targetChapter: meta.chapter,
    targetAnchor,
  };
}

function normalizeCollateralEdge(raw: unknown): CollateralEdge | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const label = typeof r.label === 'string' ? r.label : '';
  const targetChapterRaw = r.targetChapter ?? r.target_chapter;
  const rawAnchor =
    typeof r.targetAnchor === 'string'
      ? r.targetAnchor
      : typeof r.target_anchor === 'string'
        ? r.target_anchor
        : '';
  const mappedTargets = BACKEND_TO_FRONTEND_EXHIBIT_IDS[rawAnchor];
  const targetAnchor = mappedTargets?.[0] ?? rawAnchor;
  const meta = FRONTEND_EXHIBIT_META[targetAnchor];
  const chNum = Number(targetChapterRaw ?? meta?.chapter);
  const resolvedLabel = label || meta?.label || '';
  if (
    !resolvedLabel ||
    !targetAnchor ||
    !Number.isInteger(chNum) ||
    chNum < 1 ||
    chNum > 8
  ) {
    return null;
  }
  const validRelations = new Set([
    'corroborates',
    'constrains',
    'explains',
    'stress_tests',
    'gates',
  ]);
  const relation =
    typeof r.relation === 'string' && validRelations.has(r.relation)
      ? (r.relation as CollateralEdge['relation'])
      : undefined;
  return {
    label: resolvedLabel,
    targetChapter: chNum as ReportChapterId,
    targetAnchor,
    ...(relation ? { relation } : {}),
  };
}

interface NormalizedBackendExhibitEntry {
  rawBackendId: string;
  slot: ExhibitNarrativeSlot;
}

function normalizeExhibitSlot(raw: unknown): NormalizedBackendExhibitEntry[] {
  if (!raw || typeof raw !== 'object') return [];
  const r = raw as Record<string, unknown>;
  const rawId = typeof r.exhibit_id === 'string' ? r.exhibit_id.trim() : '';
  const exhibit_title =
    typeof r.exhibit_title === 'string' && r.exhibit_title.trim()
      ? r.exhibit_title
      : rawId;
  const setup = typeof r.setup === 'string' ? r.setup : '';
  const reading = typeof r.reading === 'string' ? r.reading : '';
  const cross_reference =
    typeof r.cross_reference === 'string' ? r.cross_reference : '';
  if (!rawId || !setup || !reading || !cross_reference) return [];

  const targetFrontendIds = BACKEND_TO_FRONTEND_EXHIBIT_IDS[rawId] ?? [rawId];

  const rawStructuredLinks = Array.isArray(r.collateralLinks)
    ? r.collateralLinks
    : Array.isArray(r.collateral_links)
      ? r.collateral_links
      : [];
  const structuredLinks = rawStructuredLinks
    .map(normalizeCollateralEdge)
    .filter((item): item is CollateralEdge => item !== null);

  const rawRefs = Array.isArray(r.collateral_refs) ? r.collateral_refs : [];

  return targetFrontendIds.map((frontendId) => {
    const resolvedRefs = rawRefs
      .map((ref) => resolveCollateralRef(ref, frontendId))
      .filter((item): item is CollateralEdge => item !== null);
    const collateralLinks = dedupeCollateralLinks(
      [...structuredLinks, ...resolvedRefs],
      frontendId,
    );
    return {
      rawBackendId: rawId,
      slot: {
        exhibit_id: frontendId,
        exhibit_title,
        setup,
        reading,
        cross_reference,
        collateralLinks,
      },
    };
  });
}

/**
 * Safely merges a hydrated `liveSpec` over deterministic `localSpec`:
 * - Preserves `localSlot` intact for any unmapped / frontend-only exhibits
 *   (e.g. `ch4_equity_fan`, `ch5_stop_target`, `ch5_long_short`, `ch7_edge_decay`,
 *   `ch8_trade_diff`, `ch8_gate_flips`).
 * - Preserves `localSlot.collateralLinks` when a live slot supplies no resolved links.
 * - Preserves `strategy_id`, `ticker`, and `next_chapter_bridge` when omitted or null.
 */
export function mergeChapterNarrative(
  localSpec: ChapterNarrativeSpec,
  liveSpec: ChapterNarrativeSpec,
): ChapterNarrativeSpec {
  const mergedExhibits: Record<string, ExhibitNarrativeSlot> = {};
  for (const anchor of localSpec.exhibit_order) {
    const localSlot = localSpec.exhibits[anchor];
    const liveSlot = liveSpec.exhibits[anchor];
    if (localSlot && liveSlot) {
      mergedExhibits[anchor] = {
        ...localSlot,
        ...liveSlot,
        exhibit_id: anchor,
        exhibit_title: liveSlot.exhibit_title || localSlot.exhibit_title,
        setup: liveSlot.setup || localSlot.setup,
        reading: liveSlot.reading || localSlot.reading,
        cross_reference: liveSlot.cross_reference || localSlot.cross_reference,
        collateralLinks:
          liveSlot.collateralLinks.length > 0
            ? liveSlot.collateralLinks
            : localSlot.collateralLinks,
      };
    } else if (localSlot) {
      mergedExhibits[anchor] = localSlot;
    } else if (liveSlot) {
      mergedExhibits[anchor] = liveSlot;
    }
  }
  for (const [id, slot] of Object.entries(liveSpec.exhibits)) {
    if (!mergedExhibits[id]) {
      mergedExhibits[id] = slot;
    }
  }

  return {
    ...localSpec,
    strategy_id: liveSpec.strategy_id || localSpec.strategy_id,
    ticker: liveSpec.ticker || localSpec.ticker,
    source: 'live_api',
    exhibits: mergedExhibits,
    exhibit_order: [...localSpec.exhibit_order],
    chapter_synthesis: liveSpec.chapter_synthesis || localSpec.chapter_synthesis,
    next_chapter_bridge: liveSpec.next_chapter_bridge || localSpec.next_chapter_bridge,
    next_chapter_id: liveSpec.next_chapter_id ?? localSpec.next_chapter_id,
  };
}

/**
 * Fetches an optional server-generated Chapter Narrative (`GET /api/backtest/{jobId}/chapter-narrative/{chapterId}`).
 * Translates backend Pydantic `ChapterNarrativeSpec` exhibit IDs and `collateral_refs`
 * into canonical frontend anchors & typed `collateralLinks`.
 * Strictly 404/network-error tolerant: returns `null` on any failure so local
 * deterministic `buildChapterNarrative` renders seamlessly without blocking.
 */
export async function fetchLiveChapterNarrative(
  jobId: string,
  chapterId: NarrativeChapterId,
  useLlm = false,
): Promise<ChapterNarrativeSpec | null> {
  try {
    const query = useLlm ? '?use_llm=true' : '';
    const res = await apiFetch(
      `/api/backtest/${encodeURIComponent(jobId)}/chapter-narrative/${chapterId}${query}`,
    );
    if (!res.ok) return null;
    const parsed: unknown = await res.json();
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const synthesis =
      typeof obj.chapter_synthesis === 'string' ? obj.chapter_synthesis : '';
    const nextBridge =
      typeof obj.next_chapter_bridge === 'string' ? obj.next_chapter_bridge : '';
    if (!synthesis) return null;

    const rawExhibits = obj.exhibits;
    const entries: NormalizedBackendExhibitEntry[] = [];
    if (Array.isArray(rawExhibits)) {
      for (const item of rawExhibits) {
        entries.push(...normalizeExhibitSlot(item));
      }
    } else if (rawExhibits && typeof rawExhibits === 'object') {
      for (const val of Object.values(rawExhibits as Record<string, unknown>)) {
        entries.push(...normalizeExhibitSlot(val));
      }
    }
    if (entries.length === 0) return null;

    const exhibits: Record<string, ExhibitNarrativeSlot> = {};
    const exhibit_order: string[] = [];
    for (const { rawBackendId, slot } of entries) {
      const existing = exhibits[slot.exhibit_id];
      if (!existing) {
        exhibits[slot.exhibit_id] = slot;
        exhibit_order.push(slot.exhibit_id);
      } else if (SECONDARY_BACKEND_EXHIBITS.has(rawBackendId)) {
        exhibits[slot.exhibit_id] = {
          ...existing,
          collateralLinks: dedupeCollateralLinks(
            [...existing.collateralLinks, ...slot.collateralLinks],
            slot.exhibit_id,
          ),
        };
      } else {
        exhibits[slot.exhibit_id] = {
          ...slot,
          collateralLinks: dedupeCollateralLinks(
            [...slot.collateralLinks, ...existing.collateralLinks],
            slot.exhibit_id,
          ),
        };
      }
    }

    const nextChRaw = obj.next_chapter_id;
    const next_chapter_id =
      typeof nextChRaw === 'number' && nextChRaw >= 1 && nextChRaw <= 8
        ? (nextChRaw as ReportChapterId)
        : chapterId < 8
          ? ((chapterId + 1) as ReportChapterId)
          : 1;

    return {
      chapter_id: chapterId,
      strategy_id: typeof obj.strategy_id === 'string' ? obj.strategy_id : '',
      ticker: typeof obj.ticker === 'string' ? obj.ticker : '',
      source: 'live_api',
      exhibits,
      exhibit_order,
      chapter_synthesis: synthesis,
      next_chapter_bridge: nextBridge,
      next_chapter_id,
    };
  } catch {
    return null;
  }
}

export async function postRunBacktestWithLineage(
  req: BacktestRunWithLineageRequest,
): Promise<BacktestJobId> {
  const res = await apiFetch('/api/backtest/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!res.ok) {
    throw new HttpError(res.status, await parseApiError(res, 'Failed to resubmit backtest'));
  }
  return parseApiJson<BacktestJobId>(res);
}

// ---------------------------------------------------------------------------
// AB-413 Fixture Preview Loader (/public/fixtures/ab413/)
// ---------------------------------------------------------------------------

interface RawColumnarV25Climate {
  schema_version?: string | null;
  ticker?: string | null;
  as_of_date?: string | null;
  current_cell?: string | null;
  market_regime?: string | (string | null)[] | null;
  stress_level?: string | (string | null)[] | null;
  transition_phase?: string | (string | null)[] | null;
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

/**
 * Hydrates columnar `v25_climate.json` payloads (`dates[]`, `market_regime[]`,
 * `stress_level[]`, `transition_phase[]`, `p01_10d[]`, `latest_state`) into
 * normalized `V25ClimateSnapshot` objects while remaining backward-compatible
 * with pre-hydrated `series[]` snapshots.
 */
export function hydrateV25Climate(
  raw: RawColumnarV25Climate | V25ClimateSnapshot | null | undefined,
): V25ClimateSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;

  const r = raw as RawColumnarV25Climate;
  const latest = r.latest_state ?? null;

  let series: V25ClimateSeriesPoint[] | null = Array.isArray(r.series) ? r.series : null;
  if (!series && Array.isArray(r.dates)) {
    const marketArr = Array.isArray(r.market_regime) ? r.market_regime : [];
    const stressArr = Array.isArray(r.stress_level) ? r.stress_level : [];
    const phaseArr = Array.isArray(r.transition_phase) ? r.transition_phase : [];
    const p01Arr = Array.isArray(r.p01_10d) ? r.p01_10d : [];

    series = r.dates.map((date, idx) => {
      const m = typeof marketArr[idx] === 'string' ? marketArr[idx] : null;
      const s = typeof stressArr[idx] === 'string' ? stressArr[idx] : null;
      const p = typeof phaseArr[idx] === 'string' ? phaseArr[idx] : null;
      const hRaw = p01Arr[idx];
      const h = typeof hRaw === 'number' && Number.isFinite(hRaw) ? hRaw : null;
      const cellKey = m && s ? `${m}.${s}` : (m ?? s ?? null);
      return {
        date: String(date),
        market_regime: m,
        stress_level: s,
        cell_key: cellKey,
        transition_phase: p,
        hazard_p01: h,
      };
    });
  }

  const lastPoint = series && series.length > 0 ? series[series.length - 1] : null;
  const scalarMarketRegime =
    typeof r.market_regime === 'string'
      ? r.market_regime
      : (latest?.market_regime ?? lastPoint?.market_regime ?? null);
  const scalarStressLevel =
    typeof r.stress_level === 'string'
      ? r.stress_level
      : (latest?.stress_level ?? lastPoint?.stress_level ?? null);
  const scalarTransitionPhase =
    typeof r.transition_phase === 'string'
      ? r.transition_phase
      : (latest?.transition_phase ?? lastPoint?.transition_phase ?? null);

  const currentCell =
    r.current_cell ??
    latest?.composite_key ??
    (scalarMarketRegime && scalarStressLevel
      ? `${scalarMarketRegime}.${scalarStressLevel}`
      : (lastPoint?.cell_key ?? null));

  const latestP01 =
    typeof latest?.p01_10d === 'number' && Number.isFinite(latest.p01_10d)
      ? latest.p01_10d
      : null;
  const hazardP01 =
    typeof r.hazard_p01 === 'number' && Number.isFinite(r.hazard_p01)
      ? r.hazard_p01
      : (latestP01 ?? lastPoint?.hazard_p01 ?? null);

  const transitionMatrix = r.transition_matrix ?? r.empirical_transition_matrix ?? null;

  return {
    ...r,
    as_of_date: r.as_of_date ?? latest?.date ?? lastPoint?.date ?? null,
    current_cell: currentCell,
    market_regime: scalarMarketRegime,
    stress_level: scalarStressLevel,
    transition_phase: scalarTransitionPhase,
    hazard_p01: hazardP01,
    transition_matrix: transitionMatrix,
    series,
    note: r.note ?? r.label ?? null,
  };
}

export async function fetchAB413Receipt(): Promise<AB413Receipt> {
  const res = await fetch('/fixtures/ab413/ab413_receipt.json');
  if (!res.ok) {
    throw new Error(`Failed to load AB-413 fixture receipt (${res.status})`);
  }
  return (await res.json()) as AB413Receipt;
}

export async function fetchAB413Bundle(strategyId: string): Promise<EquityReportBundle> {
  const base = `/fixtures/ab413/${encodeURIComponent(strategyId)}`;
  const load = async <T>(file: string): Promise<T> => {
    const res = await fetch(`${base}/${file}`);
    if (!res.ok) {
      throw new Error(`Failed to load fixture ${strategyId}/${file} (${res.status})`);
    }
    return (await res.json()) as T;
  };
  const loadOptional = async <T>(file: string): Promise<T | null> => {
    try {
      const res = await fetch(`${base}/${file}`);
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  };

  const [
    receipt,
    summary,
    passport,
    trades,
    chartData,
    mcFan,
    diagnostics,
    setupAttribution,
    sensitivityGrid,
    matrix12,
    holdoutSummary,
    dailyReturns,
    v25ClimateRaw,
    holdoutReplay,
    stressBranches,
    forwardFan,
    brakeCounterfactual,
    stressEpisodes,
    climateOutlook,
    exportValidation,
    nullBenchmark,
    walkForwardOpt,
  ] = await Promise.all([
    fetchAB413Receipt(),
    load<BacktestJobSummary>('by_passport.json'),
    load<StrategyPassportSnapshot>('passport.json'),
    load<EquityTradeRecord[]>('trades.json'),
    load<ExtendedCPCVChartData>('chart_data.json'),
    load<EquityFanPoint[]>('mc_fan.json'),
    load<BacktestDiagnosticsSnapshot>('diagnostics.json'),
    load<SetupAttributionEntry[]>('setup_attribution.json'),
    load<SensitivityGridData>('sensitivity_grid.json'),
    loadOptional<Passport12CellMatrix>('passport_12cell_matrix.json'),
    load<HoldoutSummarySnapshot>('holdout_summary.json'),
    loadOptional<DailyReturnPoint[]>('daily_returns.json'),
    loadOptional<RawColumnarV25Climate>('v25_climate.json'),
    loadOptional<HoldoutReplaySnapshot>('holdout_replay.json'),
    loadOptional<StressBranchesSnapshot>('stress_branches.json'),
    loadOptional<ForwardProjectionFanSnapshot>('forward_fan.json'),
    loadOptional<BrakeCounterfactualSnapshot>('brake_counterfactual.json'),
    loadOptional<StressEpisodesSnapshot>('stress_episodes.json'),
    loadOptional<ClimateOutlookSnapshot>('climate_outlook.json'),
    loadOptional<unknown>('export_validation.json'),
    loadOptional<NullBenchmarkSnapshot>('null_benchmark.json'),
    loadOptional<WalkForwardOptSnapshot>('walk_forward_opt.json'),
  ]);

  const v25Climate = hydrateV25Climate(v25ClimateRaw);

  const receiptStrategy =
    receipt.strategies.find((s) => s.strategy_id === strategyId) ?? null;

  const setupAttributionTotal =
    receiptStrategy?.setup_attributions ??
    diagnostics?.output_summary?.setup_attributions ??
    null;

  const syntheticHoldoutStatus: HoldoutStatusResponse = {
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
  };

  return {
    dataSource: 'fixture',
    summary,
    passport,
    trades,
    chartData,
    mcFan,
    diagnostics,
    setupAttribution,
    setupAttributionTotal,
    sensitivityGrid,
    matrix12,
    holdoutSummary,
    receiptStrategy,
    receipt,
    holdoutStatus: syntheticHoldoutStatus,
    dailyReturns,
    v25Climate,
    holdoutReplay,
    stressBranches,
    forwardFan,
    brakeCounterfactual,
    stressEpisodes,
    climateOutlook,
    exportValidation: normalizeExportValidationSnapshot(exportValidation),
    nullBenchmark,
    walkForwardOpt,
  };
}

export async function fetchAllAB413Bundles(): Promise<EquityReportBundle[]> {
  const receipt = await fetchAB413Receipt();
  return Promise.all(receipt.strategies.map((s) => fetchAB413Bundle(s.strategy_id)));
}
