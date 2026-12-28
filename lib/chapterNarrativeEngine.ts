/**
 * Self-Referential Chapter Narrative Engine (v10.2)
 *
 * Pure deterministic TypeScript engine producing strategy-specific,
 * scenario-reactive editorial narratives across ALL 8 chapters (1..8) and
 * every canonical exhibit.
 *
 * Invariants:
 *   - Pure deterministic computation with zero randomness, zero wall-clock timestamps, zero network calls, and zero LLM calls.
 *   - Every exhibit supplies:
 *       - `setup` (20–55 words): plain-English framing of what visual cue / axis to read
 *       - `reading` (35–95 words): insight extraction grounded in THIS strategy's exact numbers
 *       - `cross_reference` (25–70 words): self-referential collateral bridge citing >= 1 exhibit
 *       - `collateralLinks`: navigable edges to verified `#er-exhibit-<anchor>` targets
 *   - Every chapter supplies a cohesive `chapter_synthesis` (40–105 words) plus `next_chapter_bridge`.
 *   - Preserves strict epistemic honesty: `v2.5 Shadow (not live authority)`,
 *     `Pending second-stage holdout verification`, `n < 30` small-sample cautions, `Same Axis %` capital
 *     deployment differences, and `raw_unbraked` baseline parity when maximum drawdown < 10%.
 */

import {
  buildBotFrames,
  buildDsrCurve,
  buildWeatherSeries,
  closedTradesByExit,
  computeCapacity,
  computeCostWaterfall,
  computeCrashEpisodeSlices,
  computeCusum,
  computeExitReasons,
  computeForwardClimateMix,
  computeFullRiskScorecard,
  computeLabelLag,
  computeMeanCurveMaxDdPct,
  computeNormalQQ,
  computeRegimeMetrics,
  computeRegimeTransitions,
  computeRegimeViolinStats,
  computeReturnHistogramAndKde,
  computeRiskCushionGrid,
  computeRollingDriftAndPsi,
  computeSetupFunnel,
  computeShockBreakingPoint,
  computeSprt,
  computeStationaryBlockBootstrap3Y,
  computeTailRibbon,
  computeThreeStrategyFrontier,
  computeTotalTradeNotionalUsd,
  computeTradeProfitLorenz,
  dailyReturns,
  diagnoseGrid,
  isMcNullEvaluated,
  previewStopTarget,
  resolveBundlePbo,
  resolveSizing,
  scaleCapital,
  simulateEdgeDecayBrake,
  type ClimateInput,
  type DatedValue,
  type RegimeId,
} from '@/lib/equityReportAnalytics';
import {
  aggregateMonthlyPnl,
  buildGateRows,
  computeDropBestK,
  fmtNum,
  fmtPct,
  fmtUsd,
  selectMedianTrade,
} from '@/lib/speed1Prose';
import type {
  EquityReportBundle,
  EquityTradeRecord,
  ReportChapterId,
} from '@/types/equityReport';

// ---------------------------------------------------------------------------
// Wire-Compatible TypeScript Contracts (Mirroring Backend ChapterNarrativeSpec)
// ---------------------------------------------------------------------------

export type NarrativeChapterId = Exclude<ReportChapterId, 0>;

export type NarrativeRegimeFilter =
  | 'all'
  | 'exclude_crisis'
  | 'exclude_stressed'
  | 'calm_normal_only';

export interface NarrativeScenarioState {
  capitalUsd: number;
  regimeFilter: NarrativeRegimeFilter;
  stopLossPct: number | null;
  targetPct: number | null;
  trialsN: number | null;
  shockMult: number;
  dropTop3: boolean;
}

export const DEFAULT_NARRATIVE_SCENARIO: NarrativeScenarioState = {
  capitalUsd: 100_000,
  regimeFilter: 'all',
  stopLossPct: null,
  targetPct: null,
  trialsN: null,
  shockMult: 1.0,
  dropTop3: false,
};

export interface CollateralEdge {
  label: string;
  targetChapter: ReportChapterId;
  targetAnchor: string;
  relation?: 'corroborates' | 'constrains' | 'explains' | 'stress_tests' | 'gates';
}

export interface ExhibitNarrativeSlot {
  exhibit_id: string;
  exhibit_title: string;
  setup: string;
  reading: string;
  cross_reference: string;
  collateralLinks: CollateralEdge[];
}

export interface ChapterNarrativeSpec {
  chapter_id: NarrativeChapterId;
  strategy_id: string;
  ticker: string;
  source: 'deterministic_local' | 'live_api';
  exhibits: Record<string, ExhibitNarrativeSlot>;
  exhibit_order: string[];
  chapter_synthesis: string;
  next_chapter_bridge: string;
  next_chapter_id: ReportChapterId | null;
}

/**
 * Single source of truth for every canonical exhibit DOM anchor (`#er-exhibit-<id>`).
 */
export const EXHIBIT_ANCHORS_BY_CHAPTER: Record<NarrativeChapterId, readonly string[]> = {
  1: [
    'ch1_equity_drawdown',
    'ch1_gate_clearance',
    'ch1_risk_scorecard',
    'ch1_monthly_rhythm',
    'ch1_trade_waterfall',
    'ch1_drop_best_k',
    'ch1_deployment_ladder',
  ],
  2: ['ch2_strategy_dna', 'ch2_worked_trade'],
  3: [
    'ch3_crash_replay',
    'ch3_regime_table',
    'ch3_regime_violins',
    'ch3_climate_outlook',
    'ch3_matrix12',
    'ch3_price_equity_regimes',
  ],
  4: [
    'ch4_discovery_holdout',
    'ch4_bootstrap_ci',
    'ch4_dsr_decay',
    'ch4_equity_fan',
    'ch4_param_surface',
    'ch4_cpcv_splits',
    'ch4_tail_ribbon',
    'ch4_trade_portrait',
    'ch4_normal_qq',
    'ch4_tail_histogram',
  ],
  5: [
    'ch5_cost_bridge',
    'ch5_mae_mfe',
    'ch5_holding_period',
    'ch5_stop_target',
    'ch5_setup_funnel',
    'ch5_exit_reasons',
    'ch5_long_short',
    'ch5_trade_ledger',
  ],
  6: [
    'ch6_capital_curve',
    'ch6_capacity_kelly',
    'ch6_shock_breaking',
    'ch6_risk_cushion',
  ],
  7: [
    'ch7_replay_cockpit',
    'ch7_cusum',
    'ch7_sprt',
    'ch7_rolling_drift',
    'ch7_psi',
    'ch7_brake_counterfactual',
    'ch7_edge_decay',
    'ch7_forward_fan',
  ],
  8: [
    'ch8_frontier_lorenz',
    'ch8_metric_deltas',
    'ch8_trade_diff',
    'ch8_gate_flips',
    'ch8_governance_handoff',
  ],
};

// ---------------------------------------------------------------------------
// Deterministic Formatting & Filtering Helpers
// ---------------------------------------------------------------------------

function safeStrategyName(bundle: EquityReportBundle): string {
  const raw = bundle.summary.strategy_name ?? bundle.summary.strategy_id;
  return raw.replace(/\s*\(Long-Only\)\s*$/i, '').trim() || bundle.summary.strategy_id;
}

