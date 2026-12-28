import {
  closedTradesByExit,
  computeFullRiskScorecard,
  dailyReturns,
} from '@/lib/equityReportAnalytics';
import type {
  EquityReportBundle,
  LensCheckRow,
  TwoLayerLensEvaluation,
  UserDecisionLensCriteria,
} from '@/types/equityReport';

export interface Stage2PortfolioSnapshot {
  universeId: string | null;
  nTickers: number | null;
  nEff: number | null;
  rhoSameDate: number | null;
  pfExTop5: number | null;
  dpfVsRand: number | null;
  halfAPf: number | null;
  halfBPf: number | null;
  ulcerIndex: number | null;
  isMultiTicker: boolean;
  evaluationInstrument: string | null;
  evaluationHorizon: string | null;
  viabilityClass: string | null;
  evaluationProfileSha256: string | null;
  evaluationMeanHoldingBars: number | null;
  gateProfileId: string | null;
  gateProfileSha256: string | null;
  portfolioCpuFp64ReceiptSha256: string | null;
  portfolioMapSha256: string | null;
  isPooledMl: boolean;
  entitySplitOosPassed: boolean | null;
  entitySplitOosSummary: Record<string, unknown> | null;
  reliabilityPassed: boolean | null;
  reliabilityOverall: number | null;
  reliabilityHardFailures: string[];
  scientificPassed: boolean | null;
  scientificStatusLabel: string;
  scientificBlockers: string[];
  // Basic scalar observables for Layer 2 mandate evaluation
  maxDrawdownPct: number | null;
  profitFactor: number | null;
  nTrades: number | null;
}

