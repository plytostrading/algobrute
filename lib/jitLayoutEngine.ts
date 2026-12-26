/**
 * Option A JIT Layout Engine — Closed 5-Block Editorial Grammar + Tier B Handoff
 * and deterministic Tier A local analytical orchestrator.
 *
 * Invariants:
 *   - Every number emitted in any block comes directly from executed deterministic
 *     analytics in `lib/equityReportAnalytics.ts` (zero hallucinated values).
 *   - Zero `Date.now()` and zero `Math.random()` inside `runLocalJitQuery`.
 *   - Rule / parameter changes are explicitly flagged as Tier B (`B_preview`),
 *     producing a transparent first-order preview when applicable plus a
 *     `tier_b_handoff` block declaring the `+1 search trial` DSR budget cost.
 */

import { createLiveJitSection } from '@/lib/equityReportApi';
import {
  buildWeatherSeries,
  closedTradesByExit,
  computeCostWaterfall,
  computeCrashEpisodeSlices,
  computeExitReasons,
  computeForwardClimateMix,
  computeFullRiskScorecard,
  computeRegimeMetrics,
  computeRiskCushionGrid,
  computeRollingDriftAndPsi,
  computeShockBreakingPoint,
  computeStationaryBlockBootstrap3Y,
  computeThreeStrategyFrontier,
  computeTotalTradeNotionalUsd,
  computeTradeProfitLorenz,
  dailyReturns,
  diffTrades,
  MBB_BOOTSTRAP_DRAWS,
  pairedSharpeBootstrap,
  previewStopTarget,
  SERIES_PALETTE,
  simulateEdgeDecayBrake,
  type RegimeId,
} from '@/lib/equityReportAnalytics';
import type {
  EquityReportBundle,
  ReportChapterId,
} from '@/types/equityReport';

// ---------------------------------------------------------------------------
// Closed Block Grammar (5 Editorial Blocks + Tier B Handoff)
// ---------------------------------------------------------------------------

export type JitTone = 'neutral' | 'good' | 'warn' | 'bad';

export interface JitNarrativeBlock {
  type: 'narrative';
  id: string;
  heading?: string;
  body: string;
  highlights?: string[];
}

export interface JitMetricItem {
  label: string;
  value: string;
  sub?: string;
  tone?: JitTone;
}

export interface JitMetricStripBlock {
  type: 'metric_strip';
  id: string;
  items: JitMetricItem[];
}

export type JitChartKind = 'line' | 'bar' | 'histogram' | 'scatter' | 'fan' | 'heatmap';

export interface JitLineSeries {
  name: string;
  color: string;
  dashed?: boolean;
  points: { x: string; y: number }[];
}

export interface JitBarDatum {
  label: string;
  value: number;
  tone?: JitTone;
  detail?: string;
}

export interface JitHistogramBinDatum {
  x0: number;
  x1: number;
  count: number;
  label?: string;
}

export interface JitScatterDatum {
  x: number;
  y: number;
  label: string;
  tone?: JitTone;
  detail?: string;
}

export interface JitFanDatum {
  x: string;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  observed?: number;
}

export interface JitHeatmapData {
  xLabels: string[];
  yLabels: string[];
  values: (number | null)[][];
  valueSuffix?: string;
  invertColor?: boolean;
}

export interface JitChartBlock {
  type: 'chart';
  id: string;
  kind: JitChartKind;
  title: string;
  subtitle?: string;
  xLabel: string;
  yLabel: string;
  unit?: string;
  referenceLines?: { y: number; label: string }[];
  lineSeries?: JitLineSeries[];
  bars?: JitBarDatum[];
  histogramBins?: JitHistogramBinDatum[];
  histogramMarkers?: { x: number; label: string }[];
  scatterPoints?: JitScatterDatum[];
  scatterDiagonalRef?: boolean;
  fanPoints?: JitFanDatum[];
  heatmap?: JitHeatmapData;
}

export interface JitTableColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
}

export interface JitTableBlock {
  type: 'table';
  id: string;
  title?: string;
  columns: JitTableColumn[];
  rows: Record<string, string | number | null>[];
}

export interface JitAppendixBlock {
  type: 'appendix';
  id: string;
  title: string;
  items: { label: string; detail: string }[];
}

export interface JitTierBHandoffBlock {
  type: 'tier_b_handoff';
  id: string;
  title: string;
  reason: string;
  proposedChangeSummary: string;
  proposedKnobs: Record<string, string | number | boolean>;
  trialCostDelta: number;
  previewCaveat?: string;
}

export type JitBlock =
  | JitNarrativeBlock
  | JitMetricStripBlock
  | JitChartBlock
  | JitTableBlock
  | JitAppendixBlock
  | JitTierBHandoffBlock;

export type JitToolId =
  | 'drawdown_months_attribution'
  | 'regime_crisis_filter'
  | 'crash_episode_deep_dive'
  | 'edge_decay_and_brake_sim'
  | 'brake_counterfactual_analysis'
  | 'custom_horizon_bootstrap_fan'
  | 'custom_horizon_forward_fan'
  | 'trade_concentration_and_excursion'
  | 'strategy_head_to_head_compare'
  | 'climate_outlook_sensitivity'
  | 'cost_and_slippage_sensitivity'
  | 'tier_b_rule_change_preview';

export interface JitReportSectionSpec {
  id: string;
  job_id?: string | null;
  chapterScope: ReportChapterId;
  question: string;
  title: string;
  createdAt: string;
  tier: 'A' | 'B_preview';
  toolUsed: JitToolId;
  source?: 'local_tier_a' | 'live_api';
  narration_source?: 'deterministic_grounded' | 'llm_validated';
  pinned: boolean;
  poppedOut: boolean;
  blocks: JitBlock[];
  caveats: string[];
  dataHash?: string;
}

export interface LocalJitQueryInput {
  question: string;
  chapterScope: ReportChapterId;
  bundle: EquityReportBundle;
  peerBundles?: readonly EquityReportBundle[];
  createdAt?: string;
}

export interface QueryJitSectionInput extends LocalJitQueryInput {
  mode: 'fixture' | 'live';
  jobId?: string | null;
}

// ---------------------------------------------------------------------------
// Deterministic Formatting & Hashing Helpers
// ---------------------------------------------------------------------------

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return v.toFixed(digits);
}

