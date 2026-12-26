import { apiFetch, HttpError, parseApiError, parseApiJson } from '@/lib/api';
import type {
  BacktestJobId,
  BacktestJobSummary,
  CPCVChartData,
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
  ForwardProjectionFanSnapshot,
  HoldoutReplaySnapshot,
  HoldoutStatusResponse,
  HoldoutSummarySnapshot,
  KnobRegistryEntry,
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
} from '@/types/equityReport';
import type { JitReportSectionSpec } from '@/lib/jitLayoutEngine';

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
  ] = await Promise.all([
    safeJson<EquityTradeRecord[]>(`/api/backtest/${jobId}/trades`),
    safeJson<CPCVChartData>(`/api/backtest/${jobId}/chart-data`),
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
  ] = await Promise.all([
    fetchAB413Receipt(),
    load<BacktestJobSummary>('by_passport.json'),
    load<StrategyPassportSnapshot>('passport.json'),
    load<EquityTradeRecord[]>('trades.json'),
    load<CPCVChartData>('chart_data.json'),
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
  };
}

export async function fetchAllAB413Bundles(): Promise<EquityReportBundle[]> {
  const receipt = await fetchAB413Receipt();
  return Promise.all(receipt.strategies.map((s) => fetchAB413Bundle(s.strategy_id)));
}