export const DEFAULT_USER_DECISION_LENS: UserDecisionLensCriteria = {
  mode: 'mandate_overlay',
  maxDrawdownPct: 20,
  minProfitFactor: 1.25,
  minPfExTop5: 1.1,
  minTrades: 60,
  minHalfPf: 1.0,
  minEffectiveSamples: 30,
};

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonEmptyOrNull(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Extracts Track A Stage 2 evaluation, governance, and Portfolio Passport v2
 * metrics with clean precedence:
 *   bundle.passport -> bundle.exportValidation.passport -> bundle.exportValidation.executive_summary
 *
 * Certified engine fields stay strictly `null` when absent (never fabricated).
 */
export function extractStage2Snapshot(
  bundle: EquityReportBundle,
): Stage2PortfolioSnapshot {
  const p = bundle.passport;
  const ep = bundle.exportValidation?.passport ?? null;
  const es = bundle.exportValidation?.executive_summary ?? null;

  const universeId =
    nonEmptyOrNull(p?.universe_id) ??
    nonEmptyOrNull(ep?.universe_id) ??
    nonEmptyOrNull(es?.universe_id);
  const nTickers =
    finiteOrNull(p?.n_tickers) ??
    finiteOrNull(ep?.n_tickers) ??
    finiteOrNull(es?.n_tickers);
  const nEff =
    finiteOrNull(p?.n_eff) ??
    finiteOrNull(ep?.n_eff) ??
    finiteOrNull(es?.n_eff);
  const rhoSameDate =
    finiteOrNull(p?.rho_same_date) ??
    finiteOrNull(ep?.rho_same_date) ??
    finiteOrNull(es?.rho_same_date);
  const pfExTop5 =
    finiteOrNull(p?.pf_ex_top5) ??
    finiteOrNull(ep?.pf_ex_top5) ??
    finiteOrNull(es?.pf_ex_top5);
  const dpfVsRand =
    finiteOrNull(p?.dpf_vs_rand) ??
    finiteOrNull(ep?.dpf_vs_rand) ??
    finiteOrNull(es?.dpf_vs_rand);
  const halfAPf =
    finiteOrNull(p?.portfolio_half_a_pf) ??
    finiteOrNull(ep?.portfolio_half_a_pf) ??
    finiteOrNull(p?.half_a_pf) ??
    finiteOrNull(ep?.half_a_pf) ??
    finiteOrNull(es?.half_a_pf);
  const halfBPf =
    finiteOrNull(p?.portfolio_half_b_pf) ??
    finiteOrNull(ep?.portfolio_half_b_pf) ??
    finiteOrNull(p?.half_b_pf) ??
    finiteOrNull(ep?.half_b_pf) ??
    finiteOrNull(es?.half_b_pf);
  const ulcerIndex =
    finiteOrNull(p?.ulcer_index) ??
    finiteOrNull(ep?.ulcer_index) ??
    finiteOrNull(es?.ulcer_index);

  const isMultiTicker =
    (nTickers != null && nTickers > 1) || universeId != null || nEff != null;

  const evaluationInstrument =
    nonEmptyOrNull(p?.evaluation_instrument) ??
    nonEmptyOrNull(ep?.evaluation_instrument);
  const evaluationHorizon =
    nonEmptyOrNull(p?.evaluation_horizon) ??
    nonEmptyOrNull(ep?.evaluation_horizon);
  const viabilityClass =
    nonEmptyOrNull(p?.viability_class) ??
    nonEmptyOrNull(ep?.viability_class);
  const evaluationProfileSha256 =
    nonEmptyOrNull(p?.evaluation_profile_sha256) ??
    nonEmptyOrNull(ep?.evaluation_profile_sha256);
  const evaluationMeanHoldingBars =
    finiteOrNull(p?.evaluation_mean_holding_bars) ??
    finiteOrNull(ep?.evaluation_mean_holding_bars);
  const gateProfileId =
    nonEmptyOrNull(p?.gate_profile_id) ?? nonEmptyOrNull(ep?.gate_profile_id);
  const gateProfileSha256 =
    nonEmptyOrNull(p?.gate_profile_sha256) ??
    nonEmptyOrNull(ep?.gate_profile_sha256);
  const portfolioCpuFp64ReceiptSha256 =
    nonEmptyOrNull(p?.portfolio_cpu_fp64_receipt_sha256) ??
    nonEmptyOrNull(ep?.portfolio_cpu_fp64_receipt_sha256);
  const portfolioMapSha256 =
    nonEmptyOrNull(p?.portfolio_map_sha256) ??
    nonEmptyOrNull(ep?.portfolio_map_sha256);

  const isPooledMl = Boolean(
    p?.is_pooled_ml_strategy ?? ep?.is_pooled_ml_strategy ?? false,
  );
  const entitySplitOosPassed =
    typeof p?.entity_split_oos_passed === 'boolean'
      ? p.entity_split_oos_passed
      : typeof ep?.entity_split_oos_passed === 'boolean'
        ? ep.entity_split_oos_passed
        : null;
  const entitySplitOosSummary =
    p?.entity_split_oos_summary ?? ep?.entity_split_oos_summary ?? null;

  const reliabilityPassed =
    typeof p?.reliability_passed === 'boolean'
      ? p.reliability_passed
      : typeof ep?.reliability_passed === 'boolean'
        ? ep.reliability_passed
        : typeof es?.reliability_passed === 'boolean'
          ? es.reliability_passed
          : null;
  const reliabilityOverall =
    finiteOrNull(p?.reliability_overall) ??
    finiteOrNull(ep?.reliability_overall) ??
    finiteOrNull(es?.reliability_score);
  const reliabilityHardFailures = Array.isArray(p?.reliability_hard_failures)
    ? p.reliability_hard_failures
    : Array.isArray(ep?.reliability_hard_failures)
      ? ep.reliability_hard_failures
      : [];

  const scientificBlockers: string[] = [];
  if (reliabilityPassed === false) {
    scientificBlockers.push('Engine reliability gate failed');
  }
  for (const fail of reliabilityHardFailures) {
    scientificBlockers.push(fail);
  }
  if (isPooledMl && entitySplitOosPassed !== true) {
    scientificBlockers.push(
      entitySplitOosPassed === false
        ? 'Entity-split out-of-sample gate failed'
        : 'Entity-split out-of-sample gate not yet verified',
    );
  }

  let scientificPassed: boolean | null;
  let scientificStatusLabel: string;
  if (reliabilityPassed === null) {
    if (isPooledMl && entitySplitOosPassed === false) {
      scientificPassed = false;
      scientificStatusLabel = 'Failed';
    } else {
      scientificPassed = null;
      scientificStatusLabel = 'Not evaluated';
    }
  } else if (
    reliabilityPassed === true &&
    reliabilityHardFailures.length === 0 &&
    (!isPooledMl || entitySplitOosPassed === true)
  ) {
    scientificPassed = true;
    scientificStatusLabel = 'Passed';
  } else {
    scientificPassed = false;
    scientificStatusLabel = 'Failed';
  }

  // Basic scalar observables for Layer 2 mandate evaluation (fallback to local series only for basic scalars)
  const closedTrades = closedTradesByExit(bundle.trades);
  const series =
    bundle.dailyReturns && bundle.dailyReturns.length >= 2
      ? bundle.dailyReturns
          .filter((d) => Number.isFinite(d.daily_return))
          .map((d) => ({ date: d.date, value: d.daily_return }))
      : dailyReturns(bundle.chartData);
  const scorecard =
    closedTrades.length > 0 || series.length >= 2
      ? computeFullRiskScorecard(
          series,
          bundle.chartData?.market_price_curve,
          closedTrades,
        )
      : null;

  const rawMaxDd =
    finiteOrNull(es?.max_drawdown_pct) ??
    finiteOrNull(scorecard?.maxDdPct ?? null);
  const maxDrawdownPct = rawMaxDd != null ? Math.abs(rawMaxDd) : null;

  let derivedProfitFactor: number | null = null;
  if (closedTrades.length > 0) {
    let grossWin = 0;
    let grossLoss = 0;
    for (const tr of closedTrades) {
      const pnl = tr.realized_pnl ?? 0;
      if (pnl > 0) grossWin += pnl;
      else if (pnl < 0) grossLoss += Math.abs(pnl);
    }
    if (grossLoss > 1e-9) derivedProfitFactor = grossWin / grossLoss;
    else if (grossWin > 0) derivedProfitFactor = 100;
  }
  const profitFactor =
    finiteOrNull(es?.profit_factor) ??
    finiteOrNull(bundle.exportValidation?.trade_analytics?.profit_factor) ??
    derivedProfitFactor;

  const nTrades =
    finiteOrNull(es?.n_trades) ??
    finiteOrNull(bundle.exportValidation?.trade_analytics?.total_trades) ??
    finiteOrNull(p?.n_trades_total) ??
    (closedTrades.length > 0 ? closedTrades.length : null);

  return {
    universeId,
    nTickers,
    nEff,
    rhoSameDate,
    pfExTop5,
    dpfVsRand,
    halfAPf,
    halfBPf,
    ulcerIndex,
    isMultiTicker,
    evaluationInstrument,
    evaluationHorizon,
    viabilityClass,
    evaluationProfileSha256,
    evaluationMeanHoldingBars,
    gateProfileId,
    gateProfileSha256,
    portfolioCpuFp64ReceiptSha256,
    portfolioMapSha256,
    isPooledMl,
    entitySplitOosPassed,
    entitySplitOosSummary,
    reliabilityPassed,
    reliabilityOverall,
    reliabilityHardFailures,
    scientificPassed,
    scientificStatusLabel,
    scientificBlockers,
    maxDrawdownPct,
    profitFactor,
    nTrades,
  };
}

/**
 * Evaluates a user-owned Layer 2 Decision Lens on top of the immutable Layer 1
 * engine scientific gate, enforcing the ADR 2026-12-27 one-way ratchet:
 *   - Layer 2 can tighten eligibility or mark a run exploratory.
 *   - Layer 2 can NEVER override a failed or unverified Layer 1 scientific gate.
 */
export function evaluateTwoLayerLens(
  snapshot: Stage2PortfolioSnapshot,
  criteria: UserDecisionLensCriteria,
): TwoLayerLensEvaluation {
  const minHalfObserved =
    snapshot.halfAPf != null && snapshot.halfBPf != null
      ? Math.min(snapshot.halfAPf, snapshot.halfBPf)
      : null;

  const checks: LensCheckRow[] = [
    {
      id: 'max_drawdown_pct',
      label: 'Max Drawdown',
      observed: snapshot.maxDrawdownPct,
      observedDisplay:
        snapshot.maxDrawdownPct != null
          ? `${snapshot.maxDrawdownPct.toFixed(2)}%`
          : '—',
      thresholdDisplay: `≤ ${criteria.maxDrawdownPct.toFixed(1)}%`,
      passed:
        snapshot.maxDrawdownPct != null
          ? snapshot.maxDrawdownPct <= criteria.maxDrawdownPct
          : null,
    },
    {
      id: 'profit_factor',
      label: 'Profit Factor',
      observed: snapshot.profitFactor,
      observedDisplay:
        snapshot.profitFactor != null ? snapshot.profitFactor.toFixed(2) : '—',
      thresholdDisplay: `≥ ${criteria.minProfitFactor.toFixed(2)}`,
      passed:
        snapshot.profitFactor != null
          ? snapshot.profitFactor >= criteria.minProfitFactor
          : null,
    },
    {
      id: 'min_trades',
      label: 'Closed Trades',
      observed: snapshot.nTrades,
      observedDisplay:
        snapshot.nTrades != null ? Math.round(snapshot.nTrades).toString() : '—',
      thresholdDisplay: `≥ ${Math.round(criteria.minTrades)}`,
      passed:
        snapshot.nTrades != null ? snapshot.nTrades >= criteria.minTrades : null,
    },
    {
      id: 'pf_ex_top5',
      label: 'Profit Factor ex-Top-5',
      observed: snapshot.pfExTop5,
      observedDisplay:
        snapshot.pfExTop5 != null ? snapshot.pfExTop5.toFixed(2) : '—',
      thresholdDisplay: `≥ ${criteria.minPfExTop5.toFixed(2)}`,
      passed:
        snapshot.pfExTop5 != null
          ? snapshot.pfExTop5 >= criteria.minPfExTop5
          : null,
    },
    {
      id: 'half_pf',
      label: 'Worst Half (A / B) Profit Factor',
      observed: minHalfObserved,
      observedDisplay:
        minHalfObserved != null ? minHalfObserved.toFixed(2) : '—',
      thresholdDisplay: `≥ ${criteria.minHalfPf.toFixed(2)}`,
      passed:
        minHalfObserved != null ? minHalfObserved >= criteria.minHalfPf : null,
    },
    {
      id: 'n_eff',
      label: 'Effective Sample Size (n_eff)',
      observed: snapshot.nEff,
      observedDisplay: snapshot.nEff != null ? snapshot.nEff.toFixed(1) : '—',
      thresholdDisplay: `≥ ${criteria.minEffectiveSamples.toFixed(0)}`,
      passed:
        snapshot.nEff != null
          ? snapshot.nEff >= criteria.minEffectiveSamples
          : null,
    },
  ];

  const evaluated = checks.filter((c) => c.passed !== null);
  const userBlockers = evaluated
    .filter((c) => c.passed === false)
    .map((c) => `${c.label} (${c.observedDisplay} vs ${c.thresholdDisplay})`);

  const userMandatePassed =
    evaluated.length > 0 && evaluated.every((c) => c.passed === true);
  const exploratoryOnly = criteria.mode === 'exploratory_screening';
  const combinedLiveEligible =
    !exploratoryOnly && snapshot.scientificPassed === true && userMandatePassed;

  return {
    mode: criteria.mode,
    scientificPassed: snapshot.scientificPassed,
    scientificStatusLabel: snapshot.scientificStatusLabel,
    scientificBlockers: snapshot.scientificBlockers,
    userMandatePassed,
    combinedLiveEligible,
    exploratoryOnly,
    checks,
    userBlockers,
  };
}

export function shortenDigest(digest: string | null | undefined, head = 10): string {
  if (!digest) return '—';
  const clean = digest.trim();
  if (clean.length <= head + 4) return clean;
  return `${clean.slice(0, head)}…`;
}