function fmtPct(v: number | null | undefined, digits = 2, signed = false): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}%`;
}

function fmtUsd(v: number | null | undefined, digits = 0, signed = false): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (v < 0) return `-$${abs}`;
  return signed && v > 0 ? `+$${abs}` : `$${abs}`;
}

function fmtRatioPct(frac: number | null | undefined, digits = 1): string {
  if (frac == null || !Number.isFinite(frac)) return '—';
  return `${(frac * 100).toFixed(digits)}%`;
}

function defaultTimestamp(bundle: EquityReportBundle): string {
  return (
    bundle.receipt?.generated_at_utc ??
    bundle.summary.updated_at ??
    '2026-12-26T00:00:00Z'
  );
}

function makeSectionId(
  chapterScope: ReportChapterId,
  tool: JitToolId,
  question: string,
  jobId: string,
): string {
  return `jit-${chapterScope}-${tool.slice(0, 8)}-${fnv1aHex(`${chapterScope}|${tool}|${question.trim().toLowerCase()}|${jobId}`)}`;
}

// ---------------------------------------------------------------------------
// Intent & Tier B Rule-Change Classification
// ---------------------------------------------------------------------------

interface TierBDetection {
  isTierB: boolean;
  stopPct: number | null;
  targetPct: number | null;
  maxHoldBars: number | null;
  maxWaitBars: number | null;
  summary: string;
  proposedKnobs: Record<string, string | number | boolean>;
}

const TIER_B_PATTERNS: readonly RegExp[] = [
  /\bstop[\s-]*loss\b/i,
  /\btake[\s-]*profit\b/i,
  /\bprofit\s+target\b/i,
  /\btarget\s+(to|at)\s+\d/i,
  /\brsi\s*(threshold|level|period|window|\d)/i,
  /\bmoving\s+average\b/i,
  /\b(sma|ema|donchian)\s*(window|period|length|channel|\d)/i,
  /\bholding\s+(period|horizon|bars|days)\s*(to|at|=|of)\s*\d/i,
  /\bchange\s+(the\s+)?(parameter|param|rule|threshold|entry|exit|lookback|window|ticker)\b/i,
  /\b(tighten|widen|move|set|adjust|add|raise|lower)\s+(the\s+)?(stop|target|rsi|ma|sma|lookback|wait\s*bars|entry|exit)\b/i,
  /\brebalance\b/i,
  /\badd\s+short\b/i,
  /\bshort\s+side\b/i,
  /\buniverse\b/i,
  /\bswitch\s+ticker\b/i,
  /\bmax[\s_]*wait[\s_]*bars\b/i,
];

function detectTierBRuleChange(question: string): TierBDetection {
  const matched = TIER_B_PATTERNS.some((re) => re.test(question));
  if (!matched) {
    return {
      isTierB: false,
      stopPct: null,
      targetPct: null,
      maxHoldBars: null,
      maxWaitBars: null,
      summary: '',
      proposedKnobs: {},
    };
  }

  const stopMatch = question.match(/stop(?:[\s-]*loss)?[^\d.%]{0,20}(\d+(?:\.\d+)?)\s*%/i);
  const targetMatch = question.match(
    /(?:take[\s-]*profit|profit\s+target|target)[^\d.%]{0,20}(\d+(?:\.\d+)?)\s*%/i,
  );
  const holdMatch = question.match(
    /holding\s+(?:period|horizon|bars|days)[^\d]{0,16}(\d+)/i,
  );
  const waitMatch = question.match(/(?:max[\s_]*wait[\s_]*bars|wait\s+bars)[^\d]{0,16}(\d+)/i);

  const stopPct = stopMatch ? Number(stopMatch[1]) : null;
  const targetPct = targetMatch ? Number(targetMatch[1]) : null;
  const maxHoldBars = holdMatch ? parseInt(holdMatch[1], 10) : null;
  const maxWaitBars = waitMatch ? parseInt(waitMatch[1], 10) : null;

  const proposedKnobs: Record<string, string | number | boolean> = {};
  if (maxWaitBars != null && Number.isInteger(maxWaitBars) && maxWaitBars >= 0 && maxWaitBars <= 30) {
    proposedKnobs.max_wait_bars = maxWaitBars;
  }

  const parts: string[] = [];
  if (stopPct != null) parts.push(`stop-loss ${stopPct}%`);
  if (targetPct != null) parts.push(`profit target ${targetPct}%`);
  if (maxHoldBars != null) parts.push(`holding horizon ${maxHoldBars} bars`);
  if (maxWaitBars != null) parts.push(`max_wait_bars=${maxWaitBars}`);
  const summary =
    parts.length > 0
      ? `Proposed rule edit: ${parts.join(', ')} (requires Stage 2 Rust re-backtest).`
      : `Proposed strategy rule/parameter edit: "${question.trim()}" (requires Stage 2 Rust re-backtest).`;

  return {
    isTierB: true,
    stopPct: stopPct != null && Number.isFinite(stopPct) && stopPct > 0 ? stopPct : null,
    targetPct: targetPct != null && Number.isFinite(targetPct) && targetPct > 0 ? targetPct : null,
    maxHoldBars:
      maxHoldBars != null && Number.isFinite(maxHoldBars) && maxHoldBars > 0
        ? maxHoldBars
        : null,
    maxWaitBars:
      maxWaitBars != null && Number.isFinite(maxWaitBars) && maxWaitBars >= 0
        ? maxWaitBars
        : null,
    summary,
    proposedKnobs,
  };
}

function routeTierATool(question: string, chapterScope: ReportChapterId): JitToolId {
  const q = question.toLowerCase();

  // 1. Crash episode deep-dive
  if (
    /\b(covid|2020|2022|rate\s*bear|2025|tariff|crash|episode|crisis\s+window|stress\s+episode)\b/.test(
      q,
    )
  ) {
    return 'crash_episode_deep_dive';
  }

  // 2. Head-to-head strategy comparison
  if (
    /\b(compare|versus|\bvs\.?\b|peer|donchian|connors|dual[\s-]*sma|frontier|outperform|better\s+than)\b/.test(
      q,
    )
  ) {
    return 'strategy_head_to_head_compare';
  }

  // 3. Edge-decay, brake, loss streak, drift, CUSUM/SPRT/PSI
  if (
    /\b(decay|brake|halt|streak|consecutive\s+loss|cusum|sprt|psi|drift|degrad|monitor|circuit\s*breaker)\b/.test(
      q,
    )
  ) {
    return 'edge_decay_and_brake_sim';
  }

  // 4. Custom horizon bootstrap fan
  if (
    /\b(bootstrap|fan|project|projected|forecast|future|horizon|monte\s*carlo|5[\s-]*year|3[\s-]*year|2[\s-]*year|1[\s-]*year|\d+\s*y(ear)?s?)\b/.test(
      q,
    )
  ) {
    return 'custom_horizon_bootstrap_fan';
  }

  // 5. Cost, slippage, capacity, shock breaking point
  if (
    /\b(slippage|cost|fee|bps|spread|impact|friction|commission|capacity|breaking\s*point|cushion|shock\s+mult)\b/.test(
      q,
    )
  ) {
    return 'cost_and_slippage_sensitivity';
  }

  // 6. Trade concentration, holding period, MFE/MAE edge-leakage
  if (
    /\b(lucky|concentrat|pareto|gini|lorenz|mfe|mae|excursion|leaving\s+on\s+the\s+table|left\s+behind|top\s+trade|outlier|drop\s*best|holding\s*bar|exit\s*reason)\b/.test(
      q,
    )
  ) {
    return 'trade_concentration_and_excursion';
  }

  // 7. Regime / crisis conditional filter
  if (
    /\b(skip|crisis|elevated|regime|weather|calm|normal|climate|markov|filter\s+out)\b/.test(q)
  ) {
    return 'regime_crisis_filter';
  }

  // 8. Drawdown & worst-months attribution
  if (
    /\b(drawdown|worst\s+month|underwater|losing\s+month|loss\s+month|calendar|month|pain|recovery)\b/.test(
      q,
    )
  ) {
    return 'drawdown_months_attribution';
  }

  // Default chapter-aware routing so every open-ended question produces grounded analytics
  switch (chapterScope) {
    case 3:
      return 'regime_crisis_filter';
    case 4:
      return 'custom_horizon_bootstrap_fan';
    case 5:
      return 'trade_concentration_and_excursion';
    case 6:
      return 'cost_and_slippage_sensitivity';
    case 7:
      return 'edge_decay_and_brake_sim';
    case 8:
      return 'strategy_head_to_head_compare';
    default:
      return 'drawdown_months_attribution';
  }
}

// ---------------------------------------------------------------------------
// Tool Implementations (All 8 Tier A Tools + Tier B Preview)
// ---------------------------------------------------------------------------

function runDrawdownMonthsTool(
  input: LocalJitQueryInput,
  createdAt: string,
): JitReportSectionSpec {
  const { bundle, chapterScope, question } = input;
  const rets = dailyReturns(bundle.chartData);
  const score = computeFullRiskScorecard(
    rets,
    bundle.chartData?.market_price_curve,
    bundle.trades,
  );
  const closed = closedTradesByExit(bundle.trades);
  const bars = buildWeatherSeries(bundle.chartData);
  const regimeByDate = new Map<string, RegimeId | null>(bars.map((b) => [b.date, b.regime]));

  const monthlyMap = new Map<
    string,
    { eq: number; nDays: number; stressedDays: number; tradesClosed: number; tradePnlUsd: number }
  >();
  for (const r of rets) {
    const ym = r.date.slice(0, 7);
    const cur = monthlyMap.get(ym) ?? {
      eq: 1,
      nDays: 0,
      stressedDays: 0,
      tradesClosed: 0,
      tradePnlUsd: 0,
    };
    cur.eq *= 1 + r.value;
    cur.nDays += 1;
    const reg = regimeByDate.get(r.date);
    if (reg === 2 || reg === 3) cur.stressedDays += 1;
    monthlyMap.set(ym, cur);
  }
  for (const t of closed) {
    const ym = (t.exit_date ?? t.entry_date).slice(0, 7);
    const cur = monthlyMap.get(ym);
    if (cur) {
      cur.tradesClosed += 1;
      cur.tradePnlUsd += t.realized_pnl ?? 0;
    }
  }

  const months = Array.from(monthlyMap.entries())
    .map(([month, m]) => ({
      month,
      retPct: (m.eq - 1) * 100,
      nDays: m.nDays,
      stressedSharePct: m.nDays > 0 ? (m.stressedDays / m.nDays) * 100 : 0,
      tradesClosed: m.tradesClosed,
      tradePnlUsd: m.tradePnlUsd,
    }))
    .sort((a, b) => a.retPct - b.retPct);

  // Locate peak-to-trough max drawdown span on daily returns
  let eq = 1;
  let peak = 1;
  let peakDate = rets[0]?.date ?? '—';
  let worstDd = 0;
  let worstStart = peakDate;
  let worstTrough = peakDate;
  for (const r of rets) {
    eq *= 1 + r.value;
    if (eq > peak) {
      peak = eq;
      peakDate = r.date;
    } else if (peak > 0) {
      const dd = (peak - eq) / peak;
      if (dd > worstDd) {
        worstDd = dd;
        worstStart = peakDate;
        worstTrough = r.date;
      }
    }
  }

  const worst8 = months.slice(0, 8);
  const losingMonths = months.filter((m) => m.retPct < 0).length;
  const worstMonth = worst8[0] ?? null;
  const bestMonth = months[months.length - 1] ?? null;

  const chartBars: JitBarDatum[] = [
    ...worst8.slice(0, 6).map((m) => ({
      label: m.month,
      value: Number(m.retPct.toFixed(3)),
      tone: (m.retPct < 0 ? 'bad' : 'good') as JitTone,
      detail: `${fmtPct(m.retPct, 2, true)} · ${m.tradesClosed} trades · ${m.stressedSharePct.toFixed(0)}% stressed days`,
    })),
    ...(bestMonth && !worst8.slice(0, 6).some((m) => m.month === bestMonth.month)
      ? [
          {
            label: `${bestMonth.month} (best)`,
            value: Number(bestMonth.retPct.toFixed(3)),
            tone: 'good' as JitTone,
            detail: `${fmtPct(bestMonth.retPct, 2, true)} · ${bestMonth.tradesClosed} trades`,
          },
        ]
      : []),
  ];

  const blocks: JitBlock[] = [
    {
      type: 'narrative',
      id: 'narr',
      heading: 'Worst-Month & Drawdown Attribution',
      body:
        worstMonth != null
          ? `Peak-to-trough drawdown reached -${fmtPct(score.maxDdPct, 2)} from ${worstStart} to ${worstTrough} (longest underwater span: ${score.longestUnderwaterDays} sessions). The single worst calendar month was ${worstMonth.month} at ${fmtPct(worstMonth.retPct, 2, true)} (${worstMonth.tradesClosed} closed trades, ${fmtUsd(worstMonth.tradePnlUsd, 0, true)} trade Profit and Loss (P&L), ${worstMonth.stressedSharePct.toFixed(0)}% of sessions in Elevated/Crisis). Across ${months.length} observed months, ${losingMonths} finished negative.`
          : 'Insufficient daily return history to attribute monthly drawdowns.',
    },
    {
      type: 'metric_strip',
      id: 'metrics',
      items: [
        {
          label: 'Max Drawdown',
          value: score.maxDdPct != null ? `-${score.maxDdPct.toFixed(2)}%` : '—',
          sub: `${worstStart} → ${worstTrough}`,
          tone: (score.maxDdPct ?? 0) > 10 ? 'bad' : 'warn',
        },
        {
          label: 'Worst Month',
          value: worstMonth ? fmtPct(worstMonth.retPct, 2, true) : '—',
          sub: worstMonth ? worstMonth.month : 'No data',
          tone: 'bad',
        },
        {
          label: 'Max Recovery',
          value:
            score.maxRecoveryDays != null ? `${score.maxRecoveryDays}d` : 'Unrecovered',
          sub: `Longest underwater ${score.longestUnderwaterDays}d`,
          tone: score.maxRecoveryDays == null ? 'warn' : 'neutral',
        },
        {
          label: 'Losing Months',
          value: `${losingMonths} / ${months.length}`,
          sub:
            months.length > 0
              ? `${((losingMonths / months.length) * 100).toFixed(0)}% of months`
              : '—',
          tone: 'neutral',
        },
      ],
    },
    {
      type: 'chart',
      id: 'chart-months',
      kind: 'bar',
      title: 'Worst Calendar Months vs. Best Month',
      subtitle: 'Compounded monthly Out-of-Sample (OOS) equity return (%)',
      xLabel: 'Calendar Month',
      yLabel: 'Monthly Return (%)',
      unit: '%',
      bars: chartBars,
    },
    {
      type: 'table',
      id: 'table-months',
      title: 'Worst 8 Calendar Months',
      columns: [
        { key: 'month', label: 'Month', align: 'left' },
        { key: 'retPct', label: 'Return %', align: 'right' },
        { key: 'tradesClosed', label: 'Trades', align: 'right' },
        { key: 'tradePnl', label: 'Trade Profit & Loss', align: 'right' },
        { key: 'stressedPct', label: 'Elevated / Crisis Days', align: 'right' },
      ],
      rows: worst8.map((m) => ({
        month: m.month,
        retPct: fmtPct(m.retPct, 2, true),
        tradesClosed: m.tradesClosed,
        tradePnl: fmtUsd(m.tradePnlUsd, 0, true),
        stressedPct: `${m.stressedSharePct.toFixed(0)}%`,
      })),
    },
    {
      type: 'appendix',
      id: 'app',
      title: 'Methodology & Provenance',
      items: [
        {
          label: 'Daily Return Basis',
          detail: `${rets.length} daily observations derived from chartData.paths[0] (fallback mean_curve).`,
        },
        {
          label: 'Trade Alignment',
          detail: `${closed.length} closed trades bucketed by exit_date YYYY-MM.`,
        },
      ],
    },
  ];

  return {
    id: makeSectionId(chapterScope, 'drawdown_months_attribution', question, bundle.summary.job_id),
    chapterScope,
    question,
    title: 'Drawdown & Worst-Months Attribution',
    createdAt,
    tier: 'A',
    toolUsed: 'drawdown_months_attribution',
    source: 'local_tier_a',
    pinned: false,
    poppedOut: false,
    blocks,
    caveats: [
      'Monthly returns compound the Out-of-Sample (OOS) Combinatorial Purged Cross-Validation (CPCV) daily series; single-month trade Profit and Loss (P&L) sums trades exiting during that calendar month.',
    ],
    dataHash: bundle.passport?.data_hash,
  };
}

function runRegimeCrisisFilterTool(
  input: LocalJitQueryInput,
  createdAt: string,
): JitReportSectionSpec {
  const { bundle, chapterScope, question } = input;
  const rets = dailyReturns(bundle.chartData);
  const bars = buildWeatherSeries(bundle.chartData);
  const regMetrics = computeRegimeMetrics(bundle.trades, bundle.passport, bars);
  const climate = computeForwardClimateMix(rets, bars, bundle.trades);

  const skipElevatedToo = /elevated/i.test(question);
  const skipRegimes = new Set<RegimeId>(skipElevatedToo ? [2, 3] : [3]);
  const skipLabel = skipElevatedToo ? 'Elevated + Crisis' : 'Crisis';

  const regimeByDate = new Map<string, RegimeId | null>(bars.map((b) => [b.date, b.regime]));
  const filteredDaily = rets.map((r) => {
    const reg = regimeByDate.get(r.date);
    return reg != null && skipRegimes.has(reg) ? { date: r.date, value: 0 } : r;
  });
  const skippedDays = rets.filter((r) => {
    const reg = regimeByDate.get(r.date);
    return reg != null && skipRegimes.has(reg);
  }).length;

  const baseScore = computeFullRiskScorecard(rets, null, bundle.trades);
  const keptTrades = bundle.trades.filter((t) => !skipRegimes.has(t.entry_regime));
  const filtScore = computeFullRiskScorecard(filteredDaily, null, keptTrades);

  const baseNetUsd = closedTradesByExit(bundle.trades).reduce(
    (s, t) => s + (t.realized_pnl ?? 0),
    0,
  );
  const filtNetUsd = closedTradesByExit(keptTrades).reduce(
    (s, t) => s + (t.realized_pnl ?? 0),
    0,
  );
  const deltaNetUsd = filtNetUsd - baseNetUsd;
  const markovMix = climate.mixes.find((m) => m.id === 'markov_1y') ?? null;

  const blocks: JitBlock[] = [
    {
      type: 'narrative',
      id: 'narr',
      heading: `Ex-Post Filter: Skipping ${skipLabel} Sessions`,
      body: `Zeroing exposure on ${skipLabel} sessions skips ${skippedDays} of ${rets.length} trading days (${rets.length > 0 ? ((skippedDays / rets.length) * 100).toFixed(1) : '0.0'}%) and removes ${bundle.trades.length - keptTrades.length} entries. Net trade Profit and Loss (P&L) shifts from ${fmtUsd(baseNetUsd, 0, true)} to ${fmtUsd(filtNetUsd, 0, true)} (${fmtUsd(deltaNetUsd, 0, true)}), while Out-of-Sample (OOS) daily Sharpe moves from ${fmtNum(baseScore.sharpe, 2)} to ${fmtNum(filtScore.sharpe, 2)} and maximum drawdown changes from -${fmtPct(baseScore.maxDdPct, 2)} to -${fmtPct(filtScore.maxDdPct, 2)}.${
        climate.breakEvenCrisisShare != null
          ? ` Break-even crisis occupancy where expected annual return crosses zero is ${(climate.breakEvenCrisisShare * 100).toFixed(1)}%.`
          : ''
      }`,
    },
    {
      type: 'metric_strip',
      id: 'metrics',
      items: [
        {
          label: 'Filtered Sharpe',
          value: fmtNum(filtScore.sharpe, 2),
          sub: `Baseline ${fmtNum(baseScore.sharpe, 2)}`,
          tone:
            filtScore.sharpe != null &&
            baseScore.sharpe != null &&
            filtScore.sharpe > baseScore.sharpe
              ? 'good'
              : 'neutral',
        },
        {
          label: 'Filtered Trade P&L',
          value: fmtUsd(filtNetUsd, 0, true),
          sub: `Delta ${fmtUsd(deltaNetUsd, 0, true)}`,
          tone: deltaNetUsd > 0 ? 'good' : deltaNetUsd < 0 ? 'bad' : 'neutral',
        },
        {
          label: 'Sessions Skipped',
          value: `${skippedDays}`,
          sub: `${rets.length > 0 ? ((skippedDays / rets.length) * 100).toFixed(1) : '0.0'}% of history`,
          tone: 'neutral',
        },
        {
          label: '1Y Markov Exp. Return',
          value: fmtPct(markovMix?.expectedAnnReturnPct, 2, true),
          sub: `From ${climate.currentStateKey ?? '—'}`,
          tone:
            (markovMix?.expectedAnnReturnPct ?? 0) > 0
              ? 'good'
              : (markovMix?.expectedAnnReturnPct ?? 0) < 0
                ? 'bad'
                : 'neutral',
        },
      ],
    },
    {
      type: 'chart',
      id: 'chart-regime',
      kind: 'bar',
      title: 'Conditional Net Trade P&L by Regime',
      subtitle: 'Closed trades grouped by entry regime label',
      xLabel: 'Regime',
      yLabel: 'Net P&L (USD)',
      unit: '$',
      bars: regMetrics.map((r) => ({
        label: r.name,
        value: Number(r.netPnlUsd.toFixed(2)),
        tone: (r.netPnlUsd > 0 ? 'good' : r.netPnlUsd < 0 ? 'bad' : 'neutral') as JitTone,
        detail: `${r.nTrades} trades · Win ${fmtRatioPct(r.winRate)} · ${r.insufficient ? 'n<30' : 'sufficient'}`,
      })),
    },
    {
      type: 'table',
      id: 'table-mixes',
      title: 'Forward Climate Mix Projections',
      columns: [
        { key: 'mix', label: 'Climate Mix', align: 'left' },
        { key: 'expRet', label: 'Expected Annual Return', align: 'right' },
        { key: 'expVol', label: 'Expected Annual Volatility', align: 'right' },
        { key: 'expSr', label: 'Expected Sharpe', align: 'right' },
      ],
      rows: climate.mixes.map((m) => ({
        mix: m.label,
        expRet: fmtPct(m.expectedAnnReturnPct, 2, true),
        expVol: fmtPct(m.expectedAnnVolPct, 2),
        expSr: fmtNum(m.expectedSharpe, 2),
      })),
    },
    {
      type: 'appendix',
      id: 'app',
      title: 'Regime Sample Sufficiency & Caveats',
      items: climate.cells.map((c) => ({
        label: `${c.label} (${c.occupancyPct.toFixed(1)}% of days)`,
        detail: `${c.nTrades} trades · Ann. Ret ${fmtPct(c.annReturnPct, 2, true)} · Sharpe ${fmtNum(c.sharpe, 2)} · Verdict: ${c.verdict}.`,
      })),
    },
  ];

  return {
    id: makeSectionId(chapterScope, 'regime_crisis_filter', question, bundle.summary.job_id),
    chapterScope,
    question,
    title: `Regime Conditional Filter (${skipLabel})`,
    createdAt,
    tier: 'A',
    toolUsed: 'regime_crisis_filter',
    source: 'local_tier_a',
    pinned: false,
    poppedOut: false,
    blocks,
    caveats: [
      'Ex-post regime filtering zeros returns on historical regime-labeled days and ignores transition label lag.',
      'Regimes with fewer than 30 trades are marked Insufficient n<30 and should not be used to prune rules without Stage 2 re-validation.',
    ],
    dataHash: bundle.passport?.data_hash,
  };
}

function runCrashEpisodeTool(
  input: LocalJitQueryInput,
  createdAt: string,
): JitReportSectionSpec {
  const { bundle, chapterScope, question } = input;
  const slices = computeCrashEpisodeSlices(
    bundle.chartData?.mean_curve,
    bundle.chartData?.market_price_curve,
    bundle.trades,
  );

  const q = question.toLowerCase();
  const focus =
    (/2020|covid/.test(q) && slices.find((s) => s.id === 'covid_2020')) ||
    (/2022|rate/.test(q) && slices.find((s) => s.id === 'rate_bear_2022')) ||
    (/2025|tariff/.test(q) && slices.find((s) => s.id === 'tariff_2025')) ||
    slices.find((s) => s.inCoverage) ||
    slices[0];

  const blocks: JitBlock[] = [
    {
      type: 'narrative',
      id: 'narr',
      heading: `Crash Episode Stress Audit — ${focus.label}`,
      body: focus.inCoverage
        ? `During ${focus.label} (${focus.startDate} to ${focus.endDate}, ${focus.nSessions} sessions), the strategy returned ${fmtPct(focus.episodeReturnPct, 2, true)} against ${bundle.summary.ticker} buy-and-hold at ${fmtPct(focus.benchmarkReturnPct, 2, true)} (excess ${fmtPct(focus.excessReturnPct, 2, true)}). Episode max drawdown was -${fmtPct(focus.episodeMaxDdPct, 2)} vs. benchmark -${fmtPct(focus.benchmarkMaxDdPct, 2)}, with ${focus.tradesActive} overlapping trade(s) and ${fmtPct(focus.pctSessionsFlatInCash, 1)} of sessions flat in cash.`
        : `The loaded backtest window does not cover ${focus.label} (${focus.startDate} to ${focus.endDate}).`,
    },
    {
      type: 'metric_strip',
      id: 'metrics',
      items: slices.map((s) => ({
        label: s.label,
        value: fmtPct(s.episodeReturnPct, 2, true),
        sub: `vs ${bundle.summary.ticker} ${fmtPct(s.benchmarkReturnPct, 1, true)} · ${fmtPct(s.pctSessionsFlatInCash, 0)} cash`,
        tone:
          s.excessReturnPct != null && s.excessReturnPct > 0
            ? 'good'
            : (s.episodeReturnPct ?? 0) < -5
              ? 'bad'
              : 'neutral',
      })),
    },
    {
      type: 'chart',
      id: 'chart-crash-line',
      kind: 'line',
      title: `${focus.label} — Re-Indexed Equity vs. ${bundle.summary.ticker}`,
      subtitle: `${focus.startDate} to ${focus.endDate} (start = 1.00)`,
      xLabel: 'Trading Session',
      yLabel: 'Indexed Value (Start = 1.0)',
      referenceLines: [{ y: 1.0, label: 'Start (1.00)' }],
      lineSeries: [
        {
          name: bundle.summary.strategy_name ?? bundle.summary.strategy_id,
          color: SERIES_PALETTE.strategy,
          points: focus.strategyCurve.map((p) => ({ x: p.date, y: p.value })),
        },
        {
          name: `${bundle.summary.ticker} Buy & Hold`,
          color: '#6b655c',
          dashed: true,
          points: focus.benchmarkCurve.map((p) => ({ x: p.date, y: p.value })),
        },
      ],
    },
    {
      type: 'table',
      id: 'table-crashes',
      title: 'All Three Historical Crash Slices',
      columns: [
        { key: 'episode', label: 'Episode', align: 'left' },
        { key: 'window', label: 'Window', align: 'left' },
        { key: 'stratRet', label: 'Strategy', align: 'right' },
        { key: 'benchRet', label: bundle.summary.ticker, align: 'right' },
        { key: 'maxDd', label: 'Strat DD', align: 'right' },
        { key: 'recovery', label: 'Recovery', align: 'right' },
        { key: 'cashPct', label: 'Flat Cash', align: 'right' },
      ],
      rows: slices.map((s) => ({
        episode: s.label,
        window: `${s.startDate}..${s.endDate}`,
        stratRet: fmtPct(s.episodeReturnPct, 2, true),
        benchRet: fmtPct(s.benchmarkReturnPct, 2, true),
        maxDd: s.episodeMaxDdPct != null ? `-${s.episodeMaxDdPct.toFixed(2)}%` : '—',
        recovery: s.recoveryDays != null ? `${s.recoveryDays}d` : 'Not in window',
        cashPct: fmtPct(s.pctSessionsFlatInCash, 0),
      })),
    },
    {
      type: 'appendix',
      id: 'app',
      title: 'Slice Provenance',
      items: [
        { label: 'Data Basis', detail: focus.note },
        {
          label: 'Active Trades',
          detail: slices.map((s) => `${s.label}: ${s.tradesActive} trade(s)`).join(' · '),
        },
      ],
    },
  ];

  return {
    id: makeSectionId(chapterScope, 'crash_episode_deep_dive', question, bundle.summary.job_id),
    chapterScope,
    question,
    title: `Crash Episode Deep-Dive (${focus.label})`,
    createdAt,
    tier: 'A',
    toolUsed: 'crash_episode_deep_dive',
    source: 'local_tier_a',
    pinned: false,
    poppedOut: false,
    blocks,
    caveats: [focus.note],
    dataHash: bundle.passport?.data_hash,
  };
}

function runEdgeDecayBrakeTool(
  input: LocalJitQueryInput,
  createdAt: string,
): JitReportSectionSpec {
  const { bundle, chapterScope, question } = input;
  const decayMatch = question.match(/(\d+(?:\.\d+)?)\s*%/);
  const decayPct = decayMatch
    ? Math.max(0, Math.min(70, Number(decayMatch[1])))
    : 30;
  const streakMatch = question.match(/(?:after|halt[^\d]{0,12})(\d+)\s*(?:consecutive\s+)?loss/i);
  const haltStreak = streakMatch ? Math.max(1, parseInt(streakMatch[1], 10)) : null;

  const sim = simulateEdgeDecayBrake(bundle.trades, bundle.passport, decayPct);
  const drift = computeRollingDriftAndPsi(
    dailyReturns(bundle.chartData),
    bundle.chartData,
    bundle.trades,
    bundle.passport,
  );

  // Optional simple loss-streak cooldown check
  let streakSummary = '';
  if (haltStreak != null) {
    const closed = closedTradesByExit(bundle.trades);
    let consec = 0;
    let skips = 0;
    let skipCooldown = false;
    let cooledPnl = 0;
    let basePnl = 0;
    for (const t of closed) {
      const pnl = t.realized_pnl ?? 0;
      basePnl += pnl;
      if (skipCooldown) {
        skips += 1;
        skipCooldown = false;
        consec = 0;
        continue;
      }
      cooledPnl += pnl;
      if (pnl < 0) {
        consec += 1;
        if (consec >= haltStreak) skipCooldown = true;
      } else {
        consec = 0;
      }
    }
    streakSummary = ` Separately, pausing 1 trade after ${haltStreak} consecutive losses would skip ${skips} trade(s) and move net Profit and Loss (P&L) from ${fmtUsd(basePnl, 0, true)} to ${fmtUsd(cooledPnl, 0, true)} (${fmtUsd(cooledPnl - basePnl, 0, true)}).`;
  }

  const sweepLevels = [0, 15, 30, 50, 70];
  const sweepRows = sweepLevels.map((d) => simulateEdgeDecayBrake(bundle.trades, bundle.passport, d));

  const blocks: JitBlock[] = [
    {
      type: 'narrative',
      id: 'narr',
      heading: `Edge-Decay Brake Simulation (${decayPct}% Proportional Shift)`,
      body: `Applying a ${decayPct}% proportional downward shift (-${sim.shiftPerTradePct.toFixed(2)}% per trade across ${sim.nTrades} chronological closed trades) places the live monitors in "${sim.brakeZone}". ${
        sim.tripIndex != null
          ? `The brake trips at trade #${sim.tripIndex} (${sim.tripDate ?? '—'}; Cumulative Sum (CUSUM) trip=${sim.cusumTripIndex ?? 'none'}, Sequential Probability Ratio Test (SPRT) trip=${sim.sprtTripIndex ?? 'none'}), preserving ${sim.avoidedDrawdownPct.toFixed(2)} percentage points of drawdown (-${sim.maxDdBrakedPct.toFixed(2)}% braked vs. -${sim.maxDdUnbrakedPct.toFixed(2)}% unbraked).`
          : `Neither Cumulative Sum (CUSUM, h=5.0) nor Bernoulli Sequential Probability Ratio Test (SPRT) crossed its halt threshold within ${sim.nTrades} trades.`
      } On the unshifted backtest, trailing 126-day regime Population Stability Index (PSI) is ${fmtNum(drift.psi126.value, 3)} (${drift.psi126.status}) and Variance CUSUM recorded ${drift.varianceAlarmCount} alarm(s).${streakSummary}`,
    },
    {
      type: 'metric_strip',
      id: 'metrics',
      items: [
        {
          label: 'Brake Zone',
          value: sim.brakeZone,
          sub: sim.tripIndex != null ? `Trip @ trade #${sim.tripIndex}` : 'No halt triggered',
          tone:
            sim.brakeZone === 'Brake Triggered'
              ? 'bad'
              : sim.brakeZone === 'Watch'
                ? 'warn'
                : 'good',
        },
        {
          label: 'Avoided Drawdown',
          value: `${sim.avoidedDrawdownPct.toFixed(2)}%`,
          sub: `Braked -${sim.maxDdBrakedPct.toFixed(2)}% vs -${sim.maxDdUnbrakedPct.toFixed(2)}%`,
          tone: sim.avoidedDrawdownPct > 0 ? 'good' : 'neutral',
        },
        {
          label: '126-Day Regime PSI',
          value: fmtNum(drift.psi126.value, 3),
          sub: `Status: ${drift.psi126.status}`,
          tone:
            drift.psi126.status === 'severe'
              ? 'bad'
              : drift.psi126.status === 'moderate'
                ? 'warn'
                : 'good',
        },
        {
          label: 'Variance CUSUM Alarms',
          value: `${drift.varianceAlarmCount}`,
          sub: `Payoff SPRT: ${drift.payoffSprt ? drift.payoffSprt.points[drift.payoffSprt.points.length - 1]?.state ?? 'continue' : 'n/a'}`,
          tone: drift.varianceAlarmCount > 0 ? 'warn' : 'good',
        },
      ],
    },
    {
      type: 'chart',
      id: 'chart-decay',
      kind: 'line',
      title: `Braked vs. Unbraked Equity Path (${decayPct}% Decay)`,
      subtitle: 'Chronological trade sequence (start = 1.00; braked path holds cash after trip)',
      xLabel: 'Trade #',
      yLabel: 'Equity Multiplier',
      referenceLines: [{ y: 1.0, label: 'Start (1.00)' }],
      lineSeries: [
        {
          name: 'Braked Equity (CUSUM/SPRT)',
          color: SERIES_PALETTE.strategy,
          points: sim.curve.map((pt) => ({ x: `#${pt.i}`, y: pt.brakedEquity })),
        },
        {
          name: 'Unbraked Equity',
          color: '#b83232',
          dashed: true,
          points: sim.curve.map((pt) => ({ x: `#${pt.i}`, y: pt.unbrakedEquity })),
        },
      ],
    },
    {
      type: 'table',
      id: 'table-decay-sweep',
      title: 'Edge-Decay Sensitivity Ladder (0% to 70%)',
      columns: [
        { key: 'decay', label: 'Decay %', align: 'right' },
        { key: 'zone', label: 'Brake Zone', align: 'left' },
        { key: 'trip', label: 'Trip Trade', align: 'right' },
        { key: 'brakedRet', label: 'Braked Return', align: 'right' },
        { key: 'unbrakedRet', label: 'Unbraked Return', align: 'right' },
        { key: 'avoidedDd', label: 'Avoided Drawdown', align: 'right' },
      ],
      rows: sweepRows.map((r) => ({
        decay: `${r.decayPct}%`,
        zone: r.brakeZone,
        trip: r.tripIndex != null ? `#${r.tripIndex}` : 'None',
        brakedRet: fmtPct(r.finalReturnBrakedPct, 2, true),
        unbrakedRet: fmtPct(r.finalReturnUnbrakedPct, 2, true),
        avoidedDd: `${r.avoidedDrawdownPct.toFixed(2)}%`,
      })),
    },
    {
      type: 'appendix',
      id: 'app',
      title: 'Monitor Thresholds & Parameters',
      items: [
        {
          label: 'Mean CUSUM & SPRT',
          detail: 'Mean CUSUM k=0.5, h=5.0; Bernoulli SPRT α=0.05, β=0.10 against passport win rate & break-even rate.',
        },
        {
          label: 'Variance CUSUM & Payoff SPRT',
          detail: `Variance CUSUM v=(z²−1)/√2 (k=0.5, h=4.5); Mean modeled trade friction ${fmtNum(drift.meanCostBps, 2)} bps.`,
        },
      ],
    },
  ];

  return {
    id: makeSectionId(chapterScope, 'edge_decay_and_brake_sim', question, bundle.summary.job_id),
    chapterScope,
    question,
    title: `Edge-Decay & Circuit-Breaker Simulation (${decayPct}%)`,
    createdAt,
    tier: 'A',
    toolUsed: 'edge_decay_and_brake_sim',
    source: 'local_tier_a',
    pinned: false,
    poppedOut: false,
    blocks,
    caveats: [
      'Edge-decay shifts are applied ex-post to realized trade percentages; live circuit breakers enforce a permanent latch until operator action.',
    ],
    dataHash: bundle.passport?.data_hash,
  };
}

