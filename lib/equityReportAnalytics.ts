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

import type { CPCVChartData, Regime } from '@/types/api';
import type {
  BotImpactSummary,
  DeltaPacket,
  EquityReportBundle,
  EquityTradeRecord,
  GateCheckRow,
  GateFlip,
  MetricDelta,
  SensitivityGridData,
  SetupAttributionEntry,
  StrategyPassportSnapshot,
  TradeDiffSummary,
} from '@/types/equityReport';

// ---------------------------------------------------------------------------
// Core Types & Palettes (Okabe-Ito colorblind-safe + Viridis)
// ---------------------------------------------------------------------------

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
export function dailyReturns(chart: CPCVChartData | null): DatedValue[] {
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

export function buildWeatherSeries(chart: CPCVChartData | null): WeatherBar[] {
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
export function computeMeanCurveMaxDdPct(chart: CPCVChartData | null): number | null {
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
  const B = Math.max(1, Math.round(opts?.nBootstrap ?? 2000));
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

/** Pure internal mirror of speed1Prose.buildGateRows statuses to avoid circular imports. */
function buildPeerGateCheckRows(bundle: EquityReportBundle): GateCheckRow[] {
  const p = bundle.passport;
  const isStage2 = p?.stage2_certification_verdict != null;

  return [
    { id: 'ev_psr', label: 'PSR ≥ 0.95', group: 'evidence', passed: p ? p.psr >= 0.95 : null, displayValue: '', detail: '' },
    { id: 'ev_dsr', label: 'DSR ≥ 0.50 (trial-adjusted)', group: 'evidence', passed: p ? p.dsr >= 0.5 : null, displayValue: '', detail: '' },
    { id: 'ev_ci', label: 'Bootstrap Sharpe 95% CI > 0', group: 'evidence', passed: p ? p.bootstrap_sharpe_ci_lower > 0 : null, displayValue: '', detail: '' },
    { id: 'ev_mintrl', label: 'MinTRL Track Length', group: 'evidence', passed: p ? p.min_trl_passed : null, displayValue: '', detail: '' },
    { id: 'ev_pbo', label: 'PBO ≤ 0.30', group: 'evidence', passed: p ? p.pbo <= 0.3 : null, displayValue: '', detail: '' },
    { id: 'ev_sensitivity', label: 'No Fragile Parameters', group: 'evidence', passed: p ? p.fragile_parameters.length === 0 : null, displayValue: '', detail: '' },
    { id: 'ev_warped_stress', label: 'Warped Stress Branches', group: 'evidence', passed: p?.warped_stress_passed ?? null, displayValue: '', detail: '' },
    { id: 'ev_mcs', label: 'Model Confidence Set (MCS)', group: 'evidence', passed: p ? p.mcs_included : null, displayValue: '', detail: '' },
    { id: 'ev_spa', label: 'SPA Test vs Benchmark', group: 'evidence', passed: p?.spa_ran ? p.spa_p_value < 0.05 : null, displayValue: '', detail: '' },
    { id: 'ev_costed', label: 'Cell Verdicts Costed', group: 'evidence', passed: p ? p.backtest_cell_verdicts_costed : null, displayValue: '', detail: '' },
    { id: 'pg_1', label: '1. Paper Shadow Window Complete', group: 'promotion', passed: null, displayValue: '', detail: '' },
    { id: 'pg_2', label: '2. Live vs. Backtest Slippage Drift', group: 'promotion', passed: null, displayValue: '', detail: '' },
    { id: 'pg_3', label: '3. Regime Calibration Coverage', group: 'promotion', passed: p && isStage2 ? p.qualified_regime_coverage_pct >= 0.5 : null, displayValue: '', detail: '' },
    { id: 'pg_4', label: '4. Circuit-Breaker Latch Clearance', group: 'promotion', passed: null, displayValue: '', detail: '' },
    { id: 'pg_5', label: '5. Holdout Leg-2 Replay Verdict', group: 'promotion', passed: isStage2 ? p?.stage2_certification_verdict === 'pass' : null, displayValue: '', detail: '' },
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
    { nBootstrap: 2000, seed: 413 },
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
      'Peer comparison between different strategies (not a parent and child); both runs remain Pending leg-2 replay with no live capital routing changes.',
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
 * (prefixes string cells starting with `=`, `+`, `-`, or `@` with a single quote `'`).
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
  if (/^[=+\-@]/.test(text)) {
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
    '9 promotion gates are separate from statistical evidence checks; AB-413 runs remain Pending leg-2 replay.',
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
