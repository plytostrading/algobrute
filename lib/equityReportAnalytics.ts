/**
 * Pure quantitative analytics module for the Equity Report (Chapters 3–8).
 *
 * Strict invariants:
 *   - Zero React imports (DOM- and framework-independent).
 *   - Zero `Date.now()` and zero `Math.random()` (100% deterministic).
 *   - Never references or exposes `SetupAttributionEntry.opportunity_id`
 *     (exceeds JS Number.MAX_SAFE_INTEGER).
 *   - Never double-counts `entry_fees_usd + exit_fees_usd` on top of Tier 0–2.
 */

import type {
  CPCVChartData,
  EquityCurvePoint,
  EquityFanPoint,
  MarketPricePoint,
  Regime,
} from '@/types/api';
import type {
  BotImpactSummary,
  ClimateOutlookSnapshot,
  DailyReturnPoint,
  DeltaPacket,
  EquityReportBundle,
  EquityTradeRecord,
  ExportValidationBootstrap,
  ExportValidationSnapshot,
  ExtendedCPCVChartData,
  GateCheckRow,
  GateFlip,
  HoldoutReplaySnapshot,
  HoldoutSummarySnapshot,
  MetricDelta,
  Passport12CellEntry,
  Passport12CellMatrix,
  ReportChapterId,
  SensitivityGridData,
  SetupAttributionEntry,
  StrategyPassportSnapshot,
  TradeDiffSummary,
  V25ClimateSnapshot,
  WalkForwardOptBundle,
  WalkForwardOptRunResult,
  WalkForwardOptSnapshot,
  WalkForwardParameterDrift,
} from '@/types/equityReport';

// ---------------------------------------------------------------------------
// Core Types & Palettes (Okabe-Ito colorblind-safe + Viridis)
// ---------------------------------------------------------------------------

export type AnyCPCVChartData = ExtendedCPCVChartData | CPCVChartData;

export type Interval = readonly [number, number];
export type RegimeId = 0 | 1 | 2 | 3;

export interface DatedValue {
  date: string;
  value: number;
}

export interface RegimePaletteEntry {
  color: string;
  name: 'CALM' | 'NORMAL' | 'ELEVATED' | 'CRISIS';
  code: 'C' | 'N' | 'E' | 'X';
  pattern: 'solid' | 'dots' | 'diagonal' | 'crosshatch';
}

export const REGIME_PALETTE: Record<RegimeId, RegimePaletteEntry> = {
  0: { color: '#56B4E9', name: 'CALM', code: 'C', pattern: 'solid' },
  1: { color: '#009E73', name: 'NORMAL', code: 'N', pattern: 'dots' },
  2: { color: '#E69F00', name: 'ELEVATED', code: 'E', pattern: 'diagonal' },
  3: { color: '#D55E00', name: 'CRISIS', code: 'X', pattern: 'crosshatch' },
};

export const SERIES_PALETTE = {
  strategy: '#0072B2',
  peer: '#CC79A7',
} as const;

export const VIRIDIS_STOPS: readonly string[] = [
  '#440154',
  '#482878',
  '#3e4989',
  '#31688e',
  '#26828e',
  '#1f9e89',
  '#35b779',
  '#6ece58',
  '#b5de2b',
  '#fde725',
] as const;

export const CAPITAL_STEPS: readonly number[] = [
  50_000,
  100_000,
  250_000,
  500_000,
  1_000_000,
  5_000_000,
  25_000_000,
] as const;

export interface ShCapability {
  id: string;
  name: string | null;
  status: 'active' | 'deleted' | 'retired' | 'source_needed';
  note: string;
}

/**
 * Verified directly against `algobrute-engine/src/algobrute/contracts/self_healing.py`.
 */
export const SH_CAPABILITIES: readonly ShCapability[] = [
  {
    id: 'SH-001',
    name: 'KELLY_RESIZE',
    status: 'active',
    note: 'Live Kelly posterior resize when ratio drifts below threshold.',
  },
  {
    id: 'SH-002',
    name: 'STOP_TIGHTEN / STOP_WIDEN',
    status: 'deleted',
    note: 'AdaptiveStopManager deleted 2026-08-06 after measurement showed it never moved a stop price; enum retained for historical ledger deserialization.',
  },
  {
    id: 'SH-003',
    name: 'AUTO_RESUME',
    status: 'retired',
    note: 'Post-pause auto-resume retired; permanent latch halts until an operator acts.',
  },
  {
    id: 'SH-004',
    name: 'ROLLBACK',
    status: 'active',
    note: 'Pre-signed rollback to parent_passport_id; emits RollbackProposed when unauthorized or advisory.',
  },
  {
    id: 'SH-005',
    name: null,
    status: 'source_needed',
    note: 'No enum member registered in SelfHealingEventType.',
  },
  {
    id: 'SH-006',
    name: 'UI Timeline',
    status: 'active',
    note: 'Immutable SelfHealingEvent ledger timeline rendering user_visible_narrative.',
  },
  {
    id: 'SH-007',
    name: 'COOLING_OFF',
    status: 'active',
    note: 'Time-based consecutive-loss cooling-off limiter.',
  },
  {
    id: 'SH-008',
    name: 'REGIME_ADAPT',
    status: 'active',
    note: 'Regime adaptation controller.',
  },
] as const;

// ---------------------------------------------------------------------------
// Internal Constants & Helpers
// ---------------------------------------------------------------------------

const EULER_MASCHERONI = 0.5772156649;
const Z_95_TWO_SIDED = 1.96;
const Z_95_ONE_SIDED = 1.644854;
const SQRT_2 = Math.SQRT2;
const SQRT_252 = Math.sqrt(252);
const BASE_CAPITAL_USD = 100_000;
const BASE_NOTIONAL_FRACTION = 0.1;

function isRegimeId(value: unknown): value is RegimeId {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function sampleMean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return sum / values.length;
}

function sampleStd(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const mean = sampleMean(values);
  if (mean == null) return null;
  let sq = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / (values.length - 1));
}

function medianSorted(sorted: readonly number[]): number | null {
  const n = sorted.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function quantileSorted(sorted: readonly number[], q: number): number {
  const n = sorted.length;
  if (n === 0) return Number.NaN;
  if (n === 1) return sorted[0];
  const pos = Math.max(0, Math.min(1, q)) * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, lo + 1);
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function horner(x: number, coeffs: readonly number[]): number {
  let acc = coeffs[0];
  for (let i = 1; i < coeffs.length; i++) {
    acc = acc * x + coeffs[i];
  }
  return acc;
}

const ERFC_A = [
  1.85777706184603153e-1,
  3.1611237438705656e0,
  1.13864154151050156e2,
  3.77485237685302021e2,
  3.20937758913846947e3,
] as const;

const ERFC_B = [
  1.0,
  2.36012909523441209e1,
  2.44024637934444173e2,
  1.28261652607737228e3,
  2.84423683343917062e3,
] as const;

const ERFC_C = [
  2.15311535474403846e-8,
  5.64188496988670089e-1,
  8.88314979438837594e0,
  6.61191906371416295e1,
  2.98635138197400131e2,
  8.8195222124176909e2,
  1.71204761263407058e3,
  2.05107837782607147e3,
  1.23033935479799725e3,
] as const;

const ERFC_D = [
  1.0,
  1.57449261107098347e1,
  1.17693950891312499e2,
  5.37181101862009858e2,
  1.62138957456669019e3,
  3.29079923573345963e3,
  4.36261909014324716e3,
  3.43936767414372164e3,
  1.23033935480374942e3,
] as const;

const ERFC_P = [
  1.63153871373020978e-2,
  3.05326634961232344e-1,
  3.60344899949804439e-1,
  1.25781726111229246e-1,
  1.60837851487422766e-2,
  6.58749161529837803e-4,
] as const;

const ERFC_Q = [
  1.0,
  2.56852019228982242e0,
  1.87295284992346047e0,
  5.27905102951428412e-1,
  6.05183413124413191e-2,
  2.33520497626869185e-3,
] as const;

/**
 * Complementary error function erfc(x) via Cody (1969) rational Chebyshev
 * approximation — full IEEE-754 double precision (< 1e-15 relative error).
 */
function erfcCody(x: number): number {
  const y = Math.abs(x);

  if (y <= 0.46875) {
    const ysq = y * y;
    const erfVal = (y * horner(ysq, ERFC_A)) / horner(ysq, ERFC_B);
    return x >= 0 ? 1 - erfVal : 1 + erfVal;
  }

  if (y <= 4.0) {
    const y16 = Math.trunc(y * 16) / 16;
    const del = (y - y16) * (y + y16);
    const res =
      Math.exp(-y16 * y16) * Math.exp(-del) * (horner(y, ERFC_C) / horner(y, ERFC_D));
    return x >= 0 ? res : 2 - res;
  }

  if (y > 27.0) {
    return x >= 0 ? 0 : 2;
  }

  const ysq = 1 / (y * y);
  const corr = (ysq * horner(ysq, ERFC_P)) / horner(ysq, ERFC_Q);
  const invSqrtPi = 0.56418958354775628695;
  const y16 = Math.trunc(y * 16) / 16;
  const del = (y - y16) * (y + y16);
  const res = (Math.exp(-y16 * y16) * Math.exp(-del) * (invSqrtPi - corr)) / y;
  return x >= 0 ? res : 2 - res;
}

// ---------------------------------------------------------------------------
// Shared Quantitative Utilities
// ---------------------------------------------------------------------------

/** Standard normal CDF Φ(z), full double-precision accuracy via Cody's erfc. */
export function normCdf(z: number): number {
  if (Number.isNaN(z)) return Number.NaN;
  if (z === Number.POSITIVE_INFINITY) return 1;
  if (z === Number.NEGATIVE_INFINITY) return 0;
  return 0.5 * erfcCody(-z / SQRT_2);
}

/**
 * Inverse standard normal CDF Φ⁻¹(p) via Acklam's rational approximation.
 * Max relative error < 1.15e-9 across (0, 1); returns null outside (0, 1).
 */
export function normInv(p: number): number | null {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) return null;

  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.38357751867269e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239e0;

  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;

  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838e0;
  const c4 = -2.549732539343734e0;
  const c5 = 4.374664141464968e0;
  const c6 = 2.938163982698783e0;

  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996e0;
  const d4 = 3.754408661907416e0;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
    );
  }

  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1)
    );
  }

  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
  );
}

/** Deterministic 32-bit PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Wilson score confidence interval for a binomial proportion. */
export function wilsonInterval(
  wins: number,
  n: number,
  z = 1.959963984540054,
): Interval | null {
  if (
    !Number.isFinite(n) ||
    !Number.isFinite(wins) ||
    !Number.isFinite(z) ||
    n <= 0 ||
    wins < 0 ||
    wins > n ||
    z <= 0
  ) {
    return null;
  }
  const p = wins / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)] as const;
}

/**
 * Filters to closed trades (finite realized_pnl and non-null exit_date)
 * and sorts chronologically ascending by exit_date (tie-breaking on entry_date, trade_id).
 */
export function closedTradesByExit(trades: EquityTradeRecord[]): EquityTradeRecord[] {
  return trades
    .filter(
      (t) =>
        t.exit_date != null &&
        t.exit_date.length > 0 &&
        t.realized_pnl != null &&
        Number.isFinite(t.realized_pnl),
    )
    .sort((a, b) => {
      const exitCmp = (a.exit_date ?? '').localeCompare(b.exit_date ?? '');
      if (exitCmp !== 0) return exitCmp;
      const entryCmp = a.entry_date.localeCompare(b.entry_date);
      if (entryCmp !== 0) return entryCmp;
      return a.trade_id.localeCompare(b.trade_id);
    });
}

/**
 * Computes daily simple returns r_t = E_t / E_{t-1} - 1 from chartData.paths[0].points.
 */
export function dailyReturns(chart: AnyCPCVChartData | null): DatedValue[] {
  if (!chart) return [];
  const path0 = chart.paths.find((p) => p.path_id === 0) ?? chart.paths[0];
  const points = path0?.points ?? chart.mean_curve ?? [];
  if (points.length < 2) return [];

  const out: DatedValue[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1].equity;
    const curr = points[i].equity;
    if (Number.isFinite(prev) && Number.isFinite(curr) && prev > 0) {
      out.push({ date: points[i].date, value: curr / prev - 1 });
    }
  }
  return out;
}

/** Annualized Sharpe ratio using sample variance and √252 scaling. */
export function annualizedSharpe(returns: readonly number[]): number | null {
  const n = returns.length;
  if (n < 2) return null;
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < n; i++) {
    const r = returns[i];
    if (Number.isFinite(r)) {
      sum += r;
      valid++;
    }
  }
  if (valid < 2) return null;
  const mean = sum / valid;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const r = returns[i];
    if (Number.isFinite(r)) {
      const d = r - mean;
      sq += d * d;
    }
  }
  const variance = sq / (valid - 1);
  if (!Number.isFinite(variance) || variance <= 0) return null;
  return (mean / Math.sqrt(variance)) * SQRT_252;
}

// ---------------------------------------------------------------------------
// Chapter 3 · The Weather (AB-417)
// ---------------------------------------------------------------------------

export interface WeatherBar {
  idx: number;
  date: string;
  close: number | null;
  equity: number | null;
  regime: RegimeId | null;
}

export interface RegimeMetricRow {
  regime: RegimeId;
  name: string;
  nTrades: number;
  passportCount: number;
  nBars: number;
  winRate: number | null;
  winRateCi: Interval | null;
  meanReturnPct: number | null;
  meanReturnCi: Interval | null;
  netPnlUsd: number;
  tradesPer100Bars: number | null;
  insufficient: boolean;
}

export interface RegimeTransitions {
  counts: number[][];
  probabilities: (number | null)[][];
  meanDwellBars: (number | null)[];
  nTransitions: number;
}

export interface LabelLagResult {
  events: { date: string; returnPct: number; lagBars: number | null }[];
  medianLagBars: number | null;
  responseRate: number | null;
}

export function buildWeatherSeries(chart: AnyCPCVChartData | null): WeatherBar[] {
  if (!chart) return [];
  const priceCurve = chart.market_price_curve ?? [];
  const path0 = chart.paths.find((p) => p.path_id === 0) ?? chart.paths[0];
  const equityPoints = path0?.points ?? chart.mean_curve ?? [];
  const bands = [...(chart.regime_bands ?? [])].sort((a, b) =>
    a.start_date.localeCompare(b.start_date),
  );

  const closeByDate = new Map<string, number>();
  const equityByDate = new Map<string, number>();
  const dateSet = new Set<string>();

  for (const pt of priceCurve) {
    dateSet.add(pt.date);
    if (Number.isFinite(pt.close)) closeByDate.set(pt.date, pt.close);
  }
  for (const pt of equityPoints) {
    dateSet.add(pt.date);
    if (Number.isFinite(pt.equity)) equityByDate.set(pt.date, pt.equity);
  }

  const dates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));
  let bandIdx = 0;

  return dates.map((date, idx) => {
    while (bandIdx < bands.length && bands[bandIdx].end_date < date) {
      bandIdx++;
    }
    let regime: RegimeId | null = null;
    if (
      bandIdx < bands.length &&
      bands[bandIdx].start_date <= date &&
      date <= bands[bandIdx].end_date
    ) {
      const candidate: Regime = bands[bandIdx].regime;
      if (isRegimeId(candidate)) regime = candidate;
    }

    return {
      idx,
      date,
      close: closeByDate.get(date) ?? null,
      equity: equityByDate.get(date) ?? null,
      regime,
    };
  });
}

const REGIME_LEGACY_ALIASES: Record<RegimeId, readonly string[]> = {
  0: ['CALM', 'LOW_VOL', '0'],
  1: ['NORMAL', '1'],
  2: ['ELEVATED', 'ELEVATED_VOL', '2'],
  3: ['CRISIS', '3'],
};

// Two-sided 95% Student-t critical values (exact df=1..30; z=1.960 above 30).
const T_CRIT_95: readonly number[] = [
  Number.NaN, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
  2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086,
  2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042,
];

function tCrit95TwoSided(df: number): number {
  if (df <= 0) return Number.NaN;
  if (df <= 30) return T_CRIT_95[df];
  return Z_95_TWO_SIDED;
}

function lookupPassportRegimeCount(
  passport: StrategyPassportSnapshot | null,
  regime: RegimeId,
): number {
  if (!passport?.n_trades_per_regime) return 0;
  const counts = passport.n_trades_per_regime;
  const namedFromPassport = passport.regime_names?.[String(regime)];
  if (namedFromPassport && typeof counts[namedFromPassport] === 'number') {
    return counts[namedFromPassport];
  }
  for (const alias of REGIME_LEGACY_ALIASES[regime]) {
    if (typeof counts[alias] === 'number' && Number.isFinite(counts[alias])) {
      return counts[alias];
    }
  }
  return 0;
}

export function computeRegimeMetrics(
  trades: EquityTradeRecord[],
  passport: StrategyPassportSnapshot | null,
  bars: WeatherBar[],
): RegimeMetricRow[] {
  const closed = closedTradesByExit(trades);
  const barCounts: [number, number, number, number] = [0, 0, 0, 0];
  for (const bar of bars) {
    if (bar.regime != null) barCounts[bar.regime] += 1;
  }

  const regimes: readonly RegimeId[] = [0, 1, 2, 3];
  return regimes.map((regime) => {
    const regTrades = closed.filter((t) => t.entry_regime === regime);
    const nTrades = regTrades.length;
    const nBars = barCounts[regime];
    const wins = regTrades.filter((t) => (t.realized_pnl ?? 0) > 0).length;
    const winRate = nTrades > 0 ? wins / nTrades : null;
    const winRateCi = nTrades >= 2 ? wilsonInterval(wins, nTrades) : null;

    const pctReturns = regTrades
      .map((t) => t.realized_pnl_pct)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const meanReturnPct = sampleMean(pctReturns);
    const stdReturnPct = sampleStd(pctReturns);
    const meanReturnCi: Interval | null =
      meanReturnPct != null && stdReturnPct != null && pctReturns.length >= 2
        ? [
            meanReturnPct -
              (tCrit95TwoSided(pctReturns.length - 1) * stdReturnPct) /
                Math.sqrt(pctReturns.length),
            meanReturnPct +
              (tCrit95TwoSided(pctReturns.length - 1) * stdReturnPct) /
                Math.sqrt(pctReturns.length),
          ]
        : null;

    const netPnlUsd = regTrades.reduce((acc, t) => acc + (t.realized_pnl ?? 0), 0);
    const tradesPer100Bars = nBars > 0 ? (nTrades / nBars) * 100 : null;

    return {
      regime,
      name: REGIME_PALETTE[regime].name,
      nTrades,
      passportCount: lookupPassportRegimeCount(passport, regime),
      nBars,
      winRate,
      winRateCi,
      meanReturnPct,
      meanReturnCi,
      netPnlUsd,
      tradesPer100Bars,
      insufficient: nTrades < 30,
    };
  });
}

export function computeRegimeTransitions(bars: WeatherBar[]): RegimeTransitions {
  const counts: number[][] = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  const barCounts = [0, 0, 0, 0];
  const runCounts = [0, 0, 0, 0];
  let nTransitions = 0;
  let prev: RegimeId | null = null;

  for (const bar of bars) {
    const curr = bar.regime;
    if (curr == null) {
      prev = null;
      continue;
    }
    barCounts[curr] += 1;
    if (prev == null) {
      runCounts[curr] += 1;
    } else {
      counts[prev][curr] += 1;
      if (curr !== prev) {
        runCounts[curr] += 1;
        nTransitions += 1;
      }
    }
    prev = curr;
  }

  const probabilities: (number | null)[][] = counts.map((row) => {
    const rowSum = row.reduce((a, b) => a + b, 0);
    return row.map((c) => (rowSum > 0 ? c / rowSum : null));
  });

  const meanDwellBars: (number | null)[] = [0, 1, 2, 3].map((r) =>
    runCounts[r] > 0 ? barCounts[r] / runCounts[r] : null,
  );

  return { counts, probabilities, meanDwellBars, nTransitions };
}

export function computeLabelLag(
  bars: WeatherBar[],
  opts?: { window?: number; sigma?: number; maxLag?: number },
): LabelLagResult {
  const window = Math.max(2, Math.round(opts?.window ?? 63));
  const sigma = opts?.sigma ?? 3;
  const maxLag = Math.max(0, Math.round(opts?.maxLag ?? 10));

  if (bars.length <= window + 1) {
    return { events: [], medianLagBars: null, responseRate: null };
  }

  const logReturns: (number | null)[] = new Array(bars.length).fill(null);
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].close;
    const curr = bars[i].close;
    if (prev != null && curr != null && prev > 0 && curr > 0) {
      logReturns[i] = Math.log(curr / prev);
    }
  }

  const events: { date: string; returnPct: number; lagBars: number | null }[] = [];
  let lastAcceptedIdx = -maxLag - 1;

  for (let t = window + 1; t < bars.length; t++) {
    const lr = logReturns[t];
    if (lr == null) continue;

    const prior: number[] = [];
    for (let j = t - window; j < t; j++) {
      const v = logReturns[j];
      if (v != null) prior.push(v);
    }
    const rollingStd = sampleStd(prior);
    if (rollingStd == null || rollingStd <= 0) continue;

    if (Math.abs(lr) < sigma * rollingStd) continue;
    if (t - lastAcceptedIdx <= maxLag) continue;

    lastAcceptedIdx = t;
    const prevRegime = bars[t - 1].regime;
    if (prevRegime === 3) continue;
    let lagBars: number | null = null;
    if (prevRegime != null) {
      const end = Math.min(bars.length - 1, t + maxLag);
      for (let h = 0; t + h <= end; h++) {
        const reg = bars[t + h].regime;
        if (reg != null && reg > prevRegime) {
          lagBars = h;
          break;
        }
      }
    }

    const prevClose = bars[t - 1].close!;
    const currClose = bars[t].close!;
    events.push({
      date: bars[t].date,
      returnPct: (currClose / prevClose - 1) * 100,
      lagBars,
    });
  }

  const responded = events
    .map((e) => e.lagBars)
    .filter((v): v is number => v != null)
    .sort((a, b) => a - b);

  return {
    events,
    medianLagBars: medianSorted(responded),
    responseRate: events.length > 0 ? responded.length / events.length : null,
  };
}

// ---------------------------------------------------------------------------
// Chapter 4 · The Proof (AB-418)
// ---------------------------------------------------------------------------

export interface GridDiagnostics {
  inertParams: string[];
  distinctCells: number;
  min: number;
  max: number;
  center: number | null;
}

export interface DsrCurve {
  points: { n: number; dsr: number }[];
  zPsr: number;
  kappa: number;
  impliedV: number;
  minTrl: number;
  anchorN: number;
  firstNBelowHalf: number | null;
}

export function diagnoseGrid(grid: SensitivityGridData, eps = 1e-9): GridDiagnostics {
  const matrix = grid.sharpe_matrix ?? [];
  const ny = matrix.length;
  const nx = ny > 0 ? Math.max(...matrix.map((row) => row.length)) : 0;

  const finiteVals: number[] = [];
  for (let y = 0; y < ny; y++) {
    const row = matrix[y] ?? [];
    for (let x = 0; x < row.length; x++) {
      const v = row[x];
      if (v != null && Number.isFinite(v)) finiteVals.push(v);
    }
  }

  if (finiteVals.length === 0) {
    return { inertParams: [], distinctCells: 0, min: 0, max: 0, center: null };
  }

  finiteVals.sort((a, b) => a - b);
  let distinctCells = 1;
  for (let i = 1; i < finiteVals.length; i++) {
    if (finiteVals[i] - finiteVals[i - 1] > eps) distinctCells++;
  }

  const inertParams: string[] = [];

  // x-axis: param_names[0] (varies across columns xIdx for each fixed row yIdx)
  if (nx >= 2 && grid.param_names[0]) {
    let sawSlice = false;
    let allFlat = true;
    for (let y = 0; y < ny; y++) {
      const row = matrix[y] ?? [];
      let sliceMin = Number.POSITIVE_INFINITY;
      let sliceMax = Number.NEGATIVE_INFINITY;
      let count = 0;
      for (let x = 0; x < nx; x++) {
        const v = row[x];
        if (v != null && Number.isFinite(v)) {
          if (v < sliceMin) sliceMin = v;
          if (v > sliceMax) sliceMax = v;
          count++;
        }
      }
      if (count >= 2) {
        sawSlice = true;
        if (sliceMax - sliceMin > eps) {
          allFlat = false;
          break;
        }
      }
    }
    if (sawSlice && allFlat) inertParams.push(grid.param_names[0]);
  }

  // y-axis: param_names[1] (varies across rows yIdx for each fixed column xIdx)
  if (ny >= 2 && grid.param_names[1]) {
    let sawSlice = false;
    let allFlat = true;
    for (let x = 0; x < nx; x++) {
      let sliceMin = Number.POSITIVE_INFINITY;
      let sliceMax = Number.NEGATIVE_INFINITY;
      let count = 0;
      for (let y = 0; y < ny; y++) {
        const v = matrix[y]?.[x];
        if (v != null && Number.isFinite(v)) {
          if (v < sliceMin) sliceMin = v;
          if (v > sliceMax) sliceMax = v;
          count++;
        }
      }
      if (count >= 2) {
        sawSlice = true;
        if (sliceMax - sliceMin > eps) {
          allFlat = false;
          break;
        }
      }
    }
    if (sawSlice && allFlat) inertParams.push(grid.param_names[1]);
  }

  const rawCenter = matrix[Math.floor(ny / 2)]?.[Math.floor(nx / 2)] ?? null;
  const center = rawCenter != null && Number.isFinite(rawCenter) ? rawCenter : null;

  return {
    inertParams,
    distinctCells,
    min: finiteVals[0],
    max: finiteVals[finiteVals.length - 1],
    center,
  };
}

/**
 * Bilinear interpolation on sharpe_matrix[yIdx][xIdx] using fractional indices gx, gy.
 * Handles sparse null cells by weight-renormalizing over finite neighbors or
 * falling back to the nearest finite cell.
 */
export function bilinearSample(grid: SensitivityGridData, gx: number, gy: number): number {
  const matrix = grid.sharpe_matrix ?? [];
  const ny = matrix.length;
  const nx = ny > 0 ? matrix[0].length : 0;
  if (ny === 0 || nx === 0) return 0;

  const cx = Math.max(0, Math.min(nx - 1, Number.isFinite(gx) ? gx : 0));
  const cy = Math.max(0, Math.min(ny - 1, Number.isFinite(gy) ? gy : 0));
  const x0 = Math.floor(cx);
  const x1 = Math.min(nx - 1, x0 + 1);
  const y0 = Math.floor(cy);
  const y1 = Math.min(ny - 1, y0 + 1);
  const u = cx - x0;
  const v = cy - y0;

  const corners: Array<[number | null | undefined, number]> = [
    [matrix[y0]?.[x0], (1 - u) * (1 - v)],
    [matrix[y0]?.[x1], u * (1 - v)],
    [matrix[y1]?.[x0], (1 - u) * v],
    [matrix[y1]?.[x1], u * v],
  ];

  let weightedSum = 0;
  let weightSum = 0;
  for (const [val, w] of corners) {
    if (val != null && Number.isFinite(val)) {
      weightedSum += val * w;
      weightSum += w;
    }
  }
  if (weightSum > 0) return weightedSum / weightSum;

  // Fallback: nearest finite cell in index space
  let bestVal = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let y = 0; y < ny; y++) {
    const row = matrix[y] ?? [];
    for (let x = 0; x < row.length; x++) {
      const val = row[x];
      if (val != null && Number.isFinite(val)) {
        const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        if (d < bestDist) {
          bestDist = d;
          bestVal = val;
        }
      }
    }
  }
  return bestVal;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');
}

/** Perceptually uniform Viridis colormap interpolated from VIRIDIS_STOPS over [0, 1]. */
export function viridis(t: number): string {
  const clamped = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
  const maxIdx = VIRIDIS_STOPS.length - 1;
  const scaled = clamped * maxIdx;
  const lo = Math.floor(scaled);
  const hi = Math.min(maxIdx, lo + 1);
  const frac = scaled - lo;

  const [r0, g0, b0] = parseHexRgb(VIRIDIS_STOPS[lo]);
  const [r1, g1, b1] = parseHexRgb(VIRIDIS_STOPS[hi]);
  const r = r0 + (r1 - r0) * frac;
  const g = g0 + (g1 - g0) * frac;
  const b = b0 + (b1 - b0) * frac;
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
}

/** Expected maximum of N standard normal trials (Bailey & López de Prado 2014). */
export function expectedMaxZ(n: number): number {
  if (!Number.isFinite(n) || n <= 1) return 0;
  const z1 = normInv(1 - 1 / n);
  const z2 = normInv(1 - 1 / (n * Math.E));
  if (z1 == null || z2 == null) return 0;
  return (1 - EULER_MASCHERONI) * z1 + EULER_MASCHERONI * z2;
}

/**
 * Anchored Bailey & López de Prado (2014) Deflated Sharpe Ratio curve.
 * Passes through PSR at N=1 and passport DSR at N=anchorTrials, recovering
 * non-normality factor V directly from PSR and verifying MinTRL.
 */
export function buildDsrCurve(
  p: StrategyPassportSnapshot,
  anchorTrials: number | null,
  maxN = 100,
): DsrCurve | null {
  if (!Number.isFinite(p.sharpe_mean) || p.sharpe_mean <= 0) return null;
  const T = p.actual_trl_observations;
  if (!Number.isFinite(T) || T < 2) return null;
  if (anchorTrials == null || !Number.isFinite(anchorTrials) || anchorTrials < 2) {
    return null;
  }

  const zPsr = normInv(p.psr);
  const zDsr = normInv(p.dsr);
  if (zPsr == null || zDsr == null || Math.abs(zPsr) < 1e-12) return null;

  const srD = p.sharpe_mean / SQRT_252;
  const impliedV = Math.pow((srD * Math.sqrt(T - 1)) / zPsr, 2);
  const minTrl = Math.ceil(1 + impliedV * Math.pow(Z_95_ONE_SIDED / srD, 2));

  const eAnchor = expectedMaxZ(anchorTrials);
  if (!Number.isFinite(eAnchor) || eAnchor <= 0) return null;
  const kappa = (zPsr - zDsr) / eAnchor;

  const upperN = Math.max(1, Math.round(maxN));
  const points: { n: number; dsr: number }[] = [];
  let firstNBelowHalf: number | null = null;

  for (let n = 1; n <= upperN; n++) {
    const dsr = normCdf(zPsr - kappa * expectedMaxZ(n));
    points.push({ n, dsr });
    if (firstNBelowHalf == null && dsr < 0.5) {
      firstNBelowHalf = n;
    }
  }

  return {
    points,
    zPsr,
    kappa,
    impliedV,
    minTrl,
    anchorN: anchorTrials,
    firstNBelowHalf,
  };
}

/** Annualized Sharpe standard error √(V · 252 / (T - 1)). */
export function sharpeStandardError(t: number, v = 1): number | null {
  if (!Number.isFinite(t) || t <= 1 || !Number.isFinite(v) || v < 0) return null;
  return Math.sqrt((v * 252) / (t - 1));
}

/**
 * Returns false when MC null fields are unset defaults
 * (all 4 variant p-values === 1.0, null 95th === 0, and rank === 0).
 */
export function isMcNullEvaluated(p: StrategyPassportSnapshot): boolean {
  const allPValuesOne =
    p.mc_variant_a_p_value === 1 &&
    p.mc_variant_b_p_value === 1 &&
    p.mc_variant_c_p_value === 1 &&
    p.mc_variant_d_p_value === 1;
  const zeroNullStats = p.mc_null_sharpe_95th === 0 && p.mc_strategy_sharpe_rank === 0;
  return !(allPValuesOne && zeroNullStats);
}

/** Fixed-width histogram anchored at 0 (e.g. binWidth = 0.25 for CPCV Sharpes). */
export function histogram(
  values: readonly number[],
  binWidth: number,
): { x0: number; x1: number; count: number }[] {
  if (!Number.isFinite(binWidth) || binWidth <= 0) return [];
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return [];

  let minBin = Number.POSITIVE_INFINITY;
  let maxBin = Number.NEGATIVE_INFINITY;
  const counts = new Map<number, number>();

  for (const v of finite) {
    const b = Math.floor(v / binWidth);
    if (b < minBin) minBin = b;
    if (b > maxBin) maxBin = b;
    counts.set(b, (counts.get(b) ?? 0) + 1);
  }

  const bins: { x0: number; x1: number; count: number }[] = [];
  for (let b = minBin; b <= maxBin; b++) {
    const x0 = Number((b * binWidth).toFixed(10)) + 0;
    const x1 = Number(((b + 1) * binWidth).toFixed(10)) + 0;
    bins.push({ x0, x1, count: counts.get(b) ?? 0 });
  }
  return bins;
}

// ---------------------------------------------------------------------------
// Chapter 5 · The Trade (AB-419)
// ---------------------------------------------------------------------------

export interface CostWaterfall {
  grossUsd: number;
  tier0Usd: number;
  tier1Usd: number;
  tier2Usd: number;
  borrowUsd: number;
  dividendUsd: number;
  netUsd: number;
  residualUsd: number;
  nUsed: number;
  nTotal: number;
}

export interface SetupFunnel {
  rawRows: number;
  totalAvailable: number | null;
  uniqueSetups: number;
  filled: number;
  expired: number;
  other: number;
  stateConflicts: number;
  matchesTradeCount: boolean;
}

export interface WhatIfResult {
  netUsd: number;
  deltaUsd: number;
  nStopped: number;
  nTargeted: number;
  bias: 'none' | 'optimistic' | 'conservative' | 'unknown';
}

/**
 * Exact gross-to-net cost waterfall over closed trades with Tier 0–2 fields.
 * Never adds `entry_fees_usd + exit_fees_usd` on top of Tiers 0–2.
 */
export function computeCostWaterfall(trades: EquityTradeRecord[]): CostWaterfall | null {
  const closed = closedTradesByExit(trades);
  const nTotal = closed.length;
  let grossUsd = 0;
  let tier0Usd = 0;
  let tier1Usd = 0;
  let tier2Usd = 0;
  let borrowUsd = 0;
  let dividendUsd = 0;
  let netUsd = 0;
  let nUsed = 0;

  for (const t of closed) {
    if (
      t.gross_pnl_usd == null ||
      !Number.isFinite(t.gross_pnl_usd) ||
      t.tier0_regulatory_usd == null ||
      !Number.isFinite(t.tier0_regulatory_usd) ||
      t.tier1_spread_usd == null ||
      !Number.isFinite(t.tier1_spread_usd) ||
      t.tier2_impact_usd == null ||
      !Number.isFinite(t.tier2_impact_usd) ||
      t.realized_pnl == null ||
      !Number.isFinite(t.realized_pnl)
    ) {
      continue;
    }
    grossUsd += t.gross_pnl_usd;
    tier0Usd += t.tier0_regulatory_usd;
    tier1Usd += t.tier1_spread_usd;
    tier2Usd += t.tier2_impact_usd;
    borrowUsd += t.borrow_cost_usd != null && Number.isFinite(t.borrow_cost_usd) ? t.borrow_cost_usd : 0;
    dividendUsd += t.dividend_usd != null && Number.isFinite(t.dividend_usd) ? t.dividend_usd : 0;
    netUsd += t.realized_pnl;
    nUsed++;
  }

  if (nUsed === 0) return null;

  const residualUsd = grossUsd - tier0Usd - tier1Usd - tier2Usd - borrowUsd + dividendUsd - netUsd;
  return {
    grossUsd,
    tier0Usd,
    tier1Usd,
    tier2Usd,
    borrowUsd,
    dividendUsd,
    netUsd,
    residualUsd,
    nUsed,
    nTotal,
  };
}

/**
 * Deduplicates setup attribution across CPCV folds by keeping backtest_path_id <= N - k
 * and grouping on (symbol.toUpperCase(), original_t0_session_date) keeping lowest path_id.
 * Never reads or exposes `opportunity_id`.
 */
export function computeSetupFunnel(
  entries: SetupAttributionEntry[],
  total: number | null,
  nGroups: number,
  kTest: number,
  tradeCount: number,
): SetupFunnel {
  const rawRows = entries.length;
  const maxPathId = Math.max(0, nGroups - kTest);

  const grouped = new Map<string, SetupAttributionEntry[]>();
  for (const entry of entries) {
    if (entry.backtest_path_id != null && entry.backtest_path_id > maxPathId) {
      continue;
    }
    const key = `${entry.symbol.toUpperCase()}|${entry.original_t0_session_date}`;
    const bucket = grouped.get(key);
    if (bucket) {
      bucket.push(entry);
    } else {
      grouped.set(key, [entry]);
    }
  }

  let filled = 0;
  let expired = 0;
  let other = 0;
  let stateConflicts = 0;

  for (const bucket of grouped.values()) {
    const distinctStates = new Set(bucket.map((e) => e.state));
    if (distinctStates.size > 1) stateConflicts++;

    bucket.sort((a, b) => {
      const pa = a.backtest_path_id ?? Number.POSITIVE_INFINITY;
      const pb = b.backtest_path_id ?? Number.POSITIVE_INFINITY;
      if (pa !== pb) return pa - pb;
      return a.setup_id - b.setup_id;
    });

    const chosen = bucket[0];
    if (chosen.state === 'TriggeredFilled') filled++;
    else if (chosen.state === 'ExpiredUnfilled') expired++;
    else other++;
  }

  const uniqueSetups = grouped.size;
  return {
    rawRows,
    totalAvailable: total,
    uniqueSetups,
    filled,
    expired,
    other,
    stateConflicts,
    matchesTradeCount: filled === tradeCount,
  };
}

export function computeExitReasons(
  trades: EquityTradeRecord[],
): { reason: string; n: number; netUsd: number; meanReturnPct: number | null }[] {
  const closed = closedTradesByExit(trades);
  const buckets = new Map<
    string,
    { n: number; netUsd: number; pctSum: number; pctCount: number }
  >();

  for (const t of closed) {
    const reason = t.exit_reason?.trim() || 'Unspecified';
    const cur = buckets.get(reason) ?? { n: 0, netUsd: 0, pctSum: 0, pctCount: 0 };
    cur.n += 1;
    cur.netUsd += t.realized_pnl ?? 0;
    if (t.realized_pnl_pct != null && Number.isFinite(t.realized_pnl_pct)) {
      cur.pctSum += t.realized_pnl_pct;
      cur.pctCount += 1;
    }
    buckets.set(reason, cur);
  }

  return Array.from(buckets.entries())
    .map(([reason, v]) => ({
      reason,
      n: v.n,
      netUsd: v.netUsd,
      meanReturnPct: v.pctCount > 0 ? v.pctSum / v.pctCount : null,
    }))
    .sort((a, b) => {
      if (b.n !== a.n) return b.n - a.n;
      return a.reason.localeCompare(b.reason);
    });
}

/**
 * Linear Ex-Post Preview clamping final trade returns to [-stopPct, +targetPct].
 * Explicitly reports directional bias because intraday mfe/mae/pnl_path are unavailable.
 */
export function previewStopTarget(
  trades: EquityTradeRecord[],
  stopPct: number | null,
  targetPct: number | null,
): WhatIfResult {
  const stop =
    stopPct != null && Number.isFinite(stopPct) && stopPct > 0 ? Math.abs(stopPct) : null;
  const target =
    targetPct != null && Number.isFinite(targetPct) && targetPct > 0
      ? Math.abs(targetPct)
      : null;

  const bias: WhatIfResult['bias'] =
    stop == null && target == null
      ? 'none'
      : stop != null && target == null
        ? 'optimistic'
        : stop == null && target != null
          ? 'conservative'
          : 'unknown';

  const closed = closedTradesByExit(trades);
  let baseNetUsd = 0;
  let simNetUsd = 0;
  let nStopped = 0;
  let nTargeted = 0;

  for (const t of closed) {
    const basePnl = t.realized_pnl ?? 0;
    baseNetUsd += basePnl;

    const r = t.realized_pnl_pct;
    if (r == null || !Number.isFinite(r)) {
      simNetUsd += basePnl;
      continue;
    }

    let rPrime = r;
    let clamped = false;
    if (stop != null && rPrime < -stop) {
      rPrime = -stop;
      nStopped++;
      clamped = true;
    }
    if (target != null && rPrime > target) {
      rPrime = target;
      nTargeted++;
      clamped = true;
    }

    if (clamped) {
      const notional = Math.abs(t.quantity) * t.entry_price;
      simNetUsd += (rPrime / 100) * notional;
    } else {
      simNetUsd += basePnl;
    }
  }

  return {
    netUsd: simNetUsd,
    deltaUsd: simNetUsd - baseNetUsd,
    nStopped,
    nTargeted,
    bias,
  };
}

// ---------------------------------------------------------------------------
// Chapter 6 · The Size (AB-420)
// ---------------------------------------------------------------------------

export type SizingMode =
  | { kind: 'as_tested' }
  | { kind: 'kelly' }
  | { kind: 'half_kelly' }
  | { kind: 'custom'; riskPct: number };

export interface SizingResult {
  riskFraction: number | null;
  requestedNotional: number;
  appliedNotional: number;
  capped: boolean;
}

export interface CapitalPoint {
  capitalUsd: number;
  scale: number;
  netUsd: number;
  impactUsd: number;
  impactBps: number;
  basis: 'measured' | 'modeled';
}

export interface Capacity {
  breakevenUsd: number | null;
  maxDollarUsd: number | null;
  edgeCiPct: Interval | null;
  established: boolean;
}

/**
 * Computes mean-curve peak-to-trough max drawdown as a non-negative percentage
 * (e.g. 0.98 for -0.98% drawdown) because passport.bootstrap_max_dd_ci_upper === 0.
 */
export function computeMeanCurveMaxDdPct(chart: AnyCPCVChartData | null): number | null {
  if (!chart) return null;
  const pts =
    chart.mean_curve?.length > 0
      ? chart.mean_curve
      : (chart.paths.find((p) => p.path_id === 0) ?? chart.paths[0])?.points ?? [];
  if (pts.length < 2) return null;

  let peak = Number.NEGATIVE_INFINITY;
  let maxDdPct = 0;
  let valid = 0;

  for (const pt of pts) {
    if (!Number.isFinite(pt.equity) || pt.equity <= 0) continue;
    valid++;
    if (pt.equity > peak) peak = pt.equity;
    const ddPct = ((peak - pt.equity) / peak) * 100;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
  }

  return valid >= 2 ? maxDdPct : null;
}

/** Median single-trade entry notional in USD (fallback when passport.median_trade_notional === 0). */
export function computeMedianTradeNotionalUsd(trades: EquityTradeRecord[]): number | null {
  const notionals = closedTradesByExit(trades)
    .map((t) => Math.abs(t.quantity * t.entry_price))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  return medianSorted(notionals);
}

/** Sum of entry notional USD across closed trades (denominator for observed Tier 2 bps). */
export function computeTotalTradeNotionalUsd(trades: EquityTradeRecord[]): number {
  let total = 0;
  for (const t of closedTradesByExit(trades)) {
    const n = Math.abs(t.quantity * t.entry_price);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

/** Observed average Tier 2 market impact in basis points across closed trades. */
export function computeObservedTier2Bps(trades: EquityTradeRecord[]): number | null {
  let tier2Sum = 0;
  let notionalSum = 0;
  let count = 0;

  for (const t of closedTradesByExit(trades)) {
    const notional = Math.abs(t.quantity * t.entry_price);
    if (
      t.tier2_impact_usd != null &&
      Number.isFinite(t.tier2_impact_usd) &&
      Number.isFinite(notional) &&
      notional > 0
    ) {
      tier2Sum += t.tier2_impact_usd;
      notionalSum += notional;
      count++;
    }
  }

  if (count === 0 || notionalSum <= 0) return null;
  return 1e4 * (tier2Sum / notionalSum);
}

export function resolveSizing(
  p: StrategyPassportSnapshot,
  mode: SizingMode,
): SizingResult | null {
  if (mode.kind === 'as_tested') {
    return {
      riskFraction: null,
      requestedNotional: BASE_NOTIONAL_FRACTION,
      appliedNotional: BASE_NOTIONAL_FRACTION,
      capped: false,
    };
  }

  const lossFrac = p.backtest_avg_loss_pct / 100;
  if (!Number.isFinite(lossFrac) || lossFrac <= 0) return null;

  if (mode.kind === 'custom') {
    if (!Number.isFinite(mode.riskPct) || mode.riskPct < 0) return null;
    const riskFraction = mode.riskPct / 100;
    const requestedNotional = riskFraction / lossFrac;
    const appliedNotional = Math.min(requestedNotional, 1.0);
    return {
      riskFraction,
      requestedNotional,
      appliedNotional,
      capped: requestedNotional > 1.0,
    };
  }

  const winRate = p.backtest_win_rate;
  const payoff = p.backtest_payoff_ratio;
  if (!Number.isFinite(winRate) || !Number.isFinite(payoff) || payoff <= 0) return null;

  const fullRisk = Math.max(0, winRate - (1 - winRate) / payoff);
  const riskFraction = mode.kind === 'half_kelly' ? 0.5 * fullRisk : fullRisk;
  const requestedNotional = riskFraction / lossFrac;
  const appliedNotional = Math.min(requestedNotional, 1.0);

  return {
    riskFraction,
    requestedNotional,
    appliedNotional,
    capped: requestedNotional > 1.0,
  };
}

/**
 * Square-root impact capital scaling model:
 *   bps scales as √s, dollar impact scales as s^1.5.
 */
export function scaleCapital(
  w: CostWaterfall,
  observedNotionalUsd: number,
  capitalUsd: number,
  appliedNotional: number,
): CapitalPoint {
  const m = appliedNotional / BASE_NOTIONAL_FRACTION;
  const scale = Math.max(0, (capitalUsd / BASE_CAPITAL_USD) * m);
  const edge = w.grossUsd - w.tier0Usd - w.tier1Usd - w.borrowUsd + w.dividendUsd;
  const impactUsd = Math.pow(scale, 1.5) * w.tier2Usd;
  const netUsd = scale * edge - impactUsd;
  const impactBps =
    observedNotionalUsd > 0 ? Math.sqrt(scale) * 1e4 * (w.tier2Usd / observedNotionalUsd) : 0;
  const basis: 'measured' | 'modeled' =
    Math.abs(capitalUsd - BASE_CAPITAL_USD) < 1e-6 &&
    Math.abs(appliedNotional - BASE_NOTIONAL_FRACTION) < 1e-6
      ? 'measured'
      : 'modeled';

  return {
    capitalUsd,
    scale,
    netUsd,
    impactUsd,
    impactBps,
    basis,
  };
}

export function computeCapacity(
  w: CostWaterfall,
  trades: EquityTradeRecord[],
  appliedNotional: number,
): Capacity {
  const m = appliedNotional / BASE_NOTIONAL_FRACTION;
  const edge = w.grossUsd - w.tier0Usd - w.tier1Usd - w.borrowUsd + w.dividendUsd;

  const breakevenUsd =
    m > 0 && edge > 0 && w.tier2Usd > 0
      ? (BASE_CAPITAL_USD / m) * Math.pow(edge / w.tier2Usd, 2)
      : null;
  const maxDollarUsd = breakevenUsd != null ? (4 / 9) * breakevenUsd : null;

  const pctReturns = closedTradesByExit(trades)
    .map((t) => t.realized_pnl_pct)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const meanPct = sampleMean(pctReturns);
  const stdPct = sampleStd(pctReturns);
  const edgeCiPct: Interval | null =
    meanPct != null && stdPct != null && pctReturns.length >= 2
      ? [
          meanPct - (Z_95_TWO_SIDED * stdPct) / Math.sqrt(pctReturns.length),
          meanPct + (Z_95_TWO_SIDED * stdPct) / Math.sqrt(pctReturns.length),
        ]
      : null;

  return {
    breakevenUsd,
    maxDollarUsd,
    edgeCiPct,
    established: edgeCiPct != null && edgeCiPct[0] > 0,
  };
}

// ---------------------------------------------------------------------------
// Chapter 7 · The Bot (AB-421)
// ---------------------------------------------------------------------------

export interface CusumPoint {
  i: number;
  date: string;
  x: number;
  sPos: number;
  sNeg: number;
  alarm: 'up' | 'down' | null;
}

export interface SprtResult {
  points: {
    i: number;
    date: string;
    llr: number;
    state: 'continue' | 'healthy' | 'degraded';
  }[];
  upperA: number;
  lowerB: number;
  expectedNHealthy: number;
}

export interface BotFrame {
  bar: WeatherBar;
  /** Underwater drawdown at current bar as <= 0 percentage (e.g. -0.98 for 0.98% below peak). */
  drawdownPct: number | null;
  tradesClosed: number;
  openTradeId: string | null;
  cusum: CusumPoint | null;
  sprtLlr: number | null;
  sprtState: 'continue' | 'healthy' | 'degraded' | 'unavailable';
}

export function computeCusum(
  trades: EquityTradeRecord[],
  ref: { mean: number; std: number },
  k = 0.5,
  h = 5.0,
): CusumPoint[] {
  if (!Number.isFinite(ref.mean) || !Number.isFinite(ref.std) || ref.std <= 0) {
    return [];
  }
  const ordered = closedTradesByExit(trades);
  const points: CusumPoint[] = [];
  let sPos = 0;
  let sNeg = 0;
  let seq = 0;

  for (const t of ordered) {
    if (t.realized_pnl_pct == null || !Number.isFinite(t.realized_pnl_pct)) continue;
    seq++;
    const x = (t.realized_pnl_pct - ref.mean) / ref.std;
    sPos = Math.max(0, sPos + x - k);
    sNeg = Math.max(0, sNeg - x - k);

    let alarm: 'up' | 'down' | null = null;
    const outPos = sPos;
    const outNeg = sNeg;
    if (sPos > h) {
      alarm = 'up';
      sPos = 0;
    } else if (sNeg > h) {
      alarm = 'down';
      sNeg = 0;
    }

    points.push({
      i: seq,
      date: t.exit_date!,
      x,
      sPos: outPos,
      sNeg: outNeg,
      alarm,
    });
  }

  return points;
}

export function computeSprt(
  trades: EquityTradeRecord[],
  cfg: { p0: number; p1: number; alpha: number; beta: number },
): SprtResult | null {
  const { p0, p1, alpha, beta } = cfg;
  if (
    !Number.isFinite(p0) ||
    !Number.isFinite(p1) ||
    !Number.isFinite(alpha) ||
    !Number.isFinite(beta) ||
    !(0 < p1 && p1 < p0 && p0 < 1) ||
    !(0 < alpha && alpha < 1) ||
    !(0 < beta && beta < 1) ||
    alpha + beta >= 1
  ) {
    return null;
  }

  const upperA = Math.log((1 - beta) / alpha);
  const lowerB = Math.log(beta / (1 - alpha));
  const winStep = Math.log(p1 / p0);
  const lossStep = Math.log((1 - p1) / (1 - p0));
  const klHealthy = p0 * winStep + (1 - p0) * lossStep;
  const expectedNHealthy = Math.ceil(
    Math.abs(alpha * upperA + (1 - alpha) * lowerB) / Math.max(1e-9, Math.abs(klHealthy)),
  );

  const ordered = closedTradesByExit(trades);
  const points: SprtResult['points'] = [];
  let llr = 0;
  let latchedState: 'continue' | 'healthy' | 'degraded' = 'continue';

  for (let idx = 0; idx < ordered.length; idx++) {
    const t = ordered[idx];
    const win = (t.realized_pnl ?? 0) > 0;
    llr += win ? winStep : lossStep;
    if (latchedState === 'continue') {
      if (llr >= upperA) latchedState = 'degraded';
      else if (llr <= lowerB) latchedState = 'healthy';
    }
    points.push({
      i: idx + 1,
      date: t.exit_date!,
      llr,
      state: latchedState,
    });
  }

  return {
    points,
    upperA,
    lowerB,
    expectedNHealthy,
  };
}

/**
 * Builds one strictly causal playback frame per WeatherBar using only data
 * dated on or before each bar's date.
 */
export function buildBotFrames(
  bars: WeatherBar[],
  trades: EquityTradeRecord[],
  cusum: CusumPoint[],
  sprt: SprtResult | null,
): BotFrame[] {
  const closed = closedTradesByExit(trades);
  const byEntry = [...trades].sort((a, b) => {
    const cmp = a.entry_date.localeCompare(b.entry_date);
    return cmp !== 0 ? cmp : a.trade_id.localeCompare(b.trade_id);
  });

  let peakEq: number | null = null;
  let closedPtr = 0;
  let cusumPtr = 0;
  let sprtPtr = 0;

  return bars.map((bar) => {
    if (bar.equity != null && Number.isFinite(bar.equity) && bar.equity > 0) {
      peakEq = peakEq == null ? bar.equity : Math.max(peakEq, bar.equity);
    }
    const drawdownPct =
      peakEq != null && peakEq > 0 && bar.equity != null && Number.isFinite(bar.equity)
        ? ((bar.equity - peakEq) / peakEq) * 100
        : null;

    while (closedPtr < closed.length && closed[closedPtr].exit_date! <= bar.date) {
      closedPtr++;
    }
    while (cusumPtr < cusum.length && cusum[cusumPtr].date <= bar.date) {
      cusumPtr++;
    }
    while (sprt != null && sprtPtr < sprt.points.length && sprt.points[sprtPtr].date <= bar.date) {
      sprtPtr++;
    }

    let openTradeId: string | null = null;
    for (let i = 0; i < byEntry.length; i++) {
      const t = byEntry[i];
      if (t.entry_date > bar.date) break;
      if (t.exit_date == null || t.exit_date > bar.date) {
        openTradeId = t.trade_id;
        break;
      }
    }

    const latestCusum = cusumPtr > 0 ? cusum[cusumPtr - 1] : null;
    const latestSprt = sprt != null && sprtPtr > 0 ? sprt.points[sprtPtr - 1] : null;

    return {
      bar,
      drawdownPct,
      tradesClosed: closedPtr,
      openTradeId,
      cusum: latestCusum,
      sprtLlr: sprt != null ? (latestSprt?.llr ?? 0) : null,
      sprtState: sprt != null ? (latestSprt?.state ?? 'continue') : 'unavailable',
    };
  });
}

// ---------------------------------------------------------------------------
// Chapter 8 · The Handoff (AB-422)
// ---------------------------------------------------------------------------

function sharpeFloat64(arr: Float64Array): number {
  const n = arr.length;
  if (n < 2) return Number.NaN;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += arr[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = arr[i] - mean;
    sq += d * d;
  }
  const variance = sq / (n - 1);
  if (variance <= 0) return Number.NaN;
  return (mean / Math.sqrt(variance)) * SQRT_252;
}

/**
 * Paired Moving-Block Bootstrap comparing annualized Sharpe on date-aligned returns.
 * Applies identical block start indices to BOTH series in every replicate.
 */
/** Canonical Moving-Block Bootstrap replicate count shared across peer comparison & JIT tools. */
export const MBB_BOOTSTRAP_DRAWS = 2000;

export function pairedSharpeBootstrap(
  base: DatedValue[],
  cand: DatedValue[],
  opts?: { nBootstrap?: number; blockLength?: number; seed?: number },
): MetricDelta {
  const baseByDate = new Map<string, number>();
  for (const pt of base) {
    if (Number.isFinite(pt.value)) baseByDate.set(pt.date, pt.value);
  }
  const candByDate = new Map<string, number>();
  for (const pt of cand) {
    if (Number.isFinite(pt.value)) candByDate.set(pt.date, pt.value);
  }

  const sharedDates = Array.from(baseByDate.keys())
    .filter((d) => candByDate.has(d))
    .sort((a, b) => a.localeCompare(b));

  const T = sharedDates.length;
  const baseVals = new Float64Array(T);
  const candVals = new Float64Array(T);
  for (let i = 0; i < T; i++) {
    baseVals[i] = baseByDate.get(sharedDates[i])!;
    candVals[i] = candByDate.get(sharedDates[i])!;
  }

  const baseSr = T >= 2 ? sharpeFloat64(baseVals) : Number.NaN;
  const candSr = T >= 2 ? sharpeFloat64(candVals) : Number.NaN;
  const baseline = Number.isFinite(baseSr) ? baseSr : null;
  const candidate = Number.isFinite(candSr) ? candSr : null;
  const delta = baseline != null && candidate != null ? candidate - baseline : null;

  if (T < 4 || baseline == null || candidate == null) {
    return {
      metric_name: 'aligned_sharpe',
      baseline,
      candidate,
      delta,
      delta_ci95: null,
      distinguishable: false,
      n_aligned_obs: T,
      note: 'Insufficient aligned daily observations for paired moving-block bootstrap.',
    };
  }

  const L = Math.max(
    2,
    Math.min(T, Math.round(opts?.blockLength ?? Math.max(2, Math.round(Math.pow(T, 1 / 3))))),
  );
  const B = Math.max(1, Math.round(opts?.nBootstrap ?? MBB_BOOTSTRAP_DRAWS));
  const seed = opts?.seed ?? 413;
  const rng = mulberry32(seed);
  const maxStart = T - L;

  const bootBase = new Float64Array(T);
  const bootCand = new Float64Array(T);
  const diffs: number[] = [];

  for (let b = 0; b < B; b++) {
    let pos = 0;
    while (pos < T) {
      const start = maxStart > 0 ? Math.floor(rng() * (maxStart + 1)) : 0;
      const take = Math.min(L, T - pos);
      for (let j = 0; j < take; j++) {
        bootBase[pos + j] = baseVals[start + j];
        bootCand[pos + j] = candVals[start + j];
      }
      pos += take;
    }
    const srB = sharpeFloat64(bootBase);
    const srC = sharpeFloat64(bootCand);
    if (Number.isFinite(srB) && Number.isFinite(srC)) {
      diffs.push(srC - srB);
    }
  }

  diffs.sort((a, b) => a - b);
  const deltaCi95: [number, number] | null =
    diffs.length >= 20
      ? [quantileSorted(diffs, 0.025), quantileSorted(diffs, 0.975)]
      : null;
  const distinguishable =
    deltaCi95 != null && (deltaCi95[0] > 0 || deltaCi95[1] < 0);

  return {
    metric_name: 'aligned_sharpe',
    baseline,
    candidate,
    delta,
    delta_ci95: deltaCi95,
    distinguishable,
    n_aligned_obs: T,
    note: `Paired moving-block bootstrap (L=${L}, B=${B}, seed=${seed}).`,
  };
}

function tradeCostUsd(t: EquityTradeRecord): number | null {
  const hasTiers =
    t.tier0_regulatory_usd != null &&
    Number.isFinite(t.tier0_regulatory_usd) &&
    t.tier1_spread_usd != null &&
    Number.isFinite(t.tier1_spread_usd) &&
    t.tier2_impact_usd != null &&
    Number.isFinite(t.tier2_impact_usd);
  if (hasTiers) {
    const borrow =
      t.borrow_cost_usd != null && Number.isFinite(t.borrow_cost_usd) ? t.borrow_cost_usd : 0;
    return t.tier0_regulatory_usd! + t.tier1_spread_usd! + t.tier2_impact_usd! + borrow;
  }

  const hasFees =
    t.entry_fees_usd != null &&
    Number.isFinite(t.entry_fees_usd) &&
    t.exit_fees_usd != null &&
    Number.isFinite(t.exit_fees_usd);
  if (hasFees) {
    const borrow =
      t.borrow_cost_usd != null && Number.isFinite(t.borrow_cost_usd) ? t.borrow_cost_usd : 0;
    return t.entry_fees_usd! + t.exit_fees_usd! + borrow;
  }

  return null;
}

function totalCostIfComplete(trades: EquityTradeRecord[]): number | null {
  let sum = 0;
  for (const t of trades) {
    const c = tradeCostUsd(t);
    if (c == null) return null;
    sum += c;
  }
  return sum;
}

/** Diffs baseline vs candidate trades matched on (ticker.toUpperCase(), side, entry_date). */
export function diffTrades(
  base: EquityTradeRecord[],
  cand: EquityTradeRecord[],
): TradeDiffSummary {
  const baseClosed = closedTradesByExit(base);
  const candClosed = closedTradesByExit(cand);

  const baseQueues = new Map<string, EquityTradeRecord[]>();
  for (const t of baseClosed) {
    const key = `${t.ticker.toUpperCase()}|${t.side}|${t.entry_date}`;
    const q = baseQueues.get(key);
    if (q) q.push(t);
    else baseQueues.set(key, [t]);
  }

  let matchedTrades = 0;
  let exitReasonDiffs = 0;
  let anyMissingExitReason = false;

  for (const t of candClosed) {
    const key = `${t.ticker.toUpperCase()}|${t.side}|${t.entry_date}`;
    const q = baseQueues.get(key);
    if (q && q.length > 0) {
      const b = q.shift()!;
      matchedTrades++;
      if (b.exit_reason == null || t.exit_reason == null) {
        anyMissingExitReason = true;
      } else if (b.exit_reason !== t.exit_reason) {
        exitReasonDiffs++;
      }
    }
  }

  const exitReasonChanges =
    matchedTrades === 0 || anyMissingExitReason ? null : exitReasonDiffs;

  const baseNet = baseClosed.reduce((acc, t) => acc + (t.realized_pnl ?? 0), 0);
  const candNet = candClosed.reduce((acc, t) => acc + (t.realized_pnl ?? 0), 0);

  const baseCost = baseClosed.length > 0 ? totalCostIfComplete(baseClosed) : null;
  const candCost = candClosed.length > 0 ? totalCostIfComplete(candClosed) : null;
  const totalCostDeltaUsd =
    baseCost != null && candCost != null ? candCost - baseCost : null;

  const baseHold = baseClosed
    .map((t) => t.holding_bars)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const candHold = candClosed
    .map((t) => t.holding_bars)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const meanBaseHold = sampleMean(baseHold);
  const meanCandHold = sampleMean(candHold);
  const meanHoldBarsDelta =
    meanBaseHold != null && meanCandHold != null ? meanCandHold - meanBaseHold : 0;

  return {
    baseline_trade_count: baseClosed.length,
    candidate_trade_count: candClosed.length,
    matched_trades: matchedTrades,
    added_trades: candClosed.length - matchedTrades,
    removed_trades: baseClosed.length - matchedTrades,
    exit_reason_changes: exitReasonChanges,
    net_pnl_delta_usd: candNet - baseNet,
    total_cost_delta_usd: totalCostDeltaUsd,
    mean_hold_bars_delta: meanHoldBarsDelta,
  };
}

const PASSPORT_DIFF_KEYS: readonly (keyof StrategyPassportSnapshot)[] = [
  'strategy_id',
  'strategy_class',
  'passport_version',
  'sharpe_mean',
  'sharpe_std',
  'psr',
  'dsr',
  'pbo',
  'n_trades_total',
  'backtest_win_rate',
  'backtest_payoff_ratio',
  'backtest_avg_return',
  'backtest_return_std',
  'backtest_cost_pct_per_trade',
  'bootstrap_sharpe_ci_lower',
  'bootstrap_sharpe_ci_upper',
  'min_trl_observations',
  'actual_trl_observations',
  'min_trl_passed',
  'sensitivity_overall_robustness',
  'fragile_parameters',
  'robust_parameters',
  'reliability_overall',
  'reliability_passed',
  'mcs_included',
  'spa_ran',
  'qualified_regime_coverage_pct',
  'regime_degraded',
  'certification_state',
  'stage2_certification_verdict',
  'deployment_approved',
];

export function diffPassports(
  base: StrategyPassportSnapshot,
  cand: StrategyPassportSnapshot,
): Record<string, { baseline: unknown; candidate: unknown }> {
  const diff: Record<string, { baseline: unknown; candidate: unknown }> = {};
  for (const key of PASSPORT_DIFF_KEYS) {
    const bVal = base[key];
    const cVal = cand[key];
    const same =
      typeof bVal === 'object' || typeof cVal === 'object'
        ? JSON.stringify(bVal) === JSON.stringify(cVal)
        : Object.is(bVal, cVal);
    if (!same) {
      diff[key] = { baseline: bVal, candidate: cVal };
    }
  }
  return diff;
}

export function computeGateFlips(
  base: GateCheckRow[],
  cand: GateCheckRow[],
): GateFlip[] {
  const baseMap = new Map(base.map((g) => [g.id, g]));
  const candMap = new Map(cand.map((g) => [g.id, g]));
  const orderedIds = Array.from(new Set([...base.map((g) => g.id), ...cand.map((g) => g.id)]));

  return orderedIds.map((id) => {
    const b = baseMap.get(id);
    const c = candMap.get(id);
    const bPass = b?.passed ?? null;
    const cPass = c?.passed ?? null;
    let direction: GateFlip['direction'] = 'unchanged';
    if (bPass !== true && cPass === true) {
      direction = 'flipped_pass';
    } else if (bPass === true && cPass === false) {
      direction = 'flipped_fail';
    }
    return {
      gate_name: id,
      baseline_passed: bPass,
      candidate_passed: cPass,
      direction,
    };
  });
}

/**
 * Nullable-safe Probability of Backtest Overfitting (PBO) resolution.
 * Precedence (`!== undefined`, never swallowing an explicit `null` via `??`):
 *   1. `exportValidation.cpcv.pbo_probability`
 *   2. `chartData.pbo_probability`
 *   3. `passport.pbo`
 */
export function resolveBundlePbo(
  bundle:
    | Pick<EquityReportBundle, 'exportValidation' | 'chartData' | 'passport'>
    | null
    | undefined,
): number | null {
  if (!bundle) return null;
  const expPbo = bundle.exportValidation?.cpcv?.pbo_probability;
  if (expPbo !== undefined) {
    return expPbo != null && Number.isFinite(expPbo) ? expPbo : null;
  }
  const cdPbo = bundle.chartData?.pbo_probability;
  if (cdPbo !== undefined) {
    return cdPbo != null && Number.isFinite(cdPbo) ? cdPbo : null;
  }
  const pbo = bundle.passport?.pbo;
  return pbo != null && Number.isFinite(pbo) ? pbo : null;
}

/** Pure internal mirror of speed1Prose.buildGateRows statuses to avoid circular imports. */
function buildPeerGateCheckRows(bundle: EquityReportBundle): GateCheckRow[] {
  const p = bundle.passport;
  const resolvedPbo = resolveBundlePbo(bundle);
  const isStage2 = p?.stage2_certification_verdict != null;

  return [
    { id: 'ev_psr', label: 'PSR ≥ 0.95', group: 'evidence', passed: p ? p.psr >= 0.95 : null, displayValue: '', detail: '' },
    { id: 'ev_dsr', label: 'DSR ≥ 0.50 (trial-adjusted)', group: 'evidence', passed: p ? p.dsr >= 0.5 : null, displayValue: '', detail: '' },
    { id: 'ev_ci', label: 'Bootstrap Sharpe 95% CI > 0', group: 'evidence', passed: p ? p.bootstrap_sharpe_ci_lower > 0 : null, displayValue: '', detail: '' },
    { id: 'ev_mintrl', label: 'MinTRL Track Length', group: 'evidence', passed: p ? p.min_trl_passed : null, displayValue: '', detail: '' },
    {
      id: 'ev_pbo',
      label: 'PBO ≤ 0.30',
      group: 'evidence',
      passed: resolvedPbo != null ? resolvedPbo <= 0.3 : null,
      displayValue: '',
      detail: '',
    },
    { id: 'ev_sensitivity', label: 'No Fragile Parameters', group: 'evidence', passed: p ? p.fragile_parameters.length === 0 : null, displayValue: '', detail: '' },
    { id: 'ev_warped_stress', label: 'Warped Stress Branches', group: 'evidence', passed: p?.warped_stress_passed ?? null, displayValue: '', detail: '' },
    { id: 'ev_mcs', label: 'Model Confidence Set (MCS)', group: 'evidence', passed: p ? p.mcs_included : null, displayValue: '', detail: '' },
    { id: 'ev_spa', label: 'SPA Test vs Benchmark', group: 'evidence', passed: p?.spa_ran ? p.spa_p_value < 0.05 : null, displayValue: '', detail: '' },
    { id: 'ev_costed', label: 'Cell Verdicts Costed', group: 'evidence', passed: p ? p.backtest_cell_verdicts_costed : null, displayValue: '', detail: '' },
    { id: 'pg_1', label: '1. Paper Shadow Window Complete', group: 'promotion', passed: null, displayValue: '', detail: '' },
    { id: 'pg_2', label: '2. Live vs. Backtest Slippage Drift', group: 'promotion', passed: null, displayValue: '', detail: '' },
    { id: 'pg_3', label: '3. Regime Calibration Coverage', group: 'promotion', passed: p && isStage2 ? p.qualified_regime_coverage_pct >= 0.5 : null, displayValue: '', detail: '' },
    { id: 'pg_4', label: '4. Circuit-Breaker Latch Clearance', group: 'promotion', passed: null, displayValue: '', detail: '' },
    { id: 'pg_5', label: '5. Second-Stage Holdout Replay Verdict', group: 'promotion', passed: isStage2 ? p?.stage2_certification_verdict === 'pass' : null, displayValue: '', detail: '' },
    { id: 'pg_6', label: '6. Deflated Sharpe Promotion Gate', group: 'promotion', passed: isStage2 && p ? p.dsr >= 0.5 : null, displayValue: '', detail: '' },
    { id: 'pg_7', label: '7. Sizing & Notional Health', group: 'promotion', passed: isStage2 && p ? p.paper_sizing_health === 'adequate' : null, displayValue: '', detail: '' },
    { id: 'pg_8', label: '8. Multiple-Testing Budget Check', group: 'promotion', passed: isStage2 && p ? p.min_trl_passed : null, displayValue: '', detail: '' },
    { id: 'pg_9', label: '9. Deployment Sign-Off Approval', group: 'promotion', passed: p?.deployment_approved === true ? true : null, displayValue: '', detail: '' },
  ];
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Deterministic peer DeltaPacket for AB-413 Fixture Preview mode.
 * Keeps `aligned_sharpe` (paired MBB CI) strictly separate from `sharpe_mean` (point delta).
 */
export function buildFixturePeerPacket(
  base: EquityReportBundle,
  cand: EquityReportBundle,
): DeltaPacket {
  const alignedSharpeDelta = pairedSharpeBootstrap(
    dailyReturns(base.chartData),
    dailyReturns(cand.chartData),
    { nBootstrap: MBB_BOOTSTRAP_DRAWS, seed: 413 },
  );

  const baseMean = base.passport?.sharpe_mean ?? base.summary.sharpe_ratio;
  const candMean = cand.passport?.sharpe_mean ?? cand.summary.sharpe_ratio;
  const cpcvSharpeDelta: MetricDelta = {
    metric_name: 'sharpe_mean',
    baseline: baseMean,
    candidate: candMean,
    delta: baseMean != null && candMean != null ? candMean - baseMean : null,
    delta_ci95: null,
    distinguishable: false,
    n_aligned_obs: base.passport?.cpcv_n_paths ?? 0,
    note: 'Mean CPCV Path Sharpe point delta (not paired bootstrap CI).',
  };

  const baseParams = base.passport?.strategy_parameters ?? {};
  const candParams = cand.passport?.strategy_parameters ?? {};
  const parameterDiffs: Record<string, Record<string, unknown>> = {};
  for (const key of Array.from(
    new Set([...Object.keys(baseParams), ...Object.keys(candParams)]),
  ).sort()) {
    if (baseParams[key] !== candParams[key]) {
      parameterDiffs[key] = {
        baseline: baseParams[key] ?? null,
        candidate: candParams[key] ?? null,
      };
    }
  }

  const tradeDiff = diffTrades(base.trades, cand.trades);
  const passportDiff: Record<string, Record<string, unknown>> =
    base.passport && cand.passport ? diffPassports(base.passport, cand.passport) : {};
  const gateFlips = computeGateFlips(
    buildPeerGateCheckRows(base),
    buildPeerGateCheckRows(cand),
  );

  const baseApproved = base.passport?.deployment_approved ?? false;
  const candApproved = cand.passport?.deployment_approved ?? false;
  const baseQual = new Set(base.matrix12?.qualified_cells ?? []);
  const candQual = new Set(cand.matrix12?.qualified_cells ?? []);
  const addedQual = Array.from(candQual).filter((c) => !baseQual.has(c));
  const removedQual = Array.from(baseQual).filter((c) => !candQual.has(c));

  const botImpact: BotImpactSummary = {
    sizing_scale_delta_pct: null,
    qualified_regime_added: addedQual,
    qualified_regime_removed: removedQual,
    deployment_approval_changed: baseApproved !== candApproved,
    requires_passport_swap: base.passport?.passport_id !== cand.passport?.passport_id,
    summary:
      'Peer comparison between different strategies (not a parent and child); both runs remain Pending second-stage holdout verification with no live capital routing changes.',
  };

  const generatedAt = base.receipt?.generated_at_utc ?? '2026-12-25T00:00:00Z';
  const hashInput = JSON.stringify({
    baseline_job_id: base.summary.job_id,
    candidate_job_id: cand.summary.job_id,
    metric_deltas: [alignedSharpeDelta, cpcvSharpeDelta],
    trade_diff: tradeDiff,
    gate_flips: gateFlips,
    generated_at: generatedAt,
  });

  return {
    baseline_job_id: base.summary.job_id,
    candidate_job_id: cand.summary.job_id,
    baseline_passport_id: base.passport?.passport_id ?? base.summary.passport_id,
    candidate_passport_id: cand.passport?.passport_id ?? cand.summary.passport_id,
    strategy_id: cand.summary.strategy_id,
    ticker: cand.summary.ticker,
    parameter_diffs: parameterDiffs,
    metric_deltas: [alignedSharpeDelta, cpcvSharpeDelta],
    distinguishable: alignedSharpeDelta.distinguishable,
    trade_diff: tradeDiff,
    passport_diff: passportDiff,
    gate_flips: gateFlips,
    causal_chain: [],
    bot_impact: botImpact,
    packet_hash: `local-fnv1a:${fnv1aHex(hashInput)}`,
    generated_at: generatedAt,
  };
}

/**
 * RFC 4180 CSV cell encoder with spreadsheet formula-injection neutralization
 * (prefixes string cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`).
 */
export function escapeCsvCell(
  value: string | number | boolean | null | undefined,
): string {
  if (value == null) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  let text = value;
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function serializeHandoff(
  packet: DeltaPacket,
  bundle: EquityReportBundle,
  format: 'json' | 'csv' | 'md',
  peerStrategyName?: string | null,
): { filename: string; mime: string; content: string } {
  const slug = (bundle.summary.strategy_id || 'strategy').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const caveats = [
    'OOS Aligned Sharpe (MBB 95% CI) and Mean CPCV Path Sharpe (point delta) are distinct metrics and must not be merged.',
    '9 promotion gates are separate from statistical evidence checks; AB-413 runs remain Pending second-stage holdout verification.',
    bundle.dataSource === 'fixture'
      ? 'AB-413 Fixture Preview compares peer strategies (not parent/child lineage); bootstrap seed=413.'
      : 'Live API comparison packet; verify parent_passport_id before promotion.',
  ];

  const provenance = {
    data_source: bundle.dataSource,
    strategy_id: bundle.summary.strategy_id,
    strategy_name: bundle.summary.strategy_name ?? bundle.summary.strategy_id,
    ticker: bundle.summary.ticker,
    baseline_job_id: packet.baseline_job_id,
    candidate_job_id: packet.candidate_job_id,
    baseline_passport_id: packet.baseline_passport_id,
    candidate_passport_id: packet.candidate_passport_id,
    packet_hash: packet.packet_hash,
    generated_at: packet.generated_at,
    bootstrap_seed: 413,
    caveats,
  };

  if (format === 'json') {
    return {
      filename: `handoff-${slug}.json`,
      mime: 'application/json;charset=utf-8',
      content: JSON.stringify({ provenance, packet }, null, 2),
    };
  }

  if (format === 'csv') {
    const selectedName = bundle.summary.strategy_name ?? bundle.summary.strategy_id;
    const selectedIsCandidate = bundle.summary.job_id === packet.candidate_job_id;
    const baselineName = selectedIsCandidate
      ? (peerStrategyName ?? '')
      : selectedName;
    const candidateName = selectedIsCandidate
      ? selectedName
      : (peerStrategyName ?? '');
    const rows: Array<Array<string | number | boolean | null | undefined>> = [
      ['section', 'key', 'baseline', 'candidate', 'delta', 'ci_low', 'ci_high', 'note'],
      ['provenance', 'data_source', bundle.dataSource, '', '', '', '', ''],
      ['provenance', 'strategy_name', baselineName, candidateName, '', '', '', `selected=${selectedName}`],
      ['provenance', 'ticker', bundle.summary.ticker, '', '', '', '', ''],
      ['provenance', 'job_id', packet.baseline_job_id, packet.candidate_job_id, '', '', '', ''],
      ['provenance', 'passport_id', packet.baseline_passport_id, packet.candidate_passport_id, '', '', '', ''],
      ['provenance', 'packet_hash', packet.packet_hash, '', '', '', '', `seed=413; generated_at=${packet.generated_at}`],
    ];

    for (const m of packet.metric_deltas) {
      rows.push([
        'metric_delta',
        m.metric_name,
        m.baseline,
        m.candidate,
        m.delta,
        m.delta_ci95 ? m.delta_ci95[0] : null,
        m.delta_ci95 ? m.delta_ci95[1] : null,
        m.note ?? '',
      ]);
    }

    rows.push([
      'trade_diff',
      'trade_counts',
      packet.trade_diff.baseline_trade_count,
      packet.trade_diff.candidate_trade_count,
      packet.trade_diff.candidate_trade_count - packet.trade_diff.baseline_trade_count,
      null,
      null,
      `matched=${packet.trade_diff.matched_trades}; added=${packet.trade_diff.added_trades}; removed=${packet.trade_diff.removed_trades}`,
    ]);
    rows.push([
      'trade_diff',
      'net_pnl_usd',
      null,
      null,
      packet.trade_diff.net_pnl_delta_usd,
      null,
      null,
      packet.trade_diff.total_cost_delta_usd != null
        ? `total_cost_delta_usd=${packet.trade_diff.total_cost_delta_usd.toFixed(2)}`
        : 'total_cost_delta_usd=unavailable',
    ]);

    for (const g of packet.gate_flips) {
      if (g.direction !== 'unchanged') {
        rows.push([
          'gate_flip',
          g.gate_name,
          g.baseline_passed,
          g.candidate_passed,
          g.direction,
          null,
          null,
          '',
        ]);
      }
    }

    rows.push(['bot_impact', 'summary', '', '', '', '', '', packet.bot_impact.summary]);
    for (let i = 0; i < caveats.length; i++) {
      rows.push(['caveat', `caveat_${i + 1}`, '', '', '', '', '', caveats[i]]);
    }

    const content = rows.map((r) => r.map((c) => escapeCsvCell(c)).join(',')).join('\r\n');
    return {
      filename: `handoff-${slug}.csv`,
      mime: 'text/csv;charset=utf-8',
      content,
    };
  }

  // Markdown format
  const fmtOpt = (v: number | null | undefined, digits = 3): string =>
    v != null && Number.isFinite(v) ? v.toFixed(digits) : '—';
  const metricLines = packet.metric_deltas.map((m) => {
    const label =
      m.metric_name === 'aligned_sharpe'
        ? 'OOS Aligned Sharpe (MBB 95% CI)'
        : m.metric_name === 'sharpe_mean'
          ? 'Mean CPCV Path Sharpe (point delta)'
          : m.metric_name;
    const ci = m.delta_ci95
      ? `[${m.delta_ci95[0].toFixed(3)}, ${m.delta_ci95[1].toFixed(3)}]`
      : '—';
    return `| ${label} | ${fmtOpt(m.baseline)} | ${fmtOpt(m.candidate)} | ${fmtOpt(m.delta)} | ${ci} | ${m.distinguishable ? 'Yes' : 'No'} |`;
  });

  const flipped = packet.gate_flips.filter((g) => g.direction !== 'unchanged');
  const flipSection =
    flipped.length === 0
      ? '- None (all evaluated evidence checks and promotion gates unchanged).'
      : flipped
          .map(
            (g) =>
              `- \`${g.gate_name}\`: ${String(g.baseline_passed)} → ${String(g.candidate_passed)} (${g.direction})`,
          )
          .join('\n');

  const md = [
    `# Strategy Handoff Packet — ${bundle.summary.strategy_name ?? bundle.summary.strategy_id}`,
    '',
    `- **Data Source:** ${bundle.dataSource}`,
    `- **Ticker:** ${bundle.summary.ticker}`,
    `- **Baseline Job / Passport:** \`${packet.baseline_job_id}\` / \`${packet.baseline_passport_id ?? 'none'}\``,
    `- **Candidate Job / Passport:** \`${packet.candidate_job_id}\` / \`${packet.candidate_passport_id ?? 'none'}\``,
    `- **Packet Hash:** \`${packet.packet_hash}\``,
    `- **Generated At:** ${packet.generated_at}`,
    `- **Bootstrap Seed:** 413`,
    '',
    '## Metric Deltas',
    '',
    '| Metric | Baseline | Candidate | Delta | 95% CI | Distinguishable |',
    '|---|---:|---:|---:|---|---|',
    ...metricLines,
    '',
    '## Trade Diff',
    '',
    `- Baseline trades: ${packet.trade_diff.baseline_trade_count} | Candidate trades: ${packet.trade_diff.candidate_trade_count}`,
    `- Matched: ${packet.trade_diff.matched_trades} | Added: ${packet.trade_diff.added_trades} | Removed: ${packet.trade_diff.removed_trades}`,
    `- Net P&L Delta (USD): ${packet.trade_diff.net_pnl_delta_usd.toFixed(2)}`,
    `- Total Cost Delta (USD): ${packet.trade_diff.total_cost_delta_usd != null ? packet.trade_diff.total_cost_delta_usd.toFixed(2) : '—'}`,
    '',
    '## Gate Flips',
    '',
    flipSection,
    '',
    '## Bot Impact & Caveats',
    '',
    `- ${packet.bot_impact.summary}`,
    ...caveats.map((c) => `- ${c}`),
    '',
  ].join('\n');

  return {
    filename: `handoff-${slug}.md`,
    mime: 'text/markdown;charset=utf-8',
    content: md,
  };
}

// ===========================================================================
// v10 Core Analytics Expansion (Risk Scorecard, Distributions, Crashes,
// Forward Climate Mix, Rolling Drift & PSI, Edge Decay Brake, Stationary
// Block Bootstrap 3Y, Violins, Shock Breakpoint, Cushion Grid, Frontier,
// Trade CSV, Glossary, Watercolor Avatars)
// ===========================================================================

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

export type CurvePointInput = MarketPricePoint | EquityCurvePoint | DatedValue;

function extractCurveLevel(pt: CurvePointInput): number {
  if ('close' in pt) return pt.close;
  if ('equity' in pt) return pt.equity;
  return pt.value;
}

function extractNumericReturns(input: readonly DatedValue[] | readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const item = input[i];
    const v = typeof item === 'number' ? item : item.value;
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

function buildEquityStatsFromReturns(rets: readonly number[]): {
  totalReturnPct: number | null;
  cagrPct: number | null;
  maxDdPct: number | null;
  maxRecoveryDays: number | null;
  longestUnderwaterDays: number;
} {
  if (rets.length === 0) {
    return {
      totalReturnPct: null,
      cagrPct: null,
      maxDdPct: null,
      maxRecoveryDays: null,
      longestUnderwaterDays: 0,
    };
  }

  let eq = 1.0;
  let peak = 1.0;
  let maxDd = 0;
  let currentUnderwater = 0;
  let maxCompletedRecovery = 0;
  let hasCompletedRecovery = false;
  let longestUnderwaterDays = 0;

  for (let i = 0; i < rets.length; i++) {
    const r = rets[i];
    if (!Number.isFinite(r)) continue;
    eq = Math.max(1e-12, eq * (1 + r));
    if (eq >= peak - 1e-12) {
      if (currentUnderwater > 0) {
        hasCompletedRecovery = true;
        if (currentUnderwater > maxCompletedRecovery) {
          maxCompletedRecovery = currentUnderwater;
        }
      }
      peak = Math.max(peak, eq);
      currentUnderwater = 0;
    } else {
      currentUnderwater += 1;
      if (currentUnderwater > longestUnderwaterDays) {
        longestUnderwaterDays = currentUnderwater;
      }
      const dd = (peak - eq) / peak;
      if (dd > maxDd) maxDd = dd;
    }
  }

  const totalReturnPct = (eq - 1) * 100;
  const cagrPct = eq > 0 ? (Math.pow(eq, 252 / rets.length) - 1) * 100 : null;
  const maxDdPct = maxDd * 100;
  const maxRecoveryDays =
    maxDd === 0 ? 0 : hasCompletedRecovery ? maxCompletedRecovery : null;

  return {
    totalReturnPct,
    cagrPct,
    maxDdPct,
    maxRecoveryDays,
    longestUnderwaterDays,
  };
}

function silvermanKde(
  sortedFinite: readonly number[],
  opts?: { kdePoints?: number; bandwidth?: number },
): { kde: { x: number; y: number }[]; bandwidth: number } {
  const n = sortedFinite.length;
  if (n < 2) return { kde: [], bandwidth: 0 };

  const minVal = sortedFinite[0];
  const maxVal = sortedFinite[n - 1];
  const range = maxVal - minVal;
  if (range <= 0) return { kde: [], bandwidth: 0 };

  const std = sampleStd(sortedFinite) ?? 0;
  const q25 = quantileSorted(sortedFinite, 0.25);
  const q75 = quantileSorted(sortedFinite, 0.75);
  const iqr = q75 - q25;
  const robustScale = iqr > 0 ? Math.min(std, iqr / 1.34) : std;
  const h =
    opts?.bandwidth != null && Number.isFinite(opts.bandwidth) && opts.bandwidth > 0
      ? opts.bandwidth
      : robustScale > 0
        ? 0.9 * robustScale * Math.pow(n, -0.2)
        : range / 10;

  if (!Number.isFinite(h) || h <= 0) return { kde: [], bandwidth: 0 };

  const count = Math.max(16, Math.min(256, Math.round(opts?.kdePoints ?? 80)));
  const lo = minVal - 0.5 * h;
  const hi = maxVal + 0.5 * h;
  const step = (hi - lo) / (count - 1);
  const scale = INV_SQRT_2PI / (n * h);

  const kde: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const x = lo + i * step;
    let sum = 0;
    for (let j = 0; j < n; j++) {
      const z = (x - sortedFinite[j]) / h;
      sum += Math.exp(-0.5 * z * z);
    }
    kde.push({ x, y: sum * scale });
  }
  return { kde, bandwidth: h };
}

// ---------------------------------------------------------------------------
// 1. Full Risk Scorecard
// ---------------------------------------------------------------------------

export interface FullRiskScorecard {
  sharpe: number | null;
  sortino: number | null;
  calmar: number | null;
  omega: number | null;
  profitFactor: number | null;
  expectancyPct: number | null;
  payoffRatio: number | null;
  winRate: number | null;
  /** Annualized OLS alpha vs. underlying market curve (decimal, e.g. 0.02 = +2%/yr). */
  alpha: number | null;
  /** Annualized OLS alpha in percentage points (alpha * 100). */
  alphaPct: number | null;
  beta: number | null;
  rSquared: number | null;
  maxLossStreak: number;
  cagrPct: number | null;
  maxDdPct: number | null;
  maxRecoveryDays: number | null;
  longestUnderwaterDays: number;
  annVolPct: number | null;
  totalReturnPct: number | null;
  avgWinPct: number | null;
  avgLossPct: number | null;
  nDays: number;
  nTrades: number;
  nAlignedMarketDays: number;
}

export function computeFullRiskScorecard(
  dailyRets: readonly DatedValue[],
  marketCurve: readonly CurvePointInput[] | null | undefined,
  trades: readonly EquityTradeRecord[],
): FullRiskScorecard {
  const validDaily = dailyRets.filter((d) => Number.isFinite(d.value));
  const retVals = validDaily.map((d) => d.value);
  const nDays = retVals.length;

  const meanDaily = sampleMean(retVals);
  const stdDaily = sampleStd(retVals);
  const sharpe = annualizedSharpe(retVals);
  const annVolPct = stdDaily != null && stdDaily > 0 ? stdDaily * SQRT_252 * 100 : null;

  // Sortino (threshold = 0, semi-deviation over all n observations)
  let sortino: number | null = null;
  if (nDays >= 2 && meanDaily != null) {
    let downSq = 0;
    for (let i = 0; i < nDays; i++) {
      if (retVals[i] < 0) downSq += retVals[i] * retVals[i];
    }
    const downDev = Math.sqrt(downSq / nDays);
    if (downDev > 0) {
      sortino = (meanDaily / downDev) * SQRT_252;
    }
  }

  // Omega (threshold = 0)
  let omega: number | null = null;
  if (nDays >= 1) {
    let gains = 0;
    let losses = 0;
    for (let i = 0; i < nDays; i++) {
      if (retVals[i] > 0) gains += retVals[i];
      else if (retVals[i] < 0) losses += -retVals[i];
    }
    if (losses > 0) omega = gains / losses;
  }

  const eqStats = buildEquityStatsFromReturns(retVals);
  const calmar =
    eqStats.cagrPct != null && eqStats.maxDdPct != null && eqStats.maxDdPct > 0
      ? eqStats.cagrPct / eqStats.maxDdPct
      : null;

  // Trade-level metrics
  const closed = closedTradesByExit([...trades]);
  const nTrades = closed.length;
  let wins = 0;
  let grossWinUsd = 0;
  let grossLossUsd = 0;
  let curLossStreak = 0;
  let maxLossStreak = 0;
  const winPcts: number[] = [];
  const lossPcts: number[] = [];
  const allPcts: number[] = [];

  for (const t of closed) {
    const pnl = t.realized_pnl ?? 0;
    if (pnl > 0) {
      wins += 1;
      grossWinUsd += pnl;
      curLossStreak = 0;
    } else if (pnl < 0) {
      grossLossUsd += Math.abs(pnl);
      curLossStreak += 1;
      if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
    } else {
      curLossStreak = 0;
    }

    if (t.realized_pnl_pct != null && Number.isFinite(t.realized_pnl_pct)) {
      allPcts.push(t.realized_pnl_pct);
      if (t.realized_pnl_pct > 0) winPcts.push(t.realized_pnl_pct);
      else if (t.realized_pnl_pct < 0) lossPcts.push(t.realized_pnl_pct);
    }
  }

  const winRate = nTrades > 0 ? wins / nTrades : null;
  const profitFactor = nTrades > 0 && grossLossUsd > 0 ? grossWinUsd / grossLossUsd : null;
  const avgWinPct = sampleMean(winPcts);
  const avgLossPct = sampleMean(lossPcts);
  const payoffRatio =
    avgWinPct != null && avgLossPct != null && Math.abs(avgLossPct) > 0
      ? avgWinPct / Math.abs(avgLossPct)
      : null;
  const expectancyPct = sampleMean(allPcts);

  // OLS Alpha / Beta / R^2 vs. underlying market curve
  let alpha: number | null = null;
  let alphaPct: number | null = null;
  let beta: number | null = null;
  let rSquared: number | null = null;
  let nAlignedMarketDays = 0;

  if (marketCurve && marketCurve.length >= 2 && validDaily.length >= 2) {
    const mktRetByDate = new Map<string, number>();
    for (let i = 1; i < marketCurve.length; i++) {
      const prev = extractCurveLevel(marketCurve[i - 1]);
      const curr = extractCurveLevel(marketCurve[i]);
      if (Number.isFinite(prev) && Number.isFinite(curr) && prev > 0) {
        mktRetByDate.set(marketCurve[i].date, curr / prev - 1);
      }
    }

    const xs: number[] = [];
    const ys: number[] = [];
    for (const d of validDaily) {
      const mr = mktRetByDate.get(d.date);
      if (mr != null && Number.isFinite(mr)) {
        xs.push(mr);
        ys.push(d.value);
      }
    }
    nAlignedMarketDays = xs.length;

    if (nAlignedMarketDays >= 3) {
      const mx = sampleMean(xs)!;
      const my = sampleMean(ys)!;
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      for (let i = 0; i < nAlignedMarketDays; i++) {
        const dx = xs[i] - mx;
        const dy = ys[i] - my;
        sxx += dx * dx;
        syy += dy * dy;
        sxy += dx * dy;
      }
      if (sxx > 1e-18) {
        beta = sxy / sxx;
        const alphaDaily = my - beta * mx;
        alpha = alphaDaily * 252;
        alphaPct = alpha * 100;
        rSquared = syy > 1e-18 ? Math.min(1, Math.max(0, (sxy * sxy) / (sxx * syy))) : null;
      }
    }
  }

  return {
    sharpe,
    sortino,
    calmar,
    omega,
    profitFactor,
    expectancyPct,
    payoffRatio,
    winRate,
    alpha,
    alphaPct,
    beta,
    rSquared,
    maxLossStreak,
    cagrPct: eqStats.cagrPct,
    maxDdPct: eqStats.maxDdPct,
    maxRecoveryDays: eqStats.maxRecoveryDays,
    longestUnderwaterDays: eqStats.longestUnderwaterDays,
    annVolPct,
    totalReturnPct: eqStats.totalReturnPct,
    avgWinPct,
    avgLossPct,
    nDays,
    nTrades,
    nAlignedMarketDays,
  };
}

// ---------------------------------------------------------------------------
// 2. Return Histogram, Freedman–Diaconis / Sturges & Silverman KDE
// ---------------------------------------------------------------------------

export interface ReturnHistogramBin {
  x0: number;
  x1: number;
  mid: number;
  count: number;
  density: number;
  winCount: number;
  lossCount: number;
}

export interface ReturnHistogramAndKdeResult {
  bins: ReturnHistogramBin[];
  kde: { x: number; y: number }[];
  bandwidth: number;
  binWidth: number;
  ruleUsed: 'freedman_diaconis' | 'sturges' | 'single_value' | 'empty';
  n: number;
  mean: number | null;
  std: number | null;
  winsCount: number;
  lossesCount: number;
  winsMean: number | null;
  lossesMean: number | null;
  winsBins: { x0: number; x1: number; count: number }[];
  lossesBins: { x0: number; x1: number; count: number }[];
}

export function computeReturnHistogramAndKde(
  values: readonly number[],
  opts?: { kdePoints?: number; minBins?: number; maxBins?: number; bandwidth?: number },
): ReturnHistogramAndKdeResult {
  const finite = values.filter((v) => Number.isFinite(v));
  const n = finite.length;
  if (n === 0) {
    return {
      bins: [],
      kde: [],
      bandwidth: 0,
      binWidth: 0,
      ruleUsed: 'empty',
      n: 0,
      mean: null,
      std: null,
      winsCount: 0,
      lossesCount: 0,
      winsMean: null,
      lossesMean: null,
      winsBins: [],
      lossesBins: [],
    };
  }

  const sorted = [...finite].sort((a, b) => a - b);
  const minVal = sorted[0];
  const maxVal = sorted[n - 1];
  const range = maxVal - minVal;
  const mean = sampleMean(sorted);
  const std = sampleStd(sorted);

  const wins = sorted.filter((v) => v > 0);
  const losses = sorted.filter((v) => v <= 0);
  const winsMean = sampleMean(wins);
  const lossesMean = sampleMean(losses);

  if (range <= 0) {
    const bin: ReturnHistogramBin = {
      x0: minVal - 0.5,
      x1: maxVal + 0.5,
      mid: minVal,
      count: n,
      density: n,
      winCount: wins.length,
      lossCount: losses.length,
    };
    return {
      bins: [bin],
      kde: [],
      bandwidth: 0,
      binWidth: 1,
      ruleUsed: 'single_value',
      n,
      mean,
      std: 0,
      winsCount: wins.length,
      lossesCount: losses.length,
      winsMean,
      lossesMean,
      winsBins: wins.length > 0 ? [{ x0: bin.x0, x1: bin.x1, count: wins.length }] : [],
      lossesBins: losses.length > 0 ? [{ x0: bin.x0, x1: bin.x1, count: losses.length }] : [],
    };
  }

  const minBins = Math.max(1, Math.round(opts?.minBins ?? 5));
  const maxBins = Math.max(minBins, Math.round(opts?.maxBins ?? 40));

  const q25 = quantileSorted(sorted, 0.25);
  const q75 = quantileSorted(sorted, 0.75);
  const iqr = q75 - q25;
  const fdWidth = iqr > 0 ? 2 * iqr * Math.pow(n, -1 / 3) : 0;

  let ruleUsed: 'freedman_diaconis' | 'sturges';
  let rawBins: number;
  if (fdWidth > 0 && Number.isFinite(fdWidth)) {
    ruleUsed = 'freedman_diaconis';
    rawBins = Math.ceil(range / fdWidth);
  } else {
    ruleUsed = 'sturges';
    rawBins = Math.ceil(Math.log2(n) + 1);
  }

  const numBins = Math.max(minBins, Math.min(maxBins, rawBins));
  const binWidth = range / numBins;

  const bins: ReturnHistogramBin[] = Array.from({ length: numBins }, (_, i) => {
    const x0 = minVal + i * binWidth;
    const x1 = i === numBins - 1 ? maxVal : minVal + (i + 1) * binWidth;
    return {
      x0,
      x1,
      mid: (x0 + x1) / 2,
      count: 0,
      density: 0,
      winCount: 0,
      lossCount: 0,
    };
  });

  for (const v of sorted) {
    const idx = Math.min(numBins - 1, Math.max(0, Math.floor((v - minVal) / binWidth)));
    bins[idx].count += 1;
    if (v > 0) bins[idx].winCount += 1;
    else bins[idx].lossCount += 1;
  }

  for (const b of bins) {
    b.density = b.count / (n * binWidth);
  }

  const { kde, bandwidth } = silvermanKde(sorted, {
    kdePoints: opts?.kdePoints,
    bandwidth: opts?.bandwidth,
  });

  return {
    bins,
    kde,
    bandwidth,
    binWidth,
    ruleUsed,
    n,
    mean,
    std,
    winsCount: wins.length,
    lossesCount: losses.length,
    winsMean,
    lossesMean,
    winsBins: bins.map((b) => ({ x0: b.x0, x1: b.x1, count: b.winCount })),
    lossesBins: bins.map((b) => ({ x0: b.x0, x1: b.x1, count: b.lossCount })),
  };
}

// ---------------------------------------------------------------------------
// 3. Normal Q-Q Plot (Acklam Rational Approx)
// ---------------------------------------------------------------------------

export interface NormalQQPoint {
  prob: number;
  theoretical: number;
  sampleStandardized: number;
  sampleRaw: number;
}

export interface NormalQQResult {
  points: NormalQQPoint[];
  slope: number | null;
  intercept: number | null;
  rawSlope: number | null;
  rawIntercept: number | null;
  rSquared: number | null;
  n: number;
}

export function computeNormalQQ(values: readonly number[]): NormalQQResult {
  const finite = values.filter((v) => Number.isFinite(v));
  const n = finite.length;
  if (n < 2) {
    return {
      points: [],
      slope: null,
      intercept: null,
      rawSlope: null,
      rawIntercept: null,
      rSquared: null,
      n,
    };
  }

  const sorted = [...finite].sort((a, b) => a - b);
  const mean = sampleMean(sorted)!;
  const std = sampleStd(sorted);
  if (std == null || std <= 0) {
    return {
      points: [],
      slope: null,
      intercept: null,
      rawSlope: null,
      rawIntercept: null,
      rSquared: null,
      n,
    };
  }

  const points: NormalQQPoint[] = [];
  const stdSorted: number[] = [];
  for (let i = 0; i < n; i++) {
    // Blom plotting positions: symmetric p_i + p_{n-1-i} = 1
    const prob = (i + 1 - 0.375) / (n + 0.25);
    const theoretical = normInv(prob);
    const sampleStandardized = (sorted[i] - mean) / std;
    stdSorted.push(sampleStandardized);
    if (theoretical != null) {
      points.push({
        prob,
        theoretical,
        sampleStandardized,
        sampleRaw: sorted[i],
      });
    }
  }

  const z25 = normInv(0.25)!;
  const z75 = normInv(0.75)!;
  const y25 = quantileSorted(stdSorted, 0.25);
  const y75 = quantileSorted(stdSorted, 0.75);
  const slope = (y75 - y25) / (z75 - z25);
  const intercept = y25 - slope * z25;
  const rawSlope = slope * std;
  const rawIntercept = mean + intercept * std;

  // Pearson R^2 between theoretical and standardized sample quantiles
  const mx = sampleMean(points.map((p) => p.theoretical))!;
  const my = sampleMean(points.map((p) => p.sampleStandardized))!;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    const dx = p.theoretical - mx;
    const dy = p.sampleStandardized - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const rSquared =
    sxx > 1e-18 && syy > 1e-18
      ? Math.min(1, Math.max(0, (sxy * sxy) / (sxx * syy)))
      : null;

  return {
    points,
    slope,
    intercept,
    rawSlope,
    rawIntercept,
    rSquared,
    n,
  };
}

// ---------------------------------------------------------------------------
// 4. Tail Ribbon (VaR / CVaR, Higher Moments, MFE / MAE)
// ---------------------------------------------------------------------------

export interface TailRibbonStats {
  var95Pct: number | null;
  var99Pct: number | null;
  cvar95Pct: number | null;
  cvar99Pct: number | null;
  skewness: number | null;
  excessKurtosis: number | null;
  iqrPct: number | null;
  tailRatio: number | null;
  p95WinnerPct: number | null;
  avgMfePct: number | null;
  avgMaePct: number | null;
  nDays: number;
  nTrades: number;
  nMfe: number;
  nMae: number;
}

export function computeTailRibbon(
  dailyRets: readonly DatedValue[] | readonly number[],
  trades: readonly EquityTradeRecord[],
): TailRibbonStats {
  const rets = extractNumericReturns(dailyRets);
  const nDays = rets.length;
  const sorted = [...rets].sort((a, b) => a - b);

  let var95Pct: number | null = null;
  let var99Pct: number | null = null;
  let cvar95Pct: number | null = null;
  let cvar99Pct: number | null = null;
  let iqrPct: number | null = null;
  let tailRatio: number | null = null;

  if (nDays >= 2) {
    const q01 = quantileSorted(sorted, 0.01);
    const q05 = quantileSorted(sorted, 0.05);
    const q25 = quantileSorted(sorted, 0.25);
    const q75 = quantileSorted(sorted, 0.75);
    const q95 = quantileSorted(sorted, 0.95);

    var95Pct = q05 * 100;
    var99Pct = q01 * 100;

    const tail95 = sorted.filter((v) => v <= q05);
    const tail99 = sorted.filter((v) => v <= q01);
    cvar95Pct = tail95.length > 0 ? sampleMean(tail95)! * 100 : var95Pct;
    cvar99Pct = tail99.length > 0 ? sampleMean(tail99)! * 100 : var99Pct;

    iqrPct = (q75 - q25) * 100;
    tailRatio = Math.abs(q05) > 1e-12 ? Math.abs(q95) / Math.abs(q05) : null;
  }

  let skewness: number | null = null;
  let excessKurtosis: number | null = null;
  const mean = sampleMean(rets);
  const std = sampleStd(rets);
  if (mean != null && std != null && std > 0) {
    if (nDays >= 3) {
      let m3 = 0;
      for (let i = 0; i < nDays; i++) {
        const z = (rets[i] - mean) / std;
        m3 += z * z * z;
      }
      skewness = (nDays / ((nDays - 1) * (nDays - 2))) * m3;
    }
    if (nDays >= 4) {
      let m4 = 0;
      for (let i = 0; i < nDays; i++) {
        const z = (rets[i] - mean) / std;
        m4 += z * z * z * z;
      }
      const term1 =
        ((nDays * (nDays + 1)) / ((nDays - 1) * (nDays - 2) * (nDays - 3))) * m4;
      const term2 =
        (3 * (nDays - 1) * (nDays - 1)) / ((nDays - 2) * (nDays - 3));
      excessKurtosis = term1 - term2;
    }
  }

  const closed = closedTradesByExit([...trades]);
  const winningPcts = closed
    .map((t) => t.realized_pnl_pct)
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  const p95WinnerPct =
    winningPcts.length > 0 ? quantileSorted(winningPcts, 0.95) : null;

  const mfes = closed
    .map((t) => t.mfe_pct)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const maes = closed
    .map((t) => t.mae_pct)
    .filter((v): v is number => v != null && Number.isFinite(v));

  return {
    var95Pct,
    var99Pct,
    cvar95Pct,
    cvar99Pct,
    skewness,
    excessKurtosis,
    iqrPct,
    tailRatio,
    p95WinnerPct,
    avgMfePct: sampleMean(mfes),
    avgMaePct: sampleMean(maes),
    nDays,
    nTrades: closed.length,
    nMfe: mfes.length,
    nMae: maes.length,
  };
}

// ---------------------------------------------------------------------------
// 5. Historical Crash Episode Slices (2020 COVID, 2022 Rate Bear, 2025 Tariff)
// ---------------------------------------------------------------------------

export interface CrashEpisodeSpec {
  id: 'covid_2020' | 'rate_bear_2022' | 'tariff_2025';
  label: string;
  startDate: string;
  endDate: string;
}

export const CRASH_EPISODES: readonly CrashEpisodeSpec[] = [
  {
    id: 'covid_2020',
    label: '2020 COVID Crash',
    startDate: '2020-02-19',
    endDate: '2020-03-23',
  },
  {
    id: 'rate_bear_2022',
    label: '2022 Rate Bear',
    startDate: '2022-01-03',
    endDate: '2022-10-14',
  },
  {
    id: 'tariff_2025',
    label: '2025 Tariff Shock',
    startDate: '2025-02-19',
    endDate: '2025-04-21',
  },
] as const;

export interface CrashEpisodeSlice {
  id: CrashEpisodeSpec['id'];
  label: string;
  startDate: string;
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
  note: string;
}

function computeCurveWindowDdAndRecovery(curve: readonly DatedValue[]): {
  maxDdPct: number | null;
  recoveryDays: number | null;
} {
  if (curve.length < 2) return { maxDdPct: null, recoveryDays: null };

  let peak = curve[0].value;
  let peakIdx = 0;
  let maxDd = 0;
  let worstPeakIdx = 0;
  let worstPeakVal = peak;
  let worstTroughIdx = 0;

  for (let i = 1; i < curve.length; i++) {
    const v = curve[i].value;
    if (v > peak) {
      peak = v;
      peakIdx = i;
    } else if (peak > 0) {
      const dd = (peak - v) / peak;
      if (dd > maxDd) {
        maxDd = dd;
        worstPeakIdx = peakIdx;
        worstPeakVal = peak;
        worstTroughIdx = i;
      }
    }
  }

  if (maxDd === 0) {
    return { maxDdPct: 0, recoveryDays: 0 };
  }

  let recoveryDays: number | null = null;
  for (let i = worstTroughIdx + 1; i < curve.length; i++) {
    if (curve[i].value >= worstPeakVal - 1e-12) {
      recoveryDays = i - worstPeakIdx;
      break;
    }
  }

  return { maxDdPct: maxDd * 100, recoveryDays };
}

export function computeCrashEpisodeSlices(
  meanCurve: readonly EquityCurvePoint[] | null | undefined,
  marketCurve: readonly MarketPricePoint[] | null | undefined,
  trades: readonly EquityTradeRecord[],
): CrashEpisodeSlice[] {
  const stratPts = (meanCurve ?? []).filter(
    (p) => Number.isFinite(p.equity) && p.equity > 0,
  );
  const mktPts = (marketCurve ?? []).filter(
    (p) => Number.isFinite(p.close) && p.close > 0,
  );

  const note =
    'Episode paths are sliced from the CPCV OOS daily series (re-indexed to 1.0 at episode start); % sessions flat in cash is inferred from active trade [entry_date, exit_date] spans when daily exposure arrays are absent.';

  return CRASH_EPISODES.map((ep) => {
    const sSlice = stratPts.filter(
      (p) => p.date >= ep.startDate && p.date <= ep.endDate,
    );
    const mSlice = mktPts.filter(
      (p) => p.date >= ep.startDate && p.date <= ep.endDate,
    );

    const strategyCurve: DatedValue[] =
      sSlice.length > 0
        ? sSlice.map((p) => ({ date: p.date, value: p.equity / sSlice[0].equity }))
        : [];
    const benchmarkCurve: DatedValue[] =
      mSlice.length > 0
        ? mSlice.map((p) => ({ date: p.date, value: p.close / mSlice[0].close }))
        : [];

    const episodeReturnPct =
      strategyCurve.length >= 2
        ? (strategyCurve[strategyCurve.length - 1].value - 1) * 100
        : null;
    const benchmarkReturnPct =
      benchmarkCurve.length >= 2
        ? (benchmarkCurve[benchmarkCurve.length - 1].value - 1) * 100
        : null;
    const excessReturnPct =
      episodeReturnPct != null && benchmarkReturnPct != null
        ? episodeReturnPct - benchmarkReturnPct
        : null;

    const stratDd = computeCurveWindowDdAndRecovery(strategyCurve);
    const benchDd = computeCurveWindowDdAndRecovery(benchmarkCurve);

    const overlappingTrades = trades.filter(
      (t) =>
        t.entry_date <= ep.endDate &&
        (t.exit_date == null || t.exit_date >= ep.startDate),
    );

    const sessionDates =
      strategyCurve.length > 0
        ? strategyCurve.map((p) => p.date)
        : benchmarkCurve.map((p) => p.date);
    const nSessions = sessionDates.length;

    let pctSessionsFlatInCash: number | null = null;
    if (nSessions > 0) {
      let flatCount = 0;
      for (const date of sessionDates) {
        const active = overlappingTrades.some(
          (t) =>
            t.entry_date <= date && (t.exit_date == null || t.exit_date >= date),
        );
        if (!active) flatCount += 1;
      }
      pctSessionsFlatInCash = (flatCount / nSessions) * 100;
    }

    return {
      id: ep.id,
      label: ep.label,
      startDate: ep.startDate,
      endDate: ep.endDate,
      inCoverage: strategyCurve.length >= 2 || benchmarkCurve.length >= 2,
      nSessions,
      strategyCurve,
      benchmarkCurve,
      episodeReturnPct,
      benchmarkReturnPct,
      excessReturnPct,
      episodeMaxDdPct: stratDd.maxDdPct,
      benchmarkMaxDdPct: benchDd.maxDdPct,
      recoveryDays: stratDd.recoveryDays,
      tradesActive: overlappingTrades.length,
      pctSessionsFlatInCash,
      note,
    };
  });
}

// ---------------------------------------------------------------------------
// 6. Forward Climate Mix (Conditional Cells + 4 Forward Mixes + Break-Even)
// ---------------------------------------------------------------------------

export interface ClimateDayObservation {
  date: string;
  regime: RegimeId | string | null;
  stress?: string | null;
}

export type ClimateInput =
  | readonly WeatherBar[]
  | readonly ClimateDayObservation[]
  | AnyCPCVChartData
  | null
  | undefined;

interface NormalizedClimateDay {
  date: string;
  key: string;
  label: string;
  isElevatedOrCrisis: boolean;
  isCrisis: boolean;
}

function normalizeClimateSeries(v25Climate: ClimateInput): NormalizedClimateDay[] {
  if (!v25Climate) return [];
  const raw: readonly (WeatherBar | ClimateDayObservation)[] = Array.isArray(v25Climate)
    ? v25Climate
    : buildWeatherSeries(v25Climate as AnyCPCVChartData);

  const out: NormalizedClimateDay[] = [];
  for (const row of raw) {
    if (row.regime == null) continue;
    if (typeof row.regime === 'number' && isRegimeId(row.regime)) {
      const name = REGIME_PALETTE[row.regime].name;
      out.push({
        date: row.date,
        key: name,
        label: name,
        isElevatedOrCrisis: row.regime === 2 || row.regime === 3,
        isCrisis: row.regime === 3,
      });
    } else if (typeof row.regime === 'string' && row.regime.trim().length > 0) {
      const key = row.regime.trim();
      const stress = 'stress' in row ? (row.stress ?? '') : '';
      const combined = `${key} ${stress}`;
      const isCrisis = /crisis/i.test(combined);
      const isElevatedOrCrisis = isCrisis || /elevated|stress|high_vol/i.test(combined);
      out.push({
        date: row.date,
        key,
        label: key,
        isElevatedOrCrisis,
        isCrisis,
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type ClimateCellVerdict = 'Win' | 'Struggle' | 'Fail' | 'Insufficient n<30';

export interface ClimateCellSummary {
  key: string;
  label: string;
  isElevatedOrCrisis: boolean;
  isCrisis: boolean;
  nDays: number;
  occupancyPct: number;
  annReturnPct: number | null;
  annVolPct: number | null;
  sharpe: number | null;
  nTrades: number;
  winRate: number | null;
  winRateCi: Interval | null;
  meanTradeReturnPct: number | null;
  meanTradeReturnCi: Interval | null;
  verdict: ClimateCellVerdict;
}

export interface ForwardClimateMixRow {
  id: 'historical_discovery' | 'trailing_63d' | 'markov_1y' | 'adverse_bear_stress';
  label: string;
  weights: Record<string, number>;
  expectedAnnReturnPct: number | null;
  expectedAnnVolPct: number | null;
  expectedSharpe: number | null;
  description: string;
}

export interface ForwardClimateMixResult {
  cells: ClimateCellSummary[];
  stateKeys: string[];
  transitionMatrix: number[][];
  mixes: ForwardClimateMixRow[];
  /** Crisis occupancy share in [0, 1] where expected annual return crosses zero, or null. */
  breakEvenCrisisShare: number | null;
  nAlignedDays: number;
  currentStateKey: string | null;
}

const CANONICAL_REGIME_ORDER = ['CALM', 'NORMAL', 'ELEVATED', 'CRISIS'];

export function computeForwardClimateMix(
  dailyRets: readonly DatedValue[],
  v25Climate: ClimateInput,
  trades: readonly EquityTradeRecord[],
): ForwardClimateMixResult {
  const climateDays = normalizeClimateSeries(v25Climate);
  const retByDate = new Map<string, number>();
  for (const d of dailyRets) {
    if (Number.isFinite(d.value)) retByDate.set(d.date, d.value);
  }

  const aligned = climateDays.filter((c) => retByDate.has(c.date));
  const nAlignedDays = aligned.length;
  if (nAlignedDays === 0) {
    return {
      cells: [],
      stateKeys: [],
      transitionMatrix: [],
      mixes: [],
      breakEvenCrisisShare: null,
      nAlignedDays: 0,
      currentStateKey: null,
    };
  }

  const climateByDate = new Map<string, NormalizedClimateDay>();
  const keyMeta = new Map<
    string,
    { label: string; isElevatedOrCrisis: boolean; isCrisis: boolean }
  >();
  for (const c of climateDays) {
    climateByDate.set(c.date, c);
    if (!keyMeta.has(c.key)) {
      keyMeta.set(c.key, {
        label: c.label,
        isElevatedOrCrisis: c.isElevatedOrCrisis,
        isCrisis: c.isCrisis,
      });
    }
  }

  const presentKeys = Array.from(new Set(aligned.map((a) => a.key)));
  const allCanonical = presentKeys.every((k) => CANONICAL_REGIME_ORDER.includes(k));
  const stateKeys = allCanonical
    ? CANONICAL_REGIME_ORDER.filter((k) => presentKeys.includes(k))
    : presentKeys.sort((a, b) => a.localeCompare(b));

  const stateIndex = new Map<string, number>(stateKeys.map((k, idx) => [k, idx]));
  const K = stateKeys.length;

  const dailyByKey = new Map<string, number[]>(stateKeys.map((k) => [k, []]));
  for (const a of aligned) {
    dailyByKey.get(a.key)!.push(retByDate.get(a.date)!);
  }

  const closed = closedTradesByExit([...trades]);
  const tradesByKey = new Map<string, EquityTradeRecord[]>(stateKeys.map((k) => [k, []]));
  for (const t of closed) {
    const byDate = climateByDate.get(t.entry_date)?.key;
    const fallbackKey =
      isRegimeId(t.entry_regime) ? REGIME_PALETTE[t.entry_regime].name : null;
    const key =
      byDate && tradesByKey.has(byDate)
        ? byDate
        : fallbackKey && tradesByKey.has(fallbackKey)
          ? fallbackKey
          : null;
    if (key) tradesByKey.get(key)!.push(t);
  }

  const cells: ClimateCellSummary[] = stateKeys.map((key) => {
    const meta = keyMeta.get(key)!;
    const rets = dailyByKey.get(key)!;
    const cellTrades = tradesByKey.get(key)!;
    const nDays = rets.length;
    const occupancyPct = (nDays / nAlignedDays) * 100;

    const meanDaily = sampleMean(rets);
    const stdDaily = sampleStd(rets);
    const annReturnPct = meanDaily != null ? meanDaily * 252 * 100 : null;
    const annVolPct = stdDaily != null ? stdDaily * SQRT_252 * 100 : null;
    const sharpe = annualizedSharpe(rets);

    const nTrades = cellTrades.length;
    const wins = cellTrades.filter((t) => (t.realized_pnl ?? 0) > 0).length;
    const winRate = nTrades > 0 ? wins / nTrades : null;
    const winRateCi = nTrades >= 2 ? wilsonInterval(wins, nTrades) : null;

    const pcts = cellTrades
      .map((t) => t.realized_pnl_pct)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const meanTradeReturnPct = sampleMean(pcts);
    const stdTradeReturnPct = sampleStd(pcts);
    const meanTradeReturnCi: Interval | null =
      meanTradeReturnPct != null && stdTradeReturnPct != null && pcts.length >= 2
        ? [
            meanTradeReturnPct -
              (tCrit95TwoSided(pcts.length - 1) * stdTradeReturnPct) /
                Math.sqrt(pcts.length),
            meanTradeReturnPct +
              (tCrit95TwoSided(pcts.length - 1) * stdTradeReturnPct) /
                Math.sqrt(pcts.length),
          ]
        : null;

    let verdict: ClimateCellVerdict;
    if (nTrades < 30) {
      verdict = 'Insufficient n<30';
    } else if (
      (meanTradeReturnCi != null && meanTradeReturnCi[0] > 0) ||
      ((annReturnPct ?? 0) > 0 && winRateCi != null && winRateCi[0] > 0.5)
    ) {
      verdict = 'Win';
    } else if (
      (meanTradeReturnCi != null && meanTradeReturnCi[1] < 0) ||
      ((annReturnPct ?? 0) < 0 && (meanTradeReturnPct ?? 0) < 0)
    ) {
      verdict = 'Fail';
    } else {
      verdict = 'Struggle';
    }

    return {
      key,
      label: meta.label,
      isElevatedOrCrisis: meta.isElevatedOrCrisis,
      isCrisis: meta.isCrisis,
      nDays,
      occupancyPct,
      annReturnPct,
      annVolPct,
      sharpe,
      nTrades,
      winRate,
      winRateCi,
      meanTradeReturnPct,
      meanTradeReturnCi,
      verdict,
    };
  });

  // Empirical K x K Markov transition matrix P (every row strictly sums to 1)
  const counts: number[][] = Array.from({ length: K }, () => new Array<number>(K).fill(0));
  for (let i = 1; i < nAlignedDays; i++) {
    const prevIdx = stateIndex.get(aligned[i - 1].key)!;
    const currIdx = stateIndex.get(aligned[i].key)!;
    counts[prevIdx][currIdx] += 1;
  }
  const transitionMatrix: number[][] = counts.map((row, rowIdx) => {
    const rowSum = row.reduce((a, b) => a + b, 0);
    if (rowSum <= 0) {
      return row.map((_, colIdx) => (colIdx === rowIdx ? 1 : 0));
    }
    return row.map((c) => c / rowSum);
  });

  // Helper to evaluate a weight vector over cells via law of total variance
  const evaluateMix = (
    id: ForwardClimateMixRow['id'],
    label: string,
    description: string,
    weightArr: number[],
  ): ForwardClimateMixRow => {
    const sumW = weightArr.reduce((a, b) => a + b, 0);
    const norm = sumW > 0 ? weightArr.map((w) => w / sumW) : weightArr.map(() => 1 / K);
    const weights: Record<string, number> = {};
    let expRet = 0;
    let hasRet = false;

    for (let i = 0; i < K; i++) {
      weights[stateKeys[i]] = norm[i];
      const mu = cells[i].annReturnPct;
      if (mu != null && Number.isFinite(mu)) {
        expRet += norm[i] * mu;
        hasRet = true;
      }
    }

    let expVar = 0;
    let hasVar = false;
    for (let i = 0; i < K; i++) {
      const mu = cells[i].annReturnPct ?? expRet;
      const vol = cells[i].annVolPct;
      if (vol != null && Number.isFinite(vol)) {
        const diff = mu - expRet;
        expVar += norm[i] * (vol * vol + diff * diff);
        hasVar = true;
      }
    }

    const expectedAnnReturnPct = hasRet ? expRet : null;
    const expectedAnnVolPct = hasVar && expVar > 0 ? Math.sqrt(expVar) : null;
    const expectedSharpe =
      expectedAnnReturnPct != null && expectedAnnVolPct != null && expectedAnnVolPct > 0
        ? expectedAnnReturnPct / expectedAnnVolPct
        : null;

    return {
      id,
      label,
      weights,
      expectedAnnReturnPct,
      expectedAnnVolPct,
      expectedSharpe,
      description,
    };
  };

  // 1. Historical Discovery Mix
  const histWeights = cells.map((c) => c.nDays / nAlignedDays);

  // 2. Trailing 63d Current Mix
  const trailingSlice = aligned.slice(Math.max(0, nAlignedDays - 63));
  const trailingCounts = new Array<number>(K).fill(0);
  for (const item of trailingSlice) {
    trailingCounts[stateIndex.get(item.key)!] += 1;
  }
  const trailingWeights = trailingCounts.map((c) => c / trailingSlice.length);

  // 3. 1-Year Markov Forward Mix: (1/252) * sum_{h=1..252} e_{S0}^T P^h
  const currentStateKey = aligned[nAlignedDays - 1].key;
  const s0Idx = stateIndex.get(currentStateKey)!;
  let dist = new Array<number>(K).fill(0);
  dist[s0Idx] = 1;
  const markovAccum = new Array<number>(K).fill(0);
  const HORIZON = 252;
  for (let h = 1; h <= HORIZON; h++) {
    const next = new Array<number>(K).fill(0);
    for (let i = 0; i < K; i++) {
      const di = dist[i];
      if (di === 0) continue;
      for (let j = 0; j < K; j++) {
        next[j] += di * transitionMatrix[i][j];
      }
    }
    dist = next;
    for (let j = 0; j < K; j++) {
      markovAccum[j] += dist[j];
    }
  }
  const markovWeights = markovAccum.map((s) => s / HORIZON);

  // 4. Adverse Bear-Stress Mix (2x elevated/crisis weight, renormalized)
  const stressRaw = cells.map((c, idx) =>
    c.isElevatedOrCrisis ? histWeights[idx] * 2 : histWeights[idx],
  );
  const stressSum = stressRaw.reduce((a, b) => a + b, 0);
  const stressWeights = stressSum > 0 ? stressRaw.map((w) => w / stressSum) : histWeights;

  const mixes: ForwardClimateMixRow[] = [
    evaluateMix(
      'historical_discovery',
      'Historical Discovery Mix',
      'Full-sample discovery climate occupancy weights.',
      histWeights,
    ),
    evaluateMix(
      'trailing_63d',
      'Trailing 63d Current Mix',
      `Recent ${trailingSlice.length}-session occupancy weights ending ${aligned[nAlignedDays - 1].date}.`,
      trailingWeights,
    ),
    evaluateMix(
      'markov_1y',
      '1-Year Markov Forward Mix',
      `252-session Cesaro expectation starting from current state ${currentStateKey}.`,
      markovWeights,
    ),
    evaluateMix(
      'adverse_bear_stress',
      'Adverse Bear-Stress Mix',
      '2x weight on Elevated and Crisis states, renormalized to 100%.',
      stressWeights,
    ),
  ];

  // Break-even crisis share pi_crisis* where pi * mu_crisis + (1 - pi) * mu_non = 0
  let crisisWeight = 0;
  let crisisRetSum = 0;
  let nonCrisisWeight = 0;
  let nonCrisisRetSum = 0;
  for (const c of cells) {
    if (c.annReturnPct == null) continue;
    if (c.isCrisis) {
      crisisWeight += c.nDays;
      crisisRetSum += c.nDays * c.annReturnPct;
    } else {
      nonCrisisWeight += c.nDays;
      nonCrisisRetSum += c.nDays * c.annReturnPct;
    }
  }
  let breakEvenCrisisShare: number | null = null;
  if (crisisWeight > 0 && nonCrisisWeight > 0) {
    const muCrisis = crisisRetSum / crisisWeight;
    const muNon = nonCrisisRetSum / nonCrisisWeight;
    const denom = muNon - muCrisis;
    if (Math.abs(denom) > 1e-12) {
      const piStar = muNon / denom;
      if (piStar >= 0 && piStar <= 1) {
        breakEvenCrisisShare = piStar;
      }
    }
  }

  return {
    cells,
    stateKeys,
    transitionMatrix,
    mixes,
    breakEvenCrisisShare,
    nAlignedDays,
    currentStateKey,
  };
}

// ---------------------------------------------------------------------------
// 7. Rolling Drift, Regime PSI, Variance CUSUM, Payoff SPRT & Modeled Cost Bps
// ---------------------------------------------------------------------------

export interface RollingDriftPoint {
  date: string;
  sharpe63: number | null;
  zScore63: number | null;
  sharpe126: number | null;
  zScore126: number | null;
}

export type PsiStatus = 'stable' | 'moderate' | 'severe' | 'unavailable';

export interface PsiSummary {
  value: number | null;
  status: PsiStatus;
  nWindow: number;
  breakdown: { key: string; baseShare: number; windowShare: number; contribution: number }[];
}

export interface VarianceCusumPoint {
  i: number;
  date: string;
  z: number;
  v: number;
  sPos: number;
  sNeg: number;
  alarm: 'up' | 'down' | null;
}

export interface PayoffSprtPoint {
  i: number;
  date: string;
  y: number;
  llr: number;
  state: 'continue' | 'healthy' | 'degraded';
}

export interface PayoffSprtResult {
  points: PayoffSprtPoint[];
  upperA: number;
  lowerB: number;
  mu0: number;
  mu1: number;
  sigma: number;
  avgLossPct: number;
}

export interface TradeCostBpsPoint {
  i: number;
  date: string;
  tradeId: string;
  costBps: number;
  rolling10Bps: number;
}

export interface RollingDriftAndPsiResult {
  rollingSeries: RollingDriftPoint[];
  latestSharpe63: number | null;
  latestSharpe126: number | null;
  latestZScore63: number | null;
  latestZScore126: number | null;
  psi126: PsiSummary;
  psi252: PsiSummary;
  varianceCusum: VarianceCusumPoint[];
  varianceAlarmCount: number;
  payoffSprt: PayoffSprtResult | null;
  costBpsSeries: TradeCostBpsPoint[];
  meanCostBps: number | null;
}

function computeRegimePsi(
  allClimate: readonly NormalizedClimateDay[],
  windowLen: number,
): PsiSummary {
  if (allClimate.length < 2) {
    return { value: null, status: 'unavailable', nWindow: 0, breakdown: [] };
  }
  const keys = Array.from(new Set(allClimate.map((c) => c.key))).sort();
  if (keys.length === 0) {
    return { value: null, status: 'unavailable', nWindow: 0, breakdown: [] };
  }

  const tail = allClimate.slice(Math.max(0, allClimate.length - windowLen));
  const baseCounts = new Map<string, number>(keys.map((k) => [k, 0]));
  const winCounts = new Map<string, number>(keys.map((k) => [k, 0]));
  for (const c of allClimate) baseCounts.set(c.key, (baseCounts.get(c.key) ?? 0) + 1);
  for (const c of tail) winCounts.set(c.key, (winCounts.get(c.key) ?? 0) + 1);

  const EPS = 1e-4;
  const rawBase = keys.map((k) => Math.max(EPS, (baseCounts.get(k) ?? 0) / allClimate.length));
  const rawWin = keys.map((k) => Math.max(EPS, (winCounts.get(k) ?? 0) / tail.length));
  const sumBase = rawBase.reduce((a, b) => a + b, 0);
  const sumWin = rawWin.reduce((a, b) => a + b, 0);

  let psi = 0;
  const breakdown: PsiSummary['breakdown'] = [];
  for (let i = 0; i < keys.length; i++) {
    const p = rawBase[i] / sumBase;
    const q = rawWin[i] / sumWin;
    const contrib = (q - p) * Math.log(q / p);
    psi += contrib;
    breakdown.push({
      key: keys[i],
      baseShare: (baseCounts.get(keys[i]) ?? 0) / allClimate.length,
      windowShare: (winCounts.get(keys[i]) ?? 0) / tail.length,
      contribution: contrib,
    });
  }

  const status: PsiStatus =
    psi < 0.1 ? 'stable' : psi <= 0.25 ? 'moderate' : 'severe';

  return { value: psi, status, nWindow: tail.length, breakdown };
}

export function computeRollingDriftAndPsi(
  dailyRets: readonly DatedValue[],
  v25Climate: ClimateInput,
  trades: readonly EquityTradeRecord[],
  passport: StrategyPassportSnapshot | null,
): RollingDriftAndPsiResult {
  const validDaily = dailyRets.filter((d) => Number.isFinite(d.value));
  const vals = validDaily.map((d) => d.value);
  const baseMean = sampleMean(vals);
  const baseStd = sampleStd(vals);

  const rollingSeries: RollingDriftPoint[] = [];
  for (let i = 0; i < validDaily.length; i++) {
    let sharpe63: number | null = null;
    let zScore63: number | null = null;
    if (i >= 62) {
      const win63 = vals.slice(i - 62, i + 1);
      sharpe63 = annualizedSharpe(win63);
      if (baseMean != null && baseStd != null && baseStd > 0) {
        const m63 = sampleMean(win63)!;
        zScore63 = (m63 - baseMean) / (baseStd / Math.sqrt(63));
      }
    }

    let sharpe126: number | null = null;
    let zScore126: number | null = null;
    if (i >= 125) {
      const win126 = vals.slice(i - 125, i + 1);
      sharpe126 = annualizedSharpe(win126);
      if (baseMean != null && baseStd != null && baseStd > 0) {
        const m126 = sampleMean(win126)!;
        zScore126 = (m126 - baseMean) / (baseStd / Math.sqrt(126));
      }
    }

    rollingSeries.push({
      date: validDaily[i].date,
      sharpe63,
      zScore63,
      sharpe126,
      zScore126,
    });
  }

  const lastRoll = rollingSeries[rollingSeries.length - 1] ?? null;

  // Regime-occupancy PSI
  const climateDays = normalizeClimateSeries(v25Climate);
  const psi126 = computeRegimePsi(climateDays, 126);
  const psi252 = computeRegimePsi(climateDays, 252);

  // Variance CUSUM: v_i = (z_i^2 - 1) / sqrt(2), two-sided k = 0.5, h = 4.5
  const closed = closedTradesByExit([...trades]);
  const pctReturns = closed
    .map((t) => t.realized_pnl_pct)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const refMean =
    passport != null && Number.isFinite(passport.backtest_avg_return)
      ? passport.backtest_avg_return
      : sampleMean(pctReturns);
  const refStd =
    passport != null &&
    Number.isFinite(passport.backtest_return_std) &&
    passport.backtest_return_std > 0
      ? passport.backtest_return_std
      : sampleStd(pctReturns);

  const varianceCusum: VarianceCusumPoint[] = [];
  let varianceAlarmCount = 0;
  if (refMean != null && refStd != null && refStd > 0) {
    const k = 0.5;
    const h = 4.5;
    let sPos = 0;
    let sNeg = 0;
    let seq = 0;
    for (const t of closed) {
      if (t.realized_pnl_pct == null || !Number.isFinite(t.realized_pnl_pct)) continue;
      seq += 1;
      const z = (t.realized_pnl_pct - refMean) / refStd;
      const v = (z * z - 1) / SQRT_2;
      sPos = Math.max(0, sPos + v - k);
      sNeg = Math.max(0, sNeg - v - k);
      const outPos = sPos;
      const outNeg = sNeg;
      let alarm: 'up' | 'down' | null = null;
      if (sPos > h) {
        alarm = 'up';
        varianceAlarmCount += 1;
        sPos = 0;
      } else if (sNeg > h) {
        alarm = 'down';
        varianceAlarmCount += 1;
        sNeg = 0;
      }
      varianceCusum.push({
        i: seq,
        date: t.exit_date!,
        z,
        v,
        sPos: outPos,
        sNeg: outNeg,
        alarm,
      });
    }
  }

  // Payoff SPRT: y_i = r_i / backtest_avg_loss_pct on winning trades, null-safe if baseline absent
  let payoffSprt: PayoffSprtResult | null = null;
  if (
    passport != null &&
    Number.isFinite(passport.backtest_avg_loss_pct) &&
    passport.backtest_avg_loss_pct > 0 &&
    Number.isFinite(passport.backtest_payoff_ratio) &&
    passport.backtest_payoff_ratio > 0
  ) {
    const avgLossPct = passport.backtest_avg_loss_pct;
    const winningTrades = closed.filter(
      (t) => t.realized_pnl_pct != null && Number.isFinite(t.realized_pnl_pct) && t.realized_pnl_pct > 0,
    );
    const ys = winningTrades.map((t) => t.realized_pnl_pct! / avgLossPct);
    const sigma =
      Number.isFinite(passport.backtest_payoff_std) && passport.backtest_payoff_std > 0
        ? passport.backtest_payoff_std
        : (sampleStd(ys) ?? 0);

    if (winningTrades.length > 0 && sigma > 0) {
      const mu0 = passport.backtest_payoff_ratio;
      const mu1 = mu0 * 0.75; // 25% payoff degradation alternative
      const alpha = 0.05;
      const beta = 0.1;
      const upperA = Math.log((1 - beta) / alpha);
      const lowerB = Math.log(beta / (1 - alpha));
      const invVar = 1 / (sigma * sigma);
      const mid = 0.5 * (mu0 + mu1);
      const slope = (mu1 - mu0) * invVar; // negative: low y_i pushes LLR positive toward 'degraded'

      let llr = 0;
      let state: 'continue' | 'healthy' | 'degraded' = 'continue';
      const points: PayoffSprtPoint[] = [];

      for (let idx = 0; idx < winningTrades.length; idx++) {
        const y = ys[idx];
        llr += slope * (y - mid);
        if (state === 'continue') {
          if (llr >= upperA) state = 'degraded';
          else if (llr <= lowerB) state = 'healthy';
        }
        points.push({
          i: idx + 1,
          date: winningTrades[idx].exit_date!,
          y,
          llr,
          state,
        });
      }

      payoffSprt = {
        points,
        upperA,
        lowerB,
        mu0,
        mu1,
        sigma,
        avgLossPct,
      };
    }
  }

  // Time-varying modeled cost bps per trade: (entry_fees_usd + exit_fees_usd) / notional * 1e4
  const costBpsSeries: TradeCostBpsPoint[] = [];
  const rawCosts: number[] = [];
  for (const t of closed) {
    const notional = Math.abs(t.entry_price * t.quantity);
    if (!Number.isFinite(notional) || notional <= 0) continue;

    let feesUsd: number | null = null;
    if (
      t.entry_fees_usd != null &&
      Number.isFinite(t.entry_fees_usd) &&
      t.exit_fees_usd != null &&
      Number.isFinite(t.exit_fees_usd)
    ) {
      feesUsd = t.entry_fees_usd + t.exit_fees_usd;
    } else if (
      t.tier0_regulatory_usd != null &&
      Number.isFinite(t.tier0_regulatory_usd) &&
      t.tier1_spread_usd != null &&
      Number.isFinite(t.tier1_spread_usd) &&
      t.tier2_impact_usd != null &&
      Number.isFinite(t.tier2_impact_usd)
    ) {
      feesUsd = t.tier0_regulatory_usd + t.tier1_spread_usd + t.tier2_impact_usd;
    }

    if (feesUsd == null) continue;
    const costBps = (feesUsd / notional) * 1e4;
    rawCosts.push(costBps);
    const windowSlice = rawCosts.slice(Math.max(0, rawCosts.length - 10));
    costBpsSeries.push({
      i: rawCosts.length,
      date: t.exit_date!,
      tradeId: t.trade_id,
      costBps,
      rolling10Bps: sampleMean(windowSlice)!,
    });
  }

  return {
    rollingSeries,
    latestSharpe63: lastRoll?.sharpe63 ?? null,
    latestSharpe126: lastRoll?.sharpe126 ?? null,
    latestZScore63: lastRoll?.zScore63 ?? null,
    latestZScore126: lastRoll?.zScore126 ?? null,
    psi126,
    psi252,
    varianceCusum,
    varianceAlarmCount,
    payoffSprt,
    costBpsSeries,
    meanCostBps: sampleMean(rawCosts),
  };
}

// ---------------------------------------------------------------------------
// 8. Interactive Edge-Decay & Brake Simulator (0..70%)
// ---------------------------------------------------------------------------

export type EdgeBrakeZone = 'Normal' | 'Watch' | 'Brake Triggered';

export interface EdgeDecayCurvePoint {
  i: number;
  date: string;
  unbrakedEquity: number;
  brakedEquity: number;
  cusumNeg: number;
  sprtLlr: number | null;
}

export interface EdgeDecayBrakeResult {
  decayPct: number;
  shiftPerTradePct: number;
  nTrades: number;
  cusumTripIndex: number | null;
  sprtTripIndex: number | null;
  tripIndex: number | null;
  tripDate: string | null;
  brakeZone: EdgeBrakeZone;
  finalEquityUnbraked: number;
  finalEquityBraked: number;
  finalReturnUnbrakedPct: number;
  finalReturnBrakedPct: number;
  maxDdUnbrakedPct: number;
  maxDdBrakedPct: number;
  avoidedDrawdownPct: number;
  curve: EdgeDecayCurvePoint[];
}

export function simulateEdgeDecayBrake(
  trades: readonly EquityTradeRecord[],
  passport: StrategyPassportSnapshot | null,
  decayPct: number,
): EdgeDecayBrakeResult {
  const clampedDecay = Number.isFinite(decayPct)
    ? Math.max(0, Math.min(70, decayPct))
    : 0;
  const closed = closedTradesByExit([...trades]);
  if (closed.length === 0) {
    return {
      decayPct: clampedDecay,
      shiftPerTradePct: 0,
      nTrades: 0,
      cusumTripIndex: null,
      sprtTripIndex: null,
      tripIndex: null,
      tripDate: null,
      brakeZone: 'Normal',
      finalEquityUnbraked: 1,
      finalEquityBraked: 1,
      finalReturnUnbrakedPct: 0,
      finalReturnBrakedPct: 0,
      maxDdUnbrakedPct: 0,
      maxDdBrakedPct: 0,
      avoidedDrawdownPct: 0,
      curve: [],
    };
  }

  const pcts = closed
    .map((t) => t.realized_pnl_pct)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const refMean =
    passport != null && Number.isFinite(passport.backtest_avg_return)
      ? passport.backtest_avg_return
      : (sampleMean(pcts) ?? 0);
  const refStd =
    passport != null &&
    Number.isFinite(passport.backtest_return_std) &&
    passport.backtest_return_std > 0
      ? passport.backtest_return_std
      : (sampleStd(pcts) ?? 1);

  const meanAbs = sampleMean(pcts.map((v) => Math.abs(v))) ?? Math.max(refStd, 1);
  const shiftPerTradePct = (clampedDecay / 100) * (meanAbs > 0 ? meanAbs : 1);

  const shiftedTrades: EquityTradeRecord[] = closed.map((t) => {
    const r = t.realized_pnl_pct ?? 0;
    const shiftedR = r - shiftPerTradePct;
    const notional = Math.abs(t.quantity * t.entry_price);
    const shiftedPnl =
      Number.isFinite(notional) && notional > 0
        ? (shiftedR / 100) * notional
        : (t.realized_pnl ?? 0) - shiftPerTradePct;
    return {
      ...t,
      realized_pnl_pct: shiftedR,
      realized_pnl: shiftedPnl,
    };
  });

  const cusum = computeCusum(shiftedTrades, { mean: refMean, std: refStd }, 0.5, 5.0);
  const cusumTripPt = cusum.find((c) => c.alarm === 'down') ?? null;
  const cusumTripIndex = cusumTripPt?.i ?? null;

  const p0 =
    passport != null && passport.backtest_win_rate > 0 && passport.backtest_win_rate < 1
      ? passport.backtest_win_rate
      : null;
  const p1 =
    passport != null && passport.backtest_payoff_ratio > 0
      ? 1 / (1 + passport.backtest_payoff_ratio)
      : null;
  const sprt =
    p0 != null && p1 != null && p1 < p0
      ? computeSprt(shiftedTrades, { p0, p1, alpha: 0.05, beta: 0.1 })
      : null;
  const sprtTripPt = sprt?.points.find((pt) => pt.state === 'degraded') ?? null;
  const sprtTripIndex = sprtTripPt?.i ?? null;

  let tripIndex: number | null = null;
  if (cusumTripIndex != null && sprtTripIndex != null) {
    tripIndex = Math.min(cusumTripIndex, sprtTripIndex);
  } else {
    tripIndex = cusumTripIndex ?? sprtTripIndex;
  }

  const maxCusumNeg = cusum.reduce((m, c) => Math.max(m, c.sNeg), 0);
  const maxSprtLlr =
    sprt != null ? sprt.points.reduce((m, pt) => Math.max(m, pt.llr), Number.NEGATIVE_INFINITY) : null;

  let brakeZone: EdgeBrakeZone = 'Normal';
  if (tripIndex != null) {
    brakeZone = 'Brake Triggered';
  } else if (
    maxCusumNeg >= 3.0 ||
    (sprt != null && maxSprtLlr != null && maxSprtLlr >= 0.6 * sprt.upperA)
  ) {
    brakeZone = 'Watch';
  }

  const medianNotional = computeMedianTradeNotionalUsd(closed);
  const posFraction =
    medianNotional != null && medianNotional > 0
      ? Math.max(0.05, Math.min(1.0, medianNotional / BASE_CAPITAL_USD))
      : BASE_NOTIONAL_FRACTION;

  let eqUnbraked = 1.0;
  let eqBraked = 1.0;
  let peakUnbraked = 1.0;
  let peakBraked = 1.0;
  let maxDdUnbraked = 0;
  let maxDdBraked = 0;
  const curve: EdgeDecayCurvePoint[] = [];

  for (let idx = 0; idx < shiftedTrades.length; idx++) {
    const tradeNum = idx + 1;
    const t = shiftedTrades[idx];
    const stepRet = ((t.realized_pnl_pct ?? 0) / 100) * posFraction;
    eqUnbraked = Math.max(1e-6, eqUnbraked * (1 + stepRet));
    if (eqUnbraked > peakUnbraked) peakUnbraked = eqUnbraked;
    const ddU = (peakUnbraked - eqUnbraked) / peakUnbraked;
    if (ddU > maxDdUnbraked) maxDdUnbraked = ddU;

    if (tripIndex == null || tradeNum <= tripIndex) {
      eqBraked = eqUnbraked;
    }
    if (eqBraked > peakBraked) peakBraked = eqBraked;
    const ddB = (peakBraked - eqBraked) / peakBraked;
    if (ddB > maxDdBraked) maxDdBraked = ddB;

    curve.push({
      i: tradeNum,
      date: t.exit_date!,
      unbrakedEquity: eqUnbraked,
      brakedEquity: eqBraked,
      cusumNeg: cusum[idx]?.sNeg ?? 0,
      sprtLlr: sprt?.points[idx]?.llr ?? null,
    });
  }

  const maxDdUnbrakedPct = maxDdUnbraked * 100;
  const maxDdBrakedPct = maxDdBraked * 100;

  return {
    decayPct: clampedDecay,
    shiftPerTradePct,
    nTrades: closed.length,
    cusumTripIndex,
    sprtTripIndex,
    tripIndex,
    tripDate: tripIndex != null ? (shiftedTrades[tripIndex - 1]?.exit_date ?? null) : null,
    brakeZone,
    finalEquityUnbraked: eqUnbraked,
    finalEquityBraked: eqBraked,
    finalReturnUnbrakedPct: (eqUnbraked - 1) * 100,
    finalReturnBrakedPct: (eqBraked - 1) * 100,
    maxDdUnbrakedPct,
    maxDdBrakedPct,
    avoidedDrawdownPct: Math.max(0, maxDdUnbrakedPct - maxDdBrakedPct),
    curve,
  };
}

// ---------------------------------------------------------------------------
// 9. Politis–Romano (1994) Stationary Block Bootstrap 3Y Fan
// ---------------------------------------------------------------------------

export interface BootstrapQuantiles {
  p5: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
}

export interface BootstrapFanCheckpoint extends BootstrapQuantiles {
  step: number;
  yearFrac: number;
}

export interface StationaryBlockBootstrapResult {
  horizon: number;
  avgBlock: number;
  nPaths: number;
  seed: number;
  checkpoints: BootstrapFanCheckpoint[];
  terminalHistogram: { x0: number; x1: number; mid: number; count: number }[];
  pPositive: number | null;
  terminalQuantilesPct: BootstrapQuantiles | null;
  maxDdQuantilesPct: BootstrapQuantiles | null;
}

function summarizeQuantilesSorted(sorted: readonly number[]): BootstrapQuantiles {
  return {
    p5: quantileSorted(sorted, 0.05),
    p10: quantileSorted(sorted, 0.1),
    p25: quantileSorted(sorted, 0.25),
    p50: quantileSorted(sorted, 0.5),
    p75: quantileSorted(sorted, 0.75),
    p90: quantileSorted(sorted, 0.9),
    p95: quantileSorted(sorted, 0.95),
  };
}

export function computeStationaryBlockBootstrap3Y(
  dailyRets: readonly DatedValue[] | readonly number[],
  opts?: {
    avgBlock?: number;
    horizon?: number;
    nPaths?: number;
    seed?: number;
    checkpoints?: number[];
  },
): StationaryBlockBootstrapResult {
  const rets = extractNumericReturns(dailyRets);
  const avgBlock = Math.max(1, opts?.avgBlock ?? 15);
  const horizon = Math.max(1, Math.round(opts?.horizon ?? 756));
  const nPaths = Math.max(1, Math.round(opts?.nPaths ?? 2000));
  const seed = opts?.seed ?? 413;

  if (rets.length < 2) {
    return {
      horizon,
      avgBlock,
      nPaths: 0,
      seed,
      checkpoints: [],
      terminalHistogram: [],
      pPositive: null,
      terminalQuantilesPct: null,
      maxDdQuantilesPct: null,
    };
  }

  let cpSteps: number[];
  if (opts?.checkpoints && opts.checkpoints.length > 0) {
    cpSteps = Array.from(
      new Set(
        opts.checkpoints
          .map((s) => Math.max(0, Math.min(horizon, Math.round(s))))
          .concat([0, horizon]),
      ),
    ).sort((a, b) => a - b);
  } else {
    const nTicks = Math.min(24, horizon);
    const set = new Set<number>([0, horizon]);
    for (let k = 1; k < nTicks; k++) {
      set.add(Math.round((k * horizon) / nTicks));
    }
    cpSteps = Array.from(set).sort((a, b) => a - b);
  }

  const cpIndexByStep = new Map<number, number>(cpSteps.map((s, idx) => [s, idx]));
  const cpMatrix: Float64Array[] = cpSteps.map(() => new Float64Array(nPaths));
  const terminalReturnsPct = new Float64Array(nPaths);
  const maxDdsPct = new Float64Array(nPaths);

  const T = rets.length;
  const restartProb = Math.min(1, 1 / avgBlock);
  const rng = mulberry32(seed);
  const hasZeroCp = cpIndexByStep.has(0);
  const zeroCpIdx = cpIndexByStep.get(0) ?? 0;

  for (let b = 0; b < nPaths; b++) {
    let eq = 1.0;
    let peak = 1.0;
    let maxDd = 0;
    let idx = Math.floor(rng() * T);

    if (hasZeroCp) cpMatrix[zeroCpIdx][b] = 1.0;

    for (let t = 1; t <= horizon; t++) {
      if (t > 1) {
        if (rng() < restartProb) {
          idx = Math.floor(rng() * T);
        } else {
          idx = (idx + 1) % T;
        }
      }
      eq = Math.max(1e-6, eq * (1 + rets[idx]));
      if (eq > peak) peak = eq;
      const dd = (peak - eq) / peak;
      if (dd > maxDd) maxDd = dd;

      const cpIdx = cpIndexByStep.get(t);
      if (cpIdx !== undefined) {
        cpMatrix[cpIdx][b] = eq;
      }
    }

    terminalReturnsPct[b] = (eq - 1) * 100;
    maxDdsPct[b] = maxDd * 100;
  }

  const checkpoints: BootstrapFanCheckpoint[] = cpSteps.map((step, idx) => {
    const sortedCol = Array.from(cpMatrix[idx]).sort((a, b) => a - b);
    return {
      step,
      yearFrac: step / 252,
      ...summarizeQuantilesSorted(sortedCol),
    };
  });

  const sortedTerm = Array.from(terminalReturnsPct).sort((a, b) => a - b);
  const sortedDd = Array.from(maxDdsPct).sort((a, b) => a - b);

  let posCount = 0;
  for (let i = 0; i < sortedTerm.length; i++) {
    if (sortedTerm[i] > 0) posCount += 1;
  }

  const histRes = computeReturnHistogramAndKde(sortedTerm, { minBins: 8, maxBins: 24 });

  return {
    horizon,
    avgBlock,
    nPaths,
    seed,
    checkpoints,
    terminalHistogram: histRes.bins.map((b) => ({
      x0: b.x0,
      x1: b.x1,
      mid: b.mid,
      count: b.count,
    })),
    pPositive: posCount / nPaths,
    terminalQuantilesPct: summarizeQuantilesSorted(sortedTerm),
    maxDdQuantilesPct: summarizeQuantilesSorted(sortedDd),
  };
}

// ---------------------------------------------------------------------------
// 10. Per-Regime Violin Stats (Silverman KDE + Quantiles)
// ---------------------------------------------------------------------------

export interface RegimeViolinRow {
  key: string;
  label: string;
  n: number;
  insufficient: boolean;
  min: number | null;
  p10: number | null;
  q1: number | null;
  median: number | null;
  q3: number | null;
  p90: number | null;
  max: number | null;
  mean: number | null;
  std: number | null;
  kde: { x: number; y: number }[];
}

export function computeRegimeViolinStats(
  trades: readonly EquityTradeRecord[],
  v25Climate?: ClimateInput,
): RegimeViolinRow[] {
  const closed = closedTradesByExit([...trades]);
  const climateDays = normalizeClimateSeries(v25Climate);
  const climateByDate = new Map<string, string>(climateDays.map((c) => [c.date, c.key]));

  const hasCustomClimate =
    climateDays.length > 0 &&
    climateDays.some((c) => !CANONICAL_REGIME_ORDER.includes(c.key));

  const buckets = new Map<string, number[]>();
  if (!hasCustomClimate) {
    for (const k of CANONICAL_REGIME_ORDER) buckets.set(k, []);
  }

  for (const t of closed) {
    if (t.realized_pnl_pct == null || !Number.isFinite(t.realized_pnl_pct)) continue;
    const key = hasCustomClimate
      ? (climateByDate.get(t.entry_date) ??
        (isRegimeId(t.entry_regime) ? REGIME_PALETTE[t.entry_regime].name : 'UNKNOWN'))
      : isRegimeId(t.entry_regime)
        ? REGIME_PALETTE[t.entry_regime].name
        : 'UNKNOWN';

    const list = buckets.get(key);
    if (list) list.push(t.realized_pnl_pct);
    else buckets.set(key, [t.realized_pnl_pct]);
  }

  const orderedKeys = hasCustomClimate
    ? Array.from(buckets.keys()).sort((a, b) => a.localeCompare(b))
    : CANONICAL_REGIME_ORDER.concat(
        Array.from(buckets.keys()).filter((k) => !CANONICAL_REGIME_ORDER.includes(k)),
      );

  return orderedKeys.map((key) => {
    const vals = (buckets.get(key) ?? []).sort((a, b) => a - b);
    const n = vals.length;
    if (n === 0) {
      return {
        key,
        label: key,
        n: 0,
        insufficient: true,
        min: null,
        p10: null,
        q1: null,
        median: null,
        q3: null,
        p90: null,
        max: null,
        mean: null,
        std: null,
        kde: [],
      };
    }

    const { kde } = silvermanKde(vals, { kdePoints: 48 });
    return {
      key,
      label: key,
      n,
      insufficient: n < 30,
      min: vals[0],
      p10: quantileSorted(vals, 0.1),
      q1: quantileSorted(vals, 0.25),
      median: quantileSorted(vals, 0.5),
      q3: quantileSorted(vals, 0.75),
      p90: quantileSorted(vals, 0.9),
      max: vals[n - 1],
      mean: sampleMean(vals),
      std: sampleStd(vals),
      kde,
    };
  });
}

// ---------------------------------------------------------------------------
// 11. Shock Breaking-Point Sweep (1.0x .. 3.0x Cost & Adverse-Vol)
// ---------------------------------------------------------------------------

export interface ShockSweepPoint {
  multiplier: number;
  costOnlyNetUsd: number;
  combinedNetUsd: number;
  stressedSharpe: number | null;
  stressedMaxDdPct: number | null;
}

export interface ShockBreakingPointResult {
  sweep: ShockSweepPoint[];
  baselineNetUsd: number;
  baselineCostUsd: number;
  costBreakevenMult: number | null;
  combinedBreakevenMult: number | null;
  alreadyUnprofitable: boolean;
}

export function computeShockBreakingPoint(
  trades: readonly EquityTradeRecord[],
  dailyRets?: readonly DatedValue[],
): ShockBreakingPointResult {
  const closed = closedTradesByExit([...trades]);
  const wf = computeCostWaterfall(closed);

  let baselineNetUsd = 0;
  let baselineCostUsd = 0;
  let grossWinUsd = 0;
  let grossLossAbsUsd = 0;
  let dividendUsd = 0;

  for (const t of closed) {
    const net = t.realized_pnl ?? 0;
    const cost = tradeCostUsd(t) ?? 0;
    const div = t.dividend_usd != null && Number.isFinite(t.dividend_usd) ? t.dividend_usd : 0;
    const gross =
      t.gross_pnl_usd != null && Number.isFinite(t.gross_pnl_usd)
        ? t.gross_pnl_usd
        : net + cost - div;
    baselineNetUsd += net;
    baselineCostUsd += cost;
    dividendUsd += div;
    if (gross > 0) grossWinUsd += gross;
    else grossLossAbsUsd += Math.abs(gross);
  }

  if (wf != null) {
    baselineNetUsd = wf.netUsd;
    baselineCostUsd = wf.tier0Usd + wf.tier1Usd + wf.tier2Usd + wf.borrowUsd;
    dividendUsd = wf.dividendUsd;
  }

  const costBreakevenMult =
    baselineCostUsd > 0 ? 1 + baselineNetUsd / baselineCostUsd : null;
  const combinedDenom = grossLossAbsUsd + baselineCostUsd;
  const combinedBreakevenMult =
    combinedDenom > 0 ? (grossWinUsd + dividendUsd) / combinedDenom : null;

  const validDaily = (dailyRets ?? []).filter((d) => Number.isFinite(d.value)).map((d) => d.value);
  const nDays = validDaily.length;

  const sweep: ShockSweepPoint[] = [];
  for (let step = 0; step <= 20; step++) {
    const m = Number((1.0 + step * 0.1).toFixed(2));
    const costOnlyNetUsd = baselineNetUsd - (m - 1) * baselineCostUsd;
    const combinedNetUsd =
      grossWinUsd + dividendUsd - m * (grossLossAbsUsd + baselineCostUsd);

    let stressedSharpe: number | null = null;
    let stressedMaxDdPct: number | null = null;
    if (nDays >= 2) {
      const dailyExtraCost =
        baselineCostUsd > 0 ? ((m - 1) * baselineCostUsd) / BASE_CAPITAL_USD / nDays : 0;
      const stressed = validDaily.map((r) => (r < 0 ? r * m : r) - dailyExtraCost);
      stressedSharpe = annualizedSharpe(stressed);
      stressedMaxDdPct = buildEquityStatsFromReturns(stressed).maxDdPct;
    }

    sweep.push({
      multiplier: m,
      costOnlyNetUsd,
      combinedNetUsd,
      stressedSharpe,
      stressedMaxDdPct,
    });
  }

  return {
    sweep,
    baselineNetUsd,
    baselineCostUsd,
    costBreakevenMult,
    combinedBreakevenMult,
    alreadyUnprofitable: baselineNetUsd <= 0,
  };
}

// ---------------------------------------------------------------------------
// 12. 5x5 Risk Cushion Grid (Ready for Surface3DCanvas)
// ---------------------------------------------------------------------------

export interface RiskCushionGridResult {
  positionScales: readonly number[];
  shockMults: readonly number[];
  /** Indexed [shockIdx][scaleIdx] — non-negative max drawdown %. */
  maxDdMatrix: number[][];
  /** Indexed [shockIdx][scaleIdx] — compounded net return %. */
  netReturnMatrix: number[][];
  /** Indexed [shockIdx][scaleIdx] — annualized Sharpe. */
  sharpeMatrix: (number | null)[][];
  /** Directly compatible with Surface3DCanvas props. */
  surfaceGrid: SensitivityGridData;
}

const CUSHION_SCALES: readonly number[] = [0.2, 0.4, 0.6, 0.8, 1.0];
const CUSHION_SHOCKS: readonly number[] = [1.0, 1.5, 2.0, 2.5, 3.0];

export function computeRiskCushionGrid(
  dailyRets: readonly DatedValue[],
  trades: readonly EquityTradeRecord[],
): RiskCushionGridResult {
  const validDaily = dailyRets.filter((d) => Number.isFinite(d.value)).map((d) => d.value);
  const closed = closedTradesByExit([...trades]);
  const wf = computeCostWaterfall(closed);
  const totalCostUsd = wf ? wf.tier0Usd + wf.tier1Usd + wf.tier2Usd + wf.borrowUsd : 0;
  const nDays = validDaily.length;

  const maxDdMatrix: number[][] = [];
  const netReturnMatrix: number[][] = [];
  const sharpeMatrix: (number | null)[][] = [];
  const tradeCountMatrix: number[][] = [];

  for (let y = 0; y < CUSHION_SHOCKS.length; y++) {
    const shock = CUSHION_SHOCKS[y];
    const ddRow: number[] = [];
    const retRow: number[] = [];
    const srRow: (number | null)[] = [];
    const cntRow: number[] = [];

    for (let x = 0; x < CUSHION_SCALES.length; x++) {
      const scale = CUSHION_SCALES[x];
      if (nDays < 2) {
        ddRow.push(0);
        retRow.push(0);
        srRow.push(null);
        cntRow.push(closed.length);
        continue;
      }

      const dailyExtraCost =
        totalCostUsd > 0 ? ((shock - 1) * totalCostUsd * scale) / BASE_CAPITAL_USD / nDays : 0;
      const stressed = validDaily.map(
        (r) => (r < 0 ? r * scale * shock : r * scale) - dailyExtraCost,
      );
      const eq = buildEquityStatsFromReturns(stressed);
      ddRow.push(eq.maxDdPct ?? 0);
      retRow.push(eq.totalReturnPct ?? 0);
      srRow.push(annualizedSharpe(stressed));
      cntRow.push(closed.length);
    }

    maxDdMatrix.push(ddRow);
    netReturnMatrix.push(retRow);
    sharpeMatrix.push(srRow);
    tradeCountMatrix.push(cntRow);
  }

  return {
    positionScales: CUSHION_SCALES,
    shockMults: CUSHION_SHOCKS,
    maxDdMatrix,
    netReturnMatrix,
    sharpeMatrix,
    surfaceGrid: {
      param_names: ['position_scale', 'shock_multiplier'],
      x_values: [...CUSHION_SCALES],
      y_values: [...CUSHION_SHOCKS],
      sharpe_matrix: sharpeMatrix,
      trade_count_matrix: tradeCountMatrix,
    },
  };
}

// ---------------------------------------------------------------------------
// 13. Multi-Strategy Risk-Return Frontier, Sharpe Isolines & Lorenz / Gini
// ---------------------------------------------------------------------------

export interface LorenzPoint {
  tradeShare: number;
  profitShare: number;
}

export interface StrategyFrontierPoint {
  strategyId: string;
  label: string;
  ticker: string;
  annReturnPct: number | null;
  annVolPct: number | null;
  sharpe: number | null;
  alignedSharpe: number | null;
  maxDdPct: number | null;
  winRate: number | null;
  trades: number;
  profitFactor: number | null;
  psr: number | null;
  dsr: number | null;
  gini: number | null;
  top10PctProfitShare: number | null;
  lorenzCurve: LorenzPoint[];
}

export interface SharpeIsoline {
  sharpe: number;
  points: { volPct: number; retPct: number }[];
}

export interface StrategyFrontierResult {
  points: StrategyFrontierPoint[];
  isolines: SharpeIsoline[];
  paretoFrontierIds: string[];
}

export function computeTradeProfitLorenz(trades: readonly EquityTradeRecord[]): {
  gini: number | null;
  top10PctProfitShare: number | null;
  lorenzCurve: LorenzPoint[];
} {
  const wins = closedTradesByExit([...trades])
    .map((t) => t.realized_pnl ?? 0)
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

  const n = wins.length;
  if (n === 0) {
    return { gini: null, top10PctProfitShare: null, lorenzCurve: [] };
  }

  const total = wins.reduce((a, b) => a + b, 0);
  if (total <= 0) {
    return { gini: null, top10PctProfitShare: null, lorenzCurve: [] };
  }

  const lorenzCurve: LorenzPoint[] = [{ tradeShare: 0, profitShare: 0 }];
  let cum = 0;
  let weightedSum = 0;
  for (let i = 0; i < n; i++) {
    cum += wins[i];
    weightedSum += (2 * (i + 1) - n - 1) * wins[i];
    lorenzCurve.push({
      tradeShare: (i + 1) / n,
      profitShare: cum / total,
    });
  }

  const gini = Math.max(0, Math.min(1, weightedSum / (n * total)));
  const topCount = Math.max(1, Math.ceil(n * 0.1));
  const topSum = wins.slice(n - topCount).reduce((a, b) => a + b, 0);

  return {
    gini,
    top10PctProfitShare: topSum / total,
    lorenzCurve,
  };
}

export function computeThreeStrategyFrontier(
  strategies: readonly EquityReportBundle[],
): StrategyFrontierResult {
  const points: StrategyFrontierPoint[] = strategies.map((bundle) => {
    const rets = dailyReturns(bundle.chartData);
    const score = computeFullRiskScorecard(
      rets,
      bundle.chartData?.market_price_curve,
      bundle.trades,
    );
    const lorenz = computeTradeProfitLorenz(bundle.trades);
    const meanDd = computeMeanCurveMaxDdPct(bundle.chartData);

    return {
      strategyId: bundle.summary.strategy_id,
      label: bundle.summary.strategy_name ?? bundle.summary.strategy_id,
      ticker: bundle.summary.ticker,
      annReturnPct: score.cagrPct,
      annVolPct: score.annVolPct,
      sharpe: bundle.passport?.sharpe_mean ?? score.sharpe ?? bundle.summary.sharpe_ratio,
      alignedSharpe: score.sharpe,
      maxDdPct: meanDd ?? score.maxDdPct,
      winRate: score.winRate ?? bundle.passport?.backtest_win_rate ?? null,
      trades: score.nTrades,
      profitFactor: score.profitFactor,
      psr: bundle.passport?.psr ?? null,
      dsr: bundle.passport?.dsr ?? null,
      gini: lorenz.gini,
      top10PctProfitShare: lorenz.top10PctProfitShare,
      lorenzCurve: lorenz.lorenzCurve,
    };
  });

  const maxVol = points.reduce(
    (m, p) => (p.annVolPct != null && p.annVolPct > m ? p.annVolPct : m),
    5,
  );
  const volCap = Math.ceil(maxVol * 1.15);
  const sharpeLevels = [0.25, 0.5, 1.0, 1.5, 2.0];
  const isolines: SharpeIsoline[] = sharpeLevels.map((sr) => ({
    sharpe: sr,
    points: [
      { volPct: 0, retPct: 0 },
      { volPct: volCap, retPct: sr * volCap },
    ],
  }));

  // Non-dominated Pareto frontier (lower vol, higher return)
  const paretoFrontierIds: string[] = [];
  for (const a of points) {
    if (a.annVolPct == null || a.annReturnPct == null) continue;
    const dominated = points.some(
      (b) =>
        b.strategyId !== a.strategyId &&
        b.annVolPct != null &&
        b.annReturnPct != null &&
        b.annVolPct <= a.annVolPct! &&
        b.annReturnPct >= a.annReturnPct! &&
        (b.annVolPct < a.annVolPct! || b.annReturnPct > a.annReturnPct!),
    );
    if (!dominated) paretoFrontierIds.push(a.strategyId);
  }

  return { points, isolines, paretoFrontierIds };
}

// ---------------------------------------------------------------------------
// 14. Full Trades CSV Exporter (RFC 4180 + Formula-Injection Escaped)
// ---------------------------------------------------------------------------

export function exportFullTradesCsv(trades: readonly EquityTradeRecord[]): string {
  const headers = [
    'trade_id',
    'strategy_id',
    'ticker',
    'side',
    'entry_date',
    'exit_date',
    'entry_price',
    'exit_price',
    'quantity',
    'notional_usd',
    'holding_bars',
    'exit_reason',
    'entry_regime',
    'entry_stress',
    'entry_cell',
    'exit_regime',
    'exit_stress',
    'realized_pnl_usd',
    'realized_pnl_pct',
    'gross_pnl_usd',
    'mfe_pct',
    'mae_pct',
    'tier0_regulatory_usd',
    'tier1_spread_usd',
    'tier2_impact_usd',
    'entry_fees_usd',
    'exit_fees_usd',
    'borrow_cost_usd',
    'dividend_usd',
    'backtest_path_id',
  ];

  const ordered = [...trades].sort((a, b) => {
    const ec = a.entry_date.localeCompare(b.entry_date);
    if (ec !== 0) return ec;
    return a.trade_id.localeCompare(b.trade_id);
  });

  const rows: string[] = [headers.map((h) => escapeCsvCell(h)).join(',')];
  for (const t of ordered) {
    const notional = Math.abs(t.entry_price * t.quantity);
    const gc = t.entry_hierarchical_context?.global_context;
    const entryCell = gc
      ? `${gc.market_regime}.${gc.stress_level}`
      : t.entry_stress ??
        (isRegimeId(t.entry_regime) ? REGIME_PALETTE[t.entry_regime].name : '');

    const cells: Array<string | number | boolean | null | undefined> = [
      t.trade_id,
      t.strategy_id,
      t.ticker,
      t.side,
      t.entry_date,
      t.exit_date,
      t.entry_price,
      t.exit_price,
      t.quantity,
      Number.isFinite(notional) ? Number(notional.toFixed(2)) : null,
      t.holding_bars,
      t.exit_reason,
      isRegimeId(t.entry_regime) ? REGIME_PALETTE[t.entry_regime].name : t.entry_regime,
      t.entry_stress ?? null,
      entryCell,
      t.exit_regime != null && isRegimeId(t.exit_regime)
        ? REGIME_PALETTE[t.exit_regime].name
        : t.exit_regime,
      t.exit_stress ?? null,
      t.realized_pnl,
      t.realized_pnl_pct,
      t.gross_pnl_usd ?? null,
      t.mfe_pct,
      t.mae_pct,
      t.tier0_regulatory_usd ?? null,
      t.tier1_spread_usd ?? null,
      t.tier2_impact_usd ?? null,
      t.entry_fees_usd ?? null,
      t.exit_fees_usd ?? null,
      t.borrow_cost_usd ?? null,
      t.dividend_usd ?? null,
      t.backtest_path_id,
    ];
    rows.push(cells.map((c) => escapeCsvCell(c)).join(','));
  }

  return rows.join('\r\n');
}

// ---------------------------------------------------------------------------
// 14B. v10.4 Regime Episodes & Granular Behavioral Metrics (Chapter 3)
// ---------------------------------------------------------------------------

export interface ComputeRegimeEpisodesInput {
  chartData: ExtendedCPCVChartData | null;
  dailyReturns?: readonly DailyReturnPoint[] | null;
  trades: readonly EquityTradeRecord[];
  v25Climate?: V25ClimateSnapshot | null;
  climateOutlook?: ClimateOutlookSnapshot | null;
  passport?: StrategyPassportSnapshot | null;
  matrix12?: Passport12CellMatrix | null;
}

export interface RegimeEpisodeItem {
  episodeIndex: number;
  startDate: string;
  endDate: string;
  consecutiveDays: number;
  episodeReturnPct: number | null;
  episodeMaxDdPct: number | null;
  nTrades: number;
  winRate: number | null;
  avgTradeReturnPct: number | null;
  peakStressHazard: number | null;
}

export interface RegimeDurationStats {
  episodeCount: number;
  totalDays: number;
  occupancyPct: number;
  minDays: number | null;
  medianDays: number | null;
  avgDays: number | null;
  maxDays: number | null;
}

export interface RegimeEntryExitDrift {
  stayedCount: number;
  escalatedCount: number;
  cooledCount: number;
  changedCount: number;
  stayedPct: number | null;
  transitions: Record<string, number>;
}

export interface RegimeAccordionRow {
  key: string;
  label: string;
  kind: '4state' | '12cell';
  regimeId: RegimeId | null;
  marketRegime: string | null;
  stressLevel: string | null;
  nTrades: number;
  passportCount: number | null;
  insufficient: boolean;
  winRate: number | null;
  winRateCi: Interval | null;
  meanReturnPct: number | null;
  meanReturnCi: Interval | null;
  netPnlUsd: number;
  profitFactor: number | null;
  expectancy: number | null;
  payoffRatio: number | null;
  sortino: number | null;
  sharpe: number | null;
  var95Pct: number | null;
  cvar95Pct: number | null;
  avgMaePct: number | null;
  worstMaePct: number | null;
  avgMfePct: number | null;
  bestMfePct: number | null;
  avgHoldBars: number | null;
  medHoldBars: number | null;
  p95HoldBars: number | null;
  maxWinStreak: number;
  maxLossStreak: number;
  exitReasonMix: Record<string, number>;
  feeDragUsd: number | null;
  kellyFraction: number | null;
  maxPositionPct: number | null;
  entryToExitDrift: RegimeEntryExitDrift;
  duration: RegimeDurationStats;
  episodes: RegimeEpisodeItem[];
  qualified?: boolean | null;
  status?: string | null;
  qualificationReason?: string | null;
  statsProjectedFrom?: string | null;
  hasCellEvidence?: boolean | null;
}

export interface RegimeEpisodesAndMetricsResult {
  totalSessions: number;
  fourState: RegimeAccordionRow[];
  twelveCell: RegimeAccordionRow[];
}

function normalizeStressNameToRegimeId(raw: string | number | null | undefined): RegimeId | null {
  if (raw == null) return null;
  if (typeof raw === 'number' && isRegimeId(raw)) return raw;
  const upper = String(raw).trim().toUpperCase();
  if (upper === '0' || upper === 'CALM' || upper === 'LOW_VOL') return 0;
  if (upper === '1' || upper === 'NORMAL') return 1;
  if (upper === '2' || upper === 'ELEVATED' || upper === 'ELEVATED_VOL') return 2;
  if (upper === '3' || upper === 'CRISIS') return 3;
  if (upper.includes('CRISIS')) return 3;
  if (upper.includes('ELEVATED')) return 2;
  if (upper.includes('NORMAL')) return 1;
  if (upper.includes('CALM') || upper.includes('LOW_VOL')) return 0;
  return null;
}

function extractTradeCompositeKey(
  t: EquityTradeRecord,
  sessionCompositeByDate: ReadonlyMap<string, string>,
): string | null {
  const globalCtx = t.entry_hierarchical_context?.global_context;
  if (globalCtx?.market_regime && globalCtx?.stress_level) {
    return `${String(globalCtx.market_regime).toLowerCase()}.${String(globalCtx.stress_level).toLowerCase()}`;
  }
  const byDate = sessionCompositeByDate.get(t.entry_date);
  return byDate ?? null;
}

function computeDownsideSortino(returns: readonly number[]): number | null {
  if (returns.length < 2) return null;
  let sum = 0;
  let downSq = 0;
  let valid = 0;
  for (let i = 0; i < returns.length; i++) {
    const r = returns[i];
    if (!Number.isFinite(r)) continue;
    sum += r;
    if (r < 0) downSq += r * r;
    valid++;
  }
  if (valid < 2 || downSq <= 0) return null;
  const mean = sum / valid;
  const downRms = Math.sqrt(downSq / valid);
  if (!Number.isFinite(downRms) || downRms <= 0) return null;
  return (mean / downRms) * SQRT_252;
}

function computeCompoundReturnAndMaxDd(returns: readonly number[]): {
  returnPct: number | null;
  maxDdPct: number | null;
} {
  if (returns.length === 0) return { returnPct: null, maxDdPct: null };
  let eq = 1.0;
  let peak = 1.0;
  let maxDd = 0;
  let valid = 0;
  for (let i = 0; i < returns.length; i++) {
    const r = returns[i];
    if (!Number.isFinite(r)) continue;
    eq *= 1 + r;
    if (eq > peak) peak = eq;
    else if (peak > 0) {
      const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }
    valid++;
  }
  if (valid === 0) return { returnPct: null, maxDdPct: null };
  return {
    returnPct: (eq - 1) * 100,
    maxDdPct: maxDd,
  };
}

function lookupRiskRuleNumeric(
  riskRules: Record<string, unknown> | undefined | null,
  keys: readonly string[],
  field: string,
): number | null {
  if (!riskRules) return null;
  for (const k of keys) {
    const entry = riskRules[k];
    if (entry && typeof entry === 'object') {
      const val = (entry as Record<string, unknown>)[field];
      if (typeof val === 'number' && Number.isFinite(val)) return val;
    }
  }
  return null;
}

function buildDurationStats(
  episodes: readonly RegimeEpisodeItem[],
  totalSessions: number,
): RegimeDurationStats {
  const counts = episodes.map((e) => e.consecutiveDays).sort((a, b) => a - b);
  const totalDays = counts.reduce((acc, v) => acc + v, 0);
  return {
    episodeCount: counts.length,
    totalDays,
    occupancyPct: totalSessions > 0 ? (totalDays / totalSessions) * 100 : 0,
    minDays: counts.length > 0 ? counts[0] : null,
    medianDays: medianSorted(counts),
    avgDays: counts.length > 0 ? totalDays / counts.length : null,
    maxDays: counts.length > 0 ? counts[counts.length - 1] : null,
  };
}

function computeGranularTradeMetrics(
  bucketTrades: readonly EquityTradeRecord[],
  bucketDailyReturns: readonly number[],
  kind: '4state' | '12cell',
  sessionRegimeByDate: ReadonlyMap<string, RegimeId>,
  sessionCompositeByDate: ReadonlyMap<string, string>,
): {
  winRate: number | null;
  winRateCi: Interval | null;
  meanReturnPct: number | null;
  meanReturnCi: Interval | null;
  netPnlUsd: number;
  profitFactor: number | null;
  expectancy: number | null;
  payoffRatio: number | null;
  sortino: number | null;
  sharpe: number | null;
  var95Pct: number | null;
  cvar95Pct: number | null;
  avgMaePct: number | null;
  worstMaePct: number | null;
  avgMfePct: number | null;
  bestMfePct: number | null;
  avgHoldBars: number | null;
  medHoldBars: number | null;
  p95HoldBars: number | null;
  maxWinStreak: number;
  maxLossStreak: number;
  exitReasonMix: Record<string, number>;
  feeDragUsd: number | null;
  entryToExitDrift: RegimeEntryExitDrift;
} {
  const nTrades = bucketTrades.length;
  const wins = bucketTrades.filter((t) => (t.realized_pnl ?? 0) > 0).length;
  const winRate = nTrades > 0 ? wins / nTrades : null;
  const winRateCi = nTrades >= 2 ? wilsonInterval(wins, nTrades) : null;

  const pctReturns = bucketTrades
    .map((t) => t.realized_pnl_pct)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const meanReturnPct = sampleMean(pctReturns);
  const stdReturnPct = sampleStd(pctReturns);
  const meanReturnCi: Interval | null =
    meanReturnPct != null && stdReturnPct != null && pctReturns.length >= 2
      ? [
          meanReturnPct -
            (tCrit95TwoSided(pctReturns.length - 1) * stdReturnPct) /
              Math.sqrt(pctReturns.length),
          meanReturnPct +
            (tCrit95TwoSided(pctReturns.length - 1) * stdReturnPct) /
              Math.sqrt(pctReturns.length),
        ]
      : null;

  let netPnlUsd = 0;
  let grossWinUsd = 0;
  let grossLossUsd = 0;
  const winPcts: number[] = [];
  const lossPcts: number[] = [];
  const maes: number[] = [];
  const mfes: number[] = [];
  const holds: number[] = [];
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  const exitReasonMix: Record<string, number> = {};
  let feeSum = 0;
  let feeCount = 0;

  let stayedCount = 0;
  let escalatedCount = 0;
  let cooledCount = 0;
  let changedCount = 0;
  const transitions: Record<string, number> = {};

  for (const t of bucketTrades) {
    const pnl = t.realized_pnl ?? 0;
    netPnlUsd += pnl;
    if (pnl > 0) {
      grossWinUsd += pnl;
      curWinStreak++;
      curLossStreak = 0;
      if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
    } else if (pnl < 0) {
      grossLossUsd += Math.abs(pnl);
      curLossStreak++;
      curWinStreak = 0;
      if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
    } else {
      curWinStreak = 0;
      curLossStreak = 0;
    }

    if (t.realized_pnl_pct != null && Number.isFinite(t.realized_pnl_pct)) {
      if (t.realized_pnl_pct > 0) winPcts.push(t.realized_pnl_pct);
      else if (t.realized_pnl_pct < 0) lossPcts.push(t.realized_pnl_pct);
    }

    if (t.mae_pct != null && Number.isFinite(t.mae_pct)) {
      maes.push(t.mae_pct);
    } else if (t.pnl_path_pct && t.pnl_path_pct.length > 0) {
      maes.push(Math.min(...t.pnl_path_pct));
    }

    if (t.mfe_pct != null && Number.isFinite(t.mfe_pct)) {
      mfes.push(t.mfe_pct);
    } else if (t.pnl_path_pct && t.pnl_path_pct.length > 0) {
      mfes.push(Math.max(...t.pnl_path_pct));
    }

    if (t.holding_bars != null && Number.isFinite(t.holding_bars)) {
      holds.push(t.holding_bars);
    }

    const reason = (t.exit_reason && t.exit_reason.trim()) || 'Unspecified';
    exitReasonMix[reason] = (exitReasonMix[reason] ?? 0) + 1;

    const c = tradeCostUsd(t);
    if (c != null) {
      feeSum += c;
      feeCount++;
    }

    if (kind === '4state') {
      const entryId =
        normalizeStressNameToRegimeId(t.entry_regime) ??
        normalizeStressNameToRegimeId(t.entry_stress) ??
        sessionRegimeByDate.get(t.entry_date) ??
        null;
      const exitId =
        normalizeStressNameToRegimeId(t.exit_regime) ??
        normalizeStressNameToRegimeId(t.exit_stress) ??
        (t.exit_date ? (sessionRegimeByDate.get(t.exit_date) ?? null) : null);
      if (entryId != null && exitId != null) {
        const transKey = `${REGIME_PALETTE[entryId].name} → ${REGIME_PALETTE[exitId].name}`;
        transitions[transKey] = (transitions[transKey] ?? 0) + 1;
        if (exitId === entryId) stayedCount++;
        else {
          changedCount++;
          if (exitId > entryId) escalatedCount++;
          else cooledCount++;
        }
      }
    } else {
      const entryCell = extractTradeCompositeKey(t, sessionCompositeByDate);
      const exitCell = t.exit_date ? (sessionCompositeByDate.get(t.exit_date) ?? null) : null;
      if (entryCell && exitCell) {
        const transKey = `${entryCell} → ${exitCell}`;
        transitions[transKey] = (transitions[transKey] ?? 0) + 1;
        if (entryCell === exitCell) stayedCount++;
        else {
          changedCount++;
          const eStress = normalizeStressNameToRegimeId(entryCell.split('.')[1]);
          const xStress = normalizeStressNameToRegimeId(exitCell.split('.')[1]);
          if (eStress != null && xStress != null) {
            if (xStress > eStress) escalatedCount++;
            else if (xStress < eStress) cooledCount++;
          }
        }
      }
    }
  }

  const profitFactor = grossWinUsd > 0 && grossLossUsd > 0 ? grossWinUsd / grossLossUsd : null;
  const avgWinPct = sampleMean(winPcts);
  const avgLossPct = sampleMean(lossPcts);
  const payoffRatio =
    avgWinPct != null && avgLossPct != null && avgLossPct < 0
      ? avgWinPct / Math.abs(avgLossPct)
      : null;

  const sortedHolds = [...holds].sort((a, b) => a - b);
  const sortedDailyPct = bucketDailyReturns
    .filter((v) => Number.isFinite(v))
    .map((v) => v * 100)
    .sort((a, b) => a - b);
  const var95Pct = sortedDailyPct.length >= 5 ? quantileSorted(sortedDailyPct, 0.05) : null;
  let cvar95Pct: number | null = null;
  if (var95Pct != null) {
    const tail = sortedDailyPct.filter((v) => v <= var95Pct + 1e-12);
    cvar95Pct = sampleMean(tail);
  }

  const totalDriftTracked = stayedCount + changedCount;

  return {
    winRate,
    winRateCi,
    meanReturnPct,
    meanReturnCi,
    netPnlUsd,
    profitFactor,
    expectancy: meanReturnPct,
    payoffRatio,
    sortino: computeDownsideSortino(bucketDailyReturns),
    sharpe: annualizedSharpe(bucketDailyReturns),
    var95Pct,
    cvar95Pct,
    avgMaePct: sampleMean(maes),
    worstMaePct: maes.length > 0 ? Math.min(...maes) : null,
    avgMfePct: sampleMean(mfes),
    bestMfePct: mfes.length > 0 ? Math.max(...mfes) : null,
    avgHoldBars: sampleMean(holds),
    medHoldBars: medianSorted(sortedHolds),
    p95HoldBars: sortedHolds.length > 0 ? quantileSorted(sortedHolds, 0.95) : null,
    maxWinStreak,
    maxLossStreak,
    exitReasonMix,
    feeDragUsd: nTrades > 0 && feeCount > 0 ? feeSum : null,
    entryToExitDrift: {
      stayedCount,
      escalatedCount,
      cooledCount,
      changedCount,
      stayedPct: totalDriftTracked > 0 ? (stayedCount / totalDriftTracked) * 100 : null,
      transitions,
    },
  };
}

/**
 * Joins 4-state `regime_bands` AND 12-cell `composite_bands` with `daily_returns`,
 * `trades`, `v25_climate`, `climate_outlook`, `passport.risk_rules`, and
 * `passport_12cell_matrix` to produce expandable accordion rows containing:
 *  - Granular behavioral metrics (Profit Factor, Expectancy, Payoff, Sortino, VaR/CVaR,
 *    MAE/MFE, hold bars avg/med/P95, win/loss streaks, exit mix, fee drag, Kelly/cap,
 *    entry-to-exit regime drift)
 *  - Consecutive-day span statistics (count, total, min, median, avg, max)
 *  - Full contiguous chronological Episode Date-Range table with per-episode performance
 *    and peak stress-transition hazard.
 */
export function computeRegimeEpisodesAndMetrics(
  input: ComputeRegimeEpisodesInput,
): RegimeEpisodesAndMetricsResult {
  const { chartData, trades, v25Climate, climateOutlook, passport, matrix12 } = input;
  const closed = closedTradesByExit([...trades]);

  // Build chronological discovery session series
  const sessions: Array<{ date: string; dailyReturn: number }> = [];
  if (input.dailyReturns && input.dailyReturns.length >= 2) {
    for (const pt of input.dailyReturns) {
      if (pt.date && Number.isFinite(pt.daily_return)) {
        sessions.push({ date: pt.date, dailyReturn: pt.daily_return });
      }
    }
    sessions.sort((a, b) => a.date.localeCompare(b.date));
  } else {
    const derived = dailyReturns(chartData);
    for (const pt of derived) {
      sessions.push({ date: pt.date, dailyReturn: pt.value });
    }
  }

  const totalSessions = sessions.length;

  // Map date -> raw v2.5 stress-transition hazard & fallback composite cell key
  const hazardByDate = new Map<string, number>();
  const v25CellByDate = new Map<string, string>();
  if (v25Climate?.series) {
    for (const pt of v25Climate.series) {
      if (!pt.date) continue;
      if (pt.hazard_p01 != null && Number.isFinite(pt.hazard_p01)) {
        hazardByDate.set(pt.date, pt.hazard_p01);
      }
      if (pt.market_regime && pt.stress_level) {
        v25CellByDate.set(
          pt.date,
          `${pt.market_regime.toLowerCase()}.${pt.stress_level.toLowerCase()}`,
        );
      } else if (pt.cell_key && pt.cell_key.includes('.')) {
        v25CellByDate.set(pt.date, pt.cell_key.toLowerCase());
      }
    }
  }

  // Assign each session date to 4-state regime via sorted regime_bands
  const bands4 = [...(chartData?.regime_bands ?? [])].sort((a, b) =>
    a.start_date.localeCompare(b.start_date),
  );
  const sessionRegimeByDate = new Map<string, RegimeId>();
  let b4Idx = 0;
  for (const s of sessions) {
    while (b4Idx < bands4.length && bands4[b4Idx].end_date < s.date) b4Idx++;
    if (b4Idx < bands4.length && bands4[b4Idx].start_date <= s.date && s.date <= bands4[b4Idx].end_date) {
      const reg = bands4[b4Idx].regime;
      if (isRegimeId(reg)) sessionRegimeByDate.set(s.date, reg);
    }
  }

  // Assign each session date to 12-cell composite key via sorted composite_bands (or v25_climate fallback)
  const bands12 = [...(chartData?.composite_bands ?? [])].sort((a, b) =>
    a.start_date.localeCompare(b.start_date),
  );
  const sessionCompositeByDate = new Map<string, string>();
  let b12Idx = 0;
  for (const s of sessions) {
    while (b12Idx < bands12.length && bands12[b12Idx].end_date < s.date) b12Idx++;
    if (
      b12Idx < bands12.length &&
      bands12[b12Idx].start_date <= s.date &&
      s.date <= bands12[b12Idx].end_date
    ) {
      const b = bands12[b12Idx];
      const key =
        b.label && b.label.includes('.')
          ? b.label.toLowerCase()
          : `${b.market_regime.toLowerCase()}.${b.stress_level.toLowerCase()}`;
      sessionCompositeByDate.set(s.date, key);
    } else {
      const fallbackCell = v25CellByDate.get(s.date);
      if (fallbackCell) sessionCompositeByDate.set(s.date, fallbackCell);
    }
  }

  // Group contiguous runs helper
  interface RawRun {
    key: string;
    startDate: string;
    endDate: string;
    dailyReturns: number[];
    hazards: number[];
  }

  const runs4ByKey = new Map<string, RawRun[]>();
  const daily4ByKey = new Map<string, number[]>();
  let curr4: RawRun | null = null;
  for (const s of sessions) {
    const rid = sessionRegimeByDate.get(s.date);
    if (rid == null) {
      curr4 = null;
      continue;
    }
    const key = REGIME_PALETTE[rid].name;
    let dArr = daily4ByKey.get(key);
    if (!dArr) {
      dArr = [];
      daily4ByKey.set(key, dArr);
    }
    dArr.push(s.dailyReturn);
    const hz = hazardByDate.get(s.date);
    if (curr4 && curr4.key === key) {
      curr4.endDate = s.date;
      curr4.dailyReturns.push(s.dailyReturn);
      if (hz != null) curr4.hazards.push(hz);
    } else {
      curr4 = {
        key,
        startDate: s.date,
        endDate: s.date,
        dailyReturns: [s.dailyReturn],
        hazards: hz != null ? [hz] : [],
      };
      let list = runs4ByKey.get(key);
      if (!list) {
        list = [];
        runs4ByKey.set(key, list);
      }
      list.push(curr4);
    }
  }

  const runs12ByKey = new Map<string, RawRun[]>();
  const daily12ByKey = new Map<string, number[]>();
  let curr12: RawRun | null = null;
  for (const s of sessions) {
    const cellKey = sessionCompositeByDate.get(s.date);
    if (!cellKey) {
      curr12 = null;
      continue;
    }
    let dArr = daily12ByKey.get(cellKey);
    if (!dArr) {
      dArr = [];
      daily12ByKey.set(cellKey, dArr);
    }
    dArr.push(s.dailyReturn);
    const hz = hazardByDate.get(s.date);
    if (curr12 && curr12.key === cellKey) {
      curr12.endDate = s.date;
      curr12.dailyReturns.push(s.dailyReturn);
      if (hz != null) curr12.hazards.push(hz);
    } else {
      curr12 = {
        key: cellKey,
        startDate: s.date,
        endDate: s.date,
        dailyReturns: [s.dailyReturn],
        hazards: hz != null ? [hz] : [],
      };
      let list = runs12ByKey.get(cellKey);
      if (!list) {
        list = [];
        runs12ByKey.set(cellKey, list);
      }
      list.push(curr12);
    }
  }

  const buildEpisodes = (
    rawRuns: readonly RawRun[],
    bucketTrades: readonly EquityTradeRecord[],
  ): RegimeEpisodeItem[] => {
    return rawRuns.map((run, idx) => {
      const { returnPct, maxDdPct } = computeCompoundReturnAndMaxDd(run.dailyReturns);
      const epTrades = bucketTrades.filter(
        (t) => t.entry_date >= run.startDate && t.entry_date <= run.endDate,
      );
      const epWins = epTrades.filter((t) => (t.realized_pnl ?? 0) > 0).length;
      const epPcts = epTrades
        .map((t) => t.realized_pnl_pct)
        .filter((v): v is number => v != null && Number.isFinite(v));
      return {
        episodeIndex: idx + 1,
        startDate: run.startDate,
        endDate: run.endDate,
        consecutiveDays: run.dailyReturns.length,
        episodeReturnPct: returnPct,
        episodeMaxDdPct: maxDdPct,
        nTrades: epTrades.length,
        winRate: epTrades.length > 0 ? epWins / epTrades.length : null,
        avgTradeReturnPct: sampleMean(epPcts),
        peakStressHazard: run.hazards.length > 0 ? Math.max(...run.hazards) : null,
      };
    });
  };

  // Build 4-state rows
  const climateStressMap = new Map<string, number | null>();
  if (climateOutlook?.stress_marginals) {
    for (const m of climateOutlook.stress_marginals) {
      climateStressMap.set(m.stress_level.toUpperCase(), m.sharpe);
    }
  }

  const fourState: RegimeAccordionRow[] = ([0, 1, 2, 3] as const).map((rid) => {
    const pal = REGIME_PALETTE[rid];
    const key = pal.name;
    const bucketTrades = closed.filter((t) => {
      const entryId =
        normalizeStressNameToRegimeId(t.entry_regime) ??
        normalizeStressNameToRegimeId(t.entry_stress) ??
        sessionRegimeByDate.get(t.entry_date) ??
        null;
      return entryId === rid;
    });
    const bucketDaily = daily4ByKey.get(key) ?? [];
    const rawRuns = runs4ByKey.get(key) ?? [];
    const episodes = buildEpisodes(rawRuns, bucketTrades);
    const duration = buildDurationStats(episodes, totalSessions);
    const metrics = computeGranularTradeMetrics(
      bucketTrades,
      bucketDaily,
      '4state',
      sessionRegimeByDate,
      sessionCompositeByDate,
    );
    const ruleAliases = REGIME_LEGACY_ALIASES[rid];
    const kellyFraction = lookupRiskRuleNumeric(passport?.risk_rules, ruleAliases, 'kelly_fraction');
    const maxPositionPct = lookupRiskRuleNumeric(
      passport?.risk_rules,
      ruleAliases,
      'max_position_pct',
    );
    const sharpe = metrics.sharpe ?? climateStressMap.get(key) ?? null;

    return {
      key,
      label: `${pal.code} · ${pal.name}`,
      kind: '4state',
      regimeId: rid,
      marketRegime: null,
      stressLevel: key.toLowerCase(),
      nTrades: bucketTrades.length,
      passportCount: lookupPassportRegimeCount(passport ?? null, rid),
      insufficient: bucketTrades.length < 30,
      ...metrics,
      sharpe,
      kellyFraction,
      maxPositionPct,
      duration,
      episodes,
    };
  });

  // Build canonical 12-cell rows (3 market regimes × 4 stress levels)
  const marketOrder = matrix12?.market_regimes ?? ['bull', 'sideways', 'bear'];
  const stressOrder = matrix12?.stress_levels ?? ['calm', 'normal', 'elevated', 'crisis'];
  const matrixCellByKey = new Map<string, Passport12CellEntry>();
  if (matrix12?.cells) {
    for (const c of matrix12.cells) {
      matrixCellByKey.set(c.cell_key.toLowerCase(), c);
    }
  }
  const climateCellByKey = new Map<string, number | null>();
  if (climateOutlook?.cells_12) {
    for (const c of climateOutlook.cells_12) {
      climateCellByKey.set(c.cell_key.toLowerCase(), c.sharpe);
    }
  }

  const twelveCell: RegimeAccordionRow[] = [];
  for (const mr of marketOrder) {
    for (const st of stressOrder) {
      const mrLow = mr.toLowerCase();
      const stLow = st.toLowerCase();
      const cellKey = `${mrLow}.${stLow}`;
      const mCell = matrixCellByKey.get(cellKey);
      const bucketTrades = closed.filter(
        (t) => extractTradeCompositeKey(t, sessionCompositeByDate) === cellKey,
      );
      const bucketDaily = daily12ByKey.get(cellKey) ?? [];
      const rawRuns = runs12ByKey.get(cellKey) ?? [];
      const episodes = buildEpisodes(rawRuns, bucketTrades);
      const duration = buildDurationStats(episodes, totalSessions);
      const metrics = computeGranularTradeMetrics(
        bucketTrades,
        bucketDaily,
        '12cell',
        sessionRegimeByDate,
        sessionCompositeByDate,
      );
      const kellyFraction =
        mCell && Number.isFinite(mCell.kelly_fraction) && mCell.n_trades > 0
          ? mCell.kelly_fraction
          : lookupRiskRuleNumeric(passport?.risk_rules, [cellKey], 'kelly_fraction');
      const maxPositionPct =
        mCell && Number.isFinite(mCell.max_position_pct) && mCell.n_trades > 0
          ? mCell.max_position_pct
          : lookupRiskRuleNumeric(passport?.risk_rules, [cellKey], 'max_position_pct');
      const sharpe =
        metrics.sharpe ??
        climateCellByKey.get(cellKey) ??
        (mCell && mCell.n_trades > 0 && Number.isFinite(mCell.sharpe) ? mCell.sharpe : null);

      twelveCell.push({
        key: cellKey,
        label: `${mrLow.toUpperCase()} · ${stLow.toUpperCase()}`,
        kind: '12cell',
        regimeId: normalizeStressNameToRegimeId(stLow),
        marketRegime: mrLow,
        stressLevel: stLow,
        nTrades: bucketTrades.length,
        passportCount: mCell?.n_trades ?? null,
        insufficient: bucketTrades.length < 30 || mCell?.status === 'insufficient_sample',
        ...metrics,
        sharpe,
        kellyFraction,
        maxPositionPct,
        duration,
        episodes,
        qualified: mCell?.qualified ?? null,
        status: mCell?.status ?? null,
        qualificationReason: mCell?.qualification_reason ?? null,
        statsProjectedFrom: mCell?.stats_projected_from ?? null,
        hasCellEvidence: mCell?.has_cell_evidence ?? null,
      });
    }
  }

  return {
    totalSessions,
    fourState,
    twelveCell,
  };
}

// ---------------------------------------------------------------------------
// 14C. v10.4 In-Period Multi-Path Monte Carlo Fan & Terminal Histogram (Ch. 4)
// ---------------------------------------------------------------------------

export interface InPeriodMcFanPoint {
  bar: number;
  date: string | null;
  p1: number;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  p99: number;
  observed: number;
  isOutsideP5P95: boolean;
}

export interface InPeriodMcHistogramBin {
  binStart: number;
  binEnd: number;
  mid: number;
  count: number;
  fraction: number;
}

export interface InPeriodMcSamplePathsResult {
  horizonBars: number;
  startDate: string | null;
  endDate: string | null;
  totalDiscoveryBars: number;
  avgBlockLength: number;
  nSamplePaths: number;
  nTerminalDraws: number;
  seed: number;
  sampleIndices: number[];
  samplePaths: number[][];
  points: InPeriodMcFanPoint[];
  observedTerminalReturnPct: number | null;
  medianTerminalReturnPct: number | null;
  p5TerminalReturnPct: number | null;
  p95TerminalReturnPct: number | null;
  observedPercentileRank: number | null;
  outsideExpectedRange: boolean;
  pctBarsOutsideP5P95: number;
  terminalHistogram: InPeriodMcHistogramBin[];
}

function buildEqualWidthHistogram(
  values: readonly number[],
  nBins: number,
): Array<{ binStart: number; binEnd: number; mid: number; count: number; fraction: number }> {
  if (values.length === 0) return [];
  const k = Math.max(4, Math.round(nBins));
  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  if (!Number.isFinite(minV) || !Number.isFinite(maxV)) return [];
  if (maxV - minV <= 1e-12) {
    const pad = Math.max(0.05, Math.abs(minV) * 0.05);
    minV -= pad;
    maxV += pad;
  }
  const width = (maxV - minV) / k;
  const counts = new Array<number>(k).fill(0);
  for (let i = 0; i < values.length; i++) {
    let idx = Math.floor((values[i] - minV) / width);
    if (idx < 0) idx = 0;
    if (idx >= k) idx = k - 1;
    counts[idx] += 1;
  }
  const total = values.length;
  return counts.map((count, i) => {
    const binStart = minV + i * width;
    const binEnd = i === k - 1 ? maxV : binStart + width;
    return {
      binStart,
      binEnd,
      mid: (binStart + binEnd) / 2,
      count,
      fraction: total > 0 ? count / total : 0,
    };
  });
}

/**
 * Generates deterministic seeded Politis–Romano stationary block-bootstrap trajectories
 * (`~80` sample paths) over the exact `mc_fan.json` horizon (e.g. 756 bars), paired with
 * the historical terminal return histogram, exact observed percentile rank, and
 * `"Outside expected range"` diagnostic.
 */
export function computeInPeriodMcSamplePaths(
  mcFan: readonly EquityFanPoint[],
  discoveryDailyReturns: readonly DatedValue[],
  opts?: {
    nSamplePaths?: number;
    nTerminalDraws?: number;
    avgBlockLength?: number;
    nBins?: number;
    seed?: number;
  },
): InPeriodMcSamplePathsResult {
  const nPts = mcFan.length;
  const nSamplePaths = Math.max(10, Math.round(opts?.nSamplePaths ?? 80));
  const nTerminalDraws = Math.max(nSamplePaths, Math.round(opts?.nTerminalDraws ?? MBB_BOOTSTRAP_DRAWS));
  const nBins = Math.max(8, Math.round(opts?.nBins ?? 24));
  const seed = opts?.seed ?? 41301;

  if (nPts === 0) {
    return {
      horizonBars: 0,
      startDate: null,
      endDate: null,
      totalDiscoveryBars: discoveryDailyReturns.length,
      avgBlockLength: 0,
      nSamplePaths: 0,
      nTerminalDraws: 0,
      seed,
      sampleIndices: [],
      samplePaths: [],
      points: [],
      observedTerminalReturnPct: null,
      medianTerminalReturnPct: null,
      p5TerminalReturnPct: null,
      p95TerminalReturnPct: null,
      observedPercentileRank: null,
      outsideExpectedRange: false,
      pctBarsOutsideP5P95: 0,
      terminalHistogram: [],
    };
  }

  // Support both dense daily mc_fan rows (756 rows, trade_idx 0..755) and Commit 7
  // checkpointed rows (37 rows, trade_idx 0, 21, 42, ..., 756).
  const rawLastTradeIdx = mcFan[nPts - 1]?.trade_idx;
  const isCheckpointed =
    rawLastTradeIdx != null && Number.isFinite(rawLastTradeIdx) && rawLastTradeIdx >= nPts;
  const horizonBars = isCheckpointed ? Math.round(rawLastTradeIdx) : nPts;
  const simSteps = isCheckpointed ? horizonBars : Math.max(0, horizonBars - 1);

  // Extract pure discovery returns (fallback to mcFan observed steps if daily series missing)
  let pool: number[] = discoveryDailyReturns
    .map((d) => d.value)
    .filter((v) => Number.isFinite(v));
  if (pool.length < 5 && nPts >= 2) {
    pool = [];
    for (let i = 1; i < nPts; i++) {
      const prev = mcFan[i - 1].observed;
      const curr = mcFan[i].observed;
      if (Number.isFinite(prev) && Number.isFinite(curr) && prev > 0) {
        pool.push(curr / prev - 1);
      }
    }
  }

  const nPool = pool.length;
  const avgBlockLength = Math.max(
    2,
    Math.round(opts?.avgBlockLength ?? (nPool > 0 ? Math.cbrt(nPool) : 10)),
  );
  const restartProb = 1 / avgBlockLength;

  // Map bar indices to discovery dates when aligned
  const startDate = discoveryDailyReturns.length > 0 ? discoveryDailyReturns[0].date : null;
  const endDate =
    discoveryDailyReturns.length >= horizonBars
      ? discoveryDailyReturns[horizonBars - 1].date
      : discoveryDailyReturns.length > 0
        ? discoveryDailyReturns[discoveryDailyReturns.length - 1].date
        : null;

  let outsideCount = 0;
  const points: InPeriodMcFanPoint[] = mcFan.map((pt, i) => {
    const isOutside = pt.observed > pt.p95 || pt.observed < pt.p5;
    if (isOutside) outsideCount++;
    const barNum = pt.trade_idx != null && Number.isFinite(pt.trade_idx) ? Math.round(pt.trade_idx) : i;
    const dateIdx =
      discoveryDailyReturns.length > 0
        ? Math.min(
            discoveryDailyReturns.length - 1,
            Math.max(0, barNum >= horizonBars && horizonBars > 0 ? horizonBars - 1 : barNum),
          )
        : -1;
    return {
      bar: barNum,
      date: dateIdx >= 0 ? (discoveryDailyReturns[dateIdx]?.date ?? null) : null,
      p1: pt.p1,
      p5: pt.p5,
      p25: pt.p25,
      p50: pt.p50,
      p75: pt.p75,
      p95: pt.p95,
      p99: pt.p99,
      observed: pt.observed,
      isOutsideP5P95: isOutside,
    };
  });

  // Downsample point indices for lightweight SVG multi-path rendering (~126 vertices incl. 0 & nPts-1)
  const stride = Math.max(1, Math.floor((nPts - 1) / 125));
  const sampleIndices: number[] = [];
  for (let idx = 0; idx < nPts; idx += stride) sampleIndices.push(idx);
  if (sampleIndices[sampleIndices.length - 1] !== nPts - 1) sampleIndices.push(nPts - 1);

  // Target simulation step (0..simSteps) corresponding to each plotted vertex
  const targetStepByVertex = sampleIndices.map((idx) =>
    isCheckpointed ? Math.min(simSteps, Math.max(0, points[idx].bar)) : idx,
  );
  const sampleStepSet = new Set(targetStepByVertex);

  const samplePaths: number[][] = [];
  const terminalReturnsPct: number[] = [];

  if (nPool >= 2) {
    const rng = mulberry32(seed);
    for (let draw = 0; draw < nTerminalDraws; draw++) {
      const keepTrajectory = draw < nSamplePaths;
      const eqByStep = keepTrajectory ? new Map<number, number>() : null;
      let eq = 1.0;
      let cursor = Math.floor(rng() * nPool);
      if (keepTrajectory && sampleStepSet.has(0)) eqByStep!.set(0, eq);

      for (let t = 1; t <= simSteps; t++) {
        if (rng() < restartProb) {
          cursor = Math.floor(rng() * nPool);
        } else {
          cursor = (cursor + 1) % nPool;
        }
        eq *= 1 + pool[cursor];
        if (keepTrajectory && sampleStepSet.has(t)) eqByStep!.set(t, eq);
      }

      if (keepTrajectory) {
        samplePaths.push(targetStepByVertex.map((st) => eqByStep!.get(st) ?? eq));
      }
      terminalReturnsPct.push((eq - 1) * 100);
    }
  }

  const lastPt = points[points.length - 1];
  const observedTerminalReturnPct = (lastPt.observed - 1) * 100;
  const medianTerminalReturnPct = (lastPt.p50 - 1) * 100;
  const p5TerminalReturnPct = (lastPt.p5 - 1) * 100;
  const p95TerminalReturnPct = (lastPt.p95 - 1) * 100;

  let observedPercentileRank: number | null = null;
  if (terminalReturnsPct.length > 0) {
    let leCount = 0;
    for (let i = 0; i < terminalReturnsPct.length; i++) {
      if (terminalReturnsPct[i] <= observedTerminalReturnPct) leCount++;
    }
    observedPercentileRank = (leCount / terminalReturnsPct.length) * 100;
  }

  const terminalHistogram = buildEqualWidthHistogram(terminalReturnsPct, nBins);

  return {
    horizonBars,
    startDate,
    endDate,
    totalDiscoveryBars: discoveryDailyReturns.length,
    avgBlockLength,
    nSamplePaths: samplePaths.length,
    nTerminalDraws: terminalReturnsPct.length,
    seed,
    sampleIndices,
    samplePaths,
    points,
    observedTerminalReturnPct,
    medianTerminalReturnPct,
    p5TerminalReturnPct,
    p95TerminalReturnPct,
    observedPercentileRank,
    outsideExpectedRange: lastPt.isOutsideP5P95,
    pctBarsOutsideP5P95: nPts > 0 ? (outsideCount / nPts) * 100 : 0,
    terminalHistogram,
  };
}

// ---------------------------------------------------------------------------
// 14D. v10.4 Block Bootstrap Sharpe & Max Drawdown Distributions (Chapter 4)
// ---------------------------------------------------------------------------

export interface BootstrapHistogramBin {
  binStart: number;
  binEnd: number;
  mid: number;
  count: number;
  fraction: number;
  highlightTail: boolean;
}

export interface BootstrapDistributionsResult {
  source: 'engine' | 'client_stationary_bootstrap';
  nObs: number;
  nReplicates: number;
  optimalBlockLength: number;
  seed: number;
  confidenceLevel: number;
  observedSharpe: number | null;
  bootstrapMean: number | null;
  bootstrapStd: number | null;
  bias: number | null;
  ciLower: number | null;
  ciUpper: number | null;
  ciWidth: number | null;
  ciExcludesZero: boolean;
  probSharpeLeZero: number | null;
  pValueOneSidedGt: number | null;
  observedMaxDdPct: number | null;
  bootstrapMaxDdMeanPct: number | null;
  maxDdCiUpper95Pct: number | null;
  maxDdSource: 'engine' | 'client_stationary_bootstrap';
  sharpeHistogram: BootstrapHistogramBin[];
  maxDdHistogram: BootstrapHistogramBin[];
  methodNote: string | null;
  note: string;
}

/**
 * Computes empirical 24-bin histograms for in-period bootstrapped Sharpe Ratio
 * (with shaded <= 0 tail and P(Sharpe* <= 0)) and Max Drawdown (PERCENT scale
 * 0..100 with percentile one-sided 95% upper bound), `bootstrapMean`,
 * `bootstrapStd`, `bias = observed - mean`, and Politis–Romano
 * `optimalBlockLength` (`n^(1/3)`).
 * Prefers real engine fields from `export_validation.json` / `passport.json`
 * whenever populated (Wave 2) — strictly preserving PERCENT-scale Max-DD units
 * without any `<= 1 ? * 100` heuristic — and falls back cleanly to deterministic
 * Politis–Romano stationary block bootstrap over pure discovery returns.
 */
export function computeBootstrapDistributions(
  discoveryDailyReturns: readonly DatedValue[],
  passport?: StrategyPassportSnapshot | null,
  engineBootstrap?: ExportValidationBootstrap | null,
  opts?: {
    nReplicates?: number;
    nBins?: number;
    seed?: number;
  },
): BootstrapDistributionsResult {
  const nBins = Math.max(8, Math.round(opts?.nBins ?? 24));
  const seed = opts?.seed ?? 41302;
  const rets = discoveryDailyReturns
    .map((d) => d.value)
    .filter((v) => Number.isFinite(v));
  const n = rets.length;
  const nReplicates = Math.max(
    100,
    Math.round(opts?.nReplicates ?? engineBootstrap?.n_replicates ?? MBB_BOOTSTRAP_DRAWS),
  );
  const optimalBlockLength =
    engineBootstrap?.optimal_block_length != null &&
    Number.isFinite(engineBootstrap.optimal_block_length) &&
    engineBootstrap.optimal_block_length >= 1
      ? Number(engineBootstrap.optimal_block_length.toFixed(1))
      : n > 0
        ? Math.max(2, Math.round(Math.cbrt(n)))
        : 0;
  const confidenceLevel =
    engineBootstrap?.confidence_level != null &&
    Number.isFinite(engineBootstrap.confidence_level) &&
    engineBootstrap.confidence_level > 0 &&
    engineBootstrap.confidence_level < 1
      ? engineBootstrap.confidence_level
      : 0.95;
  const methodNote = engineBootstrap?.method_note ?? engineBootstrap?.note ?? null;

  if (n < 5) {
    return {
      source: 'client_stationary_bootstrap',
      nObs: n,
      nReplicates: 0,
      optimalBlockLength,
      seed,
      confidenceLevel,
      observedSharpe: null,
      bootstrapMean: null,
      bootstrapStd: null,
      bias: null,
      ciLower: null,
      ciUpper: null,
      ciWidth: null,
      ciExcludesZero: false,
      probSharpeLeZero: null,
      pValueOneSidedGt: null,
      observedMaxDdPct: null,
      bootstrapMaxDdMeanPct: null,
      maxDdCiUpper95Pct: null,
      maxDdSource: 'client_stationary_bootstrap',
      sharpeHistogram: [],
      maxDdHistogram: [],
      methodNote,
      note: 'Insufficient discovery daily returns for stationary block bootstrap.',
    };
  }

  const clientObservedSharpe = annualizedSharpe(rets);
  const { maxDdPct: clientObservedMaxDdPct } = computeCompoundReturnAndMaxDd(rets);

  const hasEngineSharpeHist = Boolean(
    engineBootstrap?.sharpe_histogram && engineBootstrap.sharpe_histogram.length > 0,
  );
  const hasEngineDdHist = Boolean(
    engineBootstrap?.max_dd_histogram && engineBootstrap.max_dd_histogram.length > 0,
  );

  // Run deterministic client Politis–Romano stationary bootstrap when either histogram
  // or distribution stats are not supplied directly by the engine payload.
  const sharpeSamples: number[] = [];
  const maxDdSamples: number[] = [];

  if (!hasEngineSharpeHist || !hasEngineDdHist) {
    const rng = mulberry32(seed);
    const restartProb = 1 / Math.max(1, optimalBlockLength);

    for (let b = 0; b < nReplicates; b++) {
      let sum = 0;
      let sumSq = 0;
      let eq = 1.0;
      let peak = 1.0;
      let maxDd = 0;
      let cursor = Math.floor(rng() * n);

      for (let t = 0; t < n; t++) {
        if (t > 0) {
          if (rng() < restartProb) {
            cursor = Math.floor(rng() * n);
          } else {
            cursor = (cursor + 1) % n;
          }
        }
        const r = rets[cursor];
        sum += r;
        sumSq += r * r;
        eq *= 1 + r;
        if (eq > peak) peak = eq;
        else if (peak > 0) {
          const dd = ((peak - eq) / peak) * 100;
          if (dd > maxDd) maxDd = dd;
        }
      }

      const mean = sum / n;
      const variance = Math.max(0, (sumSq - n * mean * mean) / (n - 1));
      if (variance > 1e-18) {
        sharpeSamples.push((mean / Math.sqrt(variance)) * SQRT_252);
      }
      maxDdSamples.push(maxDd);
    }
  }

  const sortedSharpes = [...sharpeSamples].sort((a, b) => a - b);
  const sortedMaxDds = [...maxDdSamples].sort((a, b) => a - b);

  const clientBootMean = sampleMean(sharpeSamples);
  const clientBootStd = sampleStd(sharpeSamples);
  const clientCiLo = sortedSharpes.length >= 2 ? quantileSorted(sortedSharpes, 0.025) : null;
  const clientCiHi = sortedSharpes.length >= 2 ? quantileSorted(sortedSharpes, 0.975) : null;
  const clientProbLeZero =
    sharpeSamples.length > 0
      ? sharpeSamples.filter((s) => s <= 0).length / sharpeSamples.length
      : null;

  const clientDdMean = sampleMean(maxDdSamples);
  const clientDd95 = sortedMaxDds.length >= 2 ? quantileSorted(sortedMaxDds, 0.95) : null;

  const observedSharpe =
    engineBootstrap?.observed_sharpe != null && Number.isFinite(engineBootstrap.observed_sharpe)
      ? engineBootstrap.observed_sharpe
      : clientObservedSharpe;
  const bootstrapMean =
    engineBootstrap?.bootstrap_mean != null && Number.isFinite(engineBootstrap.bootstrap_mean)
      ? engineBootstrap.bootstrap_mean
      : clientBootMean;
  const bootstrapStd =
    engineBootstrap?.bootstrap_std != null && Number.isFinite(engineBootstrap.bootstrap_std)
      ? engineBootstrap.bootstrap_std
      : clientBootStd;
  const bias =
    engineBootstrap?.bias != null && Number.isFinite(engineBootstrap.bias)
      ? engineBootstrap.bias
      : observedSharpe != null && bootstrapMean != null
        ? observedSharpe - bootstrapMean
        : null;

  const hasEngineCi =
    engineBootstrap?.ci_lower != null &&
    engineBootstrap?.ci_upper != null &&
    Number.isFinite(engineBootstrap.ci_lower) &&
    Number.isFinite(engineBootstrap.ci_upper);
  const hasPassportCi =
    passport != null &&
    Number.isFinite(passport.bootstrap_sharpe_ci_lower) &&
    Number.isFinite(passport.bootstrap_sharpe_ci_upper) &&
    (passport.bootstrap_sharpe_ci_lower !== 0 || passport.bootstrap_sharpe_ci_upper !== 0);

  const ciLower = hasEngineCi
    ? engineBootstrap!.ci_lower!
    : hasPassportCi
      ? passport!.bootstrap_sharpe_ci_lower
      : clientCiLo;
  const ciUpper = hasEngineCi
    ? engineBootstrap!.ci_upper!
    : hasPassportCi
      ? passport!.bootstrap_sharpe_ci_upper
      : clientCiHi;
  const ciWidth = ciLower != null && ciUpper != null ? ciUpper - ciLower : null;
  const ciExcludesZero =
    engineBootstrap?.ci_excludes_zero != null
      ? engineBootstrap.ci_excludes_zero
      : ciLower != null && ciLower > 0;

  const pValueOneSidedGt =
    engineBootstrap?.p_value_one_sided_gt != null &&
    Number.isFinite(engineBootstrap.p_value_one_sided_gt)
      ? engineBootstrap.p_value_one_sided_gt
      : null;

  // Estimate P(Sharpe* <= 0) directly from engine histogram when explicit scalar is absent
  const histProbLeZero = (() => {
    if (!hasEngineSharpeHist || !engineBootstrap?.sharpe_histogram) return null;
    let totalMass = 0;
    let leZeroMass = 0;
    for (const b of engineBootstrap.sharpe_histogram) {
      if (!Number.isFinite(b.fraction) || b.fraction <= 0) continue;
      totalMass += b.fraction;
      if (b.bin_end <= 0) {
        leZeroMass += b.fraction;
      } else if (b.bin_start < 0 && b.bin_end > 0) {
        const span = b.bin_end - b.bin_start;
        if (span > 1e-12) {
          leZeroMass += b.fraction * ((0 - b.bin_start) / span);
        }
      }
    }
    return totalMass > 0 ? Math.min(1, Math.max(0, leZeroMass / totalMass)) : null;
  })();

  const probSharpeLeZero =
    engineBootstrap?.prob_sharpe_le_zero != null &&
    Number.isFinite(engineBootstrap.prob_sharpe_le_zero)
      ? engineBootstrap.prob_sharpe_le_zero
      : histProbLeZero ?? clientProbLeZero;

  // ALL backend Max-DD fields (`bootstrap_max_dd_ci_upper`, `max_dd_histogram`) are
  // ALREADY IN PERCENT (0..100). Never apply a `<= 1 ? * 100` heuristic!
  const engineDdUpperRaw =
    engineBootstrap?.bootstrap_max_dd_ci_upper != null &&
    Number.isFinite(engineBootstrap.bootstrap_max_dd_ci_upper) &&
    engineBootstrap.bootstrap_max_dd_ci_upper > 0
      ? engineBootstrap.bootstrap_max_dd_ci_upper
      : engineBootstrap?.max_dd_ci_upper != null &&
          Number.isFinite(engineBootstrap.max_dd_ci_upper) &&
          engineBootstrap.max_dd_ci_upper > 0
        ? engineBootstrap.max_dd_ci_upper
        : passport?.bootstrap_max_dd_ci_upper != null &&
            Number.isFinite(passport.bootstrap_max_dd_ci_upper) &&
            passport.bootstrap_max_dd_ci_upper > 0
          ? passport.bootstrap_max_dd_ci_upper
          : null;

  const maxDdCiUpper95Pct = engineDdUpperRaw ?? clientDd95;
  const maxDdSource: 'engine' | 'client_stationary_bootstrap' =
    engineDdUpperRaw != null ? 'engine' : 'client_stationary_bootstrap';

  const observedMaxDdPct =
    engineBootstrap?.observed_max_dd_pct != null &&
    Number.isFinite(engineBootstrap.observed_max_dd_pct)
      ? engineBootstrap.observed_max_dd_pct
      : clientObservedMaxDdPct;

  const engineDdHistMean = (() => {
    if (!hasEngineDdHist || !engineBootstrap?.max_dd_histogram) return null;
    let wSum = 0;
    let weighted = 0;
    for (const b of engineBootstrap.max_dd_histogram) {
      if (!Number.isFinite(b.fraction) || b.fraction <= 0) continue;
      const mid = (b.bin_start + b.bin_end) / 2;
      if (!Number.isFinite(mid)) continue;
      weighted += mid * b.fraction;
      wSum += b.fraction;
    }
    return wSum > 0 ? weighted / wSum : null;
  })();

  const bootstrapMaxDdMeanPct =
    engineBootstrap?.bootstrap_max_dd_mean_pct != null &&
    Number.isFinite(engineBootstrap.bootstrap_max_dd_mean_pct)
      ? engineBootstrap.bootstrap_max_dd_mean_pct
      : engineDdHistMean ?? clientDdMean;

  const sharpeHistogram: BootstrapHistogramBin[] = hasEngineSharpeHist
    ? engineBootstrap!.sharpe_histogram!.map((b) => ({
        binStart: b.bin_start,
        binEnd: b.bin_end,
        mid: (b.bin_start + b.bin_end) / 2,
        count: b.count,
        fraction: b.fraction,
        highlightTail: b.bin_end <= 0 + 1e-12,
      }))
    : buildEqualWidthHistogram(sharpeSamples, nBins).map((b) => ({
        ...b,
        highlightTail: b.binEnd <= 0 + 1e-12,
      }));

  // Preserve exact PERCENT-scale (0..100) bin edges from engine without any rescaling
  const maxDdHistogram: BootstrapHistogramBin[] = hasEngineDdHist
    ? engineBootstrap!.max_dd_histogram!.map((b) => ({
        binStart: b.bin_start,
        binEnd: b.bin_end,
        mid: (b.bin_start + b.bin_end) / 2,
        count: b.count,
        fraction: b.fraction,
        highlightTail: maxDdCiUpper95Pct != null && b.bin_start >= maxDdCiUpper95Pct - 1e-9,
      }))
    : buildEqualWidthHistogram(maxDdSamples, nBins).map((b) => ({
        ...b,
        highlightTail: maxDdCiUpper95Pct != null && b.binStart >= maxDdCiUpper95Pct - 1e-9,
      }));

  const source: 'engine' | 'client_stationary_bootstrap' = hasEngineSharpeHist
    ? 'engine'
    : 'client_stationary_bootstrap';

  return {
    source,
    nObs: n,
    nReplicates,
    optimalBlockLength,
    seed,
    confidenceLevel,
    observedSharpe,
    bootstrapMean,
    bootstrapStd,
    bias,
    ciLower,
    ciUpper,
    ciWidth,
    ciExcludesZero,
    probSharpeLeZero,
    pValueOneSidedGt,
    observedMaxDdPct,
    bootstrapMaxDdMeanPct,
    maxDdCiUpper95Pct,
    maxDdSource,
    sharpeHistogram,
    maxDdHistogram,
    methodNote,
    note:
      source === 'engine'
        ? `Hydrated from engine Politis–Romano stationary block bootstrap (B = ${nReplicates.toLocaleString()}, L = ${optimalBlockLength}; Percentile One-Sided 95% Upper Bound / P5–P95 central 90% on PERCENT drawdown scale).`
        : `Politis–Romano stationary block bootstrap on ${n.toLocaleString()} discovery sessions (B = ${nReplicates.toLocaleString()}, L = ${optimalBlockLength}, seed = ${seed}; quarantined holdout strictly excluded).`,
  };
}

// ---------------------------------------------------------------------------
// 14E. v10.4 Frozen-Parameter Chronological Window OOS (Chapter 4)
// ---------------------------------------------------------------------------

export type SequentialWindowAssessment = 'Strong' | 'Survived' | 'Weak' | 'Failed';

export interface SequentialOosWindow {
  windowIdx: number;
  label: string;
  startDate: string;
  endDate: string;
  nSessions: number;
  dominantRegime: RegimeId | null;
  dominantRegimeName: string;
  regimeMix: Record<RegimeId, number>;
  strategyReturnPct: number | null;
  benchmarkReturnPct: number | null;
  excessReturnPct: number | null;
  annualizedSharpe: number | null;
  maxDdPct: number | null;
  nTrades: number;
  winRate: number | null;
  assessment: SequentialWindowAssessment;
  isHoldout: boolean;
}

export interface SequentialWindowPoint {
  date: string;
  windowIdx: number;
  strategyEquity: number;
  benchmarkEquity: number | null;
  strategyReturnPct: number;
  benchmarkReturnPct: number | null;
  regime: RegimeId | null;
  isHoldout: boolean;
}

export interface SequentialRegimeSpan {
  startDate: string;
  endDate: string;
  regime: RegimeId;
  startIdx: number;
  endIdx: number;
  nSessions: number;
  fraction: number;
}

export interface SequentialWindowOosResult {
  windows: SequentialOosWindow[];
  holdoutWindow: SequentialOosWindow | null;
  stitchedPoints: SequentialWindowPoint[];
  holdoutPoints: SequentialWindowPoint[];
  regimeSpans: SequentialRegimeSpan[];
  profitableWindows: number;
  strongWindows: number;
  failedWindows: number;
  stitchedReturnPct: number | null;
  benchmarkTotalReturnPct: number | null;
  stitchedSharpe: number | null;
  stitchedMaxDdPct: number | null;
  parameterBasisNote: string;
}

function classifySequentialWindow(
  sharpe: number | null,
  returnPct: number | null,
): SequentialWindowAssessment {
  const ret = returnPct ?? 0;
  if (sharpe != null && sharpe >= 1.0 && ret > 0) return 'Strong';
  if (ret > 0 || (sharpe != null && sharpe >= 0.3)) return 'Survived';
  if (ret >= -2.0 && (sharpe == null || sharpe > -0.5)) return 'Weak';
  return 'Failed';
}

/**
 * Partitions discovery sessions strictly into `nWindows = 6` chronological non-overlapping
 * **Frozen-Parameter Sequential OOS Windows** (never touching or leaking quarantined
 * holdout dates into discovery metrics), builds the stitched regime-colored equity curve,
 * Buy-and-Hold benchmark, Regime Span Ribbon, and per-window assessment (`Strong` /
 * `Survived` / `Weak` / `Failed`). If holdout data is provided, attaches a strictly
 * segregated `holdoutWindow` marker outside discovery aggregation.
 */
export function computeSequentialWindowOos(input: {
  chartData: ExtendedCPCVChartData | null;
  dailyReturns?: readonly DailyReturnPoint[] | null;
  trades: readonly EquityTradeRecord[];
  holdoutReplay?: HoldoutReplaySnapshot | null;
  holdoutSummary?: HoldoutSummarySnapshot | null;
  nWindows?: number;
}): SequentialWindowOosResult {
  const nWindows = Math.max(2, Math.round(input.nWindows ?? 6));
  const bars = buildWeatherSeries(input.chartData);
  const closed = closedTradesByExit([...input.trades]);

  // Build aligned discovery session rows (date, dailyReturn, equity, close, regime)
  const dailyRetByDate = new Map<string, number>();
  const dailyEqByDate = new Map<string, number>();
  if (input.dailyReturns && input.dailyReturns.length >= 2) {
    for (const d of input.dailyReturns) {
      if (d.date && Number.isFinite(d.daily_return)) {
        dailyRetByDate.set(d.date, d.daily_return);
      }
      if (d.date && d.equity != null && Number.isFinite(d.equity) && d.equity > 0) {
        dailyEqByDate.set(d.date, d.equity);
      }
    }
  } else {
    for (const d of dailyReturns(input.chartData)) {
      dailyRetByDate.set(d.date, d.value);
    }
  }

  const timeline: Array<{
    date: string;
    dailyReturn: number;
    equity: number;
    close: number | null;
    regime: RegimeId | null;
  }> = [];

  let runningEq = 1.0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const r = dailyRetByDate.get(b.date);
    const eqFromDr = dailyEqByDate.get(b.date);
    const eqVal =
      eqFromDr ??
      (b.equity != null && Number.isFinite(b.equity) && b.equity > 0
        ? b.equity
        : r != null
          ? runningEq * (1 + r)
          : runningEq);
    const computedRet =
      r != null ? r : i > 0 && runningEq > 0 ? eqVal / runningEq - 1 : 0;
    runningEq = eqVal;
    timeline.push({
      date: b.date,
      dailyReturn: Number.isFinite(computedRet) ? computedRet : 0,
      equity: eqVal,
      close: b.close,
      regime: b.regime,
    });
  }

  if (timeline.length < nWindows * 5) {
    return {
      windows: [],
      holdoutWindow: null,
      stitchedPoints: [],
      holdoutPoints: [],
      regimeSpans: [],
      profitableWindows: 0,
      strongWindows: 0,
      failedWindows: 0,
      stitchedReturnPct: null,
      benchmarkTotalReturnPct: null,
      stitchedSharpe: null,
      stitchedMaxDdPct: null,
      parameterBasisNote:
        'Frozen-Parameter Sequential Out-of-Sample Windows (no rolling in-sample re-optimization; quarantined holdout strictly excluded from discovery metrics).',
    };
  }

  const baseEq = timeline[0].equity > 0 ? timeline[0].equity : 1.0;
  const firstClose = timeline.find((t) => t.close != null && t.close > 0)?.close ?? null;

  const windows: SequentialOosWindow[] = [];
  const stitchedPoints: SequentialWindowPoint[] = [];

  for (let w = 0; w < nWindows; w++) {
    const startIdx = Math.floor((w * timeline.length) / nWindows);
    const endIdxExclusive =
      w === nWindows - 1 ? timeline.length : Math.floor(((w + 1) * timeline.length) / nWindows);
    const slice = timeline.slice(startIdx, endIdxExclusive);
    if (slice.length === 0) continue;

    const startDate = slice[0].date;
    const endDate = slice[slice.length - 1].date;
    const wRets = slice.map((s) => s.dailyReturn);
    const { returnPct: stratRetPct, maxDdPct } = computeCompoundReturnAndMaxDd(wRets);
    const sr = annualizedSharpe(wRets);

    const regCounts: Record<RegimeId, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
    let labeledCount = 0;
    for (const s of slice) {
      if (s.regime != null) {
        regCounts[s.regime] += 1;
        labeledCount += 1;
      }
    }
    let dominantRegime: RegimeId | null = null;
    let bestCount = -1;
    for (const rid of [0, 1, 2, 3] as const) {
      if (regCounts[rid] > bestCount && regCounts[rid] > 0) {
        bestCount = regCounts[rid];
        dominantRegime = rid;
      }
    }
    const regimeMix: Record<RegimeId, number> = {
      0: labeledCount > 0 ? regCounts[0] / labeledCount : 0,
      1: labeledCount > 0 ? regCounts[1] / labeledCount : 0,
      2: labeledCount > 0 ? regCounts[2] / labeledCount : 0,
      3: labeledCount > 0 ? regCounts[3] / labeledCount : 0,
    };

    const validCloses = slice.filter((s) => s.close != null && s.close > 0);
    const benchRetPct =
      validCloses.length >= 2
        ? (validCloses[validCloses.length - 1].close! / validCloses[0].close! - 1) * 100
        : null;

    const wTrades = closed.filter((t) => t.entry_date >= startDate && t.entry_date <= endDate);
    const wWins = wTrades.filter((t) => (t.realized_pnl ?? 0) > 0).length;

    windows.push({
      windowIdx: w + 1,
      label: `W${w + 1}`,
      startDate,
      endDate,
      nSessions: slice.length,
      dominantRegime,
      dominantRegimeName: dominantRegime != null ? REGIME_PALETTE[dominantRegime].name : '—',
      regimeMix,
      strategyReturnPct: stratRetPct,
      benchmarkReturnPct: benchRetPct,
      excessReturnPct:
        stratRetPct != null && benchRetPct != null ? stratRetPct - benchRetPct : null,
      annualizedSharpe: sr,
      maxDdPct,
      nTrades: wTrades.length,
      winRate: wTrades.length > 0 ? wWins / wTrades.length : null,
      assessment: classifySequentialWindow(sr, stratRetPct),
      isHoldout: false,
    });

    for (const s of slice) {
      const stratNorm = s.equity / baseEq;
      const benchNorm =
        firstClose != null && s.close != null && s.close > 0 ? s.close / firstClose : null;
      stitchedPoints.push({
        date: s.date,
        windowIdx: w + 1,
        strategyEquity: stratNorm,
        benchmarkEquity: benchNorm,
        strategyReturnPct: (stratNorm - 1) * 100,
        benchmarkReturnPct: benchNorm != null ? (benchNorm - 1) * 100 : null,
        regime: s.regime,
        isHoldout: false,
      });
    }
  }

  // Contiguous regime span ribbon across discovery timeline
  const regimeSpans: SequentialRegimeSpan[] = [];
  const totalLen = timeline.length;
  for (let i = 0; i < totalLen; i++) {
    const reg = timeline[i].regime;
    if (reg == null) continue;
    const last = regimeSpans[regimeSpans.length - 1];
    if (last && last.regime === reg && last.endIdx === i - 1) {
      last.endDate = timeline[i].date;
      last.endIdx = i;
      last.nSessions += 1;
      last.fraction = last.nSessions / totalLen;
    } else {
      regimeSpans.push({
        startDate: timeline[i].date,
        endDate: timeline[i].date,
        regime: reg,
        startIdx: i,
        endIdx: i,
        nSessions: 1,
        fraction: 1 / totalLen,
      });
    }
  }

  // Discovery-only aggregate metrics
  const allDiscoveryRets = timeline.map((t) => t.dailyReturn);
  const { returnPct: stitchedReturnPct, maxDdPct: stitchedMaxDdPct } =
    computeCompoundReturnAndMaxDd(allDiscoveryRets);
  const stitchedSharpe = annualizedSharpe(allDiscoveryRets);
  const lastBenchNorm =
    stitchedPoints.length > 0 ? stitchedPoints[stitchedPoints.length - 1].benchmarkEquity : null;
  const benchmarkTotalReturnPct = lastBenchNorm != null ? (lastBenchNorm - 1) * 100 : null;

  // Strictly segregated optional Holdout window marker (NEVER aggregated into discovery metrics)
  let holdoutWindow: SequentialOosWindow | null = null;
  const holdoutPoints: SequentialWindowPoint[] = [];
  const hr = input.holdoutReplay ?? null;
  const hs = input.holdoutSummary ?? null;
  const rs = hs?.replay_summary ?? hr?.summary ?? null;

  if (hr?.bars && hr.bars.length >= 2) {
    const lastDiscStratEq =
      stitchedPoints.length > 0 ? stitchedPoints[stitchedPoints.length - 1].strategyEquity : 1.0;
    const lastDiscBenchEq =
      stitchedPoints.length > 0
        ? (stitchedPoints[stitchedPoints.length - 1].benchmarkEquity ?? 1.0)
        : 1.0;

    const hFirstEq = hr.bars[0].equity > 0 ? hr.bars[0].equity : 1.0;
    const hFirstClose = hr.bars.find((b) => b.close != null && b.close > 0)?.close ?? null;
    const hRets: number[] = [];
    const hRegCounts: Record<RegimeId, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
    let hLabeled = 0;

    for (let i = 0; i < hr.bars.length; i++) {
      const b = hr.bars[i];
      const reg = normalizeStressNameToRegimeId(b.regime);
      if (reg != null) {
        hRegCounts[reg] += 1;
        hLabeled += 1;
      }
      const r =
        b.daily_return != null && Number.isFinite(b.daily_return)
          ? b.daily_return
          : i > 0 && hr.bars[i - 1].equity > 0
            ? b.equity / hr.bars[i - 1].equity - 1
            : 0;
      hRets.push(r);

      const relEq = b.equity / hFirstEq;
      const stitchedEq = lastDiscStratEq * relEq;
      const relBench =
        hFirstClose != null && b.close != null && b.close > 0 ? b.close / hFirstClose : null;
      const stitchedBench = relBench != null ? lastDiscBenchEq * relBench : null;

      holdoutPoints.push({
        date: b.date,
        windowIdx: nWindows + 1,
        strategyEquity: stitchedEq,
        benchmarkEquity: stitchedBench,
        strategyReturnPct: (stitchedEq - 1) * 100,
        benchmarkReturnPct: stitchedBench != null ? (stitchedBench - 1) * 100 : null,
        regime: reg,
        isHoldout: true,
      });
    }

    const { returnPct: hRetPct, maxDdPct: hMaxDd } = computeCompoundReturnAndMaxDd(hRets);
    const hSr = rs?.sharpe ?? hs?.mean_sharpe ?? hr.mean_sharpe ?? annualizedSharpe(hRets);
    const hValidCloses = hr.bars.filter((b) => b.close != null && b.close > 0);
    const hBenchRetPct =
      hValidCloses.length >= 2
        ? (hValidCloses[hValidCloses.length - 1].close! / hValidCloses[0].close! - 1) * 100
        : null;
    let hDom: RegimeId | null = null;
    let hBest = -1;
    for (const rid of [0, 1, 2, 3] as const) {
      if (hRegCounts[rid] > hBest && hRegCounts[rid] > 0) {
        hBest = hRegCounts[rid];
        hDom = rid;
      }
    }
    const hTradesCount =
      rs?.trades ??
      (Array.isArray(hr.trades) ? hr.trades.length : typeof hr.trades === 'number' ? hr.trades : hs?.trades ?? 0);

    holdoutWindow = {
      windowIdx: nWindows + 1,
      label: 'Holdout (Quarantined)',
      startDate: hr.bars[0].date,
      endDate: hr.bars[hr.bars.length - 1].date,
      nSessions: hr.bars.length,
      dominantRegime: hDom,
      dominantRegimeName: hDom != null ? REGIME_PALETTE[hDom].name : '—',
      regimeMix: {
        0: hLabeled > 0 ? hRegCounts[0] / hLabeled : 0,
        1: hLabeled > 0 ? hRegCounts[1] / hLabeled : 0,
        2: hLabeled > 0 ? hRegCounts[2] / hLabeled : 0,
        3: hLabeled > 0 ? hRegCounts[3] / hLabeled : 0,
      },
      strategyReturnPct: hRetPct,
      benchmarkReturnPct: hBenchRetPct,
      excessReturnPct: hRetPct != null && hBenchRetPct != null ? hRetPct - hBenchRetPct : null,
      annualizedSharpe: hSr,
      maxDdPct: rs?.max_dd_pct != null ? Math.abs(rs.max_dd_pct) : hMaxDd,
      nTrades: hTradesCount,
      winRate: rs?.win_rate ?? null,
      assessment: classifySequentialWindow(hSr, hRetPct),
      isHoldout: true,
    };
  } else if (hs) {
    const hSr = rs?.sharpe ?? hs.mean_sharpe ?? null;
    holdoutWindow = {
      windowIdx: nWindows + 1,
      label: 'Holdout (Quarantined)',
      startDate: hs.holdout_start,
      endDate: hs.holdout_end,
      nSessions: rs?.sessions ?? hs.sessions,
      dominantRegime: null,
      dominantRegimeName: '—',
      regimeMix: { 0: 0, 1: 0, 2: 0, 3: 0 },
      strategyReturnPct: null,
      benchmarkReturnPct: null,
      excessReturnPct: null,
      annualizedSharpe: hSr,
      maxDdPct: rs?.max_dd_pct != null ? Math.abs(rs.max_dd_pct) : null,
      nTrades: rs?.trades ?? hs.trades,
      winRate: rs?.win_rate ?? null,
      assessment: classifySequentialWindow(hSr, null),
      isHoldout: true,
    };
  }

  return {
    windows,
    holdoutWindow,
    stitchedPoints,
    holdoutPoints,
    regimeSpans,
    profitableWindows: windows.filter((w) => (w.strategyReturnPct ?? 0) > 0).length,
    strongWindows: windows.filter((w) => w.assessment === 'Strong').length,
    failedWindows: windows.filter((w) => w.assessment === 'Failed').length,
    stitchedReturnPct,
    benchmarkTotalReturnPct,
    stitchedSharpe,
    stitchedMaxDdPct,
    parameterBasisNote:
      'Frozen-Parameter Sequential Out-of-Sample Windows (parameters fixed across all 6 discovery windows — distinct from Rolling In-Sample to Out-of-Sample Walk-Forward Optimization; quarantined holdout strictly excluded from discovery metrics).',
  };
}

// ---------------------------------------------------------------------------
// 14F. v10.4 Per-Regime Win-Rate Stability Across CPCV Paths (Chapter 4)
// ---------------------------------------------------------------------------

export interface RegimePathWinRateRow {
  regime: RegimeId;
  name: string;
  nPathsObserved: number;
  nTradesTotal: number;
  meanWinRate: number | null;
  stdWinRate: number | null;
  minWinRate: number | null;
  maxWinRate: number | null;
  isFallback: boolean;
}

export interface PerRegimePathWinRatesResult {
  source: 'engine_pre_dedup_folds' | 'deduped_trades_fallback';
  isFallback: boolean;
  rows: RegimePathWinRateRow[];
  honestyNote: string;
}

/**
 * Computes per-regime win-rate mean ± 1σ and min–max across CPCV paths.
 * Uses real engine pre-dedup fold telemetry when hydrated via Wave 2 `chart_data.json`
 * or `export_validation.json`; otherwise computes an honestly marked fallback from
 * first-split deduplicated `trades.json` grouped by `backtest_path_id`.
 */
export function computePerRegimePathWinRates(input: {
  trades: readonly EquityTradeRecord[];
  chartData?: ExtendedCPCVChartData | null;
  exportValidation?: ExportValidationSnapshot | null;
}): PerRegimePathWinRatesResult {
  const directEngineMap =
    input.exportValidation?.cpcv?.per_regime_path_win_rates ??
    input.exportValidation?.cpcv?.regime_path_win_rates ??
    input.chartData?.per_regime_path_win_rates ??
    input.chartData?.regime_path_win_rates ??
    null;

  // Fallback to aggregating per_regime_win_rate directly across Wave 2 per_fold_curves
  const foldDerivedMap: Record<string, Array<number | null>> | null = (() => {
    if (directEngineMap) return null;
    const foldCurves = input.chartData?.per_fold_curves ?? input.chartData?.fold_curves ?? null;
    if (!foldCurves || foldCurves.length === 0) return null;
    const out: Record<string, Array<number | null>> = {};
    let anyVal = false;
    for (const fc of foldCurves) {
      if (!fc.per_regime_win_rate) continue;
      for (const [k, v] of Object.entries(fc.per_regime_win_rate)) {
        if (!out[k]) out[k] = [];
        out[k].push(v != null && Number.isFinite(v) ? v : null);
        if (v != null && Number.isFinite(v)) anyVal = true;
      }
    }
    return anyVal ? out : null;
  })();

  const engineMap = directEngineMap ?? foldDerivedMap;

  const closed = closedTradesByExit([...input.trades]);
  const hasEngine =
    engineMap != null &&
    Object.values(engineMap).some(
      (arr) => Array.isArray(arr) && arr.some((v) => v != null && Number.isFinite(v)),
    );

  if (hasEngine && engineMap) {
    const rows: RegimePathWinRateRow[] = ([0, 1, 2, 3] as const).map((rid) => {
      const name = REGIME_PALETTE[rid].name;
      const aliases = REGIME_LEGACY_ALIASES[rid];
      let rawArr: Array<number | null> | null = null;
      for (const a of aliases) {
        if (Array.isArray(engineMap[a])) {
          rawArr = engineMap[a];
          break;
        }
        if (Array.isArray(engineMap[a.toLowerCase()])) {
          rawArr = engineMap[a.toLowerCase()];
          break;
        }
      }
      const vals = (rawArr ?? [])
        .filter((v): v is number => v != null && Number.isFinite(v))
        .map((v) => (v > 1 ? v / 100 : v));
      const regTrades = closed.filter(
        (t) =>
          (normalizeStressNameToRegimeId(t.entry_regime) ??
            normalizeStressNameToRegimeId(t.entry_stress)) === rid,
      );
      return {
        regime: rid,
        name,
        nPathsObserved: vals.length,
        nTradesTotal: regTrades.length,
        meanWinRate: sampleMean(vals),
        stdWinRate: vals.length >= 2 ? sampleStd(vals) : null,
        minWinRate: vals.length > 0 ? Math.min(...vals) : null,
        maxWinRate: vals.length > 0 ? Math.max(...vals) : null,
        isFallback: false,
      };
    });

    return {
      source: 'engine_pre_dedup_folds',
      isFallback: false,
      rows,
      honestyNote:
        'Computed directly from pre-deduplication Combinatorial Purged Cross-Validation (CPCV) fold telemetry across independent combinatorial splits (zero-trade fold regimes omitted as null).',
    };
  }

  // Wave 1 honest fallback on first-split deduplicated trades.json
  const rows: RegimePathWinRateRow[] = ([0, 1, 2, 3] as const).map((rid) => {
    const name = REGIME_PALETTE[rid].name;
    const regTrades = closed.filter(
      (t) =>
        (normalizeStressNameToRegimeId(t.entry_regime) ??
          normalizeStressNameToRegimeId(t.entry_stress)) === rid,
    );
    const byPath = new Map<number, { wins: number; total: number }>();
    for (const t of regTrades) {
      const pid = t.backtest_path_id ?? 0;
      const rec = byPath.get(pid) ?? { wins: 0, total: 0 };
      rec.total += 1;
      if ((t.realized_pnl ?? 0) > 0) rec.wins += 1;
      byPath.set(pid, rec);
    }
    const pathRates = Array.from(byPath.values())
      .filter((r) => r.total > 0)
      .map((r) => r.wins / r.total);

    return {
      regime: rid,
      name,
      nPathsObserved: pathRates.length,
      nTradesTotal: regTrades.length,
      meanWinRate: sampleMean(pathRates),
      stdWinRate: pathRates.length >= 2 ? sampleStd(pathRates) : null,
      minWinRate: pathRates.length > 0 ? Math.min(...pathRates) : null,
      maxWinRate: pathRates.length > 0 ? Math.max(...pathRates) : null,
      isFallback: true,
    };
  });

  return {
    source: 'deduped_trades_fallback',
    isFallback: true,
    rows,
    honestyNote:
      'Fallback on first-split deduplicated trades (pre-dedup per-fold trade telemetry not yet hydrated in this fixture); path win-rate spread reflects assigned first-split buckets only rather than full 15-fold combinatorial variance.',
  };
}

// ---------------------------------------------------------------------------
// 14G. Wave 2 Walk-Forward Optimization Bundle Normalizer & Ratio Guards
// ---------------------------------------------------------------------------

export const WFO_RATIO_ABS_CAP = 10;

export type WalkForwardWindowMode = 'rolling' | 'anchored';

export interface NormalizedWalkForwardOpt {
  defaultMode: WalkForwardWindowMode;
  rolling: WalkForwardOptRunResult | null;
  anchored: WalkForwardOptRunResult | null;
  distinctGridEvaluationsAcrossModes: number | null;
  totalAdditionalTrials: number | null;
}

export interface ResolvedParameterDrift {
  uniqueParamSets: number | null;
  score: number | null;
  verdict: string | null;
}

/** Returns true iff a WFO efficiency/retention ratio is finite and within [-10, +10] (prevents near-zero IS blowups like -12,047%). */
export function isValidWfoRatio(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value) && Math.abs(value) <= WFO_RATIO_ABS_CAP;
}

/** Formats a guarded WFO ratio or returns "Undefined (non-positive / near-zero IS)" cleanly. */
export function formatGuardedWfoRatio(value: number | null | undefined): string {
  if (!isValidWfoRatio(value)) {
    return 'Undefined (non-positive / near-zero IS)';
  }
  return `${(value * 100).toFixed(0)}%`;
}

/** Unwraps either nested Wave 2 `{ unique_param_sets, normalized_drift_score, stability_verdict }` or legacy bare number. */
export function resolveParameterDrift(
  drift: WalkForwardParameterDrift | number | null | undefined,
): ResolvedParameterDrift {
  if (drift == null) {
    return { uniqueParamSets: null, score: null, verdict: null };
  }
  if (typeof drift === 'number') {
    const score = Number.isFinite(drift) ? drift : null;
    const verdict =
      score == null
        ? null
        : score <= 0.15
          ? 'Stable'
          : score <= 0.35
            ? 'Moderate Drift'
            : 'High Drift';
    return { uniqueParamSets: null, score, verdict };
  }
  const score =
    drift.normalized_drift_score != null && Number.isFinite(drift.normalized_drift_score)
      ? drift.normalized_drift_score
      : null;
  return {
    uniqueParamSets:
      typeof drift.unique_param_sets === 'number' && Number.isFinite(drift.unique_param_sets)
        ? drift.unique_param_sets
        : null,
    score,
    verdict: drift.stability_verdict ?? null,
  };
}

/** Normalizes both nested Wave 2 `WalkForwardOptBundle` (`{ rolling, anchored }`) and legacy flat single-mode payloads. */
export function normalizeWalkForwardOpt(
  wfo: WalkForwardOptSnapshot | null | undefined,
): NormalizedWalkForwardOpt | null {
  if (!wfo) return null;
  const maybeBundle = wfo as WalkForwardOptBundle;
  if (maybeBundle.rolling != null || maybeBundle.anchored != null) {
    const rolling = maybeBundle.rolling ?? null;
    const anchored = maybeBundle.anchored ?? null;
    const rawDefault = (maybeBundle.default_window_mode ?? 'rolling').toLowerCase();
    const defaultMode: WalkForwardWindowMode =
      rawDefault === 'anchored' && anchored != null
        ? 'anchored'
        : rolling != null
          ? 'rolling'
          : 'anchored';
    return {
      defaultMode,
      rolling,
      anchored,
      distinctGridEvaluationsAcrossModes:
        maybeBundle.distinct_grid_evaluations_across_modes ??
        maybeBundle.wfo_additional_trials ??
        null,
      totalAdditionalTrials:
        maybeBundle.wfo_additional_trials ??
        maybeBundle.distinct_grid_evaluations_across_modes ??
        null,
    };
  }

  const single = wfo as WalkForwardOptRunResult;
  if (!Array.isArray(single.folds)) return null;
  const isAnchored =
    single.window_mode === 'anchored' || single.window_mode === 'expanding';
  return {
    defaultMode: isAnchored ? 'anchored' : 'rolling',
    rolling: isAnchored ? null : single,
    anchored: isAnchored ? single : null,
    distinctGridEvaluationsAcrossModes:
      single.wfo_additional_trials ?? single.additional_search_trials ?? null,
    totalAdditionalTrials:
      single.wfo_additional_trials ?? single.additional_search_trials ?? null,
  };
}

// ---------------------------------------------------------------------------
// 15. Plain-English 4-Part Quant Glossary (57 Terms across 5 Categories)
// ---------------------------------------------------------------------------

export type GlossaryCategoryId =
  | 'returns_risk'
  | 'statistical_proof'
  | 'market_weather'
  | 'execution_costs'
  | 'sizing_live_bot';

export interface GlossaryCategoryMeta {
  id: GlossaryCategoryId;
  label: string;
  description: string;
}

export const GLOSSARY_CATEGORIES: readonly GlossaryCategoryMeta[] = [
  {
    id: 'returns_risk',
    label: 'Returns & Risk',
    description:
      'Core growth, volatility, drawdown, benchmark comparison, and unit conventions.',
  },
  {
    id: 'statistical_proof',
    label: 'Statistical Proof',
    description:
      'Selection-bias haircuts, resampling intervals, cross-validation, and distribution tests.',
  },
  {
    id: 'market_weather',
    label: 'Market Weather',
    description:
      'Volatility regimes, historical crash replays, climate weighting, and price adjustment.',
  },
  {
    id: 'execution_costs',
    label: 'Execution & Costs',
    description:
      'Trade-level payoff geometry, intraday excursions, transaction friction tiers, and concentration.',
  },
  {
    id: 'sizing_live_bot',
    label: 'Sizing & Live Bot',
    description:
      'Tail risk, position sizing, drift monitors, circuit breakers, and promotion gates.',
  },
] as const;

export interface GlossaryTerm {
  key: string;
  term: string;
  abbreviation?: string;
  shortLabel: string;
  category: GlossaryCategoryId;
  whatItIs: string;
  whyItMatters: string;
  howItIsUsed: string;
  decisionImpact: string;
  /** Backward-compatible alias populated identically to `whatItIs`. */
  plainEnglish: string;
  formulaHint: string;
  goodRange: string;
  chapterRef: ReportChapterId;
}

type GlossaryTermInput = Omit<GlossaryTerm, 'plainEnglish'>;

function defineGlossaryTerm(input: GlossaryTermInput): GlossaryTerm {
  return {
    ...input,
    plainEnglish: input.whatItIs,
  };
}

const RAW_GLOSSARY_TERMS: readonly GlossaryTermInput[] = [
  // =========================================================================
  // Category 1: Returns & Risk (12)
  // =========================================================================
  {
    key: 'sharpe',
    term: 'Sharpe Ratio (SR)',
    abbreviation: 'SR',
    shortLabel: 'Sharpe Ratio',
    category: 'returns_risk',
    whatItIs:
      'Average annual excess return earned for each unit of total daily volatility. It measures how smoothly an equity curve grows relative to its day-to-day swings.',
    whyItMatters:
      'Raw profit alone hides how wild the ride was. Two strategies can both return 10% a year, yet one climbs steadily while the other swings violently enough to shake you out at the bottom.',
    howItIsUsed:
      'Compare daily Sharpe on the Chapter 1 scorecard with Mean Combinatorial Purged Cross-Validation (CPCV) Path Sharpe, Sortino Ratio, and the Chapter 4 bootstrap confidence interval to see whether smoothness is consistent across time.',
    decisionImpact:
      'Look for Sharpe near or above 1.0 after trading costs, backed by a positive confidence interval. Below 0.5, treat the edge as thin unless it provides strong diversification alongside unrelated strategies.',
    formulaHint: '(mean daily return / daily std dev) × √252',
    goodRange: '≥ 1.0 strong; 0.5–1.0 modest; < 0.5 weak',
    chapterRef: 1,
  },
  {
    key: 'sortino',
    term: 'Sortino Ratio',
    shortLabel: 'Sortino Ratio',
    category: 'returns_risk',
    whatItIs:
      'A return-to-risk ratio like Sharpe that penalizes only downside volatility (losing days) instead of treating large winning bursts as risk.',
    whyItMatters:
      'Trend-following strategies often produce sudden upside breakouts that inflate standard deviation and unfairly depress Sharpe. Sortino separates welcome upward spikes from harmful downward drops.',
    howItIsUsed:
      'Read Sortino directly beside Sharpe on the Chapter 1 risk scorecard and verify the upside/downside skew against the trade return histogram in Chapter 4.',
    decisionImpact:
      'A Sortino meaningfully above Sharpe confirms healthy positive skew—good for sizing confidence. If Sortino drops below Sharpe, downside losses are clustered and position size should stay conservative.',
    formulaHint: '(mean daily return / downside RMS √(mean(min(r, 0)²))) × √252',
    goodRange: '≥ 1.5 healthy; higher than Sharpe signals upside skew',
    chapterRef: 1,
  },
  {
    key: 'calmar',
    term: 'Calmar Ratio',
    shortLabel: 'Calmar Ratio',
    category: 'returns_risk',
    whatItIs:
      'Annualized compounded growth rate (CAGR) divided by the worst historical peak-to-trough percentage drawdown.',
    whyItMatters:
      'Real investors rarely abandon a strategy over daily noise—they abandon it during deep, lingering drawdowns. Calmar translates return directly into reward per unit of worst realized pain.',
    howItIsUsed:
      'Pair Calmar on the Chapter 1 scorecard with the synced underwater drawdown chart and the longest underwater recovery duration to judge both depth and patience required.',
    decisionImpact:
      'Values of 1.0 or higher mean annual growth matches or exceeds the worst historical drop; below 0.5 means waiting more than two full years of average returns just to recover one bad trough.',
    formulaHint: 'CAGR % / |Max Drawdown %|',
    goodRange: '≥ 1.0 comfortable; ≥ 2.0 institutional grade',
    chapterRef: 1,
  },
  {
    key: 'omega',
    term: 'Omega Ratio',
    shortLabel: 'Omega Ratio',
    category: 'returns_risk',
    whatItIs:
      'Total probability-weighted gains above zero divided by total losses below zero across the entire return distribution.',
    whyItMatters:
      'Unlike Sharpe, Omega makes no bell-curve assumption and captures skewness and fat tails automatically. An Omega of 1.0 means gains and losses cancel out exactly.',
    howItIsUsed:
      'Check Omega on the Chapter 1 scorecard alongside Chapter 4 skewness, excess kurtosis, and the Normal Quantile-Quantile (Q-Q) plot whenever returns depart sharply from a normal bell curve.',
    decisionImpact:
      'Require Omega strictly above 1.0 after all costs; values above 1.25 indicate a durable daily gain-to-loss surplus even after accounting for extreme days.',
    formulaHint: 'Σ max(r, 0) / Σ max(−r, 0)',
    goodRange: '> 1.0 positive edge; ≥ 1.25 solid daily gain/loss balance',
    chapterRef: 1,
  },
  {
    key: 'cagr',
    term: 'Compound Annual Growth Rate (CAGR)',
    abbreviation: 'CAGR',
    shortLabel: 'Annualized Growth (CAGR)',
    category: 'returns_risk',
    whatItIs:
      'The steady yearly percentage rate at which your account would have to compound each year to travel from its starting balance to its ending balance.',
    whyItMatters:
      'Simple total return depends on how long the backtest ran. Annualizing into CAGR lets you compare a 3-year strategy fairly against a 7-year strategy or a benchmark stock.',
    howItIsUsed:
      'Read CAGR alongside Time in Market on Chapter 1 and the Volatility-vs-Return frontier in Chapter 8—a strategy invested only 10% of the time naturally shows lower unlevered CAGR than a 100%-invested stock.',
    decisionImpact:
      'Never chase headline CAGR without checking drawdown, Time in Market, and transaction costs. Use CAGR to compare capital efficiency only after equalizing risk budgets.',
    formulaHint: '(Ending Equity / Starting Equity)^(252 / N_days) − 1',
    goodRange: 'Evaluate relative to Time in Market, volatility, and drawdown',
    chapterRef: 1,
  },
  {
    key: 'max_drawdown',
    term: 'Maximum Drawdown (Max DD)',
    abbreviation: 'Max DD',
    shortLabel: 'Max Drawdown',
    category: 'returns_risk',
    whatItIs:
      'The largest percentage decline from a prior equity peak to a subsequent trough before a new high is reached.',
    whyItMatters:
      'Maximum Drawdown measures the worst capital loss an investor would have experienced if they entered at the worst possible moment. Deep losses require disproportionately larger gains to break even.',
    howItIsUsed:
      'Inspect the underwater chart beneath the Chapter 1 equity curve, compare strategy drawdown against benchmark drawdown in Chapter 3 crash replays, and check how position scale amplifies drawdown in Chapter 6.',
    decisionImpact:
      'Keep expected live drawdown comfortably below your personal or mandate halt threshold (such as the 10% circuit-breaker ceiling in Chapter 7); if historical Max DD already approaches your limit, cut position size.',
    formulaHint: 'min_t ((Equity_t − Peak_t) / Peak_t) × 100%',
    goodRange: 'Keep well below the live 10% circuit-breaker threshold',
    chapterRef: 1,
  },
  {
    key: 'volatility',
    term: 'Annualized Volatility (Ann. Vol)',
    abbreviation: 'Ann. Vol',
    shortLabel: 'Annualized Volatility',
    category: 'returns_risk',
    whatItIs:
      'The annualized standard deviation of daily returns, expressing how widely the strategy’s value typically fluctuates over a year.',
    whyItMatters:
      'Volatility sets the daily emotional and margin-budget noise of a portfolio. High volatility requires smaller position sizes to stay inside fixed drawdown limits.',
    howItIsUsed:
      'Read Annualized Volatility on the horizontal axis of the Chapter 8 risk-return frontier and check whether quiet flat-cash stretches artificially lower daily volatility compared with active holding days.',
    decisionImpact:
      'Use volatility to match strategy sizing to your risk tolerance rather than treating low volatility as automatically safe—always pair it with tail losses (VaR / CVaR) and Maximum Drawdown.',
    formulaHint: 'std(daily returns) × √252 × 100%',
    goodRange: 'Lower for a given CAGR moves upper-left on the efficient frontier',
    chapterRef: 8,
  },
  {
    key: 'alpha_beta',
    term: 'Alpha & Beta (OLS Regression)',
    abbreviation: 'α / β',
    shortLabel: 'Alpha & Beta',
    category: 'returns_risk',
    whatItIs:
      'Beta (β) measures how closely the strategy moves up and down with the underlying stock or market; annualized Alpha (α) is the extra return earned beyond simple market exposure.',
    whyItMatters:
      'A strategy with positive return but high Beta might merely be riding a bull market that you could own cheaply via buy-and-hold. Positive Alpha with low Beta proves genuine timing or selection value.',
    howItIsUsed:
      'Check Beta, Alpha, and R-squared (R²) on the Chapter 1 scorecard alongside Time in Market; sitting mostly in cash naturally pushes Beta and R² well below 1.0.',
    decisionImpact:
      'Prefer strategies whose Alpha remains positive after costs while Beta stays controlled. If Beta is near 1.0 and Alpha is zero or negative, holding the underlying asset directly is simpler and cheaper.',
    formulaHint: 'r_strategy = α_daily + β · r_benchmark + ε; α_ann = 252 · α_daily',
    goodRange: 'α > 0% after costs; low β (< 0.4) signals selective exposure',
    chapterRef: 1,
  },
  {
    key: 'buy_and_hold',
    term: 'Buy-and-Hold Benchmark (B&H)',
    abbreviation: 'B&H',
    shortLabel: 'Buy-and-Hold Benchmark',
    category: 'returns_risk',
    whatItIs:
      'The passive baseline of buying the underlying stock on day one with 100% of capital and holding it untouched through the entire backtest window.',
    whyItMatters:
      'Every active strategy takes extra complexity, trading costs, and model risk. Comparing against Buy-and-Hold shows whether the rules add smoother risk-adjusted growth or crash protection.',
    howItIsUsed:
      'View the dashed benchmark curve on Chapter 1’s default Same Axis % chart and inside Chapter 3’s historical crash replays, remembering that Buy-and-Hold is 100% invested every day while the strategy may sit mostly in cash.',
    decisionImpact:
      'Judge an active system on risk-adjusted return and drawdown cushion—not raw unlevered dollars alone—when it deploys far less capital than 100%-invested Buy-and-Hold.',
    formulaHint: '(Close_t / Close_0 − 1) × 100% (100% capital invested)',
    goodRange: 'Beat benchmark on Sharpe/drawdown or add uncorrelated crash cushion',
    chapterRef: 1,
  },
  {
    key: 'time_in_market',
    term: 'Time in Market (Exposure %)',
    shortLabel: 'Time in Market',
    category: 'returns_risk',
    whatItIs:
      'The share of trading sessions (or average share of account equity) actively invested in an open position rather than sitting safely in cash.',
    whyItMatters:
      'A strategy invested 10% of the time carries far less overnight and crash exposure than one invested 100% of the time. Ignoring exposure makes selective strategies look unfairly small on raw return.',
    howItIsUsed:
      'Read average exposure in Chapter 1’s equity narrative, watch the blue invested area vs. pale cash shield in Chapter 7’s causal replay cockpit, and note flat-cash percentages during Chapter 3 crashes.',
    decisionImpact:
      'Low Time in Market frees capital for complementary uncorrelated strategies, but never blindly lever it up without checking Chapter 6 square-root market impact and tail drawdowns.',
    formulaHint: '(sessions with open position / total sessions) × 100%',
    goodRange: 'Evaluate return per unit of deployed capital, not raw return alone',
    chapterRef: 1,
  },
  {
    key: 'pnl',
    term: 'Profit & Loss (P&L)',
    abbreviation: 'P&L',
    shortLabel: 'Profit & Loss (P&L)',
    category: 'returns_risk',
    whatItIs:
      'The dollar or percentage gain or loss produced by a trade or portfolio. Gross P&L is before trading friction; Net P&L is what remains after all regulatory, spread, impact, and borrow costs.',
    whyItMatters:
      'Paper profits that look appealing before execution costs can disappear once realistic bid-ask spreads and slippage are deducted on every entry and exit.',
    howItIsUsed:
      'Trace how Gross P&L bridges penny-for-penny into Net P&L on one median trade in Chapter 2 and across the full ledger in Chapter 5’s Gross-to-Net Cost Bridge.',
    decisionImpact:
      'Make every sizing and deployment decision strictly on Net P&L after full friction—never on Gross P&L.',
    formulaHint: 'Net P&L = Gross P&L − (Tier 0 + Tier 1 + Tier 2 + Borrow) + Dividends',
    goodRange: 'Net P&L positive with comfortable margin over total friction',
    chapterRef: 5,
  },
  {
    key: 'basis_points',
    term: 'Basis Points (bps)',
    abbreviation: 'bps',
    shortLabel: 'Basis Points (bps)',
    category: 'returns_risk',
    whatItIs:
      'One hundredth of one percentage point (0.01%), so 100 basis points equal exactly 1.00%. Traders use basis points to quote fine execution costs and small return differences cleanly.',
    whyItMatters:
      'Spreads, commissions, and slippage often cost 2 to 25 basis points per trade—tiny on one fill, yet decisive when compounded across dozens or hundreds of round trips.',
    howItIsUsed:
      'Read basis points in Chapter 5 cost drag, Chapter 6 square-root market impact scaling, and Chapter 7 per-trade execution friction charts.',
    decisionImpact:
      'Compare round-trip cost in basis points directly against average per-trade expectancy: if extra slippage of just 5–10 basis points wipes out profit, the strategy has too little operational headroom.',
    formulaHint: '1 bps = 0.01% = 0.0001; 100 bps = 1.00%',
    goodRange: 'Round-trip friction should consume a small fraction of gross trade edge',
    chapterRef: 5,
  },

  // =========================================================================
  // Category 2: Statistical Proof (18)
  // =========================================================================
  {
    key: 'dsr',
    term: 'Deflated Sharpe Ratio (DSR)',
    abbreviation: 'DSR',
    shortLabel: 'Deflated Sharpe Ratio (DSR)',
    category: 'statistical_proof',
    whatItIs:
      'The probability that a strategy’s true Sharpe Ratio is genuinely above zero AFTER penalizing for the number of strategy variants and parameter tweaks tried during research (Bailey & López de Prado, 2014).',
    whyItMatters:
      'If you test 50 ideas on historical data, pure luck alone will produce a winner with a shiny Sharpe Ratio. DSR raises the statistical hurdle automatically as cumulative search trials N grow.',
    howItIsUsed:
      'Read DSR on the Chapter 1 gate bar and trace the Chapter 4 DSR Trial Decay curve from N = 1 (raw PSR) out to your cumulative trial count—and test higher N in the bottom Scenario Bar.',
    decisionImpact:
      'Treat DSR ≥ 0.50 as the minimum discovery hurdle and ≥ 0.95 as high conviction. If DSR falls below 0.50, do not deploy live—avoid adding ad-hoc tweaks that push N even further right.',
    formulaHint: 'Φ((SR − E[max SR₀(N)]) / SE(SR))',
    goodRange: '≥ 0.50 minimum promotion hurdle; ≥ 0.95 high conviction',
    chapterRef: 4,
  },
  {
    key: 'psr',
    term: 'Probabilistic Sharpe Ratio (PSR)',
    abbreviation: 'PSR',
    shortLabel: 'Probabilistic Sharpe Ratio (PSR)',
    category: 'statistical_proof',
    whatItIs:
      'The probability that a strategy’s true underlying Sharpe Ratio exceeds zero given its sample length, skewness, and kurtosis—assuming only a single strategy (N = 1) was ever tested.',
    whyItMatters:
      'Short backtests or fat-tailed returns make an observed Sharpe noisy. PSR adjusts for sample length and non-normal tails before multiple-testing penalties are even applied.',
    howItIsUsed:
      'View PSR as the N = 1 starting anchor on Chapter 4’s DSR Trial Decay curve and in the Chapter 1 discovery evidence checks.',
    decisionImpact:
      'If even single-trial PSR sits below 0.95, the evidence is too noisy to distinguish from chance before counting search trials—gather more out-of-sample data or rework the core thesis.',
    formulaHint: 'Φ(SR · √(T − 1) / √V), V = 1 − γ₃·SR + ((γ₄ − 1)/4)·SR²',
    goodRange: '≥ 0.95 statistically distinguishable from noise at N = 1',
    chapterRef: 4,
  },
  {
    key: 'min_trl',
    term: 'Minimum Track Record Length (MinTRL)',
    abbreviation: 'MinTRL',
    shortLabel: 'Minimum Track Record Length (MinTRL)',
    category: 'statistical_proof',
    whatItIs:
      'The minimum number of trading sessions required before an observed Sharpe Ratio becomes statistically distinguishable from zero at 95% confidence.',
    whyItMatters:
      'A moderate edge needs years of clean data to prove itself, while a strong edge proves itself faster. MinTRL tells you objectively whether your history is long enough to trust.',
    howItIsUsed:
      'Compare required MinTRL bars against actual observed bars in Chapter 1’s evidence checks and Chapter 4’s DSR panel.',
    decisionImpact:
      'When actual observations fall short of MinTRL, hold off on full-size live capital and extend paper shadow collection rather than forcing conviction out of too few sessions.',
    formulaHint: '1 + V · (z₀.₉₅ / SR_daily)² trading sessions',
    goodRange: 'Actual observed sessions ≥ MinTRL',
    chapterRef: 4,
  },
  {
    key: 'pbo',
    term: 'Probability of Backtest Overfitting (PBO)',
    abbreviation: 'PBO',
    shortLabel: 'Probability of Backtest Overfitting (PBO)',
    category: 'statistical_proof',
    whatItIs:
      'The estimated probability that picking the best-looking configuration in-sample results in below-median performance out-of-sample across cross-validation splits.',
    whyItMatters:
      'Overfit rules memorize past noise instead of capturing durable market structure. PBO quantifies directly how often in-sample winners disappoint when tested on unseen blocks.',
    howItIsUsed:
      'Check PBO in Chapter 1 evidence checks and alongside the Combinatorial Purged Cross-Validation (CPCV) split histogram and parameter sensitivity surface in Chapter 4.',
    decisionImpact:
      'PBO ≤ 0.30 (30%) is the discovery ceiling, and ≤ 0.10 signals low overfitting risk. Above 0.30, simplify rules or reduce free parameters before spending more trial budget.',
    formulaHint: 'P(OOS rank logit < 0 across CPCV combinations)',
    goodRange: '≤ 30% acceptable; ≤ 10% low overfitting risk',
    chapterRef: 4,
  },
  {
    key: 'cpcv',
    term: 'Combinatorial Purged Cross-Validation (CPCV)',
    abbreviation: 'CPCV',
    shortLabel: 'Combinatorial Purged Cross-Validation (CPCV)',
    category: 'statistical_proof',
    whatItIs:
      'A validation method that divides history into blocks and recombines them into multiple out-of-sample equity paths while purging overlapping trades and adding embargo gaps to prevent look-ahead leakage.',
    whyItMatters:
      'A single train/test split can get lucky by landing in one favorable year. CPCV tests the strategy across many chronological combinations so you see the full distribution of outcomes, not just one path.',
    howItIsUsed:
      'Inspect the distribution of split Sharpes and individual split rug marks in Chapter 4’s CPCV histogram, and note how Mean CPCV Path Sharpe is kept strictly separate from aligned daily-series Sharpe in Chapter 8.',
    decisionImpact:
      'Look for a tight cluster of positive split Sharpes rather than a positive mean carried by one or two extreme splits. Wide splits spanning zero warn of regime dependence.',
    formulaHint: 'C(N, k) train/test splits with trade purging + embargo buffer',
    goodRange: 'Majority of paths positive with tight cross-split dispersion',
    chapterRef: 4,
  },
  {
    key: 'out_of_sample',
    term: 'Out-of-Sample & Quarantined Holdout (OOS)',
    abbreviation: 'OOS',
    shortLabel: 'Out-of-Sample (OOS) Holdout',
    category: 'statistical_proof',
    whatItIs:
      'Historical market dates strictly locked away during strategy design and parameter tuning, opened only afterward to test how untouched rules perform on unseen data.',
    whyItMatters:
      'Because the research process never looked at quarantined holdout dates, any edge that survives there is far less likely to be accidental curve-fitting.',
    howItIsUsed:
      'Compare Discovery against Quarantined Holdout side-by-side in Chapter 4, step through holdout fills day-by-day in Chapter 7’s replay cockpit, and verify the top-bar holdout status (Pristine vs. Reused).',
    decisionImpact:
      'Treat sharp holdout decay as a stop sign—and remember that even strong holdout numbers on a small trade count (n < 30) still require second-stage holdout certification and paper soak before live capital.',
    formulaHint: 'Reserved chronological window untouched during discovery search',
    goodRange: 'Holdout Pristine with positive OOS expectancy consistent with CI',
    chapterRef: 4,
  },
  {
    key: 'bootstrap_ci',
    term: 'Bootstrap Confidence Interval (Bootstrap CI)',
    abbreviation: 'Bootstrap CI',
    shortLabel: 'Bootstrap Confidence Interval',
    category: 'statistical_proof',
    whatItIs:
      'A plausible 95% range for a strategy’s true Sharpe Ratio built by repeatedly resampling blocks of historical daily returns thousands of times without assuming a normal bell curve.',
    whyItMatters:
      'A single point-estimate Sharpe can hide huge uncertainty. If the 95% confidence interval crosses zero, statistical noise alone could explain the observed track record.',
    howItIsUsed:
      'Read the horizontal Bootstrap 95% Sharpe ScaleBar in Chapter 4 and verify whether the entire shaded interval lies strictly to the right of the red 0.00 line.',
    decisionImpact:
      'Require the lower bound to clear 0.00 before claiming reliable risk-adjusted skill. When the lower bound sits below zero, keep the strategy in research or paper validation rather than funding live.',
    formulaHint: '[2.5th, 97.5th] percentile across block-bootstrapped replicates',
    goodRange: 'Lower 95% bound strictly > 0.00',
    chapterRef: 4,
  },
  {
    key: 'stationary_block_bootstrap',
    term: 'Stationary Block Bootstrap',
    shortLabel: 'Stationary Block Bootstrap',
    category: 'statistical_proof',
    whatItIs:
      'Politis–Romano resampling that stitches together random-length blocks of real consecutive trading days, preserving volatility clustering and serial correlation when simulating future paths.',
    whyItMatters:
      'Shuffling individual days independently destroys multi-day crashes and trend streaks, making simulated drawdowns look unrealistically mild. Geometric block lengths preserve realistic market chop.',
    howItIsUsed:
      'Toggle between the engine’s Regime-Markov 3-Year model and Client Stationary Block Bootstrap inside Chapter 7’s forward projection fan to cross-check median returns and P5 tail risk.',
    decisionImpact:
      'Check both probability of finishing positive and the 5th-percentile downside over 3 years; if two independent projection models agree on severe P5 drawdowns, trim position size.',
    formulaHint: 'Geometric block restarts with probability p = 1 / L_avg',
    goodRange: 'High P(positive) with acceptable 5th-percentile 3-year drawdown',
    chapterRef: 7,
  },
  {
    key: 'moving_block_bootstrap',
    term: 'Moving-Block Bootstrap (MBB)',
    abbreviation: 'MBB',
    shortLabel: 'Moving-Block Bootstrap (MBB)',
    category: 'statistical_proof',
    whatItIs:
      'A paired resampling test that draws identical fixed-length blocks of calendar dates for two strategies simultaneously to build a 95% confidence interval for their Sharpe Ratio difference.',
    whyItMatters:
      'When comparing two strategies on the same stock, shared market rallies move both curves together. Paired calendar blocks cancel shared market noise so you see if one strategy truly beats the other.',
    howItIsUsed:
      'Inspect the Out-of-Sample Aligned Sharpe (MBB 95% CI) row in Chapter 8’s Metric Deltas table whenever comparing a candidate against its parent or a sibling strategy.',
    decisionImpact:
      'Prefer one strategy over another on performance only when the paired 95% delta interval excludes zero. If the interval straddles zero, choose based on simpler rules, lower cost drag, or cleaner drawdown.',
    formulaHint: 'Paired block length L = 12, B = 2,000 replicates on shared dates',
    goodRange: 'Delta 95% CI excludes 0.00 to declare statistical separation',
    chapterRef: 8,
  },
  {
    key: 'wilson_ci',
    term: 'Wilson Score Confidence Interval (Wilson CI)',
    abbreviation: 'Wilson CI',
    shortLabel: 'Wilson Confidence Interval',
    category: 'statistical_proof',
    whatItIs:
      'A small-sample-safe confidence interval for win rates and proportions that always stays strictly inside [0%, 100%] and widens honestly when a bucket has only a handful of trades.',
    whyItMatters:
      'Standard normal formulas break down on small samples—producing impossible win rates above 100% or falsely tight bands around 2-for-2 streaks.',
    howItIsUsed:
      'Read the Wilson 95% win-rate intervals in Chapter 3’s entry-regime table and compare the lower bound against break-even win rate in Chapter 6’s uncertainty-adjusted sizing panel.',
    decisionImpact:
      'Never ban or double-down on a market regime because of a 100% or 0% win rate on n < 30 trades; rely on the lower Wilson bound before sizing up.',
    formulaHint: '(p + z²/2n ± z√(p(1−p)/n + z²/4n²)) / (1 + z²/n)',
    goodRange: 'Lower bound > break-even win rate 1 / (1 + Payoff Ratio)',
    chapterRef: 3,
  },
  {
    key: 'student_t_ci',
    term: 'Student-t Confidence Interval (Student-t CI)',
    abbreviation: 'Student-t CI',
    shortLabel: 'Student-t Confidence Interval',
    category: 'statistical_proof',
    whatItIs:
      'A small-sample confidence interval for average trade return that replaces the bell-curve multiplier (1.96) with heavier-tailed t critical values based on degrees of freedom (n − 1).',
    whyItMatters:
      'With only a few trades in a stressed regime (for example n = 2 or n = 5), sample standard deviation is highly uncertain. Student-t intervals widen appropriately instead of overstating precision.',
    howItIsUsed:
      'Check mean-return intervals in Chapter 3’s regime table and the 95% trade-edge interval that determines whether capital capacity is statistically established in Chapter 6.',
    decisionImpact:
      'When a regime or strategy’s Student-t mean-return interval crosses 0%, treat capacity and regime-specific edge as unproven until more closed trades narrow the band.',
    formulaHint: 'x̄ ± t_{0.975, n−1} · (s / √n)',
    goodRange: 'Lower bound strictly > 0% before treating edge or capacity as proven',
    chapterRef: 3,
  },
  {
    key: 'spa_mcs',
    term: 'Superior Predictive Ability & Model Confidence Set (SPA / MCS)',
    abbreviation: 'SPA / MCS',
    shortLabel: 'SPA & Model Confidence Set',
    category: 'statistical_proof',
    whatItIs:
      'Two formal multiple-model comparison tests: Hansen’s Superior Predictive Ability (SPA) tests whether any strategy genuinely beats a benchmark, while Model Confidence Set (MCS) keeps the set of strategies statistically indistinguishable from the best.',
    whyItMatters:
      'Ranking strategies purely by point Sharpe ignores sampling noise. SPA and MCS filter out apparent winners that are merely tied with the pack once statistical uncertainty is accounted for.',
    howItIsUsed:
      'Check MCS inclusion and SPA p-value in Chapter 1’s evidence checks and Chapter 4’s statistical proof appendix, noting when SPA is marked Not evaluated rather than assumed passing.',
    decisionImpact:
      'MCS inclusion means a strategy belongs among the top statistical tier; exclusion means another tested candidate demonstrably outperformed it and deserves priority.',
    formulaHint: 'SPA: bootstrap p-value vs benchmark; MCS: sequential elimination at α',
    goodRange: 'MCS Included; SPA p-value < 0.05 when evaluated',
    chapterRef: 4,
  },
  {
    key: 'normal_qq_kde',
    term: 'Normal Quantile-Quantile Plot & Kernel Density Estimate (Q-Q / KDE)',
    abbreviation: 'Q-Q / KDE',
    shortLabel: 'Normal Q-Q & KDE Density',
    category: 'statistical_proof',
    whatItIs:
      'Two visual checks of return shape: a Normal Q-Q plot compares observed returns against a straight bell-curve diagonal, while Silverman Kernel Density Estimation (KDE) draws a smooth silhouette over histogram bars.',
    whyItMatters:
      'Many standard risk formulas assume returns follow a neat bell curve. S-shaped bends on a Q-Q plot or skewed KDE silhouettes expose fat tails and sudden gaps that simple volatility misses.',
    howItIsUsed:
      'Read the Q-Q R-squared fit and Tail Risk Histogram in Chapter 4 alongside per-regime KDE violins in Chapter 3 to spot asymmetric winners versus sudden left-tail shocks.',
    decisionImpact:
      'When Q-Q bends away from the diagonal (low R²) and left-tail bars extend past the bell curve, rely on CVaR and block-bootstrap drawdowns rather than Gaussian standard deviations when setting risk limits.',
    formulaHint: 'Q-Q: sample z-score vs Φ⁻¹((i − 0.375)/(n + 0.25)); KDE: Silverman h',
    goodRange: 'Inspect left-tail departures closely; right-tail bends are favorable',
    chapterRef: 4,
  },
  {
    key: 'walk_forward_optimization',
    term: 'Walk-Forward Optimization (WFO)',
    abbreviation: 'WFO',
    shortLabel: 'Walk-Forward Optimization (WFO)',
    category: 'statistical_proof',
    whatItIs:
      'A rolling chronological validation test that repeatedly fits strategy parameters on an expanding or sliding in-sample window, enforces a purge gap, and trades the selected parameters untouched on the next out-of-sample window.',
    whyItMatters:
      'Static backtests check only one frozen parameter set across history, whereas real trading requires deciding whether periodically re-tuning parameters actually helps or simply chases recent noise.',
    howItIsUsed:
      'Compare the stitched Re-Optimized Walk-Forward curve directly against the Frozen-Parameter Sequential Out-of-Sample curve in Chapter 4, and inspect the additional search-trial disclosure.',
    decisionImpact:
      'Only trust adaptive re-optimization when out-of-sample Sharpe holds up cleanly against frozen parameters; if re-tuning underperforms frozen defaults, keep parameters fixed to avoid overfitting.',
    formulaHint:
      'IS window [t_0, t_k] → purge gap → OOS window [t_k + purge, t_{k+1}] stitched chronologically',
    goodRange:
      'Positive stitched OOS Sharpe matching or beating frozen defaults with low parameter churn',
    chapterRef: 4,
  },
  {
    key: 'walk_forward_efficiency',
    term: 'Walk-Forward Efficiency (WFE)',
    abbreviation: 'WFE',
    shortLabel: 'Walk-Forward Efficiency (WFE)',
    category: 'statistical_proof',
    whatItIs:
      'The ratio of annualized out-of-sample return to annualized in-sample return across rolling walk-forward folds, measuring how much of the tuned in-sample edge survives into unseen forward markets.',
    whyItMatters:
      'An optimizer can easily manufacture high in-sample returns that vanish immediately out-of-sample. Walk-Forward Efficiency quantifies degradation directly and is explicitly guarded as undefined when in-sample return is zero or negative.',
    howItIsUsed:
      'Read overall Walk-Forward Efficiency alongside Sharpe Retention and per-window in-sample versus out-of-sample bar charts in Chapter 4’s Rolling Walk-Forward exhibit.',
    decisionImpact:
      'Look for Walk-Forward Efficiency near or above 50% (0.50) alongside stable Sharpe retention. Readings far below 0.30 warn that in-sample parameter optimization is memorizing transient noise.',
    formulaHint:
      'WFE = Annualized OOS Return / Annualized IS Return (undefined when IS Return ≤ 0)',
    goodRange: '≥ 0.50 sturdy retention; 0.30–0.50 modest; < 0.30 high decay risk',
    chapterRef: 4,
  },
  {
    key: 'parameter_drift',
    term: 'Walk-Forward Parameter Drift',
    shortLabel: 'Parameter Drift',
    category: 'statistical_proof',
    whatItIs:
      'A normalized [0, 1] index measuring how violently the optimal strategy parameters jump from one rolling walk-forward training window to the next across the search grid.',
    whyItMatters:
      'A genuine market mechanism should point toward a coherent neighborhood of parameters over time. Wild swings from one edge of the parameter grid to the opposite edge signal curve-fitting to short-term noise.',
    howItIsUsed:
      'Track per-parameter trajectories across chronological folds and the normalized aggregate drift score in Chapter 4’s Rolling Walk-Forward panel beside the 2D Parameter Sensitivity Surface.',
    decisionImpact:
      'Low drift (≤ 0.25) supports parameter stability across market cycles; high drift (> 0.50) is a red flag against automated re-tuning and favors simpler fixed-parameter rules.',
    formulaHint: 'Mean normalized step |θ_k − θ_{k−1}| / (θ_max − θ_min) ∈ [0, 1]',
    goodRange: '≤ 0.25 stable parameter plateau; > 0.50 unstable regime chasing',
    chapterRef: 4,
  },
  {
    key: 'path_consistency',
    term: 'CPCV Path Consistency',
    shortLabel: 'Path Consistency',
    category: 'statistical_proof',
    whatItIs:
      'The fraction of Combinatorial Purged Cross-Validation (CPCV) out-of-sample paths or splits that finish with a strictly positive annualized Sharpe Ratio.',
    whyItMatters:
      'An attractive average Sharpe Ratio can be carried by one lucky bull window while half the unseen combinations lose money. Path consistency measures whether profitability repeats across distinct calendar arrangements.',
    howItIsUsed:
      'Check Path Consistency in Chapter 4’s Multi-Path CPCV Fan scorecard alongside the 15-split rug plot, Minimum Split Sharpe, and Per-Regime Win-Rate Stability table.',
    decisionImpact:
      'Seek Path Consistency of 70% or higher with a non-negative 5th-percentile Sharpe. Consistency below 50% warns that performance depends heavily on calendar timing.',
    formulaHint: 'Count(CPCV paths with Sharpe > 0) / Total CPCV paths',
    goodRange: '≥ 70% strong repeatability; 50–70% mixed; < 50% fragile',
    chapterRef: 4,
  },
  {
    key: 'martingale_null_benchmark',
    term: 'Layer-2 Martingale Null Benchmark',
    shortLabel: 'Martingale Null Benchmark',
    category: 'statistical_proof',
    whatItIs:
      'A formal zero-edge permutation benchmark that runs the exact same trading rules, friction tiers, and capital sizing across randomized drift-removed market tapes to test whether observed Sharpe beats pure chance.',
    whyItMatters:
      'Resampling a strategy’s own returns shows variance around its observed edge, not whether the edge beats a fair coin-flip market. A martingale null generates a genuine empirical p-value and z-score without relying on retired legacy defaults.',
    howItIsUsed:
      'Read the Layer-2 Martingale Null p-value, z-score, 95th-percentile null Sharpe, and null distribution histogram in Chapter 4 beside the 24-World Warped Stress test.',
    decisionImpact:
      'Require an empirical null p-value below 0.05 (observed Sharpe clearing the 95th-percentile null threshold) before treating backtest skill as statistically distinguished from random market structure.',
    formulaHint:
      'p = (1 + #{Sharpe_null ≥ Sharpe_obs}) / (1 + N_null); z = (Sharpe_obs − μ_null) / σ_null',
    goodRange:
      'Empirical p-value < 0.05 with observed Sharpe strictly above 95th-percentile null',
    chapterRef: 4,
  },

  // =========================================================================
  // Category 3: Market Weather (7)
  // =========================================================================
  {
    key: 'market_regime',
    term: 'Market Volatility Regime (4-State Stress)',
    shortLabel: 'Market Regime',
    category: 'market_weather',
    whatItIs:
      'A four-level classification of daily market weather—Calm, Normal, Elevated, and Crisis—capturing how turbulent the underlying market is on each trading session.',
    whyItMatters:
      'Strategies rarely perform equally in quiet uptrends and panicked selloffs. Separating results by market weather reveals whether profits depend exclusively on calm bull tapes or survive stress.',
    howItIsUsed:
      'Inspect colored background bands on Chapter 3’s price-and-equity timeline, review per-regime win rates and violins, and test excluding Crisis or Elevated entries via the bottom Scenario Bar.',
    decisionImpact:
      'Remember that stress labels react with a measurable detection lag after sudden 3-sigma shocks—never assume a regime label alone will save an oversized position from an overnight gap.',
    formulaHint: '4 ordered volatility/stress states: CALM (0) → NORMAL (1) → ELEVATED (2) → CRISIS (3)',
    goodRange: 'Check n ≥ 30 per bucket before drawing regime-specific conclusions',
    chapterRef: 3,
  },
  {
    key: 'v25_shadow_matrix',
    term: 'v2.5 Shadow 12-Cell Regime Matrix (Research Preview)',
    abbreviation: 'v2.5 Shadow',
    shortLabel: 'v2.5 Shadow Matrix',
    category: 'market_weather',
    whatItIs:
      'A research-preview 3 × 4 composite grid crossing market direction (Bull, Sideways, Bear) with four stress levels, paired with an uncalibrated regime-transition hazard reading.',
    whyItMatters:
      'Fine-grained regime cells help researchers diagnose where edge lives, yet splitting a modest trade ledger into 12 buckets leaves most cells too sparse (n < 30) for reliable live automation.',
    howItIsUsed:
      'Inspect hatched insufficient-sample cells in Chapter 3’s 12-Cell Matrix and note the explicit disclosure that v2.5 Shadow is research preview only—never live trading authority.',
    decisionImpact:
      'Use this matrix for qualitative diagnostics and hypothesis formation only; do not gate live bots or prune strategy entries off sparse hatched cells.',
    formulaHint: '3 directional trends × 4 stress tiers = 12 composite cells (min n ≥ 30 to qualify)',
    goodRange: 'Informational research preview only; live bots use simpler stress rules',
    chapterRef: 3,
  },
  {
    key: 'stress_episode_replay',
    term: 'Historical Stress Episode Replay',
    shortLabel: 'Stress Episode Replay',
    category: 'market_weather',
    whatItIs:
      'A fresh-capital ($100,000) simulation replaying the exact strategy rules across iconic market selloffs—including the 2020 COVID Crash, 2022 Rate Bear, and 2025 Tariff Shock—against Buy-and-Hold.',
    whyItMatters:
      'Aggregate statistics can hide how a system behaves during moments of genuine market panic. Episode replays show concretely whether the strategy stepped aside into cash or rode the crash down.',
    howItIsUsed:
      'Compare the blue strategy path against the dashed benchmark path and flat-cash percentage across all three crash windows at the top of Chapter 3.',
    decisionImpact:
      'Verify that crash protection comes from repeatable rule mechanics (such as trend filters or exits) rather than lucky timing on a single historical shock.',
    formulaHint: 'Re-indexed episode return & drawdown starting at 1.00 ($100K fresh capital)',
    goodRange: 'Meaningfully smaller drawdown than benchmark during violent selloffs',
    chapterRef: 3,
  },
  {
    key: 'climate_mix',
    term: 'Forward Climate-Mix Expectancy',
    shortLabel: 'Climate-Mix Expectancy',
    category: 'market_weather',
    whatItIs:
      'A scenario-weighted forecast combining the strategy’s observed return in each market regime with four different mixes of future weather—from Historical Discovery to a 2× Adverse Bear-Stress year.',
    whyItMatters:
      'Backtests often cover unusually calm decades. Reweighting performance under heavier Elevated and Crisis occupancy tests whether expected annual return still stays positive if next year turns stormier.',
    howItIsUsed:
      'Read all four climate scenarios and the Break-Even Crisis Share inside Chapter 3’s Forward Climate-Mix exhibit, and compare with Chapter 7’s Population Stability Index (PSI).',
    decisionImpact:
      'Check how much Crisis occupancy the strategy can absorb before expected return crosses zero. A low break-even crisis share warns you to reduce allocation whenever live regime stress rises.',
    formulaHint: 'E[r_annual] = Σ_k w_k · μ_k across 4 stress regimes (Σ w_k = 1)',
    goodRange: 'Positive expectancy across historical, current, and 1-year Markov mixes',
    chapterRef: 3,
  },
  {
    key: 'markov_regime_sim',
    term: 'Regime-Markov Forward Simulation',
    shortLabel: 'Regime-Markov Simulation',
    category: 'market_weather',
    whatItIs:
      'An engine-native multi-year Monte Carlo simulation that transitions day-by-day across market regimes using observed historical transition probabilities and draws daily returns conditioned on each regime.',
    whyItMatters:
      'Market volatility is sticky: calm weeks tend to stay calm and crises cluster together. Modeling regime transitions produces far more realistic 3-year return and drawdown cones than naive random draws.',
    howItIsUsed:
      'Examine the P5–P95 outer cone, P25–P75 inner band, and P50 median path in Chapter 7’s 3-Year Forward Fan, and toggle against Stationary Block Bootstrap to confirm model agreement.',
    decisionImpact:
      'Anchor long-term expectations on the P25–P50 corridor rather than P95 upside, and size positions so the 5th-percentile 3-year drawdown remains survivable.',
    formulaHint: 'Markov state transition matrix P^h coupled with regime-conditional returns',
    goodRange: 'High 3-year P(positive) with survivable P5 drawdown across both models',
    chapterRef: 7,
  },
  {
    key: 'split_adjusted_price',
    term: 'Forward Split-Adjusted Price Basis',
    shortLabel: 'Split-Adjusted Price',
    category: 'market_weather',
    whatItIs:
      'A historical stock price series adjusted forward from an earlier pre-split share basis (for example, pre-2020 AAPL 4-for-1 split units) so percentage returns remain exact while raw dollar quotes differ from today’s headline ticker price.',
    whyItMatters:
      'Seeing a $950 quote on a stock trading near $240 today can look like a data bug if you do not know the split convention. Forward adjustment preserves exact return math and avoids retrospective distortion.',
    howItIsUsed:
      'Notice the split-adjusted price caption in Chapter 3’s weather timeline, Chapter 5’s trade ledger, and Chapter 7’s replay cockpit whenever reading historical share prices.',
    decisionImpact:
      'Read all performance comparisons in percentage returns and portfolio dollars ($100,000 baseline), not raw historical share quote levels—no correction is needed.',
    formulaHint: 'Return_t = (AdjPrice_t / AdjPrice_{t−1}) − 1 (invariant to split scale)',
    goodRange: 'Consistent adjustment basis across price curve, entries, and exits',
    chapterRef: 2,
  },
  {
    key: 'regime_episode_span',
    term: 'Regime Episode Span (Consecutive-Day Run)',
    shortLabel: 'Regime Episode Span',
    category: 'market_weather',
    whatItIs:
      'A contiguous calendar streak during which the market remains continuously inside a single volatility stress regime or 12-cell composite climate state before transitioning to a different state.',
    whyItMatters:
      'Aggregate regime averages mix one-day blips with multi-month environments. Breaking history into exact episode spans shows how long each weather pattern persists and whether profits hold across repeated episodes or only one stretch.',
    howItIsUsed:
      'Expand any 4-state or 12-cell row in Chapter 3’s Regime Performance Accordions to inspect consecutive-day span statistics (minimum, median, average, maximum) and the full chronological episode date-range table.',
    decisionImpact:
      'Verify that positive regime performance repeats across multiple separated calendar episodes rather than coming from a single isolated streak, and compare episode duration against your strategy’s typical holding period.',
    formulaHint: 'Contiguous trading-session run [start_date, end_date] with constant regime label',
    goodRange: 'Edge repeated across multiple distinct episodes longer than typical trade hold',
    chapterRef: 3,
  },

  // =========================================================================
  // Category 4: Execution & Costs (10)
  // =========================================================================
  {
    key: 'profit_factor',
    term: 'Profit Factor (PF)',
    abbreviation: 'PF',
    shortLabel: 'Profit Factor',
    category: 'execution_costs',
    whatItIs:
      'Total gross dollars won on winning trades divided by total gross dollars lost on losing trades. It states directly how many dollars the strategy wins for every dollar it loses.',
    whyItMatters:
      'Profit Factor condenses win rate and average win/loss size into one intuitive resilience gauge. A value of 1.00 is exact break-even; anything barely above 1.00 can easily flip negative under extra slippage.',
    howItIsUsed:
      'Read Profit Factor on Chapter 1’s 10-KPI scorecard and cross-check it against Chapter 5’s Gross-to-Net Cost Bridge and Drop-Best-k fragility table.',
    decisionImpact:
      'Aim for Profit Factor ≥ 1.50 after realistic costs. Between 1.10 and 1.40, verify that dropping the top 1–3 winners does not push Profit Factor below 1.00.',
    formulaHint: 'Σ winning trade $ / |Σ losing trade $|',
    goodRange: '≥ 1.50 sturdy; 1.10–1.50 thin cushion after costs',
    chapterRef: 5,
  },
  {
    key: 'expectancy',
    term: 'Trade Expectancy (Average Net Return per Trade)',
    shortLabel: 'Expectancy',
    category: 'execution_costs',
    whatItIs:
      'The average net percentage return earned per closed trade, combining how often the strategy wins with how big winners are relative to losers.',
    whyItMatters:
      'Positive expectancy is the engine of compounding. Even a 70% win rate loses money if rare losses are three times larger than wins; conversely, a 35% win rate thrives if winners are three times larger.',
    howItIsUsed:
      'Check per-trade expectancy on Chapter 1’s scorecard, compare Discovery vs. Holdout expectancy in Chapter 4, and verify its 95% confidence interval in Chapter 6.',
    decisionImpact:
      'Require expectancy strictly above 0% after all three cost tiers, with enough cushion to absorb live slippage shocks of at least 1.5× baseline friction.',
    formulaHint: 'Win Rate × Avg Win % + (1 − Win Rate) × Avg Loss %',
    goodRange: 'Strictly > 0% after all trading costs, with 95% CI clearing zero',
    chapterRef: 5,
  },
  {
    key: 'payoff_ratio',
    term: 'Payoff Ratio (Win / Loss Size Ratio)',
    shortLabel: 'Payoff Ratio',
    category: 'execution_costs',
    whatItIs:
      'The average percentage size of a winning trade divided by the average percentage size of a losing trade.',
    whyItMatters:
      'Payoff Ratio reveals a strategy’s personality: trend followers typically win under half the time but rely on 2×–3× Payoff Ratios, while mean-reversion systems rely on high win rates with smaller payoffs.',
    howItIsUsed:
      'Read Payoff Ratio alongside Win Rate on Chapter 1’s scorecard, inspect the holding-period split in Chapter 5, and monitor payoff erosion via Chapter 7’s Payoff SPRT.',
    decisionImpact:
      'Never judge Payoff Ratio in isolation—check the profitability inequality Win Rate × Payoff Ratio > (1 − Win Rate), and ensure live exits do not clip winners early.',
    formulaHint: 'Avg Win % / |Avg Loss %|',
    goodRange: 'Evaluate jointly with Win Rate: W × R > (1 − W)',
    chapterRef: 5,
  },
  {
    key: 'mae',
    term: 'Maximum Adverse Excursion (MAE)',
    abbreviation: 'MAE',
    shortLabel: 'Max Adverse Excursion (MAE)',
    category: 'execution_costs',
    whatItIs:
      'The deepest unrealized percentage loss a trade endured at any point between entry and exit—measuring how much temporary pain you had to stomach before closing.',
    whyItMatters:
      'Two trades can both close at +2%, yet one never dropped below -0.3% while the other plunged -8% before recovering. High MAE signals stop-out vulnerability and weak entry timing.',
    howItIsUsed:
      'Inspect MAE on the worked median trade in Chapter 2, by regime in Chapter 3, and on the MAE vs. MFE Excursion Scatter in Chapter 5.',
    decisionImpact:
      'Use MAE of winning trades to check whether a proposed tight stop-loss would accidentally shake you out of winners before they pay off—and remember any stop edit requires a Stage 2 re-backtest.',
    formulaHint: 'min unrealized return % observed while position is open',
    goodRange: 'Compact relative to stop-loss level and average winner size',
    chapterRef: 5,
  },
  {
    key: 'mfe',
    term: 'Maximum Favorable Excursion (MFE)',
    abbreviation: 'MFE',
    shortLabel: 'Max Favorable Excursion (MFE)',
    category: 'execution_costs',
    whatItIs:
      'The highest unrealized percentage profit a trade reached at any point between entry and exit before the position was finally closed.',
    whyItMatters:
      'Comparing MFE against final realized return reveals how much open profit your exit rules leave on the table—or give back during reversals.',
    howItIsUsed:
      'Check average MFE and capture efficiency (Realized / MFE) on Chapter 4’s tail ribbon and inspect how closely green dots hug the 100% capture diagonal on Chapter 5’s MAE vs. MFE scatter.',
    decisionImpact:
      'Moderate give-back is normal for trend-following trailing exits, but chronic collapses from large positive MFE into losses indicate exit logic worth re-testing via a Stage 2 lineage run.',
    formulaHint: 'max unrealized return % observed while position is open',
    goodRange: 'Healthy capture ratio (Realized / MFE) matched to strategy style',
    chapterRef: 5,
  },
  {
    key: 'tier0_regulatory',
    term: 'Tier 0 Regulatory & Exchange Fees',
    abbreviation: 'Tier 0',
    shortLabel: 'Tier 0 Regulatory Fees',
    category: 'execution_costs',
    whatItIs:
      'Mandatory statutory and venue transaction charges—such as SEC Section 31 fees, FINRA Trading Activity Fees (TAF), and clearing/exchange fees—assessed on fills regardless of order size.',
    whyItMatters:
      'Although small per trade compared with spreads, regulatory fees are unavoidable floor costs that scale linearly with dollar turnover and must be reconciled in every honest net backtest.',
    howItIsUsed:
      'Inspect Tier 0 regulatory charges itemized on the single worked trade in Chapter 2 and in the first cost step of Chapter 5’s Gross-to-Net Cost Bridge.',
    decisionImpact:
      'Verify Tier 0 fees are explicitly deducted on every fill (never silently zeroed); high-turnover strategies must earn well above this unavoidable baseline.',
    formulaHint: 'Per-share / notional statutory exchange, clearing, SEC & FINRA fees',
    goodRange: 'Explicitly modeled and reconciled on 100% of closed fills',
    chapterRef: 5,
  },
  {
    key: 'tier1_spread',
    term: 'Tier 1 Bid-Ask Spread Cost',
    abbreviation: 'Tier 1',
    shortLabel: 'Tier 1 Bid-Ask Spread',
    category: 'execution_costs',
    whatItIs:
      'The immediate execution cost of crossing the market’s bid-ask spread—buying slightly higher at the ask and selling slightly lower at the bid—on every entry and exit.',
    whyItMatters:
      'On liquid equities at $100,000 scale, Tier 1 bid-ask spread is usually the single largest component of trading friction. Wide spreads during stressed volatility can double real execution drag.',
    howItIsUsed:
      'Check Tier 1 spread dollars in Chapter 2’s worked trade and Chapter 5’s Gross-to-Net Cost Bridge, then test 1.5×–3.0× spread widening in Chapter 6’s Market-Shock Breaking Point.',
    decisionImpact:
      'If Tier 1 spread already consumes more than 25–30% of gross profit at baseline, the strategy is fragile to choppy market quotes and needs wider per-trade edge or lower turnover.',
    formulaHint: 'Half-spread paid on entry + half-spread paid on exit per fill',
    goodRange: 'Small fraction of gross profit with wide headroom under 2× stress',
    chapterRef: 5,
  },
  {
    key: 'tier2_impact',
    term: 'Tier 2 Market Impact (Square-Root Law)',
    abbreviation: 'Tier 2',
    shortLabel: 'Tier 2 Market Impact',
    category: 'execution_costs',
    whatItIs:
      'The adverse price movement caused by your own order pushing through the order book, modeled with the institutional Almgren–Chriss / square-root impact law where basis-point impact rises with √(capital scale) and dollar impact rises with (capital scale)^1.5.',
    whyItMatters:
      'A strategy that glides effortlessly at $100,000 can move the stock against itself at $5M or $25M, bending net profit downward once trade size outgrows normal market depth.',
    howItIsUsed:
      'Read observed $100,000 Tier 2 impact in Chapter 5, then trace how square-root basis points and super-linear dollar impact scale from $50K to $25M in Chapter 6’s Capital Scaling Curve.',
    decisionImpact:
      'Use the peak of the Tier 2 net-profit curve—never linear multiplication of $100,000 profits—to understand realistic capital capacity.',
    formulaHint: 'Impact bps ∝ √(s); Impact $ ∝ s^1.5 (Almgren–Chriss square-root law)',
    goodRange: 'Keep deployed capital comfortably below the net-profit inflection point',
    chapterRef: 6,
  },
  {
    key: 'adv_liquidity',
    term: 'Average Daily Volume & Participation Limit (ADV)',
    abbreviation: 'ADV',
    shortLabel: 'ADV Liquidity Limit',
    category: 'execution_costs',
    whatItIs:
      'Average Daily Volume (ADV) is the typical number of shares or dollars traded in a stock each day. Institutional desks cap a single strategy’s orders at a small fraction (often 1%–5%) of ADV to avoid visible footprint and slippage.',
    whyItMatters:
      'Square-root impact curves alone assume continuous liquidity. Real capacity always hits an additional hard wall once your order size consumes too large a share of daily stock volume.',
    howItIsUsed:
      'Notice the explicit disclosure in Chapter 6’s Capacity panel that point-estimate capacity assumes observed Tier 2 impact without enforcing live ADV participation ceilings.',
    decisionImpact:
      'Before deploying multi-million dollar tickets, verify live ticker ADV externally and enforce a strict participation cap alongside square-root impact projections.',
    formulaHint: 'Participation Rate = Order Notional / (ADV_shares × Price)',
    goodRange: '≤ 1%–2% of ADV for low-footprint daily execution',
    chapterRef: 6,
  },
  {
    key: 'lorenz_gini',
    term: 'Lorenz Curve & Gini Profit Concentration',
    shortLabel: 'Lorenz Curve & Gini',
    category: 'execution_costs',
    whatItIs:
      'A concentration curve and 0-to-1 score measuring how evenly profits are spread across winning trades. A Gini of 0 means every winner earned the exact same amount; a Gini near 1 means a single outlier trade generated nearly all profits.',
    whyItMatters:
      'High total profit looks fragile if two lucky breakout trades produced 80% of the entire track record. Concentration metrics separate steady workhorses from lottery-ticket profiles.',
    howItIsUsed:
      'Read winning-trade Gini and Top-10% profit share in Chapter 1’s Trade Waterfall, verify stability in Drop-Best-k stress, and compare Lorenz curves across strategies in Chapter 8.',
    decisionImpact:
      'Trend strategies naturally carry higher Gini than mean-reversion systems, so pair Gini with Drop-Best-3 net profit: if stripping the top 3 winners turns total P&L negative, treat edge as concentrated and size cautiously.',
    formulaHint: 'Gini = 1 − 2 · ∫ Lorenz(u) du ∈ [0, 1]',
    goodRange: 'Lower is steadier; always verify Drop-Best-3 stays profitable',
    chapterRef: 8,
  },

  // =========================================================================
  // Category 5: Sizing & Live Bot (10)
  // =========================================================================
  {
    key: 'var_cvar',
    term: 'Value at Risk & Conditional Value at Risk (VaR / CVaR)',
    abbreviation: 'VaR / CVaR',
    shortLabel: 'VaR & CVaR (Tail Risk)',
    category: 'sizing_live_bot',
    whatItIs:
      'VaR-95 is the daily loss threshold exceeded on the worst 5% of trading days; CVaR-95 (Expected Shortfall) is the average loss inside that worst 5% tail—telling you what genuinely bad days actually cost.',
    whyItMatters:
      'VaR alone stops at the doorway of the tail and says nothing about how deep a crash can go beyond it. CVaR measures the true severity once a bad day breaches the 95% cutoff.',
    howItIsUsed:
      'Check daily VaR-95 and CVaR-95 on Chapter 4’s Return Distribution Ribbon and Tail Risk Histogram, then review the dollar equivalents in Chapter 8’s Dollar Risk Statement at your chosen capital.',
    decisionImpact:
      'Size your account so a single CVaR-95 or CVaR-99 dollar shock is emotionally and financially comfortable—never size on average daily noise alone.',
    formulaHint: 'VaR_α = q_{1−α}(r); CVaR_α = E[r | r ≤ VaR_α]',
    goodRange: 'CVaR close to VaR indicates a controlled, thinner left tail',
    chapterRef: 4,
  },
  {
    key: 'kelly_sizing',
    term: 'Kelly Criterion & Fractional Kelly Sizing',
    shortLabel: 'Kelly Sizing',
    category: 'sizing_live_bot',
    whatItIs:
      'A mathematical position-sizing formula maximizing long-run compound growth from win rate and payoff ratio. Fractional Kelly (Half-Kelly or Quarter-Kelly) scales that aggressive theoretical bet down to protect against estimation error.',
    whyItMatters:
      'Full Kelly assumes you know the exact future edge with zero uncertainty—in real trading, even slight overestimation triggers brutal drawdowns. Fractional Kelly captures most of the growth with a fraction of the pain.',
    howItIsUsed:
      'Compare As-Tested (10% notional), Full Kelly, Half-Kelly (capped at 1× unlevered equity), and Wilson Lower-Bound Quarter-Kelly in Chapter 6 and Chapter 8’s Dollar Risk Statement.',
    decisionImpact:
      'Default to Quarter-Kelly or As-Tested sizing—never exceed 1× unlevered notional—and cut sizing further whenever the 95% trade-edge interval still crosses zero.',
    formulaHint: 'f* = W − (1 − W) / R; Half-Kelly = 0.5 · f*; Quarter-Kelly = 0.25 · f*',
    goodRange: 'Quarter-Kelly to Half-Kelly, strictly capped ≤ 100% unlevered capital',
    chapterRef: 6,
  },
  {
    key: 'shock_breaking_point',
    term: 'Market-Shock Breaking Point',
    shortLabel: 'Shock Breaking Point',
    category: 'sizing_live_bot',
    whatItIs:
      'The exact stress multiplier (from 1.0× baseline up to 3.0×) on trading costs alone—and on trading costs combined with worse losing-trade severity—where the strategy’s net profit drops to $0.',
    whyItMatters:
      'Live execution almost always faces rougher spreads and occasional worse fills than a calm backtest. The breaking point quantifies exactly how much real-world friction shock the edge can absorb before turning negative.',
    howItIsUsed:
      'Read both the Cost-Only and Combined Cost + Volatility curves in Chapter 6, adjust the shock multiplier in the bottom Scenario Bar, and inspect the 5×5 Risk Cushion Surface beside it.',
    decisionImpact:
      'Look for a combined breaking point well above 1.5×. If net profit turns negative below 1.25× stress, real-world fill slippage leaves virtually no margin for error.',
    formulaHint: 'Multiplier m* where Net(m*) = 0 under cost and loss-severity scaling',
    goodRange: 'Cost-only ≥ 2.0×; combined cost + adverse-volatility ≥ 1.5×',
    chapterRef: 6,
  },
  {
    key: 'cusum',
    term: 'Cumulative Sum Control Chart (CUSUM)',
    abbreviation: 'CUSUM',
    shortLabel: 'CUSUM Drift Monitor',
    category: 'sizing_live_bot',
    whatItIs:
      'A sequential surveillance chart that accumulates standardized surprises trade-by-trade to catch subtle, persistent drops in average return (Mean CUSUM) or spikes in volatility (Variance CUSUM).',
    whyItMatters:
      'A single bad trade is normal randomness, but ten mildly disappointing trades in a row often signal that an edge has silently broken. CUSUM detects persistent erosion long before a catastrophic drawdown hits.',
    howItIsUsed:
      'Watch the upper S+ and lower S− lines against the horizontal alarm threshold h in Chapter 7’s CUSUM panel and test how fast CUSUM trips under synthetic decay in the Auto-Brake Simulator.',
    decisionImpact:
      'Staying well inside ±h supports normal operation; a threshold crossing requires immediate operator inspection to diagnose regime shift versus broken signal logic.',
    formulaHint: 'S_t = max(0, S_{t−1} + z_t − k), alarms when S_t ≥ h (k = 0.5, h = 5.0)',
    goodRange: 'Remains cleanly inside threshold h (mean h = 5.0 / variance h = 4.5)',
    chapterRef: 7,
  },
  {
    key: 'sprt',
    term: 'Sequential Probability Ratio Test (SPRT)',
    abbreviation: 'SPRT',
    shortLabel: 'SPRT Edge Test',
    category: 'sizing_live_bot',
    whatItIs:
      'Wald’s sequential hypothesis test that updates a running log-likelihood ratio (LLR) after every closed trade to weigh whether live win rate or payoff matches healthy backtest expectations or has degraded to break-even.',
    whyItMatters:
      'Checking win rate casually after every fill invites panic stops on normal streaks. SPRT sets mathematically calibrated boundaries that control both false alarms (α) and missed decay (β).',
    howItIsUsed:
      'Track the log-likelihood line between the Healthy lower boundary (B) and Degraded upper boundary (A) in Chapter 7’s SPRT monitor—staying in the middle band means Continue collecting trades.',
    decisionImpact:
      'Respect the Continue corridor on small trade counts instead of prematurely rewriting rules; if the line crosses the Degraded bound, pause deployment and investigate.',
    formulaHint: 'LLR_t = Σ log[P(x_t | degraded) / P(x_t | healthy)], bounds [B, A]',
    goodRange: 'Drifts toward Healthy boundary B; never crosses Degraded boundary A',
    chapterRef: 7,
  },
  {
    key: 'psi',
    term: 'Population Stability Index (PSI)',
    abbreviation: 'PSI',
    shortLabel: 'Population Stability Index (PSI)',
    category: 'sizing_live_bot',
    whatItIs:
      'A distribution-shift score measuring how far recent market regime occupancy (trailing 126 or 252 sessions) has drifted from the historical climate mix the strategy was discovered on.',
    whyItMatters:
      'When live performance softens, an operator must know whether the trading rule broke or the market simply entered a climate the backtest rarely saw. PSI quantifies climate drift objectively.',
    howItIsUsed:
      'Read trailing 126-day and 252-day PSI scores in Chapter 7 alongside Rolling Performance Drift and Chapter 3’s Forward Climate-Mix Expectancy.',
    decisionImpact:
      'Below 0.10 signals stable market climate; 0.10–0.25 calls for closer monitoring; above 0.25 indicates severe regime shift where position size should be trimmed or paused pending review.',
    formulaHint: 'PSI = Σ (q_k − p_k) · ln(q_k / p_k) across regime buckets',
    goodRange: '< 0.10 stable; 0.10–0.25 moderate shift; > 0.25 severe drift',
    chapterRef: 7,
  },
  {
    key: 'mark_to_market',
    term: 'Mark-to-Market Valuation (MTM)',
    abbreviation: 'MTM',
    shortLabel: 'Mark-to-Market (MTM)',
    category: 'sizing_live_bot',
    whatItIs:
      'Valuing open positions continuously at current market prices each trading bar rather than waiting until a trade closes to record gains or losses.',
    whyItMatters:
      'Closed-trade profit tables hide open unrealized drawdowns. Live margin checks, daily Sharpe, and drawdown circuit breakers all operate on Mark-to-Market equity every single day.',
    howItIsUsed:
      'Watch Mark-to-Market equity, open position P&L, and cash shield update bar-by-bar in Chapter 7’s Causal Replay Cockpit.',
    decisionImpact:
      'Always evaluate drawdown risk on daily Mark-to-Market curves (not closed-trade steps alone) so open unrealized heat never catches your risk limits off guard.',
    formulaHint: 'MTM Equity_t = Cash_t + Shares_t × Close_t',
    goodRange: 'Smooth MTM path with open heat staying well inside drawdown limits',
    chapterRef: 7,
  },
  {
    key: 'circuit_breaker_counterfactual',
    term: 'Circuit-Breaker Counterfactual & Permanent Latch',
    shortLabel: 'Circuit-Breaker Counterfactual',
    category: 'sizing_live_bot',
    whatItIs:
      'A three-leg engine replay comparing raw unbraked trading against a Permanent Latch drawdown halt (halts until human operator sign-off) and a Cooldown halt across the exact same historical tape.',
    whyItMatters:
      'Over-sensitive brakes can stop a strategy right at the bottom and miss the recovery, while absent brakes risk uncontrolled blowups. Counterfactual legs quantify both saved drawdown and forgone upside.',
    howItIsUsed:
      'Inspect the three paired legs in Chapter 7’s Live-Brake Counterfactual exhibit and note that when peak drawdown stays below the 10% halt trigger, all legs maintain exact unbraked baseline parity.',
    decisionImpact:
      'Remember that live drawdown circuit breakers enforce a Permanent Latch—once tripped, the bot stays flat until a human audits the cause and resets it manually.',
    formulaHint: 'Paired legs: raw_unbraked vs live_braked_latch vs live_braked_cooldown',
    goodRange: 'Zero false halts during healthy trading; crisp protection under decay',
    chapterRef: 7,
  },
  {
    key: 'promotion_gates',
    term: 'Discovery Evidence Checks vs. 9 Live Promotion Gates',
    shortLabel: 'Promotion Gates',
    category: 'sizing_live_bot',
    whatItIs:
      'A strict two-tier governance wall separating 10 historical backtest evidence checks from 9 fail-closed live promotion gates—including paper shadow soak, live slippage drift, circuit-breaker clearance, and second-stage holdout certification.',
    whyItMatters:
      'A passing backtest proves only that an idea deserves paper observation, never unsupervised live cash. Keeping all 9 promotion gates unevaluated until real shadow telemetry arrives prevents premature deployment.',
    howItIsUsed:
      'Review the 5-Rung Deployment Ladder in Chapter 1 and the full 9-gate fail-closed checklist and disabled sign-off controls in Chapter 8.',
    decisionImpact:
      'Do not treat 0/9 evaluated promotion gates as a bug—it means the strategy is honestly held at Second-Stage Holdout Certification Pending until walk-forward certification and paper soak complete.',
    formulaHint: '10 Discovery Evidence Checks (backtest) ≠ 9 Fail-Closed Promotion Gates (live)',
    goodRange: 'All 9 promotion gates verified and signed before routing live capital',
    chapterRef: 8,
  },
  {
    key: 'technical_indicators',
    term: 'Technical Signal Indicators (Donchian, RSI, SMA, ATR)',
    abbreviation: 'RSI / SMA / ATR',
    shortLabel: 'Technical Indicators',
    category: 'sizing_live_bot',
    whatItIs:
      'Rule-based price measurements that drive strategy entries and exits: Donchian Channels track rolling N-day highs and lows; Relative Strength Index (RSI) measures short-term overbought/oversold stretches; Simple Moving Average (SMA) tracks trend direction; Average True Range (ATR) measures typical daily price range.',
    whyItMatters:
      'Understanding the exact plain-English rule behind each indicator lets you judge whether the strategy’s economic story makes sense—breakout riding, short-term snapbacks, or medium-term trend following.',
    howItIsUsed:
      'Inspect frozen indicator parameters in Chapter 2’s Strategy DNA sheet, test whether nearby parameter shifts collapse performance in Chapter 4’s sensitivity grid, and remember changing indicator parameters requires a Stage 2 re-backtest (+1 search trial).',
    decisionImpact:
      'Favor simple, intuitive indicator rules sitting on wide parameter plateaus over fragile finely-tuned settings whose performance disappears when shifted by one notch.',
    formulaHint: 'Donchian(high/low N), RSI(N), SMA(N), ATR(N) computed causally at bar close',
    goodRange: 'Stable performance across neighboring indicator lengths (no cliffs)',
    chapterRef: 2,
  },
  {
    key: 'n_eff',
    term: 'Effective Independent Sample Size',
    abbreviation: 'n_eff',
    shortLabel: 'Effective N',
    category: 'statistical_proof',
    whatItIs:
      'The true number of independent bets after discounting trades that fired on the same day or moved together across correlated stocks.',
    whyItMatters:
      'Five hundred simultaneous entries during one market rally do not give you five hundred independent lessons—they behave closer to a single large bet.',
    howItIsUsed:
      'Compare n_eff against raw trade count in Chapter 4’s Portfolio Passport v2 panel and in Layer 2 mandate limits to check whether statistical confidence is genuinely backed by breadth.',
    decisionImpact:
      'Treat strategies with high raw trade counts but low n_eff as concentrated thematic bets and require tighter drawdown caps before scaling capital.',
    formulaHint: 'n_eff ≈ N_trades / (1 + (k_avg − 1) · ρ_same_date)',
    goodRange: 'Higher is stronger; ≥ 30–60 independent bets for live confidence',
    chapterRef: 4,
  },
  {
    key: 'pf_ex_top5',
    term: 'Profit Factor Excluding Top 5 Winners',
    abbreviation: 'PF ex-Top-5',
    shortLabel: 'PF ex-Top-5',
    category: 'execution_costs',
    whatItIs:
      'The ratio of gross profits to gross losses after removing the five single largest winning trades from the backtest.',
    whyItMatters:
      'If almost all historical profit came from a handful of lucky windfalls, missing just one of those days in live trading can erase the entire edge.',
    howItIsUsed:
      'Check PF ex-Top-5 beside raw Profit Factor in Chapter 4’s Portfolio Passport v2 scorecard and tighten it interactively inside Chapter 1’s Decision Lens.',
    decisionImpact:
      'Require PF ex-Top-5 comfortably above 1.0 (typically ≥ 1.10–1.15) so live profitability depends on repeatable behavior rather than lottery tickets.',
    formulaHint: 'Gross Wins (excluding top 5) / Gross Losses',
    goodRange: '≥ 1.10 after realistic trading costs',
    chapterRef: 4,
  },
  {
    key: 'dpf_vs_rand',
    term: 'Profit Factor Edge vs. Rate-Matched Random Timing',
    abbreviation: 'dPF vs Rand',
    shortLabel: 'dPF vs Random',
    category: 'statistical_proof',
    whatItIs:
      'The difference between the strategy’s observed Profit Factor and the average Profit Factor achieved by randomly timed entries on the exact same stocks, trade frequency, and exit rules.',
    whyItMatters:
      'During bull markets, almost any long-only rule looks profitable simply by staying invested. Subtracting rate-matched random timing isolates whether the entry signal actually adds skill.',
    howItIsUsed:
      'Reviewed in Chapter 4’s Portfolio Passport v2 panel alongside the Monte Carlo timing null.',
    decisionImpact:
      'Be skeptical of positive raw returns when dPF vs Random is near zero or negative—it suggests market drift rather than entry skill drove the backtest.',
    formulaHint: 'PF_observed − mean(PF_rate_matched_random_null)',
    goodRange: '≥ +0.10 to +0.15 above rate-matched random baseline',
    chapterRef: 4,
  },
  {
    key: 'ulcer_index',
    term: 'Ulcer Index',
    abbreviation: 'UI',
    shortLabel: 'Ulcer Index',
    category: 'returns_risk',
    whatItIs:
      'The root-mean-square percentage drawdown below prior equity highs across the entire backtest, capturing both how deep losses get and how long capital stays underwater.',
    whyItMatters:
      'Max Drawdown records only one worst day, while Ulcer Index measures the cumulative stress of enduring slow, grinding slumps.',
    howItIsUsed:
      'Shown in Chapter 4’s Portfolio Passport v2 panel to compare smoothness across multi-ticker candidates.',
    decisionImpact:
      'When two strategies offer similar returns, favor the lower Ulcer Index—it is far easier to stick with emotionally and mathematically during real drawdowns.',
    formulaHint: 'sqrt(mean(drawdown_pct²))',
    goodRange: 'Lower is calmer; single digits preferred for live equity portfolios',
    chapterRef: 4,
  },
  {
    key: 'decision_lens',
    term: 'Two-Layer Decision Lens (Scientific Gate vs. User Mandate)',
    shortLabel: 'Decision Lens',
    category: 'sizing_live_bot',
    whatItIs:
      'A strict separation between Layer 1 (the immutable engine profile testing whether the strategy has real statistical proof) and Layer 2 (your personal risk limits and screening preferences).',
    whyItMatters:
      'Mixing personal taste with statistical rules makes it easy to accidentally relax safety thresholds just to push a favorite idea into live trading.',
    howItIsUsed:
      'Toggle Mandate Overlay vs. Exploratory Screening and adjust personal limits in Chapter 1’s Scientific Gate vs. Your Decision Lens exhibit.',
    decisionImpact:
      'One-way ratchet: your personal mandate can block a scientifically passing strategy or flag a run as exploratory, but it can never override a failed engine gate.',
    formulaHint: 'Live Eligible = (Layer 1 Passed) AND (Layer 2 Mandate Passed) AND NOT Exploratory',
    goodRange: 'Combined status Eligible before advancing toward paper/live review',
    chapterRef: 1,
  },
] as const;

export const GLOSSARY_TERMS: readonly GlossaryTerm[] =
  RAW_GLOSSARY_TERMS.map(defineGlossaryTerm);

export const GLOSSARY_BY_KEY: Record<string, GlossaryTerm> = Object.fromEntries(
  GLOSSARY_TERMS.map((g) => [g.key, g]),
);

// ---------------------------------------------------------------------------
// 16. Watercolor Avatar Metadata (Chapters 0..8 -> /images/equity-report/*.webp)
// ---------------------------------------------------------------------------

export interface WatercolorAvatarMeta {
  chapterId: ReportChapterId;
  role: string;
  characterName: string;
  imagePath: string;
  alt: string;
  question: string;
}

export const WATERCOLOR_AVATARS: Record<ReportChapterId, WatercolorAvatarMeta> = {
  0: {
    chapterId: 0,
    role: 'wall',
    characterName: 'Barnaby Owl',
    imagePath: '/images/equity-report/owl.webp',
    alt: 'Watercolor illustration of an owl overlooking the strategy report wall',
    question: 'At-a-glance verdict, lineage, and key answers.',
  },
  1: {
    chapterId: 1,
    role: 'take',
    characterName: 'Barnaby Owl',
    imagePath: '/images/equity-report/owl.webp',
    alt: 'Watercolor illustration of an owl representing The Take verdict chapter',
    question: 'Should I trust this?',
  },
  2: {
    chapterId: 2,
    role: 'idea',
    characterName: 'Sable Heron',
    imagePath: '/images/equity-report/heron.webp',
    alt: 'Watercolor illustration of a heron representing The Idea strategy blueprint',
    question: 'What am I betting on?',
  },
  3: {
    chapterId: 3,
    role: 'weather',
    characterName: 'Sable Heron',
    imagePath: '/images/equity-report/heron.webp',
    alt: 'Watercolor illustration of a heron watching market regimes in The Weather chapter',
    question: 'When does it work, and when is the forecast late?',
  },
  4: {
    chapterId: 4,
    role: 'proof',
    characterName: 'Alder Badger',
    imagePath: '/images/equity-report/badger.webp',
    alt: 'Watercolor illustration of a badger auditing statistical proof',
    question: 'Is it skill, given every try?',
  },
  5: {
    chapterId: 5,
    role: 'trade',
    characterName: 'Maren Pelican',
    imagePath: '/images/equity-report/pelican.webp',
    alt: 'Watercolor illustration of a pelican inspecting trade fills and costs',
    question: 'Where is money made, lost, or left behind?',
  },
  6: {
    chapterId: 6,
    role: 'size',
    characterName: 'Bramble Bear',
    imagePath: '/images/equity-report/bear.webp',
    alt: 'Watercolor illustration of a bear guarding risk sizing and drawdown cushions',
    question: 'How much should I risk?',
  },
  7: {
    chapterId: 7,
    role: 'bot',
    characterName: 'Thistle Hedgehog',
    imagePath: '/images/equity-report/hedgehog.webp',
    alt: 'Watercolor illustration of a hedgehog monitoring live drift and circuit breakers',
    question: 'What will it do without me?',
  },
  8: {
    chapterId: 8,
    role: 'handoff',
    characterName: 'Barnaby Owl',
    imagePath: '/images/equity-report/owl.webp',
    alt: 'Watercolor illustration of an owl sealing the final handoff dossier',
    question: 'Compare peers, audit gates, and decide next steps.',
  },
};