function runCustomHorizonBootstrapTool(
  input: LocalJitQueryInput,
  createdAt: string,
): JitReportSectionSpec {
  const { bundle, chapterScope, question } = input;
  const yearMatch = question.match(/(\d+(?:\.\d+)?)\s*[\s-]*(?:year|yr)s?/i);
  const monthMatch = question.match(/(\d+)\s*[\s-]*(?:month|mo)s?/i);

  let years = 3;
  let horizon = 756;
  let horizonLabel = '3-Year (756 sessions)';
  if (yearMatch) {
    years = Math.max(0.25, Math.min(10, Number(yearMatch[1])));
    horizon = Math.max(21, Math.round(years * 252));
    horizonLabel = `${years}-Year (${horizon} sessions)`;
  } else if (monthMatch) {
    const months = Math.max(1, Math.min(60, parseInt(monthMatch[1], 10)));
    horizon = Math.max(21, months * 21);
    years = horizon / 252;
    horizonLabel = `${months}-Month (${horizon} sessions)`;
  }

  const rets = dailyReturns(bundle.chartData);
  const boot = computeStationaryBlockBootstrap3Y(rets, {
    avgBlock: 15,
    horizon,
    nPaths: 1500,
    seed: 413,
  });

  const tq = boot.terminalQuantilesPct;
  const ddq = boot.maxDdQuantilesPct;

  const blocks: JitBlock[] = [
    {
      type: 'narrative',
      id: 'narr',
      heading: `Stationary Block Bootstrap Fan — ${horizonLabel}`,
      body:
        tq != null && ddq != null
          ? `Resampling ${boot.nPaths.toLocaleString('en-US')} paths via Politis–Romano stationary block bootstrap (mean block length ${boot.avgBlock} days, seed ${boot.seed}) over ${horizonLabel} yields a ${fmtRatioPct(boot.pPositive)} probability of finishing positive. Median terminal return is ${fmtPct(tq.p50, 2, true)}, spanning ${fmtPct(tq.p5, 2, true)} at the 5th percentile to ${fmtPct(tq.p95, 2, true)} at the 95th percentile. Median path max drawdown is -${ddq.p50.toFixed(2)}% (95th percentile tail drawdown: -${ddq.p95.toFixed(2)}%).`
          : 'Insufficient daily observations (< 2) to run stationary block bootstrap.',
    },
    {
      type: 'metric_strip',
      id: 'metrics',
      items: [
        {
          label: 'P(Positive)',
          value: fmtRatioPct(boot.pPositive),
          sub: `${boot.nPaths} seeded paths`,
          tone:
            (boot.pPositive ?? 0) >= 0.65
              ? 'good'
              : (boot.pPositive ?? 0) < 0.5
                ? 'bad'
                : 'warn',
        },
        {
          label: 'Median Terminal',
          value: fmtPct(tq?.p50, 2, true),
          sub: `IQR [${fmtPct(tq?.p25, 1, true)}, ${fmtPct(tq?.p75, 1, true)}]`,
          tone: (tq?.p50 ?? 0) > 0 ? 'good' : 'bad',
        },
        {
          label: 'P5 Downside',
          value: fmtPct(tq?.p5, 2, true),
          sub: `P95 upside ${fmtPct(tq?.p95, 1, true)}`,
          tone: (tq?.p5 ?? 0) < -10 ? 'bad' : 'warn',
        },
        {
          label: 'Median / P95 Max DD',
          value: ddq ? `-${ddq.p50.toFixed(2)}%` : '—',
          sub: ddq ? `95th pct -${ddq.p95.toFixed(2)}%` : '—',
          tone: 'neutral',
        },
      ],
    },
    {
      type: 'chart',
      id: 'chart-fan',
      kind: 'fan',
      title: `${horizonLabel} Equity Fan (P5 / P25 / P50 / P75 / P95)`,
      subtitle: 'Politis–Romano stationary block bootstrap (start = 1.00)',
      xLabel: 'Horizon (Years)',
      yLabel: 'Equity Multiplier',
      referenceLines: [{ y: 1.0, label: 'Start (1.00)' }],
      fanPoints: boot.checkpoints.map((cp) => ({
        x: `${cp.yearFrac.toFixed(1)}y`,
        p5: cp.p5,
        p25: cp.p25,
        p50: cp.p50,
        p75: cp.p75,
        p95: cp.p95,
      })),
    },
    {
      type: 'chart',
      id: 'chart-hist',
      kind: 'histogram',
      title: 'Terminal Return Distribution (%)',
      subtitle: `Distribution of ${boot.nPaths} bootstrapped terminal outcomes`,
      xLabel: 'Terminal Return (%)',
      yLabel: 'Path Count',
      unit: '%',
      histogramBins: boot.terminalHistogram.map((b) => ({
        x0: b.x0,
        x1: b.x1,
        count: b.count,
      })),
      histogramMarkers: [
        { x: 0, label: '0%' },
        ...(tq ? [{ x: tq.p50, label: `Median ${fmtPct(tq.p50, 1, true)}` }] : []),
      ],
    },
    {
      type: 'table',
      id: 'table-quantiles',
      title: 'Horizon Return & Drawdown Quantiles',
      columns: [
        { key: 'quantile', label: 'Quantile', align: 'left' },
        { key: 'termRet', label: 'Terminal Return %', align: 'right' },
        { key: 'maxDd', label: 'Path Max DD %', align: 'right' },
      ],
      rows:
        tq && ddq
          ? [
              { quantile: 'P5 (adverse)', termRet: fmtPct(tq.p5, 2, true), maxDd: `-${ddq.p5.toFixed(2)}%` },
              { quantile: 'P25', termRet: fmtPct(tq.p25, 2, true), maxDd: `-${ddq.p25.toFixed(2)}%` },
              { quantile: 'P50 (median)', termRet: fmtPct(tq.p50, 2, true), maxDd: `-${ddq.p50.toFixed(2)}%` },
              { quantile: 'P75', termRet: fmtPct(tq.p75, 2, true), maxDd: `-${ddq.p75.toFixed(2)}%` },
              { quantile: 'P95 (favorable)', termRet: fmtPct(tq.p95, 2, true), maxDd: `-${ddq.p95.toFixed(2)}%` },
            ]
          : [],
    },
    {
      type: 'appendix',
      id: 'app',
      title: 'Bootstrap Specification',
      items: [
        {
          label: 'Resampling Law',
          detail: `Politis–Romano (1994) stationary block bootstrap with geometric restart probability p = 1/${boot.avgBlock} = ${(1 / boot.avgBlock).toFixed(4)}, deterministic mulberry32 seed=${boot.seed}.`,
        },
        {
          label: 'Stationarity Caveat',
          detail: 'Assumes future daily return blocks are drawn from the observed historical distribution without structural regime breaks.',
        },
      ],
    },
  ];

  return {
    id: makeSectionId(chapterScope, 'custom_horizon_bootstrap_fan', question, bundle.summary.job_id),
    chapterScope,
    question,
    title: `Projected Return Fan — ${horizonLabel}`,
    createdAt,
    tier: 'A',
    toolUsed: 'custom_horizon_bootstrap_fan',
    source: 'local_tier_a',
    pinned: false,
    poppedOut: false,
    blocks,
    caveats: [
      'Block bootstrap projects empirical historical volatility clustering forward; it cannot anticipate novel regime shocks outside the discovery sample.',
    ],
    dataHash: bundle.passport?.data_hash,
  };
}

