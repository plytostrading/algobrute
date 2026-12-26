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
  CompareJobsRequest,
  CompareJobsResponse,
  DeltaPacket,
  DeltaPacketRequest,
  EquityReportBundle,
  EquityTradeRecord,
  HoldoutStatusResponse,
  HoldoutSummarySnapshot,
  KnobRegistryEntry,
  Passport12CellMatrix,
  SensitivityGridData,
  SensitivityGridResponse,
  SetupAttributionEntry,
  SetupAttributionResponse,
  StrategyPassportSnapshot,
  WaitOverlapPolicy,
} from '@/types/equityReport';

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
  };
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
    load<Passport12CellMatrix>('passport_12cell_matrix.json').catch(() => null),
    load<HoldoutSummarySnapshot>('holdout_summary.json'),
  ]);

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
  };
}

export async function fetchAllAB413Bundles(): Promise<EquityReportBundle[]> {
  const receipt = await fetchAB413Receipt();
  return Promise.all(receipt.strategies.map((s) => fetchAB413Bundle(s.strategy_id)));
}