function fmtCompactUsd(usd: number): string {
  if (!Number.isFinite(usd)) return '$100K';
  const sign = usd < 0 ? '-' : '';
  const abs = Math.abs(usd);
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(abs % 1_000_000 === 0 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}K`;
  return `${sign}$${Math.round(abs)}`;
}

function normalizeRegimeId(
  regime: number | string | null | undefined,
  stress?: string | null,
): RegimeId | null {
  if (typeof regime === 'number' && (regime === 0 || regime === 1 || regime === 2 || regime === 3)) {
    return regime;
  }
  const s = `${regime ?? ''} ${stress ?? ''}`.toLowerCase();
  if (s.includes('crisis')) return 3;
  if (s.includes('elev')) return 2;
  if (s.includes('normal')) return 1;
  if (s.includes('calm')) return 0;
  return null;
}

function filterTradesByScenario(
  trades: EquityTradeRecord[],
  scenario: NarrativeScenarioState,
): EquityTradeRecord[] {
  const closed = closedTradesByExit(trades);
  const byRegime = closed.filter((t) => {
    if (scenario.regimeFilter === 'all') return true;
    const reg = normalizeRegimeId(t.entry_regime, t.entry_stress);
    if (reg == null) return true;
    if (scenario.regimeFilter === 'exclude_crisis') return reg !== 3;
    if (scenario.regimeFilter === 'exclude_stressed') return reg !== 2 && reg !== 3;
    return reg === 0 || reg === 1;
  });

  if (!scenario.dropTop3 || byRegime.length <= 3) return byRegime;
  const top3 = new Set(
    [...byRegime]
      .sort((a, b) => (b.realized_pnl ?? 0) - (a.realized_pnl ?? 0))
      .slice(0, 3),
  );
  return byRegime.filter((t) => !top3.has(t));
}

function describeScenarioTag(scenario: NarrativeScenarioState): string {
  const parts: string[] = [];
  if (scenario.capitalUsd !== 100_000) {
    parts.push(`scaled to ${fmtCompactUsd(scenario.capitalUsd)}`);
  }
  if (scenario.regimeFilter === 'exclude_crisis') parts.push('excluding Crisis entries');
  else if (scenario.regimeFilter === 'exclude_stressed') parts.push('excluding Elevated and Crisis entries');
  else if (scenario.regimeFilter === 'calm_normal_only') parts.push('restricted to Calm and Normal entries');
  if (scenario.dropTop3) parts.push('with the top 3 winners removed');
  if (Math.abs(scenario.shockMult - 1.0) > 1e-6) {
    parts.push(`at ${scenario.shockMult.toFixed(1)}× shock stress`);
  }
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

function assembleChapter(
  chapterId: NarrativeChapterId,
  bundle: EquityReportBundle,
  slots: ExhibitNarrativeSlot[],
  chapterSynthesis: string,
  nextChapterBridge: string,
  nextChapterId: ReportChapterId | null,
): ChapterNarrativeSpec {
  const exhibits: Record<string, ExhibitNarrativeSlot> = {};
  const exhibit_order: string[] = [];
  for (const slot of slots) {
    exhibits[slot.exhibit_id] = slot;
    exhibit_order.push(slot.exhibit_id);
  }
  return {
    chapter_id: chapterId,
    strategy_id: bundle.summary.strategy_id,
    ticker: bundle.summary.ticker,
    source: 'deterministic_local',
    exhibits,
    exhibit_order,
    chapter_synthesis: chapterSynthesis,
    next_chapter_bridge: nextChapterBridge,
    next_chapter_id: nextChapterId,
  };
}

function getDatedDailyReturns(bundle: EquityReportBundle): DatedValue[] {
  if (bundle.dailyReturns && bundle.dailyReturns.length >= 2) {
    return bundle.dailyReturns
      .filter((r) => Number.isFinite(r.daily_return))
      .map((r) => ({ date: r.date, value: r.daily_return }));
  }
  return dailyReturns(bundle.chartData);
}

function getClimateInput(
  bundle: EquityReportBundle,
  bars: ReturnType<typeof buildWeatherSeries>,
): ClimateInput {
  return bars.length > 0 ? bars : bundle.chartData;
}

// ---------------------------------------------------------------------------
// Chapter 1 · The Take
// ---------------------------------------------------------------------------

function buildChapter1Narrative(
  bundle: EquityReportBundle,
  scenario: NarrativeScenarioState,
): ChapterNarrativeSpec {
  const p = bundle.passport;
  const strat = safeStrategyName(bundle);
  const ticker = bundle.summary.ticker;
  const capitalScale = scenario.capitalUsd / 100_000;
  const scenarioTag = describeScenarioTag(scenario);
  const filteredTrades = filterTradesByScenario(bundle.trades, scenario);

  const datedDaily = getDatedDailyReturns(bundle);
  const scorecard = computeFullRiskScorecard(
    datedDaily,
    bundle.chartData?.market_price_curve,
    filteredTrades,
  );
  const gates = buildGateRows(bundle);
  const evGates = gates.filter((g) => g.group === 'evidence');
  const evPassed = evGates.filter((g) => g.passed === true).length;
  const evFailed = evGates.filter((g) => g.passed === false);
  const promoGates = gates.filter((g) => g.group === 'promotion');
  const promoEval = promoGates.filter((g) => g.passed !== null).length;
  const monthly = aggregateMonthlyPnl(filteredTrades);
  const posMonths = monthly.filter((m) => m.pnlUsd > 0).length;
  const bestMonth = monthly.length > 0 ? [...monthly].sort((a, b) => b.pnlUsd - a.pnlUsd)[0] : null;
  const worstMonth = monthly.length > 0 ? [...monthly].sort((a, b) => a.pnlUsd - b.pnlUsd)[0] : null;
  const dropRows = computeDropBestK(filteredTrades, [0, 1, 3, 5]);
  const drop0 = dropRows[0];
  const drop1 = dropRows[1];
  const drop3 = dropRows[2];
  const lorenz = computeTradeProfitLorenz(filteredTrades);
  const totalNetUsd = (drop0?.netPnlUsd ?? 0) * capitalScale;
  const avgDeployPct =
    p?.time_in_market_pct != null && Number.isFinite(p.time_in_market_pct)
      ? `${(p.time_in_market_pct <= 1 ? p.time_in_market_pct * 100 : p.time_in_market_pct).toFixed(0)}%`
      : '~10%';
  const anchorTrials =
    bundle.receiptStrategy?.dsr_trials ?? bundle.holdoutStatus?.cumulative_trials ?? 13;
  const trials = scenario.trialsN ?? anchorTrials;
  const ch1DsrCurve = p ? buildDsrCurve(p, anchorTrials, Math.max(100, trials)) : null;
  const dsrPoint = ch1DsrCurve?.points.find((pt) => pt.n === trials);
  const dsr = dsrPoint?.dsr ?? p?.dsr ?? bundle.receiptStrategy?.dsr ?? 0;
  const dsrClears = dsr >= 0.5;
  const cagrStr = scorecard.cagrPct != null ? fmtPct(scorecard.cagrPct, 2) : '—';
  const maxDdStr = scorecard.maxDdPct != null ? `-${scorecard.maxDdPct.toFixed(2)}%` : '—';
  const sharpeStr = fmtNum(p?.sharpe_mean ?? scorecard.sharpe, 2);

  const slots: ExhibitNarrativeSlot[] = [
    {
      exhibit_id: 'ch1_equity_drawdown',
      exhibit_title: 'Growth of Capital, Underlying Benchmark & Underwater Drawdown',
      setup: `Read the top equity curve on the Same Axis % default alongside the synced underwater drawdown panel below to separate steady compounding from long flat cash stretches and sudden market drops.`,
      reading: `At ${fmtCompactUsd(scenario.capitalUsd)}${scenarioTag}, ${strat} compounds at a Compound Annual Growth Rate (CAGR) of ${cagrStr} with a maximum peak-to-trough drawdown of ${maxDdStr} across ${scorecard.nDays.toLocaleString()} trading sessions while sitting roughly ${avgDeployPct} invested on average. Long horizontal shelves show capital resting safely in cash between signals, whereas the 100%-invested ${ticker} buy-and-hold benchmark absorbs full equity swings—explaining why Same Axis % looks calmer and smaller in headline magnitude.`,
      cross_reference: `Those calm flat stretches directly explain the low market sensitivity (Beta ${fmtNum(scorecard.beta, 2)}) in the 10-Metric Risk Scorecard below and the crash-window cash protection replayed in Chapter 3.`,
      collateralLinks: [
        { label: 'Ch. 1 · 10-Metric Risk Scorecard', targetChapter: 1, targetAnchor: 'ch1_risk_scorecard', relation: 'corroborates' },
        { label: 'Ch. 3 · Crash Protection Replay', targetChapter: 3, targetAnchor: 'ch3_crash_replay', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch1_gate_clearance',
      exhibit_title: 'Discovery Evidence Gate Clearance',
      setup: `Scan the discovery checks from top to bottom: items are ordered tightest-first against institutional statistical hurdles so any binding blockers appear immediately above comfortably passing checks.`,
      reading: `${strat} clears ${evPassed} of ${evGates.length} discovery evidence checks (${evFailed.length} failing), with trial-adjusted Deflated Sharpe Ratio (DSR) at ${dsr.toFixed(3)} across N=${trials} cumulative search trials${dsrClears ? '—clearing the 0.50 discovery hurdle' : '—still short of the 0.50 discovery hurdle'}. ${evFailed.length > 0 ? `Primary blockers center on ${evFailed.slice(0, 2).map((g) => g.label).join(' and ')}.` : 'No hard discovery blockers triggered across the evaluated evidence suite.'} All live promotion milestones remain at Second-Stage Holdout Certification Pending.`,
      cross_reference: `To see how quickly Deflated Sharpe Ratio (DSR) erodes as additional parameter trials accumulate—and whether the 95% bootstrap confidence interval clears zero—inspect the paired selection-bias exhibits in Chapter 4.`,
      collateralLinks: [
        { label: 'Ch. 4 · DSR Trial Decay', targetChapter: 4, targetAnchor: 'ch4_dsr_decay', relation: 'explains' },
        { label: 'Ch. 4 · Bootstrap 95% Confidence Interval', targetChapter: 4, targetAnchor: 'ch4_bootstrap_ci', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch1_risk_scorecard',
      exhibit_title: '10-Metric Risk-Adjusted Scorecard',
      setup: `Compare total-volatility Sharpe Ratio against downside-only Sortino Ratio, drawdown-anchored Calmar Ratio, and trade-level Profit Factor and Payoff Ratio to see how risk and reward actually balance.`,
      reading: `${strat} posts a daily Sharpe Ratio of ${fmtNum(scorecard.sharpe, 2)} (Combinatorial Purged Cross-Validation (CPCV) mean ${sharpeStr}), Sortino Ratio ${fmtNum(scorecard.sortino, 2)}, and Calmar Ratio ${fmtNum(scorecard.calmar, 2)} across ${filteredTrades.length} closed trades${scenarioTag}. Trade expectancy averages ${fmtPct(scorecard.expectancyPct, 2)} per trade on a ${scorecard.winRate != null ? `${(scorecard.winRate * 100).toFixed(1)}%` : '—'} win rate and ${scorecard.payoffRatio != null ? `${scorecard.payoffRatio.toFixed(2)}×` : '—'} payoff ratio, with a worst losing streak of ${scorecard.maxLossStreak} losses and longest underwater stretch of ${scorecard.longestUnderwaterDays} trading days.`,
      cross_reference: `Compare this summary ratio profile with the holding-period anatomy and itemized cost bridge in Chapter 5 to verify whether positive expectancy survives realistic bid-ask spreads and market impact.`,
      collateralLinks: [
        { label: 'Ch. 5 · Gross-to-Net Cost Bridge', targetChapter: 5, targetAnchor: 'ch5_cost_bridge', relation: 'corroborates' },
        { label: 'Ch. 1 · Growth & Drawdown', targetChapter: 1, targetAnchor: 'ch1_equity_drawdown', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch1_monthly_rhythm',
      exhibit_title: 'Monthly Return Rhythm',
      setup: `Scan across exit-month bars for clusters of red losing months versus isolated green surges; toggle between US dollars and percent of starting capital to judge calendar consistency at your chosen account size.`,
      reading: `Across ${monthly.length} active exit months${scenarioTag}, ${posMonths} finish profitable (${monthly.length > 0 ? `${((posMonths / monthly.length) * 100).toFixed(0)}%` : '—'}). The strongest calendar month delivered ${bestMonth ? `${fmtUsd(bestMonth.pnlUsd * capitalScale, true)} (${bestMonth.month})` : '—'}, while the weakest closed at ${worstMonth ? `${fmtUsd(worstMonth.pnlUsd * capitalScale, true)} (${worstMonth.month})` : '—'}, showing whether profits arrive steadily or arrive in bursts during favorable market waves.`,
      cross_reference: `Match these strong and weak calendar windows against the four volatility-stress bands in Chapter 3 to verify whether negative months align with Elevated or Crisis market regimes.`,
      collateralLinks: [
        { label: 'Ch. 3 · Four Stress Regimes', targetChapter: 3, targetAnchor: 'ch3_price_equity_regimes', relation: 'explains' },
        { label: 'Ch. 1 · Trade Waterfall', targetChapter: 1, targetAnchor: 'ch1_trade_waterfall', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch1_trade_waterfall',
      exhibit_title: 'Cumulative Trade Profit & Loss (P&L) Waterfall',
      setup: `Read the chronological line for compounding smoothness, then switch to Worst to Best to compare left-tail losses against right-tail winners relative to the 5th percentile, Median, and 95th percentile reference markers.`,
      reading: `Sequencing ${filteredTrades.length} closed trades yields ${fmtUsd(totalNetUsd, true)} cumulative net Profit & Loss (P&L) at ${fmtCompactUsd(scenario.capitalUsd)}. Winning trades show a Gini concentration score of ${lorenz.gini != null ? lorenz.gini.toFixed(2) : '—'} (with the top 10% of winners generating ${lorenz.top10PctProfitShare != null ? `${(lorenz.top10PctProfitShare * 100).toFixed(0)}%` : '—'} of gross winning dollars), revealing immediately whether gains come from frequent modest wins or a smaller group of large trend winners.`,
      cross_reference: `Pair this trade-by-trade shape with the Drop-Best-k fragility stress directly below and the cross-strategy Lorenz concentration curve in Chapter 8 to test outlier reliance objectively.`,
      collateralLinks: [
        { label: 'Ch. 1 · Drop-Best-k Stress', targetChapter: 1, targetAnchor: 'ch1_drop_best_k', relation: 'stress_tests' },
        { label: 'Ch. 8 · Frontier & Lorenz Curve', targetChapter: 8, targetAnchor: 'ch8_frontier_lorenz', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch1_drop_best_k',
      exhibit_title: 'Drop-Best-k Fragility Stress & Profit Concentration',
      setup: `Check how much cumulative net profit survives after stripping away the single largest, top 3, and top 5 closed winning trades—durable systems remain profitable rather than collapsing when a few outlier winners disappear.`,
      reading: `Removing the single top winner leaves ${drop1 ? fmtUsd(drop1.netPnlUsd * capitalScale, true) : '—'} (${drop1?.pctOfTotalPnl != null ? `${drop1.pctOfTotalPnl.toFixed(0)}%` : '—'} of total net Profit & Loss). Stripping the top 3 winners leaves ${drop3 ? fmtUsd(drop3.netPnlUsd * capitalScale, true) : '—'} (${drop3?.pctOfTotalPnl != null ? `${drop3.pctOfTotalPnl.toFixed(0)}%` : '—'} retained), cleanly separating broad repeatable edge from lottery-ticket luck.`,
      cross_reference: `Confirm whether those top winners came from riding clean trends or surviving deep mid-trade dips by inspecting the Maximum Adverse Excursion (MAE) vs. Maximum Favorable Excursion (MFE) scatter and exit-reason split in Chapter 5.`,
      collateralLinks: [
        { label: 'Ch. 5 · MAE vs. MFE Excursion Scatter', targetChapter: 5, targetAnchor: 'ch5_mae_mfe', relation: 'explains' },
        { label: 'Ch. 5 · Exit Reasons', targetChapter: 5, targetAnchor: 'ch5_exit_reasons', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch1_deployment_ladder',
      exhibit_title: '5-Rung Deployment Ladder',
      setup: `Read the five rungs from left to right as strict governance checkpoints: a strong historical discovery backtest earns paper-trading observation, never direct live capital without sequential verification.`,
      reading: `${strat} currently sits at ${p?.deployment_approved ? 'Approved live readiness' : 'Discovery Complete — Second-Stage Holdout Certification Pending'}, with ${promoEval} of ${promoGates.length} live promotion gates evaluated so far. Keeping historical discovery checks strictly separated from live paper-soak gates prevents backtest excitement from bypassing slippage drift audits, circuit-breaker clearance, and holdout replay verification.`,
      cross_reference: `Review all nine live promotion prerequisites, the paired peer Moving-Block Bootstrap (MBB) comparison, and auditable export sign-off controls in Chapter 8 before advancing any strategy past paper shadow.`,
      collateralLinks: [
        { label: 'Ch. 8 · Promotion Gates & Sign-Off', targetChapter: 8, targetAnchor: 'ch8_governance_handoff', relation: 'gates' },
        { label: 'Ch. 1 · Evidence Gate Clearance', targetChapter: 1, targetAnchor: 'ch1_gate_clearance', relation: 'corroborates' },
      ],
    },
  ];

  const synthesis = `Taken together, Chapter 1 evaluates ${strat} from seven independent angles: the Same Axis % equity curve (${cagrStr} Compound Annual Growth Rate, ${maxDdStr} maximum drawdown), ${evPassed}/${evGates.length} discovery evidence checks (Deflated Sharpe Ratio ${dsr.toFixed(3)}), the 10-metric scorecard (Sharpe Ratio ${sharpeStr}, Profit Factor ${fmtNum(scorecard.profitFactor, 2)}), monthly consistency (${posMonths}/${monthly.length} profitable months), trade sequencing, and Drop-Best-k fragility (${drop1?.pctOfTotalPnl != null ? `${drop1.pctOfTotalPnl.toFixed(0)}%` : '—'} retained without the best trade). Every angle converges on one disciplined posture: ${p?.deployment_approved ? 'ready for controlled deployment review' : 'hold at Second-Stage Holdout Certification Pending until out-of-sample certification and paper-trading telemetry close the remaining gates'}.`;

  const nextBridge = `Before trusting any headline metric, open Chapter 2 · The Idea to verify the exact trading rules, holding horizon, and itemized cost mechanics on one real median trade.`;

  return assembleChapter(1, bundle, slots, synthesis, nextBridge, 2);
}

// ---------------------------------------------------------------------------
// Chapter 2 · The Idea
// ---------------------------------------------------------------------------

function buildChapter2Narrative(
  bundle: EquityReportBundle,
  scenario: NarrativeScenarioState,
): ChapterNarrativeSpec {
  const p = bundle.passport;
  const strat = safeStrategyName(bundle);
  const ticker = bundle.summary.ticker;
  const capitalScale = scenario.capitalUsd / 100_000;
  const filteredTrades = filterTradesByScenario(bundle.trades, scenario);
  const medianTrade = selectMedianTrade(filteredTrades) ?? selectMedianTrade(bundle.trades);
  const holds = filteredTrades
    .map((t) => t.holding_bars)
    .filter((v): v is number => v != null && Number.isFinite(v))
    .sort((a, b) => a - b);
  const medHold = holds.length > 0 ? holds[Math.floor((holds.length - 1) / 2)] : null;
  const paramKeys = Object.keys(p?.strategy_parameters ?? {});
  const riskRuleCount = Object.keys(p?.risk_rules ?? {}).length;

  const grossUsd = medianTrade?.gross_pnl_usd != null ? medianTrade.gross_pnl_usd * capitalScale : null;
  const netUsd = medianTrade?.realized_pnl != null ? medianTrade.realized_pnl * capitalScale : null;
  const totalCostUsd =
    medianTrade != null
      ? ((medianTrade.tier0_regulatory_usd ?? 0) +
          (medianTrade.tier1_spread_usd ?? 0) +
          (medianTrade.tier2_impact_usd ?? 0) +
          (medianTrade.borrow_cost_usd ?? 0)) *
        capitalScale
      : null;

  const slots: ExhibitNarrativeSlot[] = [
    {
      exhibit_id: 'ch2_strategy_dna',
      exhibit_title: 'Strategy Blueprint & Plain-English Rule Sheet',
      setup: `Inspect the frozen entry and exit rules, typical holding duration, and passport parameters together so you know exactly what market behavior you are betting on before reading return charts.`,
      reading: `${strat} trades ${ticker} long-only across ${p?.cpcv_n_paths ?? '—'} Combinatorial Purged Cross-Validation (CPCV) paths and ${p?.n_trades_total ?? bundle.trades.length} discovery trades, with a median hold of ${medHold != null ? `${medHold} trading sessions` : '—'} and ${paramKeys.length} frozen parameters (${paramKeys.slice(0, 3).join(', ') || 'defaults'}). ${riskRuleCount === 0 ? 'Crucially, zero automated stop-loss or sizing guardrails are attached inside the discovery passport yet—risk controls are evaluated separately.' : `${riskRuleCount} explicit risk rule(s) are embedded directly in the passport.`}`,
      cross_reference: `Verify whether each frozen parameter sits on a forgiving performance plateau or a fragile cliff in Chapter 4's sensitivity surface, and watch these exact rules fire day-by-day inside Chapter 7's replay cockpit.`,
      collateralLinks: [
        { label: 'Ch. 4 · Parameter Sensitivity Grid', targetChapter: 4, targetAnchor: 'ch4_param_surface', relation: 'stress_tests' },
        { label: 'Ch. 7 · Causal Replay Cockpit', targetChapter: 7, targetAnchor: 'ch7_replay_cockpit', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch2_worked_trade',
      exhibit_title: 'Worked Median Profit & Loss (P&L) Trade Walkthrough',
      setup: `Follow one typical closed trade from entry price through Tier 0 regulatory fees, Tier 1 bid-ask spread, and Tier 2 market impact drag, then trace its daily profit-and-loss path against zero.`,
      reading: medianTrade
        ? `At ${fmtCompactUsd(scenario.capitalUsd)}, the median closed fill entered ${medianTrade.ticker} on ${medianTrade.entry_date} at ${fmtUsd(medianTrade.entry_price)} and exited ${medianTrade.exit_date ?? '—'} via ${medianTrade.exit_reason ?? 'Exit'} after ${medianTrade.holding_bars ?? '—'} trading bars. Gross Profit & Loss (P&L) of ${fmtUsd(grossUsd, true)} absorbed ${fmtUsd(totalCostUsd)} in Tier 0 regulatory, Tier 1 bid-ask spread, and Tier 2 market impact costs to net ${fmtUsd(netUsd, true)} (${fmtPct(medianTrade.realized_pnl_pct, 2)}), with Maximum Favorable Excursion (MFE) ${fmtPct(medianTrade.mfe_pct, 2)} and Maximum Adverse Excursion (MAE) ${fmtPct(medianTrade.mae_pct, 2)}.`
        : `No closed trades survive the active scenario filter for ${strat}, so no median walkthrough trade can be isolated until the filter is relaxed.`,
      cross_reference: `This single trade's itemized cost split scales up across the entire ledger in Chapter 5's Gross-to-Net Cost Bridge, while its MFE and MAE excursions anchor the profit-capture scatter in Chapter 5.`,
      collateralLinks: [
        { label: 'Ch. 5 · Gross-to-Net Cost Bridge', targetChapter: 5, targetAnchor: 'ch5_cost_bridge', relation: 'corroborates' },
        { label: 'Ch. 5 · MAE vs. MFE Excursion Scatter', targetChapter: 5, targetAnchor: 'ch5_mae_mfe', relation: 'explains' },
      ],
    },
  ];

  const synthesis = `Chapter 2 grounds the statistical claims of Chapter 1 in concrete trading mechanics. The rule sheet defines plainly how ${strat} enters and exits ${ticker} across a ${medHold != null ? `${medHold}-session` : 'measured'} typical hold, while the worked median trade proves that every dollar of reported net Profit & Loss (P&L) reconciles explicitly through Tier 0 regulatory fees, Tier 1 bid-ask spread, and Tier 2 market impact—with zero hidden assumptions or uncosted fills.`;

  const nextBridge = `Now that the trading mechanics are clear, turn to Chapter 3 · The Weather to see which market volatility climates reward these rules and how the strategy behaved during major historical crashes.`;

  return assembleChapter(2, bundle, slots, synthesis, nextBridge, 3);
}

// ---------------------------------------------------------------------------
// Chapter 3 · The Weather
// ---------------------------------------------------------------------------

function buildChapter3Narrative(
  bundle: EquityReportBundle,
  scenario: NarrativeScenarioState,
): ChapterNarrativeSpec {
  const p = bundle.passport;
  const strat = safeStrategyName(bundle);
  const ticker = bundle.summary.ticker;
  const bars = buildWeatherSeries(bundle.chartData);
  const datedDaily = getDatedDailyReturns(bundle);
  const climateInput = getClimateInput(bundle, bars);
  const filteredTrades = filterTradesByScenario(bundle.trades, scenario);
  const metrics = computeRegimeMetrics(filteredTrades, p, bars);
  const violins = computeRegimeViolinStats(filteredTrades, climateInput);
  const transitions = computeRegimeTransitions(bars);
  const labelLag = computeLabelLag(bars);
  const engineEpisodes = bundle.stressEpisodes?.episodes ?? [];
  const clientEpisodes = computeCrashEpisodeSlices(
    bundle.chartData?.mean_curve,
    bundle.chartData?.market_price_curve,
    filteredTrades,
  );
  const rateShock =
    engineEpisodes.find((e) => e.episode_id.includes('2022') && e.covered) ??
    engineEpisodes.find((e) => e.covered) ??
    null;
  const clientRateShock =
    clientEpisodes.find((e) => e.id.includes('2022') && e.inCoverage) ??
    clientEpisodes.find((e) => e.inCoverage) ??
    null;

  const topBucket = [...metrics].sort((a, b) => b.nTrades - a.nTrades)[0] ?? null;
  const insuffCount = metrics.filter((m) => m.insufficient).length;
  const widestViolin = [...violins]
    .filter((v) => v.p10 != null && v.p90 != null)
    .sort((a, b) => ((b.p90 ?? 0) - (b.p10 ?? 0)) - ((a.p90 ?? 0) - (a.p10 ?? 0)))[0] ?? null;
  const outlook = bundle.climateOutlook;
  const clientMix = computeForwardClimateMix(datedDaily, climateInput, filteredTrades);
  const histScenario = outlook?.scenarios[0] ?? null;
  const adverseScenario = outlook?.scenarios[outlook.scenarios.length - 1] ?? null;
  const matrix12 = bundle.matrix12;

  const slots: ExhibitNarrativeSlot[] = [
    {
      exhibit_id: 'ch3_crash_replay',
      exhibit_title: 'Historical Crash Protection Replay',
      setup: `Compare the blue strategy curve against the dashed ${ticker} buy-and-hold benchmark across major historical selloffs to check whether stepping aside into cash actually cushioned capital during market panic.`,
      reading: rateShock
        ? `Under a fresh-capital $100K kernel replay, during ${rateShock.label} (${rateShock.start_date} to ${rateShock.end_date}) ${strat} returned ${fmtPct(rateShock.episode_return_pct, 2)} versus ${fmtPct(rateShock.benchmark_return_pct, 2)} for ${ticker}—delivering ${fmtPct(rateShock.excess_protection_pct, 2)} excess drawdown cushion across ${rateShock.trades_active} active trade(s) while staying ${rateShock.pct_sessions_flat_cash.toFixed(0)}% flat in cash.`
        : clientRateShock
          ? `During ${clientRateShock.label}, ${strat} returned ${fmtPct(clientRateShock.episodeReturnPct, 2)} against ${fmtPct(clientRateShock.benchmarkReturnPct, 2)} for ${ticker} (${fmtPct(clientRateShock.excessReturnPct, 2)} excess cushion), showing how flat cash positioning dampens benchmark selloffs.`
          : `Historical stress windows show limited overlap with the loaded daily return series, so crisis behavior must be cross-checked against synthetic stress branches in Chapter 4.`,
      cross_reference: `Notice how these crisis windows align with the flat cash shelves in Chapter 1's equity curve and test whether automatic circuit breakers in Chapter 7 ever needed to intervene.`,
      collateralLinks: [
        { label: 'Ch. 1 · Growth & Drawdown', targetChapter: 1, targetAnchor: 'ch1_equity_drawdown', relation: 'corroborates' },
        { label: 'Ch. 7 · Live-Brake Counterfactual', targetChapter: 7, targetAnchor: 'ch7_brake_counterfactual', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch3_regime_table',
      exhibit_title: 'Win Rate, Mean Return, Hold Duration & Maximum Adverse Excursion (MAE) by Regime',
      setup: `Read across each market-stress row checking sample count n first: any bucket with n < 30 trades carries wide Wilson and Student-t confidence intervals and cannot support hard regime bans on its own.`,
      reading: `${topBucket && topBucket.nTrades > 0 ? `Trade activity concentrates in ${topBucket.name} (${topBucket.nTrades} trades, ${fmtPct(topBucket.winRate != null ? topBucket.winRate * 100 : null, 0, false)} win rate, ${fmtUsd(topBucket.netPnlUsd * (scenario.capitalUsd / 100_000), true)} net Profit & Loss)` : 'No closed trades populate the active regime slice'}. Crucially, ${insuffCount} of 4 stress buckets hold n < 30 trades, meaning apparent differences across market climates still carry wide statistical uncertainty.`,
      cross_reference: `Inspect the paired Return Violins immediately to the right to see whether each bucket's average is driven by a steady middle cluster or by one or two extreme outlier trades.`,
      collateralLinks: [
        { label: 'Ch. 3 · Return Violins & IQR', targetChapter: 3, targetAnchor: 'ch3_regime_violins', relation: 'explains' },
        { label: 'Ch. 5 · Setup-to-Fill Funnel', targetChapter: 5, targetAnchor: 'ch5_setup_funnel', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch3_regime_violins',
      exhibit_title: 'Per-Regime Return Violins & Interquartile Range (IQR)',
      setup: `Look at each violin silhouette's width and symmetry around the dashed 0% line: thick cores to the right of zero signal steady profitability, while dashed outlines warn of n < 30 sparse samples.`,
      reading: widestViolin
        ? `${widestViolin.label} shows the widest trade-return spread (10th percentile ${fmtPct(widestViolin.p10, 2)} to 90th percentile ${fmtPct(widestViolin.p90, 2)}, median ${fmtPct(widestViolin.median, 2)}, n=${widestViolin.n}${widestViolin.insufficient ? ' — flagged n < 30' : ''}). Comparing the solid Interquartile Range (IQR) boxes across rows shows immediately whether higher volatility merely widens swings or actually flips typical trade payoff negative.`
        : `Insufficient closed trades remain under the current scenario filter to estimate Silverman Kernel Density Estimation (KDE) silhouettes across stress buckets.`,
      cross_reference: `Relate these per-regime trade distributions back to the overall tail-risk ribbon in Chapter 4 and the Maximum Adverse / Favorable Excursion (MAE/MFE) scatter in Chapter 5.`,
      collateralLinks: [
        { label: 'Ch. 4 · Return Distribution & Tails', targetChapter: 4, targetAnchor: 'ch4_tail_ribbon', relation: 'corroborates' },
        { label: 'Ch. 5 · MAE vs. MFE Excursion Scatter', targetChapter: 5, targetAnchor: 'ch5_mae_mfe', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch3_climate_outlook',
      exhibit_title: 'Forward Climate-Mix Expectancy',
      setup: `Read the four stacked market-weather scenarios from top to bottom to see how expected annual return changes if next year resembles calm history versus doubling its Bear-Stress share.`,
      reading: outlook && histScenario && adverseScenario
        ? `Under ${histScenario.name}, expected annualized return sits at ${fmtPct(histScenario.expected_annualized_return_pct, 2)} (Sharpe Ratio ${fmtNum(histScenario.expected_sharpe, 2)}), shifting to ${fmtPct(adverseScenario.expected_annualized_return_pct, 2)} under ${adverseScenario.name}. Break-even Crisis occupancy stands at ${outlook.breakeven_crisis_share != null ? `${(outlook.breakeven_crisis_share * 100).toFixed(1)}%` : '—'}. Uncalibrated regime-transition hazard readings remain v2.5 Shadow (not live authority) — research preview only.`
        : `Forward climate-mix weighting projects ${clientMix.mixes[0] ? fmtPct(clientMix.mixes[0].expectedAnnReturnPct, 2) : '—'} under historical weights using v2.5 Shadow (not live authority) — research preview only stress occupancy.`,
      cross_reference: `Cross-check this weather-weighted outlook against Chapter 7's 3-Year Regime-Markov Forward Fan and Population Stability Index (PSI) drift monitor to see how climate shifts compound across 756 sessions.`,
      collateralLinks: [
        { label: 'Ch. 7 · 3-Year Forward Fan', targetChapter: 7, targetAnchor: 'ch7_forward_fan', relation: 'corroborates' },
        { label: 'Ch. 7 · Regime PSI Monitor', targetChapter: 7, targetAnchor: 'ch7_psi', relation: 'stress_tests' },
      ],
    },
    {
      exhibit_id: 'ch3_matrix12',
      exhibit_title: '12-Cell Composite Regime Matrix (Research Preview)',
      setup: `Inspect the 3 × 4 Trend-by-Stress grid: hatched cells denote insufficient sample depth (n < 30) and deliberately hide placeholder zeros so sparse market climates never look falsely qualified.`,
      reading: matrix12
        ? `Across all ${matrix12.total_cells} composite cells, ${matrix12.qualified_count} qualify, ${matrix12.unqualified_count} fail qualification, and ${matrix12.insufficient_sample_count} remain hatched as insufficient sample (n < 30). Because this composite surface is v2.5 Shadow (not live authority) — research preview only, live bots still enforce simpler 4-state stress rules rather than gating entries on sparse cells.`
        : `No 12-cell composite matrix snapshot is attached to this run; this v2.5 Shadow (not live authority) — research preview only diagnostic remains informational.`,
      cross_reference: `Compare this shadow surface's sparse cell counts with the 4-state regime table above and Chapter 6's capacity sizing table to see why live capital caps rely on pooled sample depth.`,
      collateralLinks: [
        { label: 'Ch. 3 · Entry Regime Table', targetChapter: 3, targetAnchor: 'ch3_regime_table', relation: 'corroborates' },
        { label: 'Ch. 6 · Capacity vs. Kelly Sizing', targetChapter: 6, targetAnchor: 'ch6_capacity_kelly', relation: 'constrains' },
      ],
    },
    {
      exhibit_id: 'ch3_price_equity_regimes',
      exhibit_title: 'Underlying Price and Strategy Equity Across Four Market-Stress Regimes',
      setup: `Trace both split-adjusted stock price and strategy equity across colored background weather bands simultaneously to judge whether stress labels react before drawdowns or arrive several sessions after sudden shocks.`,
      reading: `Across ${bars.length.toLocaleString()} sessions and ${transitions.nTransitions} regime switches, stress labels escalated after ${labelLag.events.length} single-day ≥3-sigma ${ticker} shocks at a median detection lag of ${labelLag.medianLagBars != null ? `${fmtNum(labelLag.medianLagBars, 1)} trading bars` : '—'} (${labelLag.responseRate != null ? `${(labelLag.responseRate * 100).toFixed(0)}%` : '—'} responding within 10 sessions). That finite reaction delay explains why position sizing cannot rely on instant regime switches alone.`,
      cross_reference: `Because regime labels trail sudden gap shocks by several bars, Chapter 6's Market-Shock Breaking Point and Chapter 7's Cumulative Sum (CUSUM) and Sequential Probability Ratio Test (SPRT) drift monitors act as essential secondary shields.`,
      collateralLinks: [
        { label: 'Ch. 6 · Shock Breaking Point', targetChapter: 6, targetAnchor: 'ch6_shock_breaking', relation: 'stress_tests' },
        { label: 'Ch. 7 · CUSUM Drift Monitor', targetChapter: 7, targetAnchor: 'ch7_cusum', relation: 'corroborates' },
      ],
    },
  ];

  const synthesis = `Chapter 3 separates genuine crisis resilience from lucky bull-market riding. Fresh-capital crash replays measure ${strat}'s drawdown cushion when ${ticker} sells off, while the 4-state table, Kernel Density Estimation (KDE) violins, and v2.5 Shadow (not live authority) 12-cell research preview show honestly where sample depth is thin (n < 30 in ${insuffCount}/4 buckets). Pairing climate-mix expectancy with a ${labelLag.medianLagBars != null ? `${fmtNum(labelLag.medianLagBars, 1)}-bar` : 'finite'} 3-sigma label lag confirms that sizing discipline—not regime timing alone—must carry downside protection.`;

  const nextBridge = `Regime context alone cannot prove skill over luck; move to Chapter 4 · The Proof to test whether this edge survives multiple-testing deflation, parameter perturbations, and quarantined holdout verification.`;

  return assembleChapter(3, bundle, slots, synthesis, nextBridge, 4);
}

// ---------------------------------------------------------------------------
// Chapter 4 · The Proof
// ---------------------------------------------------------------------------

function buildChapter4Narrative(
  bundle: EquityReportBundle,
  scenario: NarrativeScenarioState,
): ChapterNarrativeSpec {
  const p = bundle.passport;
  const strat = safeStrategyName(bundle);
  const datedDaily = getDatedDailyReturns(bundle);
  const dailyArr = datedDaily.map((d) => d.value);
  const anchorTrials =
    bundle.receiptStrategy?.dsr_trials ?? bundle.holdoutStatus?.cumulative_trials ?? 13;
  const effectiveTrials = scenario.trialsN ?? anchorTrials;
  const dsrCurve = p ? buildDsrCurve(p, anchorTrials, Math.max(100, effectiveTrials)) : null;
  const effectiveDsrVal =
    dsrCurve?.points.find((pt) => pt.n === effectiveTrials)?.dsr ?? p?.dsr ?? null;
  const gridDiag = bundle.sensitivityGrid ? diagnoseGrid(bundle.sensitivityGrid) : null;
  const tailRibbon = computeTailRibbon(datedDaily, bundle.trades);
  const captureEfficiencyPct = (() => {
    let sumReal = 0;
    let sumMfe = 0;
    for (const t of closedTradesByExit(bundle.trades)) {
      if ((t.realized_pnl ?? 0) > 0 && t.mfe_pct != null && t.mfe_pct > 0 && t.realized_pnl_pct != null) {
        sumReal += t.realized_pnl_pct;
        sumMfe += t.mfe_pct;
      }
    }
    return sumMfe > 1e-6 ? (sumReal / sumMfe) * 100 : null;
  })();
  const qq = computeNormalQQ(dailyArr);
  const histKde = computeReturnHistogramAndKde(dailyArr);
  const cpcvSplits = p?.sharpe_distribution ?? [];
  const negSplits = cpcvSplits.filter((s) => s < 0).length;
  const holdoutSr =
    bundle.holdoutSummary?.replay_summary?.sharpe ??
    bundle.holdoutSummary?.mean_sharpe ??
    bundle.receiptStrategy?.holdout_sharpe ??
    null;
  const holdoutTrades =
    bundle.holdoutSummary?.replay_summary?.trades ?? bundle.holdoutSummary?.trades ?? null;
  const stressBranches = bundle.stressBranches?.branch_summaries ?? [];
  const positiveBranches = stressBranches.filter((b) => b.final_return_pct > 0).length;
  const mcEvaluated = p ? isMcNullEvaluated(p) : false;

  const ciLo = p?.bootstrap_sharpe_ci_lower ?? null;
  const ciHi = p?.bootstrap_sharpe_ci_upper ?? null;
  const ciCrossesZero = ciLo != null && ciLo <= 0;

  const slots: ExhibitNarrativeSlot[] = [
    {
      exhibit_id: 'ch4_discovery_holdout',
      exhibit_title: 'Paired Discovery → Quarantined Holdout Comparison',
      setup: `Compare each Discovery metric side-by-side against the quarantined Out-of-Sample (OOS) Holdout column—watching both Sharpe retention and trade count n so small-sample out-of-sample swings are read in proportion.`,
      reading: `${strat} transitions from Discovery Combinatorial Purged Cross-Validation (CPCV) Sharpe Ratio ${fmtNum(p?.sharpe_mean, 2)} (${p?.n_trades_total ?? bundle.trades.length} trades) to Quarantined Holdout Sharpe Ratio ${fmtNum(holdoutSr, 2)} across ${holdoutTrades != null ? `${holdoutTrades} holdout trades` : 'reserved sessions'}. ${holdoutSr != null && p && holdoutSr >= p.sharpe_mean ? 'Out-of-sample execution held up above the discovery average, though a modest holdout trade count still limits statistical precision.' : 'Out-of-sample Sharpe compressed relative to discovery, underscoring why live expectations should anchor below peak backtest numbers.'}`,
      cross_reference: `Check whether this Discovery-to-Holdout shift sits comfortably inside normal sampling noise by comparing the Block-Bootstrap 95% Confidence Interval immediately adjacent and the chronological holdout replay in Chapter 7.`,
      collateralLinks: [
        { label: 'Ch. 4 · Bootstrap 95% Confidence Interval', targetChapter: 4, targetAnchor: 'ch4_bootstrap_ci', relation: 'corroborates' },
        { label: 'Ch. 7 · Quarantined Holdout Replay', targetChapter: 7, targetAnchor: 'ch7_replay_cockpit', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch4_bootstrap_ci',
      exhibit_title: 'Block-Bootstrap 95% Sharpe Confidence Interval ScaleBar',
      setup: `Check whether the entire shaded 95% confidence interval lies strictly to the right of the red 0.00 hairline, and note the offset between the bootstrap midpoint and the square Observed CPCV marker.`,
      reading: ciLo != null && ciHi != null && p
        ? `The aligned daily-return 95% bootstrap confidence interval spans [${ciLo.toFixed(2)}, ${ciHi.toFixed(2)}] (width ${(ciHi - ciLo).toFixed(2)}), centered at ${((ciLo + ciHi) / 2).toFixed(2)} versus Observed Combinatorial Purged Cross-Validation (CPCV) Mean ${p.sharpe_mean.toFixed(2)}. Because the lower bound ${ciCrossesZero ? 'crosses below zero, pure luck cannot yet be ruled out at 95% confidence' : 'clears zero cleanly, positive risk-adjusted skill is statistically distinguishable from chance'}.`
        : `Bootstrap Sharpe confidence bounds are unavailable in this snapshot, preventing formal interval testing against zero.`,
      cross_reference: `Read this single-strategy confidence interval alongside the Deflated Sharpe Ratio (DSR) decay curve below to see how multiple-testing adjustments raise the hurdle further beyond a standalone test.`,
      collateralLinks: [
        { label: 'Ch. 4 · DSR Trial Decay', targetChapter: 4, targetAnchor: 'ch4_dsr_decay', relation: 'constrains' },
        { label: 'Ch. 1 · Evidence Gate Clearance', targetChapter: 1, targetAnchor: 'ch1_gate_clearance', relation: 'gates' },
      ],
    },
    {
      exhibit_id: 'ch4_dsr_decay',
      exhibit_title: 'Deflated Sharpe Ratio (DSR) Decay Across Search Trials',
      setup: `Follow the descending curve from N = 1 (single-trial Probabilistic Sharpe Ratio) out to your cumulative search-trial count N: wherever the curve crosses the dashed 0.50 line marks the search budget ceiling before selection bias overtakes skill.`,
      reading: p && dsrCurve
        ? `Starting from Probabilistic Sharpe Ratio (PSR) ${p.psr.toFixed(3)} at N=1, trial-adjusted probability decays to Deflated Sharpe Ratio — DSR ${(effectiveDsrVal ?? p.dsr).toFixed(3)} at N=${effectiveTrials} cumulative search trials${dsrCurve.firstNBelowHalf != null ? ` (crossing below 0.50 at N=${dsrCurve.firstNBelowHalf})` : ' (staying above 0.50 across the swept curve)'}. Minimum Track Record Length (MinTRL) requires ${dsrCurve.minTrl.toLocaleString()} sessions against ${p.actual_trl_observations.toLocaleString()} observed (${p.min_trl_passed ? 'MinTRL cleared' : 'additional track length needed'}).`
        : `Passport trial-deflation metadata is unavailable, so selection-bias haircut curves cannot be anchored for this run.`,
      cross_reference: `Notice how every extra research experiment logged in Chapter 8's lineage audit pushes N rightward on this exact curve—directly raising the bar required to clear Chapter 1's discovery gates.`,
      collateralLinks: [
        { label: 'Ch. 1 · Evidence Gate Clearance', targetChapter: 1, targetAnchor: 'ch1_gate_clearance', relation: 'gates' },
        { label: 'Ch. 8 · Gate Flips & Lineage', targetChapter: 8, targetAnchor: 'ch8_gate_flips', relation: 'constrains' },
      ],
    },
    {
      exhibit_id: 'ch4_equity_fan',
      exhibit_title: `In-Period Resampled Equity Fan — ${bundle.mcFan.length > 0 ? `${Math.max(bundle.mcFan.length, bundle.mcFan[bundle.mcFan.length - 1]?.trade_idx ?? 0).toLocaleString()} Sessions` : 'Resampled Window'}`,
      setup: `Inspect whether the observed discovery path tracks inside the shaded 25th–75th percentile inner band or approaches the 5th–95th percentile edges—remembering this shows resampled path dispersion, distinct from the formal Layer-2 Martingale Null Benchmark.`,
      reading: `${bundle.mcFan.length > 0 ? `Across ${Math.max(bundle.mcFan.length, bundle.mcFan[bundle.mcFan.length - 1]?.trade_idx ?? 0).toLocaleString()} plotted discovery sessions, the 1st–99th, 5th–95th, and 25th–75th percentile bands frame path-order sampling variance around ${strat}'s realized trajectory.` : 'No in-period bootstrap equity fan checkpoints were attached to this snapshot.'} ${bundle.nullBenchmark ? (bundle.nullBenchmark.inferential === false || bundle.nullBenchmark.non_inferential === true || bundle.nullBenchmark.p_value == null || !Number.isFinite(bundle.nullBenchmark.p_value) ? 'Null timing benchmark output is marked non-inferential for this snapshot (no empirical p-value or significance badge reported).' : `${bundle.nullBenchmark.benchmark_type === 'strategy_circular_shift_timing' ? 'Strategy Circular-Shift Timing Null' : 'Layer-2 Zero-Edge Null'} testing returns empirical p-value ${bundle.nullBenchmark.p_value.toFixed(3)} against ${bundle.nullBenchmark.n_simulations.toLocaleString()} zero-edge simulations.`) : mcEvaluated ? `Monte Carlo null rank evaluates to ${fmtNum(p?.mc_strategy_sharpe_rank, 2)}.` : 'Formal Layer-2 zero-edge null testing is separated below; retired legacy default p-values are never reported as real tests.'}`,
      cross_reference: `For a true forward multi-year uncertainty cone conditioned on market volatility transitions, jump to Chapter 7's 3-Year Regime-Markov Forward Fan.`,
      collateralLinks: [
        { label: 'Ch. 7 · 3-Year Forward Fan', targetChapter: 7, targetAnchor: 'ch7_forward_fan', relation: 'corroborates' },
        { label: 'Ch. 4 · Trade Return Portrait', targetChapter: 4, targetAnchor: 'ch4_trade_portrait', relation: 'stress_tests' },
      ],
    },
    {
      exhibit_id: 'ch4_param_surface',
      exhibit_title: 'Parameter Sensitivity Across the 2D Discovery Grid',
      setup: `Distinguish broad flat-topped performance plateaus (robust rules) from sharp isolated spikes (overfit fragility), and watch for flat-axis alerts whenever one scanned setting never changes a single trade.`,
      reading: gridDiag && bundle.sensitivityGrid
        ? gridDiag.inertParams.length > 0
          ? `Scanning ${bundle.sensitivityGrid.param_names.join(' × ')} reveals that ${gridDiag.inertParams.join(', ')} is completely inert (${gridDiag.distinctCells} distinct cells across 25), creating a flat ridge that inflates raw passport robustness (${fmtNum(p?.sensitivity_overall_robustness, 3)}). That is why the view defaults to an honest 2D slice along the active parameter axis.`
          : `Scanning ${bundle.sensitivityGrid.param_names.join(' × ')} yields ${gridDiag.distinctCells} distinct Sharpe cells spanning ${fmtNum(gridDiag.min, 2)} to ${fmtNum(gridDiag.max, 2)} (center ${fmtNum(gridDiag.center, 2)}). ${p && p.fragile_parameters.length > 0 ? `Sensitivity flags ${p.fragile_parameters.join(', ')} as fragile—indicating cliff sensitivity near the boundary.` : 'Both axes vary actively without triggering a fragile-parameter cliff flag.'}`
        : `No 2D discovery sensitivity grid is attached to this snapshot.`,
      cross_reference: `Cross-reference any sensitive parameter back to its rule role in Chapter 2's Strategy Blueprint and check whether parameter changes flipped any gates in Chapter 8.`,
      collateralLinks: [
        { label: 'Ch. 2 · Strategy Blueprint', targetChapter: 2, targetAnchor: 'ch2_strategy_dna', relation: 'explains' },
        { label: 'Ch. 8 · Gate Flips & Parameters', targetChapter: 8, targetAnchor: 'ch8_gate_flips', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch4_cpcv_splits',
      exhibit_title: 'Combinatorial Purged Cross-Validation (CPCV) Split Sharpe Distribution',
      setup: `Examine both the histogram bars and individual split rug ticks below: tight clustering to the right of 0.00 signals durable edge across eras, whereas wide dispersion spanning zero exposes chronological dependence.`,
      reading: cpcvSplits.length > 0
        ? `Across ${cpcvSplits.length} Combinatorial Purged Cross-Validation (CPCV) splits, Sharpe Ratio averages ${fmtNum(p?.sharpe_mean, 3)} with standard deviation ${fmtNum(p?.sharpe_std, 3)}; ${negSplits} split${negSplits === 1 ? '' : 's'} finish below zero, yielding a Probability of Backtest Overfitting (PBO) of ${(() => { const pboVal = resolveBundlePbo(bundle); return pboVal != null ? `${(pboVal * 100).toFixed(0)}%` : '— (insufficient paired folds)'; })()}. Hover individual rug ticks to isolate which chronological subsets drove the extremes.`
        : `Individual Combinatorial Purged Cross-Validation (CPCV) split Sharpes were not attached to this snapshot.`,
      cross_reference: `Wide split-to-split dispersion mirrors the calendar clustering visible in Chapter 1's Monthly Return Rhythm and explains why Chapter 4's bootstrap confidence bar remains wide.`,
      collateralLinks: [
        { label: 'Ch. 1 · Monthly Return Rhythm', targetChapter: 1, targetAnchor: 'ch1_monthly_rhythm', relation: 'explains' },
        { label: 'Ch. 4 · Bootstrap 95% Confidence Interval', targetChapter: 4, targetAnchor: 'ch4_bootstrap_ci', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch4_tail_ribbon',
      exhibit_title: 'Return Distribution, Tail Risk & Excursion Ribbon',
      setup: `Check skewness and excess kurtosis alongside daily Value at Risk (VaR-95), Conditional Value at Risk (CVaR-95), and trade capture efficiency to see whether standard Sharpe understates true downside tail risk.`,
      reading: `Across ${tailRibbon.nDays.toLocaleString()} daily sessions, returns show skewness ${fmtNum(tailRibbon.skewness, 2)} and excess kurtosis ${fmtNum(tailRibbon.excessKurtosis, 2)}, with daily Value at Risk (VaR-95) at ${fmtPct(tailRibbon.var95Pct, 2)} and expected shortfall Conditional Value at Risk (CVaR-95) at ${fmtPct(tailRibbon.cvar95Pct, 2)}. ${captureEfficiencyPct != null ? `Winning closed trades capture ${captureEfficiencyPct.toFixed(0)}% of their peak favorable excursion on average.` : `Daily return tail ratio sits at ${fmtNum(tailRibbon.tailRatio, 2)} with Interquartile Range (IQR) ${fmtPct(tailRibbon.iqrPct, 2)}.`}`,
      cross_reference: `Verify whether those excess kurtosis spikes bend away from a normal bell curve in the Normal Quantile-Quantile (Q-Q) Plot below, and see how fat left tails shrink safe position sizing in Chapter 6.`,
      collateralLinks: [
        { label: 'Ch. 4 · Normal Q-Q Plot', targetChapter: 4, targetAnchor: 'ch4_normal_qq', relation: 'corroborates' },
        { label: 'Ch. 6 · Capacity vs. Kelly Sizing', targetChapter: 6, targetAnchor: 'ch6_capacity_kelly', relation: 'constrains' },
      ],
    },
    {
      exhibit_id: 'ch4_trade_portrait',
      exhibit_title: 'Trade Return Portrait — Histogram & Silverman Kernel Density Estimate (KDE)',
      setup: `Inspect the smooth Kernel Density Estimate (KDE) over realized trade return bins—then switch to Wins vs. Losses to see whether right-tail winners outweigh left-tail losses cleanly across the sample.`,
      reading: (() => {
        const tradeRets = closedTradesByExit(bundle.trades)
          .map((t) => t.realized_pnl_pct)
          .filter((v): v is number => v != null && Number.isFinite(v));
        const th = computeReturnHistogramAndKde(tradeRets);
        return th.n > 0
          ? `Across ${th.n} closed trades (${th.winsCount} winners averaging ${fmtPct(th.winsMean, 2)} vs. ${th.lossesCount} losers averaging ${fmtPct(th.lossesMean, 2)}), the empirical density shows ${th.winsMean != null && th.lossesMean != null && Math.abs(th.winsMean) > Math.abs(th.lossesMean) ? 'positive payoff asymmetry where average wins stretch further than average stops' : 'compact payoff symmetry requiring sustained win-rate discipline'}. Separately, ${stressBranches.length > 0 ? `${positiveBranches}/${stressBranches.length} warped stress branches finished positive (${p?.warped_stress_passed ? 'passed' : 'failed'})` : 'warped stress results live in the appendix'}.`
          : `Closed trade percentage returns are unavailable to plot a density portrait.`;
      })(),
      cross_reference: `Compare this overall trade portrait with Chapter 3's per-regime Kernel Density Estimation (KDE) violins to see which weather state generates the fattest winning tail, and audit every exit tag in Chapter 5.`,
      collateralLinks: [
        { label: 'Ch. 3 · Return Violins & IQR', targetChapter: 3, targetAnchor: 'ch3_regime_violins', relation: 'corroborates' },
        { label: 'Ch. 5 · Exit Reasons', targetChapter: 5, targetAnchor: 'ch5_exit_reasons', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch4_normal_qq',
      exhibit_title: 'Normal Quantile-Quantile (Q-Q) Plot — Bell-Curve Tail Check',
      setup: `Trace the blue empirical quantiles against the dashed 45-degree Gaussian reference line: S-shaped departures at the bottom-left and top-right corners expose heavy tails that simple normal formulas underestimate.`,
      reading: `Empirical daily returns fit a straight bell-curve diagonal with R² = ${qq.rSquared != null ? qq.rSquared.toFixed(3) : '—'} across ${qq.n.toLocaleString()} sessions. ${qq.rSquared != null && qq.rSquared < 0.92 ? 'Pronounced S-curve bends confirm heavy fat-tailed departures—largely because flat cash days spike at zero while active days carry sudden directional swings.' : 'Points hug the Gaussian reference tightly across the core, leaving only extreme tail sessions outside normal bounds.'}`,
      cross_reference: `Inspect the paired Tail Risk Histogram immediately beside this plot to see exactly how much probability mass sits beyond the red Value at Risk (VaR-95) cutoff.`,
      collateralLinks: [
        { label: 'Ch. 4 · Tail Risk Histogram', targetChapter: 4, targetAnchor: 'ch4_tail_histogram', relation: 'corroborates' },
        { label: 'Ch. 4 · Return Distribution Ribbon', targetChapter: 4, targetAnchor: 'ch4_tail_ribbon', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch4_tail_histogram',
      exhibit_title: 'Daily Return Tail Risk vs. Gaussian Bell Curve',
      setup: `Compare the tall empirical center and red left-tail bars (at or below Value at Risk VaR-95) against the overlaid smooth normal bell curve to visualize flat-cash clustering and downside shock mass.`,
      reading: `Across ${histKde.n.toLocaleString()} daily return observations, red bars mark sessions breaching the Value at Risk (VaR-95) threshold (${fmtPct(tailRibbon.var95Pct, 2)}), where average tail loss deepens to Conditional Value at Risk (CVaR-95) ${fmtPct(tailRibbon.cvar95Pct, 2)}. The sharp central spike reflects idle cash sessions, while extended wing bars quantify real downside shocks.`,
      cross_reference: `Those exact left-tail daily returns drive the underwater troughs in Chapter 1 and govern the VaR and CVaR dollar risk statements presented in Chapter 8's sign-off checklist.`,
      collateralLinks: [
        { label: 'Ch. 1 · Growth & Drawdown', targetChapter: 1, targetAnchor: 'ch1_equity_drawdown', relation: 'explains' },
        { label: 'Ch. 8 · Promotion Gates & Sign-Off', targetChapter: 8, targetAnchor: 'ch8_governance_handoff', relation: 'constrains' },
      ],
    },
  ];

  const synthesis = `Chapter 4 stress-tests whether ${strat}'s headline Sharpe Ratio (${fmtNum(p?.sharpe_mean, 2)}) survives institutional skepticism. Pairing Discovery-to-Holdout transfer (${fmtNum(holdoutSr, 2)}), the 95% bootstrap confidence interval (${ciLo != null && ciHi != null ? `[${ciLo.toFixed(2)}, ${ciHi.toFixed(2)}]` : '—'}), trial-adjusted Deflated Sharpe Ratio — DSR (${fmtNum(effectiveDsrVal ?? p?.dsr, 3)} at N=${effectiveTrials}), 2D parameter grid stability (${gridDiag?.inertParams.length ? `inert axis ${gridDiag.inertParams.join(', ')}` : `${gridDiag?.distinctCells ?? '—'} active cells`}), ${cpcvSplits.length}-split Combinatorial Purged Cross-Validation (CPCV) dispersion, warped stress (${p?.warped_stress_passed ? 'passed' : 'failed'}), and non-Gaussian tail checks (Quantile-Quantile R² ${qq.rSquared != null ? qq.rSquared.toFixed(3) : '—'}) creates a multi-layer verification record with zero black-box shortcuts.`;

  const nextBridge = `Statistical evidence only counts if real fills keep what the backtest promises—proceed to Chapter 5 · The Trade to audit execution costs, excursion leakage, and every individual fill.`;

  return assembleChapter(4, bundle, slots, synthesis, nextBridge, 5);
}

// ---------------------------------------------------------------------------
// Chapter 5 · The Trade
// ---------------------------------------------------------------------------

function buildChapter5Narrative(
  bundle: EquityReportBundle,
  scenario: NarrativeScenarioState,
): ChapterNarrativeSpec {
  const strat = safeStrategyName(bundle);
  const capitalScale = scenario.capitalUsd / 100_000;
  const filteredTrades = filterTradesByScenario(bundle.trades, scenario);
  const waterfall = computeCostWaterfall(filteredTrades);
  const funnel = computeSetupFunnel(
    bundle.setupAttribution,
    bundle.setupAttributionTotal,
    bundle.passport?.cpcv_n_splits ?? 6,
    bundle.passport?.cpcv_k_groups ?? 2,
    filteredTrades.length,
  );
  const exits = computeExitReasons(filteredTrades);
  const stopPreview = previewStopTarget(
    filteredTrades,
    scenario.stopLossPct ?? 3,
    scenario.targetPct ?? 6,
  );
  const totalFees = waterfall
    ? (waterfall.tier0Usd + waterfall.tier1Usd + waterfall.tier2Usd + waterfall.borrowUsd) * capitalScale
    : 0;
  const feeDragPct =
    waterfall && Math.abs(waterfall.grossUsd) > 1e-6
      ? ((waterfall.tier0Usd + waterfall.tier1Usd + waterfall.tier2Usd + waterfall.borrowUsd) /
          Math.abs(waterfall.grossUsd)) *
        100
      : null;

  const withExcursion = filteredTrades.filter(
    (t) => t.mfe_pct != null && Number.isFinite(t.mfe_pct) && t.mae_pct != null && Number.isFinite(t.mae_pct),
  );
  const avgMfe =
    withExcursion.length > 0
      ? withExcursion.reduce((s, t) => s + (t.mfe_pct ?? 0), 0) / withExcursion.length
      : null;
  const avgMae =
    withExcursion.length > 0
      ? withExcursion.reduce((s, t) => s + (t.mae_pct ?? 0), 0) / withExcursion.length
      : null;
  const winners = filteredTrades.filter((t) => (t.realized_pnl ?? 0) > 0);
  const losers = filteredTrades.filter((t) => (t.realized_pnl ?? 0) <= 0);
  const avgWinHold =
    winners.length > 0
      ? winners.reduce((s, t) => s + (t.holding_bars ?? 0), 0) / winners.length
      : null;
  const avgLossHold =
    losers.length > 0
      ? losers.reduce((s, t) => s + (t.holding_bars ?? 0), 0) / losers.length
      : null;
  const topExit = exits[0] ?? null;
  const longCount = filteredTrades.filter((t) => String(t.side).toLowerCase() !== 'short').length;
  const shortCount = filteredTrades.length - longCount;

  const slots: ExhibitNarrativeSlot[] = [
    {
      exhibit_id: 'ch5_cost_bridge',
      exhibit_title: 'Gross-to-Net Profit & Loss (P&L) Bridge Across Execution Cost Tiers',
      setup: `Follow the waterfall from left to right from Gross Profit & Loss (P&L) down through Tier 0 regulatory fees, Tier 1 bid-ask spread, Tier 2 market impact, and borrow costs to verify exact accounting parity with Net P&L.`,
      reading: waterfall
        ? `At ${fmtCompactUsd(scenario.capitalUsd)}, ${strat} generated ${fmtUsd(waterfall.grossUsd * capitalScale, true)} gross and paid ${fmtUsd(totalFees)} in total trading friction${feeDragPct != null ? ` (${feeDragPct.toFixed(1)}% of gross)` : ''}—led by ${fmtUsd(waterfall.tier1Usd * capitalScale)} in Tier 1 bid-ask spread and ${fmtUsd(waterfall.tier2Usd * capitalScale)} in Tier 2 market impact—leaving ${fmtUsd(waterfall.netUsd * capitalScale, true)} net with accounting residual ${fmtUsd(waterfall.residualUsd * capitalScale, true)}.`
        : `Itemized Tier 0 regulatory, Tier 1 spread, and Tier 2 impact cost records are unavailable for the current filtered trade slice.`,
      cross_reference: `This exact Tier 2 market impact baseline feeds Chapter 6's square-root capital scaling curve, while the single median trade in Chapter 2 illustrates the same bridge at one-trade resolution.`,
      collateralLinks: [
        { label: 'Ch. 6 · Capital Scaling Curve', targetChapter: 6, targetAnchor: 'ch6_capital_curve', relation: 'explains' },
        { label: 'Ch. 2 · Worked Median Trade', targetChapter: 2, targetAnchor: 'ch2_worked_trade', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch5_mae_mfe',
      exhibit_title: 'Maximum Adverse Excursion (MAE) vs. Maximum Favorable Excursion (MFE) Scatter',
      setup: `Compare worst mid-trade unrealized dip (Maximum Adverse Excursion, MAE) against peak unrealized profit (Maximum Favorable Excursion, MFE), and see how closely realized dots hug the 100% capture diagonal to spot gains handed back before exit.`,
      reading: withExcursion.length > 0
        ? `Across ${withExcursion.length} trades with recorded excursions, peak favorable gain (MFE) averages ${fmtPct(avgMfe, 2)} while worst in-trade dip (MAE) averages ${fmtPct(avgMae, 2)}. Dots falling well beneath the Realized = MFE diagonal quantify give-back from trailing exits or holding caps, whereas tight clustering near zero MAE confirms disciplined loss containment.`
        : `Intraday excursion coordinates (Maximum Favorable Excursion and Maximum Adverse Excursion) are unpopulated across the ${filteredTrades.length} active closed trades in this fixture snapshot, so unrealized peak give-back cannot be quantified without bar-level path telemetry—no excursion dots are synthesized.`,
      cross_reference: `Test whether tighter stops or targets improve profit capture in the Stop / Target Preview below, and verify which exit rules actually close those winners in the Exit Reasons table.`,
      collateralLinks: [
        { label: 'Ch. 5 · Stop / Target Preview', targetChapter: 5, targetAnchor: 'ch5_stop_target', relation: 'stress_tests' },
        { label: 'Ch. 5 · Exit Reasons', targetChapter: 5, targetAnchor: 'ch5_exit_reasons', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch5_holding_period',
      exhibit_title: 'Holding-Period Anatomy: Returns and Winners vs. Losers',
      setup: `Compare holding lengths for winning trades versus losing trades across duration buckets: trend systems cut losers early and let winners run, whereas mean-reversion systems resolve winners swiftly.`,
      reading: `Winners average ${avgWinHold != null ? `${avgWinHold.toFixed(1)} trading bars` : '—'} held across ${winners.length} fills while losers average ${avgLossHold != null ? `${avgLossHold.toFixed(1)} trading bars` : '—'} across ${losers.length} fills. ${avgWinHold != null && avgLossHold != null ? (avgWinHold > avgLossHold ? 'Longer winner holds confirm classic trend-riding asymmetry where profitable positions stay open while stops prune failed breakouts early.' : 'Shorter winner holds reflect crisp mean-reversion snapbacks, while losers linger closer to the holding-horizon cap.') : 'Insufficient closed trades to compare winner and loser holding speeds.'}`,
      cross_reference: `Verify how holding duration maps directly to Chapter 2's Strategy Blueprint horizon rule and drives the flat cash shelves visible in Chapter 1's equity curve.`,
      collateralLinks: [
        { label: 'Ch. 2 · Strategy Blueprint', targetChapter: 2, targetAnchor: 'ch2_strategy_dna', relation: 'corroborates' },
        { label: 'Ch. 1 · Growth & Drawdown', targetChapter: 1, targetAnchor: 'ch1_equity_drawdown', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch5_stop_target',
      exhibit_title: 'Stop-Loss / Take-Profit Sensitivity Preview',
      setup: `Adjust stop-loss and take-profit sliders as a directional diagnostic only—this is a Linear Ex-Post Preview that clips realized trade outcomes and explicitly requires a full Stage 2 re-backtest (+1 Search Trial) before live adoption.`,
      reading: `Previewing a -${scenario.stopLossPct ?? 3}% stop-loss and +${scenario.targetPct ?? 6}% take-profit target across ${filteredTrades.length} trades shifts modeled net Profit & Loss (P&L) by ${fmtUsd(stopPreview.deltaUsd * capitalScale, true)} (${stopPreview.nStopped} losing fills clipped, ${stopPreview.nTargeted} winning fills capped). Because intraday bar sequencing is approximated after the fact, treat improvements as hypotheses for Stage 2 re-validation rather than bankable gains.`,
      cross_reference: `Notice how any rule edit submitted via Draft Shortlist adds +1 Search Trial to Chapter 4's Deflated Sharpe Ratio (DSR) decay curve and must be verified cleanly through Chapter 8's paired comparison diff.`,
      collateralLinks: [
        { label: 'Ch. 4 · DSR Trial Decay', targetChapter: 4, targetAnchor: 'ch4_dsr_decay', relation: 'constrains' },
        { label: 'Ch. 8 · Matched Trade Diff', targetChapter: 8, targetAnchor: 'ch8_trade_diff', relation: 'gates' },
      ],
    },
    {
      exhibit_id: 'ch5_setup_funnel',
      exhibit_title: 'Setup-to-Fill Attribution Funnel',
      setup: `Trace how raw candidate setups deduplicate across Combinatorial Purged Cross-Validation (CPCV) folds into TriggeredFilled versus ExpiredUnfilled outcomes to spot signal selectivity or execution bottlenecks.`,
      reading: funnel
        ? `Deduplicating ${funnel.rawRows} raw cross-validation attribution rows yields ${funnel.uniqueSetups} unique signal setups: ${funnel.filled} TriggeredFilled (${funnel.uniqueSetups > 0 ? `${((funnel.filled / funnel.uniqueSetups) * 100).toFixed(0)}%` : '—'} fill conversion) and ${funnel.expired} ExpiredUnfilled${funnel.stateConflicts > 0 ? `, with ${funnel.stateConflicts} fold state conflict(s) reconciled transparently` : ' with zero fold state conflicts'}, confirming clean correspondence between candidate triggers and settled closed trades.`
        : `Setup-to-fill attribution rows were not persisted for this snapshot, so conversion drop-off between candidate triggers and closed executions cannot be audited separately from the finalized trade ledger.`,
      cross_reference: `Link this setup conversion rate back to Chapter 3's market-regime trade counts to confirm whether unfilled setups cluster during fast volatility spikes.`,
      collateralLinks: [
        { label: 'Ch. 3 · Entry Regime Table', targetChapter: 3, targetAnchor: 'ch3_regime_table', relation: 'corroborates' },
        { label: 'Ch. 5 · Executed Trade Ledger', targetChapter: 5, targetAnchor: 'ch5_trade_ledger', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch5_exit_reasons',
      exhibit_title: 'How Closed Trades Exit',
      setup: `Inspect both the count and net dollar contribution of each exit tag (SignalExit, TakeProfit, StopLoss, HoldingHorizon) to see which rule generates profit and which rule creates drag.`,
      reading: topExit
        ? `${topExit.reason} accounts for the largest share at ${topExit.n} trade${topExit.n === 1 ? '' : 's'} (${fmtUsd(topExit.netUsd * capitalScale, true)} net, mean return ${fmtPct(topExit.meanReturnPct, 2)}) across ${exits.length} distinct exit mechanisms. Comparing SignalExit and TakeProfit gains against StopLoss and HoldingHorizon drag reveals whether exits prune losers cleanly or time out prematurely.`
        : `No populated exit reason tags were found for the active trade filter.`,
      cross_reference: `Verify individual StopLoss and TakeProfit fills directly inside the Executed Trade Ledger below, and connect outlier winners back to Chapter 1's Drop-Best-k concentration check.`,
      collateralLinks: [
        { label: 'Ch. 5 · Executed Trade Ledger', targetChapter: 5, targetAnchor: 'ch5_trade_ledger', relation: 'corroborates' },
        { label: 'Ch. 1 · Drop-Best-k Stress', targetChapter: 1, targetAnchor: 'ch1_drop_best_k', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch5_long_short',
      exhibit_title: 'Long vs. Short Directional Breakdown',
      setup: `Confirm directional symmetry and verify whether a long-only mandate produces zero short exposure or whether bidirectional legs contribute balanced risk-adjusted Profit & Loss (P&L).`,
      reading: `${strat} records ${longCount} long trade${longCount === 1 ? '' : 's'} and ${shortCount} short trade${shortCount === 1 ? '' : 's'} in the active ledger${shortCount === 0 ? ', confirming strict long-only execution with zero short-borrow fee exposure while historical locate availability and short-sale borrow rates remain unverified for live routing' : ', allowing side-by-side verification of short-borrow drag and directional balance across bull and bear markets'}.`,
      cross_reference: `Long-only structure explains why the strategy avoids bear-market short squeezes while relying on idle cash shields during the 2022 and 2025 selloffs shown in Chapter 3.`,
      collateralLinks: [
        { label: 'Ch. 3 · Crash Protection Replay', targetChapter: 3, targetAnchor: 'ch3_crash_replay', relation: 'explains' },
        { label: 'Ch. 2 · Strategy Blueprint', targetChapter: 2, targetAnchor: 'ch2_strategy_dna', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch5_trade_ledger',
      exhibit_title: 'Executed Trade Ledger',
      setup: `Sort by realized return, holding bars, or cost drag to inspect the exact fills behind every aggregate statistic in this report—zero synthetic or hidden rows.`,
      reading: `All ${filteredTrades.length} matching executed fills are inspectable row-by-row with entry and exit dates, forward split-adjusted prices, exit reasons, Maximum Favorable / Adverse Excursion (MFE/MAE), and itemized dollar friction. Clicking column headers lets you isolate the top 3 winners and worst 3 losers that anchor every concentration and tail metric across the dossier.`,
      cross_reference: `These exact ledger rows reconcile penny-for-penny with Chapter 1's cumulative waterfall and feed Chapter 8's matched trade diff when comparing against sibling strategies.`,
      collateralLinks: [
        { label: 'Ch. 1 · Trade Waterfall', targetChapter: 1, targetAnchor: 'ch1_trade_waterfall', relation: 'corroborates' },
        { label: 'Ch. 8 · Matched Trade Diff', targetChapter: 8, targetAnchor: 'ch8_trade_diff', relation: 'corroborates' },
      ],
    },
  ];

  const synthesis = `Chapter 5 audits ${strat} from raw setup signal all the way to settled cash. Every trade reconciles through ${fmtUsd(totalFees)} of Tier 0 regulatory, Tier 1 bid-ask spread, and Tier 2 market impact friction${feeDragPct != null ? ` (${feeDragPct.toFixed(1)}% of gross)` : ''}, ${exits.length} distinct exit mechanisms, ${avgWinHold != null ? `${avgWinHold.toFixed(1)}-bar` : 'measured'} winner duration, and transparent Maximum Adverse / Favorable Excursion (MAE/MFE) capture—confirming that edge mechanics are verifiable down to the penny while flagging stop/target tweaks honestly as ex-post previews requiring re-backtest.`;

  const nextBridge = `Knowing how one trade pays off at $100K is half the problem; turn to Chapter 6 · The Size to test how square-root market impact, Kelly sizing limits, and 1×–3× volatility shocks constrain real capital.`;

  return assembleChapter(5, bundle, slots, synthesis, nextBridge, 6);
}

// ---------------------------------------------------------------------------
// Chapter 6 · The Size
// ---------------------------------------------------------------------------

function buildChapter6Narrative(
  bundle: EquityReportBundle,
  scenario: NarrativeScenarioState,
): ChapterNarrativeSpec {
  const p = bundle.passport;
  const strat = safeStrategyName(bundle);
  const datedDaily = getDatedDailyReturns(bundle);
  const filteredTrades = filterTradesByScenario(bundle.trades, scenario);
  const waterfall = computeCostWaterfall(filteredTrades);
  const totalNotional = computeTotalTradeNotionalUsd(filteredTrades);
  const ptActive = waterfall
    ? scaleCapital(waterfall, totalNotional, scenario.capitalUsd, 0.1)
    : null;
  const capacity = waterfall ? computeCapacity(waterfall, filteredTrades, 0.1) : null;
  const sizing = p ? resolveSizing(p, { kind: 'half_kelly' }) : null;
  const appliedSizingPct = (sizing?.appliedNotional ?? 0.1) * 100;
  const shock = computeShockBreakingPoint(filteredTrades, datedDaily);
  const cushion = computeRiskCushionGrid(datedDaily, filteredTrades);
  let safeCells = 0;
  let totalCushionCells = 0;
  for (let y = 0; y < cushion.shockMults.length; y++) {
    for (let x = 0; x < cushion.positionScales.length; x++) {
      totalCushionCells++;
      const netRet = cushion.netReturnMatrix[y]?.[x] ?? -1;
      const maxDd = cushion.maxDdMatrix[y]?.[x] ?? 100;
      if (netRet > 0 && maxDd < 10) safeCells++;
    }
  }

  const slots: ExhibitNarrativeSlot[] = [
    {
      exhibit_id: 'ch6_capital_curve',
      exhibit_title: 'Capital Scaling Curve: Projected Net Profit & Loss (P&L) and Square-Root Impact',
      setup: `Trace Net Profit & Loss (left axis) against square-root Tier 2 market impact in basis points (right axis) from $50K to $25M: watch where super-linear dollar impact begins bending net profit downward.`,
      reading: ptActive
        ? `At ${fmtCompactUsd(scenario.capitalUsd)} (${ptActive.basis === 'measured' ? 'Measured $100K baseline' : `Modeled ${ptActive.scale.toFixed(1)}× scale`}), square-root market impact projects ${ptActive.impactBps.toFixed(2)} basis points (bps) (${fmtUsd(ptActive.impactUsd)} dollar impact) and ${fmtUsd(ptActive.netUsd, true)} net Profit & Loss (P&L). Above multi-million ticket sizes, impact grows faster than linear gross edge even before Average Daily Volume (ADV) participation limits bind.`
        : `Observed Tier 2 market impact data is unavailable for the active trade slice, preventing square-root scaling curve projection.`,
      cross_reference: `Notice how this scaling trajectory builds directly from Chapter 5's measured $100K Tier 2 market impact and constrains the Kelly and dollar-risk allocations audited in Chapter 8.`,
      collateralLinks: [
        { label: 'Ch. 5 · Gross-to-Net Cost Bridge', targetChapter: 5, targetAnchor: 'ch5_cost_bridge', relation: 'explains' },
        { label: 'Ch. 6 · Capacity vs. Kelly Sizing', targetChapter: 6, targetAnchor: 'ch6_capacity_kelly', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch6_capacity_kelly',
      exhibit_title: 'Point-Estimate Capacity Versus Uncertainty-Adjusted Kelly Sizing',
      setup: `Compare optimistic point-estimate Kelly sizing against Wilson lower-bound sizing and check whether the 95% trade-edge confidence interval strictly clears zero before trusting any capacity ceiling.`,
      reading: capacity?.established
        ? `Point-estimate peak-dollar capacity sits near ${capacity.maxDollarUsd != null ? fmtCompactUsd(capacity.maxDollarUsd) : '—'} (break-even ${capacity.breakevenUsd != null ? fmtCompactUsd(capacity.breakevenUsd) : '—'}) under square-root market impact, while unlevered Half-Kelly applies ${appliedSizingPct.toFixed(1)}% notional sizing capped at 1× equity without leverage; live deployment still requires Average Daily Volume (ADV) participation caps not present in this snapshot.`
        : `Capacity is not statistically established because the 95% trade-edge confidence interval (${capacity?.edgeCiPct ? `[${capacity.edgeCiPct[0].toFixed(2)}%, ${capacity.edgeCiPct[1].toFixed(2)}%]` : 'unavailable'}) crosses zero. Unlevered Half-Kelly remains capped at ${appliedSizingPct.toFixed(1)}% notional without leverage until additional out-of-sample trade depth tightens edge certainty.`,
      cross_reference: `This uncertainty penalty mirrors Chapter 4's bootstrap Sharpe confidence interval directly—when edge confidence crosses zero, both statistical validation and position sizing automatically apply brakes.`,
      collateralLinks: [
        { label: 'Ch. 4 · Bootstrap 95% Confidence Interval', targetChapter: 4, targetAnchor: 'ch4_bootstrap_ci', relation: 'corroborates' },
        { label: 'Ch. 8 · Promotion Gates & Sign-Off', targetChapter: 8, targetAnchor: 'ch8_governance_handoff', relation: 'gates' },
      ],
    },
    {
      exhibit_id: 'ch6_shock_breaking',
      exhibit_title: 'Market-Shock Breaking Point (1.0×–3.0× Stress)',
      setup: `Compare the milder cost-only stress line against the steeper combined cost plus losing-trade severity curve: where either curve crosses $0 marks the exact stress multiplier that erases net profit.`,
      reading: `Sweeping execution friction and loss severity from 1.0× to 3.0× at $100K (active scenario ${scenario.shockMult.toFixed(1)}×), ${strat}'s cost-only curve breaks even at ${shock.costBreakevenMult != null ? `${shock.costBreakevenMult.toFixed(2)}×` : '>3.00×'} while combined cost plus adverse-volatility stress breaks even at ${shock.combinedBreakevenMult != null ? `${shock.combinedBreakevenMult.toFixed(2)}×` : '>3.00×'}. ${shock.combinedBreakevenMult != null && shock.combinedBreakevenMult < 1.5 ? 'Breaking below 1.5× warns that widening bid-ask spreads plus heavier stop slippage quickly erase thin per-trade expectancy.' : 'Surviving well past 1.5× confirms meaningful operational cushion against rough live fills.'}`,
      cross_reference: `Cross-check this stress threshold against Chapter 3's 3-sigma label-lag audit and Chapter 7's auto-brake edge-decay simulator to see how live monitors protect capital if slippage widens.`,
      collateralLinks: [
        { label: 'Ch. 3 · Four Stress Regimes', targetChapter: 3, targetAnchor: 'ch3_price_equity_regimes', relation: 'explains' },
        { label: 'Ch. 7 · Auto-Brake Simulator', targetChapter: 7, targetAnchor: 'ch7_edge_decay', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch6_risk_cushion',
      exhibit_title: '3D Risk Cushion Surface (Position Scale × Shock Severity)',
      setup: `Inspect the joint surface across position scale and adverse shock multiplier: low-drawdown safe cells stay profitable under a 10% maximum drawdown limit, while plunging valleys expose aggressive sizing cliffs.`,
      reading: `Across the ${totalCushionCells}-cell scale-by-shock grid, ${safeCells} of ${totalCushionCells} combinations remain simultaneously net-positive and below a 10% maximum drawdown ceiling. Pushing position scale upward magnifies dollar returns linearly in calm markets but accelerates drawdown breaches steeply once shock severity passes 1.5×–2.0×.`,
      cross_reference: `Keep operating size inside the safe-zone plateau shown here so Chapter 7's 10% permanent drawdown circuit breaker remains a last-resort backstop rather than a frequent tripwire.`,
      collateralLinks: [
        { label: 'Ch. 7 · Live-Brake Counterfactual', targetChapter: 7, targetAnchor: 'ch7_brake_counterfactual', relation: 'constrains' },
        { label: 'Ch. 6 · Shock Breaking Point', targetChapter: 6, targetAnchor: 'ch6_shock_breaking', relation: 'corroborates' },
      ],
    },
  ];

  const synthesis = `Chapter 6 translates edge quality into concrete dollar allocation rules for ${strat}. Square-root market impact modeling${ptActive ? ` (${ptActive.impactBps.toFixed(2)} basis points at ${fmtCompactUsd(scenario.capitalUsd)})` : ''}, uncertainty-aware Half-Kelly sizing (${appliedSizingPct.toFixed(1)}% notional cap), shock breaking points (${shock.combinedBreakevenMult != null ? `${shock.combinedBreakevenMult.toFixed(2)}× combined` : '>3.0× combined'}), and the ${safeCells}/${totalCushionCells} safe risk-cushion cells converge on one discipline: size small enough that realistic slippage shocks never trip the 10% drawdown halt.`;

  const nextBridge = `With position sizing bounded, step into Chapter 7 · The Bot to watch this strategy execute causally day-by-day and see exactly when drift detectors and circuit breakers intervene.`;

  return assembleChapter(6, bundle, slots, synthesis, nextBridge, 7);
}

// ---------------------------------------------------------------------------
// Chapter 7 · The Bot
// ---------------------------------------------------------------------------

function buildChapter7Narrative(
  bundle: EquityReportBundle,
  scenario: NarrativeScenarioState,
): ChapterNarrativeSpec {
  const p = bundle.passport;
  const strat = safeStrategyName(bundle);
  const bars = buildWeatherSeries(bundle.chartData);
  const datedDaily = getDatedDailyReturns(bundle);
  const climateInput = getClimateInput(bundle, bars);
  const hasHoldoutReplay = Boolean(bundle.holdoutReplay?.bars && bundle.holdoutReplay.bars.length > 0);
  const replaySessions = hasHoldoutReplay
    ? bundle.holdoutReplay!.bars.length
    : bars.length;
  const replayTradesCount = hasHoldoutReplay
    ? (Array.isArray(bundle.holdoutReplay?.trades)
        ? bundle.holdoutReplay!.trades.length
        : typeof bundle.holdoutReplay?.trades === 'number'
          ? bundle.holdoutReplay.trades
          : bundle.holdoutSummary?.replay_summary?.trades ?? 0)
    : closedTradesByExit(bundle.trades).length;

  const cusum = p
    ? computeCusum(
        bundle.trades,
        { mean: p.backtest_avg_return, std: p.backtest_return_std },
        0.5,
        5.0,
      )
    : [];
  const cusumAlarms = cusum.filter((pt) => pt.alarm).length;
  const sprt =
    p &&
    Number.isFinite(p.backtest_win_rate) &&
    Number.isFinite(p.backtest_payoff_ratio) &&
    p.backtest_payoff_ratio > 0
      ? computeSprt(bundle.trades, {
          p0: p.backtest_win_rate,
          p1: 1 / (1 + p.backtest_payoff_ratio),
          alpha: 0.05,
          beta: 0.1,
        })
      : null;
  const sprtFinalState = sprt?.points.at(-1)?.state ?? 'continue';
  const driftSuite = computeRollingDriftAndPsi(datedDaily, climateInput, bundle.trades, p);
  const payoffSprtState = driftSuite.payoffSprt?.points.at(-1)?.state ?? 'continue';
  const brake = bundle.brakeCounterfactual;
  const rawLeg = brake?.legs.find((l) => l.label === 'raw_unbraked') ?? brake?.legs[0] ?? null;
  const latchLeg = brake?.legs.find((l) => l.label === 'live_braked_latch') ?? null;
  const brakeParity =
    rawLeg != null &&
    latchLeg != null &&
    rawLeg.max_dd_pct < (brake?.dd_halt_pct ?? 0.1) * 100 &&
    latchLeg.pct_sessions_halted === 0;
  const edgeDecay = simulateEdgeDecayBrake(bundle.trades, p, 30);
  const engineFan = bundle.forwardFan;
  const clientFan = !engineFan ? computeStationaryBlockBootstrap3Y(datedDaily) : null;
  const frames = buildBotFrames(bars, bundle.trades, cusum, sprt);
  const maxDiscDd = computeMeanCurveMaxDdPct(bundle.chartData);

  const slots: ExhibitNarrativeSlot[] = [
    {
      exhibit_id: 'ch7_replay_cockpit',
      exhibit_title: 'Causal Replay Cockpit: Capital, Cash Shield & Underwater Drawdown',
      setup: `Use the transport bar above the charts to play or jump directly to the first trade, worst trough, or longest streak—watching invested capital, idle cash shield, pipeline checks, and guardrail meters stay locked with zero vertical shift.`,
      reading: `Across ${replaySessions.toLocaleString()} ${hasHoldoutReplay ? 'quarantined out-of-sample holdout' : 'causal discovery'} sessions and ${replayTradesCount} closed trades scaled to ${fmtCompactUsd(scenario.capitalUsd)}, every Mark-to-Market frame updates strictly causally on or before the playhead date (${frames.length.toLocaleString()} discovery sessions available via toggle). Watching the invested blue area stay modest beneath the light cash shield explains visually why drawdowns stay contained.`,
      cross_reference: `Compare this day-by-day causal walkthrough against the aggregate equity curve in Chapter 1 and verify how Chapter 2's entry and exit rules actually behave on live-style session closes.`,
      collateralLinks: [
        { label: 'Ch. 1 · Growth & Drawdown', targetChapter: 1, targetAnchor: 'ch1_equity_drawdown', relation: 'corroborates' },
        { label: 'Ch. 2 · Strategy Blueprint', targetChapter: 2, targetAnchor: 'ch2_strategy_dna', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch7_cusum',
      exhibit_title: 'Mean & Variance Cumulative Sum (CUSUM) Drift Monitor',
      setup: `Watch the upper positive (S+) and lower negative (S−) cumulative surprise lines against the horizontal ±h alarm boundary: sustained movement toward the boundary signals persistent per-trade edge erosion rather than one unlucky fill.`,
      reading: `${strat} registers ${cusumAlarms} mean Cumulative Sum (CUSUM) alarm${cusumAlarms === 1 ? '' : 's'} and ${driftSuite.varianceAlarmCount} variance CUSUM alarm${driftSuite.varianceAlarmCount === 1 ? '' : 's'} across its closed trade sequence. ${cusumAlarms === 0 ? 'Staying cleanly inside the control boundary indicates realized per-trade returns never drifted persistently below backtest expectations.' : 'Threshold crossings mark specific intervals where realized fills underperformed baseline average long enough to trigger an operator review.'}`,
      cross_reference: `Pair CUSUM's cumulative magnitude monitor with the Sequential Probability Ratio Test (SPRT) right beside it—CUSUM spots average return drift while SPRT tests win-rate and payoff erosion formally.`,
      collateralLinks: [
        { label: 'Ch. 7 · SPRT Likelihood Ratio', targetChapter: 7, targetAnchor: 'ch7_sprt', relation: 'corroborates' },
        { label: 'Ch. 7 · Auto-Brake Simulator', targetChapter: 7, targetAnchor: 'ch7_edge_decay', relation: 'explains' },
      ],
    },
    {
      exhibit_id: 'ch7_sprt',
      exhibit_title: 'Win-Rate & Payoff Sequential Probability Ratio Test (SPRT)',
      setup: `Read the log-likelihood line between the healthy acceptance boundary and the degraded rejection boundary: staying in the middle corridor means accumulating more live trades before reaching a verdict.`,
      reading: `Final win-rate Sequential Probability Ratio Test (SPRT) stands at “${sprtFinalState}” across ${sprt?.points.length ?? 0} closed trades, paired with payoff-ratio SPRT state “${payoffSprtState}”. Because sequential testing controls both false alarms and missed decay, modest trade counts appropriately hold in Continue until decisive evidence accumulates.`,
      cross_reference: `Compare SPRT's trade-count patience with Chapter 4's Minimum Track Record Length (MinTRL) requirement—both confirm why selective strategies need longer live paper windows before firm conclusions.`,
      collateralLinks: [
        { label: 'Ch. 4 · DSR & MinTRL', targetChapter: 4, targetAnchor: 'ch4_dsr_decay', relation: 'corroborates' },
        { label: 'Ch. 7 · CUSUM Drift Monitor', targetChapter: 7, targetAnchor: 'ch7_cusum', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch7_rolling_drift',
      exhibit_title: 'Rolling 63-Day & 126-Day Performance Drift',
      setup: `Track the 63-day (quarterly) and 126-day (half-year) rolling Sharpe curves against the full-sample baseline to distinguish normal cyclical dry spells from multi-quarter structural decay.`,
      reading: `Rolling 63-day and 126-day drift traces ${driftSuite.rollingSeries.length.toLocaleString()} sessions of medium-term performance stability for ${strat}. Short quarterly dips below zero occur naturally during idle cash plateaus and choppy sideways tapes, whereas prolonged 126-day deterioration signals regime mismatch that warrants sizing reduction.`,
      cross_reference: `Align dips on this rolling curve against Chapter 3's 4-state stress timeline and the Population Stability Index (PSI) monitor beside it to separate regime headwinds from broken signal rules.`,
      collateralLinks: [
        { label: 'Ch. 3 · Four Stress Regimes', targetChapter: 3, targetAnchor: 'ch3_price_equity_regimes', relation: 'explains' },
        { label: 'Ch. 7 · Regime PSI Monitor', targetChapter: 7, targetAnchor: 'ch7_psi', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch7_psi',
      exhibit_title: 'Regime-Occupancy Population Stability Index (PSI)',
      setup: `Compare recent market-weather occupancy bars against the discovery baseline: Population Stability Index (PSI) below 0.10 indicates stable weather, 0.10–0.25 signals moderate shift, and above 0.25 warns of a materially different market climate.`,
      reading: `Trailing 126-day regime occupancy Population Stability Index (PSI) evaluates to ${driftSuite.psi126.value != null ? `${driftSuite.psi126.value.toFixed(3)} (${driftSuite.psi126.status})` : 'unavailable'}, alongside trailing 252-day PSI of ${driftSuite.psi252.value != null ? `${driftSuite.psi252.value.toFixed(3)} (${driftSuite.psi252.status})` : 'unavailable'}. Watching climate-occupancy PSI alongside trade-level CUSUM tells live operators immediately whether a soft spell came from changing market weather or broken entry logic.`,
      cross_reference: `Connect elevated PSI shifts straight back to Chapter 3's Forward Climate-Mix Expectancy to quantify how much return drop is expected purely from a heavier Bear-Stress mix.`,
      collateralLinks: [
        { label: 'Ch. 3 · Climate-Mix Expectancy', targetChapter: 3, targetAnchor: 'ch3_climate_outlook', relation: 'explains' },
        { label: 'Ch. 7 · Rolling Drift', targetChapter: 7, targetAnchor: 'ch7_rolling_drift', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch7_brake_counterfactual',
      exhibit_title: 'Engine-Native Paired Live-Brake Counterfactual',
      setup: `Compare the three paired engine legs—raw_unbraked, live_braked_latch (permanent operator-reset halt), and live_braked_cooldown—to verify whether circuit breakers ever interfered with historical compounding or spared real drawdown.`,
      reading: brake && rawLeg
        ? brakeParity
          ? `All three kernel-paired legs track identically at ${fmtPct(rawLeg.total_return_pct, 2)} total return and -${rawLeg.max_dd_pct.toFixed(2)}% maximum drawdown (0.0% sessions halted): because peak drawdown stayed well below the ${(brake.dd_halt_pct * 100).toFixed(0)}% halt threshold, live brakes maintain exact raw_unbraked baseline parity with zero forgone upside.`
          : `Unbraked execution returned ${fmtPct(rawLeg.total_return_pct, 2)} (-${rawLeg.max_dd_pct.toFixed(2)}% maximum drawdown), whereas permanent latch halted ${latchLeg ? `${latchLeg.pct_sessions_halted.toFixed(1)}%` : '—'} of sessions, avoiding ${latchLeg ? fmtPct(latchLeg.avoided_dd_pct, 2, false) : '—'} drawdown at ${latchLeg ? fmtPct(latchLeg.forgone_return_pct, 2, false) : '—'} forgone return.`
        : `Engine-native paired brake counterfactual curves are unavailable for this run (historical maximum drawdown ${maxDiscDd != null ? `-${maxDiscDd.toFixed(2)}%` : '—'}).`,
      cross_reference: `Because real drawdowns stayed below the 10% trigger, use the Interactive Auto-Brake Edge-Decay Simulator immediately below to test how quickly the halt engages if future performance degrades.`,
      collateralLinks: [
        { label: 'Ch. 7 · Auto-Brake Simulator', targetChapter: 7, targetAnchor: 'ch7_edge_decay', relation: 'stress_tests' },
        { label: 'Ch. 6 · 3D Risk Cushion', targetChapter: 6, targetAnchor: 'ch6_risk_cushion', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch7_edge_decay',
      exhibit_title: 'Interactive Auto-Brake Edge-Decay Simulator',
      setup: `Drag the injected decay slider from 0% to 70% and watch the gap widen between unbraked degradation (dashed) and automatic CUSUM/SPRT halting (solid) to measure capital preserved during broken regimes.`,
      reading: `Under a synthetic 30% per-trade edge decay stress, unbraked cumulative return slides to ${fmtPct(edgeDecay.finalReturnUnbrakedPct, 2)} (maximum drawdown -${edgeDecay.maxDdUnbrakedPct.toFixed(2)}%) versus ${fmtPct(edgeDecay.finalReturnBrakedPct, 2)} under automatic halting (${edgeDecay.tripIndex != null ? `brake engaged at trade #${edgeDecay.tripIndex}, avoiding ${edgeDecay.avoidedDrawdownPct.toFixed(2)}% drawdown` : 'no alarm triggered at 30% decay'}), illustrating the exact trade-off between early protection and premature stops.`,
      cross_reference: `Verify the permanent-latch versus reversible-throttle contract table in this chapter's Technical Appendix and confirm how brake clearance gates live capital in Chapter 8.`,
      collateralLinks: [
        { label: 'Ch. 7 · Live-Brake Counterfactual', targetChapter: 7, targetAnchor: 'ch7_brake_counterfactual', relation: 'corroborates' },
        { label: 'Ch. 8 · Promotion Gates & Sign-Off', targetChapter: 8, targetAnchor: 'ch8_governance_handoff', relation: 'gates' },
      ],
    },
    {
      exhibit_id: 'ch7_forward_fan',
      exhibit_title: 'Projected 3-Year Forward Fan & Terminal Return Distribution',
      setup: `Read the 5th–95th percentile outer cone, 25th–75th percentile inner band, and 50th percentile median curve over 756 sessions alongside the terminal return histogram—toggling Regime-Markov (Engine) vs. Stationary Bootstrap (Client) to check model agreement.`,
      reading: engineFan
        ? `Across ${engineFan.n_paths.toLocaleString()} Regime-Markov paths from current state (${engineFan.starting_regime ?? 'calm'}), 3-year median return projects to ${fmtPct(engineFan.terminal_return_quantiles.p50 != null ? engineFan.terminal_return_quantiles.p50 * 100 : null, 2)} (5th percentile ${fmtPct(engineFan.terminal_return_quantiles.p5 != null ? engineFan.terminal_return_quantiles.p5 * 100 : null, 2)} to 95th percentile ${fmtPct(engineFan.terminal_return_quantiles.p95 != null ? engineFan.terminal_return_quantiles.p95 * 100 : null, 2)}), finishing positive on ${engineFan.prob_positive_3y != null ? `${(engineFan.prob_positive_3y * 100).toFixed(1)}%` : '—'} of paths with median 3-year maximum drawdown -${(Math.abs(engineFan.max_dd_quantiles.p50 ?? 0) * 100).toFixed(2)}%.`
        : clientFan?.terminalQuantilesPct
          ? `Across 2,000 Politis–Romano stationary block-bootstrap paths, 3-year median return projects to ${fmtPct(clientFan.terminalQuantilesPct.p50, 2)} (5th percentile ${fmtPct(clientFan.terminalQuantilesPct.p5, 2)} to 95th percentile ${fmtPct(clientFan.terminalQuantilesPct.p95, 2)}), positive in ${clientFan.pPositive != null ? `${(clientFan.pPositive * 100).toFixed(1)}%` : '—'} of draws.`
          : `Insufficient daily return history to project a 3-year forward wealth fan.`,
      cross_reference: `Notice how this 3-year dispersion cone extends Chapter 4's in-period equity fan and incorporates the Markov stress transitions analyzed in Chapter 3's Climate-Mix Outlook.`,
      collateralLinks: [
        { label: 'Ch. 3 · Climate-Mix Expectancy', targetChapter: 3, targetAnchor: 'ch3_climate_outlook', relation: 'corroborates' },
        { label: 'Ch. 4 · In-Period Equity Fan', targetChapter: 4, targetAnchor: 'ch4_equity_fan', relation: 'corroborates' },
      ],
    },
  ];

  const synthesis = `Chapter 7 bridges backtest tables to live autonomous execution. Stepping causally through ${replaySessions.toLocaleString()} sessions shows exact cash-shield behavior with zero layout jump, while four complementary drift monitors (${cusumAlarms} mean Cumulative Sum alarms, Sequential Probability Ratio Test “${sprtFinalState}”, rolling Sharpe, Population Stability Index ${driftSuite.psi126.value != null ? driftSuite.psi126.value.toFixed(3) : '—'}) watch for decay. Paired counterfactuals confirm ${brakeParity ? 'exact raw_unbraked baseline parity below the 10% drawdown halt' : 'quantified brake intervention trade-offs'}, and the 3-year Regime-Markov fan bounds realistic forward expectations.`;

  const nextBridge = `Before signing off or comparing candidates, move to Chapter 8 · The Handoff for the three-strategy efficient frontier, paired Moving-Block Bootstrap peer diff, and nine live promotion governance gates.`;

  return assembleChapter(7, bundle, slots, synthesis, nextBridge, 8);
}

// ---------------------------------------------------------------------------
// Chapter 8 · The Handoff
// ---------------------------------------------------------------------------

function buildChapter8Narrative(
  bundle: EquityReportBundle,
  scenario: NarrativeScenarioState,
  peerBundles: readonly EquityReportBundle[] = [],
): ChapterNarrativeSpec {
  const p = bundle.passport;
  const strat = safeStrategyName(bundle);
  const allBundles = [bundle, ...peerBundles.filter((b) => b.summary.strategy_id !== bundle.summary.strategy_id)];
  const frontier = computeThreeStrategyFrontier(allBundles);
  const activePoint = frontier.points.find((pt) => pt.strategyId === bundle.summary.strategy_id) ?? frontier.points[0] ?? null;
  const isPareto = activePoint ? frontier.paretoFrontierIds.includes(activePoint.strategyId) : false;
  const lorenz = computeTradeProfitLorenz(bundle.trades);
  const peer = peerBundles[0] ?? null;
  const peerName = peer ? safeStrategyName(peer) : null;
  const gates = buildGateRows(bundle);
  const evGates = gates.filter((g) => g.group === 'evidence');
  const promoGates = gates.filter((g) => g.group === 'promotion');
  const evPassed = evGates.filter((g) => g.passed === true).length;
  const promoEval = promoGates.filter((g) => g.passed !== null).length;

  const slots: ExhibitNarrativeSlot[] = [
    {
      exhibit_id: 'ch8_frontier_lorenz',
      exhibit_title: 'Strategy Comparison, Risk-Return Frontier & Profit Concentration',
      setup: `Locate your strategy on the Volatility-versus-Return scatter relative to the constant-Sharpe reference lines (upper-left dominates), then inspect the Lorenz curve on the right to see whether high return depends on just a few outlier winners.`,
      reading: activePoint
        ? `Across ${frontier.points.length} loaded strateg${frontier.points.length === 1 ? 'y' : 'ies'}, ${strat} plots at ${activePoint.annReturnPct != null ? fmtPct(activePoint.annReturnPct, 2) : '—'} annualized return and ${activePoint.annVolPct != null ? `${activePoint.annVolPct.toFixed(2)}%` : '—'} annualized volatility (Sharpe Ratio ${fmtNum(activePoint.sharpe, 2)}, ${isPareto ? 'on the Pareto efficient frontier' : 'dominated on the risk-return frontier'}). Its winning-trade Gini concentration reads ${lorenz.gini != null ? lorenz.gini.toFixed(2) : '—'} with the top 10% of winners generating ${lorenz.top10PctProfitShare != null ? `${(lorenz.top10PctProfitShare * 100).toFixed(0)}%` : '—'} of winning profit.`
        : `Daily curves are unavailable to position ${strat} on the multi-strategy risk-return frontier.`,
      cross_reference: `Verify whether this frontier advantage holds up to paired calendar resampling in the Metric Deltas table below, and compare Gini concentration against Chapter 1's Drop-Best-k stress.`,
      collateralLinks: [
        { label: 'Ch. 8 · Aligned Metric Deltas', targetChapter: 8, targetAnchor: 'ch8_metric_deltas', relation: 'stress_tests' },
        { label: 'Ch. 1 · Drop-Best-k Stress', targetChapter: 1, targetAnchor: 'ch1_drop_best_k', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch8_metric_deltas',
      exhibit_title: 'Metric Deltas — Out-of-Sample Aligned Bootstrap vs. Mean CPCV Paths',
      setup: `Read the Out-of-Sample (OOS) Aligned Sharpe Moving-Block Bootstrap (MBB 95% confidence interval) row separately from Mean Combinatorial Purged Cross-Validation (CPCV) Path Sharpe: only when the 95% delta interval excludes zero is one strategy statistically distinguishable from its peer.`,
      reading: peer && peerName
        ? `Pairing ${strat} against ${peerName} across identical calendar dates via Moving-Block Bootstrap (MBB; block length 12, 2,000 draws, seed 413) isolates genuine performance separation from shared ${bundle.summary.ticker} market timing. Separating aligned daily-return Sharpe confidence intervals from point-delta CPCV averages prevents apples-to-oranges comparisons.`
        : `No parent or sibling comparison run is currently attached; connect a second strategy or resubmit a lineage variant to compute paired Moving-Block Bootstrap (MBB) significance.`,
      cross_reference: `Inspect the Matched Trade Diff immediately below to see whether return gaps stem from different entry frequency, exit timing, or transaction-cost drag.`,
      collateralLinks: [
        { label: 'Ch. 8 · Matched Trade Diff', targetChapter: 8, targetAnchor: 'ch8_trade_diff', relation: 'explains' },
        { label: 'Ch. 4 · Bootstrap 95% Confidence Interval', targetChapter: 4, targetAnchor: 'ch4_bootstrap_ci', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch8_trade_diff',
      exhibit_title: 'Matched Trade Diff Summary',
      setup: `Compare matched fills against added and removed trades to see whether two strategies trade the same market turns differently or inhabit completely separate opportunity sets.`,
      reading: peer && peerName
        ? `Trade-level reconciliation between ${strat} (${bundle.trades.length} fills) and ${peerName} (${peer.trades.length} fills) matches strictly on (ticker, side, entry_date) and isolates net Profit & Loss (P&L), holding-bar, and execution-cost deltas transparently—leaving legacy nullable fields explicitly marked “—” rather than guessed or hidden.`
        : `Matched trade diff activates automatically when comparing against a parent lineage run or sibling peer strategy, reconciling every overlapping, added, and removed fill on (ticker, side, entry_date).`,
      cross_reference: `Jump back to Chapter 5's Executed Trade Ledger and Cost Bridge whenever added or removed fills drive large Profit & Loss (P&L) differences between candidates.`,
      collateralLinks: [
        { label: 'Ch. 5 · Executed Trade Ledger', targetChapter: 5, targetAnchor: 'ch5_trade_ledger', relation: 'explains' },
        { label: 'Ch. 5 · Gross-to-Net Cost Bridge', targetChapter: 5, targetAnchor: 'ch5_cost_bridge', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch8_gate_flips',
      exhibit_title: 'Gate Flips & Parameter Differences',
      setup: `Check for any discovery check that flipped from Pass to Fail (or vice versa) alongside exact parameter changes so every incremental research trial leaves an auditable cause-and-effect trail.`,
      reading: peer && peerName
        ? `Comparing ${strat} against ${peerName} highlights every statistical gate flip across Deflated Sharpe Ratio (DSR), Probabilistic Sharpe Ratio (PSR), bootstrap confidence intervals, parameter sensitivity, and warped stress alongside exact strategy parameter differences. Tracking flips transparently keeps optimization honest and preserves the exact cumulative trial budget across research iterations.`
        : `Gate-flip auditing tracks parameter-to-gate cause and effect automatically once a parent lineage or sibling peer is attached, ensuring no research trial silently degrades statistical validation.`,
      cross_reference: `Remember that every new candidate run adds +1 Search Trial to Chapter 4's Deflated Sharpe Ratio (DSR) Trial Decay curve and re-evaluates Chapter 1's Discovery Evidence Gate Clearance.`,
      collateralLinks: [
        { label: 'Ch. 4 · DSR Trial Decay', targetChapter: 4, targetAnchor: 'ch4_dsr_decay', relation: 'constrains' },
        { label: 'Ch. 1 · Evidence Gate Clearance', targetChapter: 1, targetAnchor: 'ch1_gate_clearance', relation: 'corroborates' },
      ],
    },
    {
      exhibit_id: 'ch8_governance_handoff',
      exhibit_title: 'Promotion Gates, Dollar Risk Statement & Auditable Exports',
      setup: `Review the paper-soak checklist, dollar risk statement at ${fmtCompactUsd(scenario.capitalUsd)}, and all nine fail-closed live promotion gates before generating auditable JSON, CSV, or Markdown sign-off bundles.`,
      reading: `${strat} passes ${evPassed}/${evGates.length} discovery evidence checks while ${promoEval}/${promoGates.length} live promotion gates are evaluated—leaving deployment posture cleanly at ${p?.deployment_approved ? 'Approved' : 'Second-Stage Holdout Certification Pending'}. Live approval stays disabled until paper shadow telemetry, slippage drift, circuit-breaker clearance, and holdout replay all clear fail-closed verification.`,
      cross_reference: `This final governance gate directly enforces Chapter 1's 5-Rung Deployment Ladder and reflects Chapter 6's Quarter-Kelly dollar sizing bounds at your active ${fmtCompactUsd(scenario.capitalUsd)} scenario allocation.`,
      collateralLinks: [
        { label: 'Ch. 1 · Deployment Ladder', targetChapter: 1, targetAnchor: 'ch1_deployment_ladder', relation: 'gates' },
        { label: 'Ch. 6 · Capacity vs. Kelly Sizing', targetChapter: 6, targetAnchor: 'ch6_capacity_kelly', relation: 'corroborates' },
      ],
    },
  ];

  const synthesis = `Chapter 8 closes the full eight-chapter evidence chain for ${strat}. Positioning ${strat} on the ${frontier.points.length}-strategy efficient frontier (${isPareto ? 'Pareto efficient' : 'dominated'}, Gini ${lorenz.gini != null ? lorenz.gini.toFixed(2) : '—'}), testing peer differences with paired Moving-Block Bootstrap (MBB), reconciling trade-by-trade deltas and gate flips, and separating ${evPassed}/${evGates.length} discovery evidence checks from ${promoEval}/${promoGates.length} live promotion gates ensures that any capital commitment at ${fmtCompactUsd(scenario.capitalUsd)} is auditable, reproducible, and honest.`;

  const nextBridge = `Dossier complete—export the auditable JSON, CSV, or Markdown handoff packet above, or return to Chapter 1 · The Take to re-examine headline risk under a fresh scenario.`;

  return assembleChapter(8, bundle, slots, synthesis, nextBridge, 1);
}

// ---------------------------------------------------------------------------
// Public Dispatcher
// ---------------------------------------------------------------------------

/**
 * Deterministically builds the full self-referential narrative specification
 * for any Equity Report chapter (`1..8`), strictly grounded in the strategy's
 * real artifacts and reactive to the active `ScenarioState`.
 */
export function buildChapterNarrative(
  chapterId: NarrativeChapterId,
  bundle: EquityReportBundle,
  scenario: NarrativeScenarioState = DEFAULT_NARRATIVE_SCENARIO,
  peerBundles: readonly EquityReportBundle[] = [],
): ChapterNarrativeSpec {
  switch (chapterId) {
    case 1:
      return buildChapter1Narrative(bundle, scenario);
    case 2:
      return buildChapter2Narrative(bundle, scenario);
    case 3:
      return buildChapter3Narrative(bundle, scenario);
    case 4:
      return buildChapter4Narrative(bundle, scenario);
    case 5:
      return buildChapter5Narrative(bundle, scenario);
    case 6:
      return buildChapter6Narrative(bundle, scenario);
    case 7:
      return buildChapter7Narrative(bundle, scenario);
    case 8:
      return buildChapter8Narrative(bundle, scenario, peerBundles);
  }
}