function runTradeConcentrationTool(
  input: LocalJitQueryInput,
  createdAt: string,
): JitReportSectionSpec {
  const { bundle, chapterScope, question } = input;
  const closed = closedTradesByExit(bundle.trades);
  const lorenz = computeTradeProfitLorenz(closed);
  const exits = computeExitReasons(closed);

  const sortedByPnlDesc = [...closed].sort(
    (a, b) => (b.realized_pnl ?? 0) - (a.realized_pnl ?? 0),
  );
  const totalNetUsd = closed.reduce((s, t) => s + (t.realized_pnl ?? 0), 0);

  const dropKs = [1, 3, 5, 10].filter((k) => k < closed.length);
  const dropRows = dropKs.map((k) => {
    const remaining = sortedByPnlDesc.slice(k);
    const remNet = remaining.reduce((s, t) => s + (t.realized_pnl ?? 0), 0);
    return {
      k,
      remainingCount: remaining.length,
      remNetUsd: remNet,
      pctRetained: totalNetUsd !== 0 ? (remNet / totalNetUsd) * 100 : null,
    };
  });

  // MFE/MAE edge-leakage check (strictly null-safe — never fabricates!)
  const mfeTrades = closed.filter(
    (t) =>
      t.mfe_pct != null &&
      Number.isFinite(t.mfe_pct) &&
      t.mfe_pct > 0 &&
      t.realized_pnl_pct != null &&
      Number.isFinite(t.realized_pnl_pct),
  );
  const avgMfe =
    mfeTrades.length > 0
      ? mfeTrades.reduce((s, t) => s + t.mfe_pct!, 0) / mfeTrades.length
      : null;
  const avgRealizedOnMfe =
    mfeTrades.length > 0
      ? mfeTrades.reduce((s, t) => s + t.realized_pnl_pct!, 0) / mfeTrades.length
      : null;
  const captureRatio =
    avgMfe != null && avgMfe > 0 && avgRealizedOnMfe != null
      ? avgRealizedOnMfe / avgMfe
      : null;

  const avgHold =
    closed.filter((t) => t.holding_bars != null).length > 0
      ? closed.reduce((s, t) => s + (t.holding_bars ?? 0), 0) /
        closed.filter((t) => t.holding_bars != null).length
      : null;

  const drop3 = dropRows.find((r) => r.k === 3);

  const scatterPts: JitScatterDatum[] = closed
    .filter((t) => t.holding_bars != null && t.realized_pnl_pct != null)
    .slice(0, 160)
    .map((t) => ({
      x: t.holding_bars!,
      y: Number(t.realized_pnl_pct!.toFixed(3)),
      label: `${t.entry_date} (${fmtPct(t.realized_pnl_pct, 2, true)})`,
      tone: ((t.realized_pnl ?? 0) > 0 ? 'good' : 'bad') as JitTone,
      detail: `${t.entry_date} → ${t.exit_date ?? 'open'} · ${t.holding_bars} bars · ${fmtUsd(t.realized_pnl, 0, true)}`,
    }));

  const blocks: JitBlock[] = [
    {
      type: 'narrative',
      id: 'narr',
      heading: 'Trade Profit Concentration, Holding Horizon & Exit Leakage',
      body: `Across ${closed.length} closed trades totaling ${fmtUsd(totalNetUsd, 0, true)}, winning-trade profit concentration has a Gini coefficient of ${fmtNum(lorenz.gini, 3)}, with the top 10% of winners accounting for ${fmtRatioPct(lorenz.top10PctProfitShare)} of gross winning dollars.${
        drop3
          ? ` Dropping the 3 largest winners leaves ${fmtUsd(drop3.remNetUsd, 0, true)} (${drop3.pctRetained != null ? `${drop3.pctRetained.toFixed(0)}%` : '—'} of baseline net Profit and Loss (P&L)).`
          : ''
      } ${
        captureRatio != null
          ? `On ${mfeTrades.length} trades with excursion telemetry, exits captured ${(captureRatio * 100).toFixed(1)}% of average Maximum Favorable Excursion (MFE) (${fmtPct(avgRealizedOnMfe, 2, true)} realized vs. ${fmtPct(avgMfe, 2)} peak favorable excursion).`
          : 'Intraday Maximum Favorable Excursion (MFE) / Maximum Adverse Excursion (MAE) telemetry is null in this run payload, so exact unrealized give-back cannot be measured without bar-level excursion capture.'
      }`,
    },
    {
      type: 'metric_strip',
      id: 'metrics',
      items: [
        {
          label: 'Profit Gini',
          value: fmtNum(lorenz.gini, 3),
          sub: '0 = equal, 1 = 1 trade',
          tone: (lorenz.gini ?? 0) > 0.55 ? 'warn' : 'good',
        },
        {
          label: 'Top 10% Winners',
          value: fmtRatioPct(lorenz.top10PctProfitShare),
          sub: 'Share of gross wins',
          tone: (lorenz.top10PctProfitShare ?? 0) > 0.45 ? 'warn' : 'neutral',
        },
        {
          label: 'Drop Best 3 P&L',
          value: drop3 ? fmtUsd(drop3.remNetUsd, 0, true) : '—',
          sub: `Baseline ${fmtUsd(totalNetUsd, 0, true)}`,
          tone: (drop3?.remNetUsd ?? 0) > 0 ? 'good' : 'bad',
        },
        {
          label: 'Avg Holding Bars',
          value: avgHold != null ? `${avgHold.toFixed(1)} bars` : '—',
          sub:
            captureRatio != null
              ? `MFE capture ${(captureRatio * 100).toFixed(0)}%`
              : 'MFE/MAE not recorded',
          tone: 'neutral',
        },
      ],
    },
    {
      type: 'chart',
      id: 'chart-hold-scatter',
      kind: 'scatter',
      title: 'Trade Return % vs. Holding Duration',
      subtitle: 'Each point represents one closed trade (green = winner, red = loser)',
      xLabel: 'Holding Duration (Bars)',
      yLabel: 'Realized Trade Return (%)',
      unit: '%',
      scatterPoints: scatterPts,
    },
    {
      type: 'table',
      id: 'table-dropk',
      title: 'Drop-Best-K Fragility Check',
      columns: [
        { key: 'removed', label: 'Dropped Best', align: 'left' },
        { key: 'remaining', label: 'Trades Left', align: 'right' },
        { key: 'remNet', label: 'Remaining Net P&L', align: 'right' },
        { key: 'retained', label: '% of Total Net', align: 'right' },
      ],
      rows: dropRows.map((r) => ({
        removed: `Top ${r.k}`,
        remaining: r.remainingCount,
        remNet: fmtUsd(r.remNetUsd, 0, true),
        retained: r.pctRetained != null ? `${r.pctRetained.toFixed(1)}%` : '—',
      })),
    },
    {
      type: 'appendix',
      id: 'app',
      title: 'Exit Reason Breakdown',
      items: exits.map((e) => ({
        label: `${e.reason} (n=${e.n})`,
        detail: `Net ${fmtUsd(e.netUsd, 0, true)} · Mean trade return ${fmtPct(e.meanReturnPct, 2, true)}.`,
      })),
    },
  ];

  return {
    id: makeSectionId(
      chapterScope,
      'trade_concentration_and_excursion',
      question,
      bundle.summary.job_id,
    ),
    chapterScope,
    question,
    title: 'Trade Concentration & Exit Excursion Audit',
    createdAt,
    tier: 'A',
    toolUsed: 'trade_concentration_and_excursion',
    source: 'local_tier_a',
    pinned: false,
    poppedOut: false,
    blocks,
    caveats: [
      captureRatio == null
        ? 'Maximum Favorable Excursion (MFE) / Maximum Adverse Excursion (MAE) fields are null on the current trade records; excursion give-back requires intraday or bar-level excursion capture.'
        : 'Maximum Favorable Excursion (MFE) / Maximum Adverse Excursion (MAE) capture ratio is computed across trades with finite positive MFE.',
    ],
    dataHash: bundle.passport?.data_hash,
  };
}

function runStrategyCompareTool(
  input: LocalJitQueryInput,
  createdAt: string,
): JitReportSectionSpec {
  const { bundle, peerBundles, chapterScope, question } = input;
  const seen = new Set<string>([bundle.summary.strategy_id]);
  const allBundles: EquityReportBundle[] = [bundle];
  for (const peer of peerBundles ?? []) {
    if (!seen.has(peer.summary.strategy_id)) {
      seen.add(peer.summary.strategy_id);
      allBundles.push(peer);
    }
  }

  const frontier = computeThreeStrategyFrontier(allBundles);
  const primary = frontier.points[0];
  const primaryPeer = allBundles.length > 1 ? allBundles[1] : null;
  const mbb = primaryPeer
    ? pairedSharpeBootstrap(dailyReturns(bundle.chartData), dailyReturns(primaryPeer.chartData), {
        nBootstrap: MBB_BOOTSTRAP_DRAWS,
        seed: 413,
      })
    : null;
  const tradeDiff = primaryPeer ? diffTrades(bundle.trades, primaryPeer.trades) : null;

  const blocks: JitBlock[] = [
    {
      type: 'narrative',
      id: 'narr',
      heading: 'Head-to-Head Strategy Risk-Return Frontier',
      body:
        allBundles.length > 1 && primaryPeer && mbb
          ? `Comparing ${allBundles.length} loaded strategies on ${bundle.summary.ticker}: ${primary.label} delivers Mean Combinatorial Purged Cross-Validation (CPCV) Sharpe ${fmtNum(primary.sharpe, 2)} (${fmtPct(primary.annReturnPct, 2, true)} Compound Annual Growth Rate (CAGR), ${fmtPct(primary.annVolPct, 2)} annualized volatility, -${fmtPct(primary.maxDdPct, 2)} maximum drawdown). Against ${primaryPeer.summary.strategy_name ?? primaryPeer.summary.strategy_id}, paired moving-block bootstrap on ${mbb.n_aligned_obs} aligned daily sessions estimates an Out-of-Sample (OOS) Aligned Sharpe delta of ${fmtNum(mbb.delta, 3)} with 95% confidence interval [${fmtNum(mbb.delta_ci95?.[0], 3)}, ${fmtNum(mbb.delta_ci95?.[1], 3)}] — ${mbb.distinguishable ? 'statistically distinguishable' : 'not statistically distinguishable from zero at 95%'}.`
          : `Single strategy loaded (${primary.label}: Mean Combinatorial Purged Cross-Validation (CPCV) Sharpe ${fmtNum(primary.sharpe, 2)}, Compound Annual Growth Rate (CAGR) ${fmtPct(primary.annReturnPct, 2, true)}, annualized volatility ${fmtPct(primary.annVolPct, 2)}). Load peer strategies to run a paired moving-block bootstrap delta test.`,
    },
    {
      type: 'metric_strip',
      id: 'metrics',
      items: [
        {
          label: 'Strategies Compared',
          value: `${allBundles.length}`,
          sub: `Pareto frontier: ${frontier.paretoFrontierIds.length}`,
          tone: 'neutral',
        },
        {
          label: 'OOS Sharpe Delta',
          value: mbb ? fmtNum(mbb.delta, 3) : 'Single run',
          sub: mbb?.delta_ci95
            ? `95% CI [${mbb.delta_ci95[0].toFixed(2)}, ${mbb.delta_ci95[1].toFixed(2)}]`
            : 'Need ≥ 2 strategies',
          tone: mbb?.distinguishable ? 'good' : 'neutral',
        },
        {
          label: 'Distinguishable (95%)',
          value: mbb ? (mbb.distinguishable ? 'Yes' : 'No') : '—',
          sub: mbb ? `n=${mbb.n_aligned_obs} aligned days` : '—',
          tone: mbb?.distinguishable ? 'good' : 'warn',
        },
        {
          label: 'Net P&L Diff vs Peer',
          value: tradeDiff ? fmtUsd(tradeDiff.net_pnl_delta_usd, 0, true) : '—',
          sub: tradeDiff
            ? `${tradeDiff.candidate_trade_count} vs ${tradeDiff.baseline_trade_count} trades`
            : '—',
          tone:
            (tradeDiff?.net_pnl_delta_usd ?? 0) > 0
              ? 'good'
              : (tradeDiff?.net_pnl_delta_usd ?? 0) < 0
                ? 'bad'
                : 'neutral',
        },
      ],
    },
    {
      type: 'chart',
      id: 'chart-frontier',
      kind: 'scatter',
      title: 'Annualized Return vs. Volatility Frontier',
      subtitle: 'Upper-left is higher risk-adjusted efficiency',
      xLabel: 'Annualized Volatility (%)',
      yLabel: 'CAGR (%)',
      unit: '%',
      scatterPoints: frontier.points
        .filter((p) => p.annVolPct != null && p.annReturnPct != null)
        .map((p) => ({
          x: Number(p.annVolPct!.toFixed(2)),
          y: Number(p.annReturnPct!.toFixed(2)),
          label: p.label,
          tone: (frontier.paretoFrontierIds.includes(p.strategyId) ? 'good' : 'neutral') as JitTone,
          detail: `Sharpe ${fmtNum(p.sharpe, 2)} · Maximum Drawdown -${fmtPct(p.maxDdPct, 2)} · Deflated Sharpe Ratio (DSR) ${fmtNum(p.dsr, 3)}`,
        })),
    },
    {
      type: 'table',
      id: 'table-compare',
      title: 'Strategy Head-to-Head Scorecard',
      columns: [
        { key: 'strategy', label: 'Strategy', align: 'left' },
        { key: 'sharpe', label: 'CPCV Sharpe', align: 'right' },
        { key: 'cagr', label: 'Annualized Growth (CAGR)', align: 'right' },
        { key: 'vol', label: 'Annualized Volatility', align: 'right' },
        { key: 'dd', label: 'Max Drawdown', align: 'right' },
        { key: 'wr', label: 'Win Rate', align: 'right' },
        { key: 'pf', label: 'Profit Factor', align: 'right' },
        { key: 'dsr', label: 'Deflated Sharpe (DSR)', align: 'right' },
        { key: 'gini', label: 'Profit Gini', align: 'right' },
      ],
      rows: frontier.points.map((p) => ({
        strategy: p.label,
        sharpe: fmtNum(p.sharpe, 2),
        cagr: fmtPct(p.annReturnPct, 2, true),
        vol: fmtPct(p.annVolPct, 2),
        dd: p.maxDdPct != null ? `-${p.maxDdPct.toFixed(2)}%` : '—',
        wr: fmtRatioPct(p.winRate),
        pf: fmtNum(p.profitFactor, 2),
        dsr: fmtNum(p.dsr, 3),
        gini: fmtNum(p.gini, 2),
      })),
    },
    {
      type: 'appendix',
      id: 'app',
      title: 'Statistical Comparison Caveats',
      items: [
        {
          label: 'Paired Moving-Block Bootstrap',
          detail:
            `Compares Out-of-Sample (OOS) Aligned Sharpe on shared calendar dates using identical block draws (B=${MBB_BOOTSTRAP_DRAWS}, seed=413) to preserve cross-strategy correlation.`,
        },
        {
          label: 'Metric Separation',
          detail:
            'Mean Combinatorial Purged Cross-Validation (CPCV) Path Sharpe (passport.sharpe_mean) and Out-of-Sample (OOS) Aligned Sharpe (paths[0] daily series) are kept strictly distinct.',
        },
      ],
    },
  ];

  return {
    id: makeSectionId(
      chapterScope,
      'strategy_head_to_head_compare',
      question,
      bundle.summary.job_id,
    ),
    chapterScope,
    question,
    title: 'Head-to-Head Strategy Comparison',
    createdAt,
    tier: 'A',
    toolUsed: 'strategy_head_to_head_compare',
    source: 'local_tier_a',
    pinned: false,
    poppedOut: false,
    blocks,
    caveats: [
      'Peer comparisons across different strategy families are diagnostic comparisons, not parent/child lineage diffs.',
    ],
    dataHash: bundle.passport?.data_hash,
  };
}

function runCostSlippageTool(
  input: LocalJitQueryInput,
  createdAt: string,
): JitReportSectionSpec {
  const { bundle, chapterScope, question } = input;
  const rets = dailyReturns(bundle.chartData);
  const wf = computeCostWaterfall(bundle.trades);
  const totalNotional = computeTotalTradeNotionalUsd(bundle.trades);
  const shock = computeShockBreakingPoint(bundle.trades, rets);
  const cushion = computeRiskCushionGrid(rets, bundle.trades);

  const bpsMatch = question.match(/(\d+(?:\.\d+)?)\s*bps/i);
  const queryExtraBps = bpsMatch ? Number(bpsMatch[1]) : null;
  const bpsSteps = Array.from(
    new Set([0, 2, 5, 10, 15, 25, ...(queryExtraBps != null ? [queryExtraBps] : [])]),
  ).sort((a, b) => a - b);

  // Round-trip extra slippage bps applies on entry + exit (2 legs = 2 * bps / 1e4 * notional)
  const sweep = bpsSteps.map((extraBps) => {
    const extraCostUsd = totalNotional * ((extraBps * 2) / 1e4);
    const netUsd = shock.baselineNetUsd - extraCostUsd;
    return { extraBps, extraCostUsd, netUsd };
  });

  const breakevenExtraBps =
    totalNotional > 0 && shock.baselineNetUsd > 0
      ? (shock.baselineNetUsd / (2 * totalNotional)) * 1e4
      : 0;

  const blocks: JitBlock[] = [
    {
      type: 'narrative',
      id: 'narr',
      heading: 'Execution Friction, Slippage Sensitivity & Risk Cushion',
      body: `Baseline net Profit and Loss (P&L) is ${fmtUsd(shock.baselineNetUsd, 0, true)} after ${fmtUsd(shock.baselineCostUsd, 0)} in modeled trading friction${
        wf
          ? ` (Tier 0 regulatory fees ${fmtUsd(wf.tier0Usd, 0)}, Tier 1 bid-ask spread ${fmtUsd(wf.tier1Usd, 0)}, Tier 2 market impact ${fmtUsd(wf.tier2Usd, 0)})`
          : ''
      }. Net Profit and Loss (P&L) crosses zero at ${fmtNum(shock.costBreakevenMult, 2)}× baseline costs (or +${breakevenExtraBps.toFixed(1)} basis points (bps) additional one-way slippage per side), and at ${fmtNum(shock.combinedBreakevenMult, 2)}× under simultaneous cost plus adverse-loss amplification.`,
    },
    {
      type: 'metric_strip',
      id: 'metrics',
      items: [
        {
          label: 'Baseline Net P&L',
          value: fmtUsd(shock.baselineNetUsd, 0, true),
          sub: `Total friction ${fmtUsd(shock.baselineCostUsd, 0)}`,
          tone: shock.baselineNetUsd > 0 ? 'good' : 'bad',
        },
        {
          label: 'Cost Break-Even',
          value: shock.costBreakevenMult != null ? `${shock.costBreakevenMult.toFixed(2)}×` : '—',
          sub: `+${breakevenExtraBps.toFixed(1)} bps/side headroom`,
          tone: (shock.costBreakevenMult ?? 0) >= 2 ? 'good' : 'warn',
        },
        {
          label: 'Combined Shock Break',
          value:
            shock.combinedBreakevenMult != null
              ? `${shock.combinedBreakevenMult.toFixed(2)}×`
              : '—',
          sub: 'Cost + adverse-vol mult',
          tone: (shock.combinedBreakevenMult ?? 0) >= 1.3 ? 'good' : 'warn',
        },
        {
          label: 'Total Traded Notional',
          value: fmtUsd(totalNotional, 0),
          sub: `${closedTradesByExit(bundle.trades).length} closed trades`,
          tone: 'neutral',
        },
      ],
    },
    {
      type: 'chart',
      id: 'chart-slippage',
      kind: 'bar',
      title: 'Net Profit Under Extra One-Way Slippage (bps/side)',
      subtitle: 'Round-trip drag equals 2 × extra bps × entry notional',
      xLabel: 'Extra Slippage (bps/side)',
      yLabel: 'Net Profit (USD)',
      unit: '$',
      bars: sweep.map((s) => ({
        label: `+${s.extraBps} bps`,
        value: Number(s.netUsd.toFixed(2)),
        tone: (s.netUsd > 0 ? 'good' : 'bad') as JitTone,
        detail: `Extra friction ${fmtUsd(s.extraCostUsd, 0)} · Net ${fmtUsd(s.netUsd, 0, true)}`,
      })),
    },
    {
      type: 'chart',
      id: 'chart-cushion',
      kind: 'heatmap',
      title: '5×5 Risk Cushion Grid — Max Drawdown % (Scale × Shock)',
      subtitle: 'Position scale (0.2×..1.0×) vs. adverse shock multiplier (1.0×..3.0×)',
      xLabel: 'Position Scale',
      yLabel: 'Shock Multiplier',
      heatmap: {
        xLabels: cushion.positionScales.map((s) => `${s.toFixed(1)}×`),
        yLabels: cushion.shockMults.map((m) => `${m.toFixed(1)}×`),
        values: cushion.maxDdMatrix.map((row) => row.map((v) => Number(v.toFixed(2)))),
        valueSuffix: '%',
        invertColor: true,
      },
    },
    {
      type: 'table',
      id: 'table-slippage',
      title: 'Slippage Headroom Schedule',
      columns: [
        { key: 'bps', label: 'Extra bps/side', align: 'right' },
        { key: 'extraCost', label: 'Extra Cost', align: 'right' },
        { key: 'netUsd', label: 'Resulting Net P&L', align: 'right' },
        { key: 'status', label: 'Viability', align: 'left' },
      ],
      rows: sweep.map((s) => ({
        bps: `+${s.extraBps}`,
        extraCost: fmtUsd(s.extraCostUsd, 0),
        netUsd: fmtUsd(s.netUsd, 0, true),
        status: s.netUsd > 0 ? 'Positive' : 'Underwater',
      })),
    },
    {
      type: 'appendix',
      id: 'app',
      title: 'Cost Accounting Invariant',
      items: [
        {
          label: 'Zero Double-Counting',
          detail:
            'Baseline friction uses Tier 0 + Tier 1 + Tier 2 + borrow directly from trade records without adding entry_fees_usd + exit_fees_usd on top.',
        },
        {
          label: 'Passport Break-Even Slippage',
          detail:
            bundle.passport?.slippage_sensitivity_ran
              ? `Engine-computed breakeven slippage: ${bundle.passport.breakeven_slippage_bps.toFixed(1)} bps.`
              : 'Passport slippage_sensitivity_ran is false; values above are linear ex-post trade friction shifts.',
        },
      ],
    },
  ];

  return {
    id: makeSectionId(
      chapterScope,
      'cost_and_slippage_sensitivity',
      question,
      bundle.summary.job_id,
    ),
    chapterScope,
    question,
    title: 'Cost, Slippage & Shock Breaking-Point Analysis',
    createdAt,
    tier: 'A',
    toolUsed: 'cost_and_slippage_sensitivity',
    source: 'local_tier_a',
    pinned: false,
    poppedOut: false,
    blocks,
    caveats: [
      'Extra slippage sweeps hold entry/exit timestamps and fill rates fixed; actual high-slippage regimes can also alter fill completion.',
    ],
    dataHash: bundle.passport?.data_hash,
  };
}

function runTierBPreviewTool(
  input: LocalJitQueryInput,
  detection: TierBDetection,
  createdAt: string,
): JitReportSectionSpec {
  const { bundle, chapterScope, question } = input;
  const closed = closedTradesByExit(bundle.trades);
  const baseNetUsd = closed.reduce((s, t) => s + (t.realized_pnl ?? 0), 0);

  const blocks: JitBlock[] = [];
  const caveats: string[] = [
    'Modifying strategy rules, stops, targets, indicators, or universe alters trade entries and path dependencies and requires a full Stage 2 Rust backtest (+1 search trial in Deflated Sharpe Ratio (DSR)).',
  ];

  if (detection.stopPct != null || detection.targetPct != null) {
    const preview = previewStopTarget(
      bundle.trades,
      detection.stopPct,
      detection.targetPct,
    );
    const biasNote =
      preview.bias === 'optimistic'
        ? 'Optimistic upper bound: clamping final returns ignores winners that dipped past the stop intraday before recovering.'
        : preview.bias === 'conservative'
          ? 'Conservative lower bound: clamping final returns ignores losers that touched the profit target before reversing.'
          : 'Unknown bias direction: intraday Maximum Favorable Excursion (MFE) / Maximum Adverse Excursion (MAE) paths are required to resolve whether stop or target triggers first.';
    caveats.push(biasNote);

    blocks.push(
      {
        type: 'narrative',
        id: 'narr',
        heading: 'First-Order Ex-Post Preview (Tier B Required)',
        body: `Clamping realized final trade returns to ${
          detection.stopPct != null ? `-${detection.stopPct}% stop` : 'no stop'
        } / ${
          detection.targetPct != null ? `+${detection.targetPct}% target` : 'no target'
        } affects ${preview.nStopped} stopped and ${preview.nTargeted} targeted trades, shifting first-order net Profit and Loss (P&L) from ${fmtUsd(baseNetUsd, 0, true)} to ${fmtUsd(preview.netUsd, 0, true)} (${fmtUsd(preview.deltaUsd, 0, true)}). ${biasNote}`,
      },
      {
        type: 'metric_strip',
        id: 'metrics',
        items: [
          {
            label: 'Baseline Net P&L',
            value: fmtUsd(baseNetUsd, 0, true),
            sub: `${closed.length} closed trades`,
            tone: 'neutral',
          },
          {
            label: 'Ex-Post Clamped P&L',
            value: fmtUsd(preview.netUsd, 0, true),
            sub: `Delta ${fmtUsd(preview.deltaUsd, 0, true)}`,
            tone: preview.deltaUsd > 0 ? 'good' : preview.deltaUsd < 0 ? 'bad' : 'neutral',
          },
          {
            label: 'Trades Affected',
            value: `${preview.nStopped + preview.nTargeted}`,
            sub: `${preview.nStopped} stop · ${preview.nTargeted} target`,
            tone: 'neutral',
          },
          {
            label: 'Preview Bias',
            value: preview.bias,
            sub: 'Bar-path replay needed',
            tone: 'warn',
          },
        ],
      },
      {
        type: 'chart',
        id: 'chart-preview',
        kind: 'bar',
        title: 'Baseline vs. First-Order Clamped Net P&L',
        subtitle: `Directional bias: ${preview.bias}`,
        xLabel: 'Variant',
        yLabel: 'Net P&L (USD)',
        unit: '$',
        bars: [
          { label: 'Baseline', value: Number(baseNetUsd.toFixed(2)), tone: 'neutral' },
          {
            label: 'Ex-Post Preview',
            value: Number(preview.netUsd.toFixed(2)),
            tone: preview.netUsd >= baseNetUsd ? 'good' : 'bad',
          },
        ],
      },
    );
  } else if (detection.maxHoldBars != null) {
    const within = closed.filter((t) => (t.holding_bars ?? 0) <= detection.maxHoldBars!);
    const beyond = closed.filter((t) => (t.holding_bars ?? 0) > detection.maxHoldBars!);
    const withinNet = within.reduce((s, t) => s + (t.realized_pnl ?? 0), 0);
    const beyondNet = beyond.reduce((s, t) => s + (t.realized_pnl ?? 0), 0);

    blocks.push(
      {
        type: 'narrative',
        id: 'narr',
        heading: `First-Order Holding Horizon Preview (≤ ${detection.maxHoldBars} Bars)`,
        body: `Of ${closed.length} closed trades, ${within.length} closed within ${detection.maxHoldBars} bars (${fmtUsd(withinNet, 0, true)} net Profit and Loss (P&L)) and ${beyond.length} ran longer (${fmtUsd(beyondNet, 0, true)} net P&L). Truncating longer trades at bar ${detection.maxHoldBars} requires bar-by-bar mark-to-market replay in Stage 2.`,
      },
      {
        type: 'metric_strip',
        id: 'metrics',
        items: [
          {
            label: `Trades ≤ ${detection.maxHoldBars} Bars`,
            value: `${within.length} / ${closed.length}`,
            sub: `Net ${fmtUsd(withinNet, 0, true)}`,
            tone: withinNet > 0 ? 'good' : 'neutral',
          },
          {
            label: `Trades > ${detection.maxHoldBars} Bars`,
            value: `${beyond.length}`,
            sub: `Net ${fmtUsd(beyondNet, 0, true)}`,
            tone: beyondNet < 0 ? 'bad' : 'neutral',
          },
          {
            label: 'Trial Budget Impact',
            value: '+1 trial',
            sub: 'Added to DSR denominator',
            tone: 'warn',
          },
        ],
      },
    );
  } else {
    blocks.push({
      type: 'narrative',
      id: 'narr',
      heading: 'Strategy Rule Change Detected (Stage 2 Re-Backtest Required)',
      body: `Evaluating "${question.trim()}" changes strategy signal or execution rules rather than slicing existing verified outputs. To avoid survivorship or look-ahead bias, AlgoBrute requires a full Stage 2 Rust Combinatorial Purged Cross-Validation (CPCV) backtest with parent lineage preserved.`,
    });
  }

  blocks.push({
    type: 'tier_b_handoff',
    id: 'handoff',
    title: 'Requires Full Stage 2 Backtest (+1 Search Trial)',
    reason:
      'Changing stops, targets, indicators, holding periods, or execution rules changes trade entry timing and path risk. Running a full Stage 2 Rust Combinatorial Purged Cross-Validation (CPCV) backtest preserves audit lineage and increments the Deflated Sharpe Ratio (DSR) trial denominator by +1.',
    proposedChangeSummary: detection.summary,
    proposedKnobs: detection.proposedKnobs,
    trialCostDelta: 1,
    previewCaveat:
      'No backtest has been launched yet; confirm below to stage this candidate in the Draft Shortlist drawer.',
  });

  return {
    id: makeSectionId(chapterScope, 'tier_b_rule_change_preview', question, bundle.summary.job_id),
    chapterScope,
    question,
    title: 'Rule-Change Preview & Stage 2 Handoff',
    createdAt,
    tier: 'B_preview',
    toolUsed: 'tier_b_rule_change_preview',
    source: 'local_tier_a',
    pinned: false,
    poppedOut: false,
    blocks,
    caveats,
    dataHash: bundle.passport?.data_hash,
  };
}

// ---------------------------------------------------------------------------
// Public Entry Points
// ---------------------------------------------------------------------------

/**
 * Deterministic local analytical JIT orchestrator (Tier A tools + Tier B preview).
 */
export function runLocalJitQuery(input: LocalJitQueryInput): JitReportSectionSpec {
  const question = input.question.trim() || 'Summarize drawdown and risk drivers.';
  const normalizedInput: LocalJitQueryInput = { ...input, question };
  const createdAt = input.createdAt ?? defaultTimestamp(input.bundle);

  const tierB = detectTierBRuleChange(question);
  if (tierB.isTierB) {
    return runTierBPreviewTool(normalizedInput, tierB, createdAt);
  }

  const tool = routeTierATool(question, input.chapterScope);
  switch (tool) {
    case 'drawdown_months_attribution':
      return runDrawdownMonthsTool(normalizedInput, createdAt);
    case 'regime_crisis_filter':
      return runRegimeCrisisFilterTool(normalizedInput, createdAt);
    case 'crash_episode_deep_dive':
      return runCrashEpisodeTool(normalizedInput, createdAt);
    case 'edge_decay_and_brake_sim':
      return runEdgeDecayBrakeTool(normalizedInput, createdAt);
    case 'custom_horizon_bootstrap_fan':
      return runCustomHorizonBootstrapTool(normalizedInput, createdAt);
    case 'trade_concentration_and_excursion':
      return runTradeConcentrationTool(normalizedInput, createdAt);
    case 'strategy_head_to_head_compare':
      return runStrategyCompareTool(normalizedInput, createdAt);
    case 'cost_and_slippage_sensitivity':
      return runCostSlippageTool(normalizedInput, createdAt);
    default:
      return runDrawdownMonthsTool(normalizedInput, createdAt);
  }
}

/**
 * Tailored starter prompts per chapter (0..8).
 */
export function chapterStarterQuestions(chapterId: ReportChapterId): string[] {
  switch (chapterId) {
    case 0:
      return [
        'Which months drove our worst drawdown?',
        'How did it behave in 2020 COVID, 2022 Rate Bear, and 2025 Tariff Shock?',
        'Compare this strategy against peer strategies on risk and return.',
        'Show a 3-year projected return fan.',
      ];
    case 1:
      return [
        'Which months drove our worst drawdown?',
        'How did it behave in the 2022 Rate Bear crash?',
        'Are returns carried by a few lucky trades?',
      ];
    case 2:
      return [
        'How much profit are exits leaving on the table?',
        'What if we tighten stop loss to 2%?',
        'What if we cap holding period to 10 bars?',
      ];
    case 3:
      return [
        'What if we skipped Crisis days?',
        'What if we skipped Elevated and Crisis days?',
        'How did it behave in the 2020 COVID Crash?',
      ];
    case 4:
      return [
        'Show a 2-year projected return fan.',
        'Show a 5-year projected return fan.',
        'Compare this strategy against peer strategies.',
      ];
    case 5:
      return [
        'Are returns carried by a few lucky trades?',
        'How sensitive is net profit to +5 bps extra slippage?',
        'What if we set stop loss to 1.5% and profit target to 3%?',
      ];
    case 6:
      return [
        'How sensitive is net profit to extra slippage bps and shock multipliers?',
        'How did it behave in the 2025 Tariff Shock?',
        'Show a 3-year projected return fan with max drawdown quantiles.',
      ];
    case 7:
      return [
        'What happens if edge decays 30%?',
        'What happens if edge decays 50% or we halt after 3 consecutive losses?',
        'Check regime PSI drift and Variance CUSUM stability.',
      ];
    case 8:
      return [
        'Compare this strategy against peer strategies.',
        'Which months drove our worst drawdown?',
        'What if we change max_wait_bars to 3?',
      ];
    default:
      return [
        'Which months drove our worst drawdown?',
        'What if we skipped Crisis days?',
        'Show a 3-year projected return fan.',
      ];
  }
}

/**
 * Clean GitHub-Flavored Markdown export for any JIT report section.
 */
export function serializeJitSectionMarkdown(section: JitReportSectionSpec): string {
  const lines: string[] = [
    `# ${section.title}`,
    '',
    `- **Question:** ${section.question}`,
    `- **Chapter Scope:** Chapter ${section.chapterScope}`,
    `- **Tier:** ${section.tier === 'A' ? 'Tier A (Instant Local, 0 search trials)' : 'Tier B Preview (Stage 2 required, +1 trial)'}`,
    `- **Tool:** \`${section.toolUsed}\``,
    `- **Source:** ${section.source ?? 'local_tier_a'}`,
    `- **Generated At:** ${section.createdAt}`,
    ...(section.dataHash ? [`- **Data Hash:** \`${section.dataHash}\``] : []),
    '',
  ];

  for (const block of section.blocks) {
    if (block.type === 'narrative') {
      if (block.heading) lines.push(`## ${block.heading}`, '');
      lines.push(block.body, '');
      if (block.highlights && block.highlights.length > 0) {
        for (const h of block.highlights) lines.push(`- ${h}`);
        lines.push('');
      }
    } else if (block.type === 'metric_strip') {
      lines.push('| Metric | Value | Detail |', '|---|---:|---|');
      for (const item of block.items) {
        lines.push(`| ${item.label} | ${item.value} | ${item.sub ?? ''} |`);
      }
      lines.push('');
    } else if (block.type === 'chart') {
      lines.push(`### Chart: ${block.title} (${block.kind})`, '');
      if (block.subtitle) lines.push(`_${block.subtitle}_`, '');
      lines.push(`- Axes: X = ${block.xLabel}, Y = ${block.yLabel}`);
      if (block.bars && block.bars.length > 0) {
        lines.push('', '| Label | Value | Detail |', '|---|---:|---|');
        for (const b of block.bars) {
          lines.push(`| ${b.label} | ${b.value} | ${b.detail ?? ''} |`);
        }
      } else if (block.fanPoints && block.fanPoints.length > 0) {
        const last = block.fanPoints[block.fanPoints.length - 1];
        lines.push(
          `- Terminal Fan (${last.x}): P5=${last.p5.toFixed(3)}, P50=${last.p50.toFixed(3)}, P95=${last.p95.toFixed(3)}`,
        );
      } else if (block.lineSeries && block.lineSeries.length > 0) {
        lines.push(
          `- Series: ${block.lineSeries.map((s) => `${s.name} (${s.points.length} pts)`).join(', ')}`,
        );
      } else if (block.scatterPoints && block.scatterPoints.length > 0) {
        lines.push(`- Scatter points: ${block.scatterPoints.length}`);
      } else if (block.histogramBins && block.histogramBins.length > 0) {
        lines.push(`- Histogram bins: ${block.histogramBins.length}`);
      } else if (block.heatmap) {
        lines.push(
          `- Heatmap dimensions: ${block.heatmap.yLabels.length} × ${block.heatmap.xLabels.length}`,
        );
      }
      lines.push('');
    } else if (block.type === 'table') {
      if (block.title) lines.push(`### ${block.title}`, '');
      if (block.columns.length > 0) {
        lines.push(`| ${block.columns.map((c) => c.label).join(' | ')} |`);
        lines.push(
          `| ${block.columns.map((c) => (c.align === 'right' ? '---:' : '---')).join(' | ')} |`,
        );
        for (const row of block.rows) {
          lines.push(
            `| ${block.columns.map((c) => String(row[c.key] ?? '—')).join(' | ')} |`,
          );
        }
        lines.push('');
      }
    } else if (block.type === 'appendix') {
      lines.push(`### ${block.title}`, '');
      for (const item of block.items) {
        lines.push(`- **${item.label}:** ${item.detail}`);
      }
      lines.push('');
    } else if (block.type === 'tier_b_handoff') {
      lines.push(`## ${block.title}`, '');
      lines.push(block.reason, '');
      lines.push(`- **Proposed Change:** ${block.proposedChangeSummary}`);
      lines.push(`- **DSR Trial Cost:** +${block.trialCostDelta} trial`);
      if (block.previewCaveat) lines.push(`- **Note:** ${block.previewCaveat}`);
      lines.push('');
    }
  }

  if (section.caveats.length > 0) {
    lines.push('## Caveats', '');
    for (const c of section.caveats) {
      lines.push(`- ${c}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Live-capable JIT query helper: attempts `POST /api/backtest/{jobId}/jit-section`
 * via `createLiveJitSection` when `mode === 'live'`, and falls back cleanly to
 * `runLocalJitQuery` with `source: 'local_tier_a'` if the backend endpoint is
 * unavailable or returns an error.
 */
export async function queryJitSection(
  params: QueryJitSectionInput,
): Promise<JitReportSectionSpec> {
  if (params.mode === 'live' && params.jobId) {
    const liveSection = await createLiveJitSection(params.jobId, {
      chapter_id: params.chapterScope,
      question: params.question,
    });
    if (liveSection) {
      return liveSection;
    }

    const fallback = runLocalJitQuery(params);
    return {
      ...fallback,
      source: 'local_tier_a',
      caveats: [
        ...fallback.caveats,
        'Live JIT endpoint unavailable; executed locally via deterministic Tier A analytics.',
      ],
    };
  }

  return runLocalJitQuery(params);
}
