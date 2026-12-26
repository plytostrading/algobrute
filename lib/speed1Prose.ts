import type {
  ComputedWallMetric,
  DeltaPacket,
  DropBestKRow,
  EquityReportBundle,
  EquityTradeRecord,
  GateCheckRow,
  HoldoutContaminationStatus,
  MetricDelta,
  ReportChapterMeta,
} from '@/types/equityReport';

// ---------------------------------------------------------------------------
// v8 Relabel Constants (single source of truth enforced across UI & tests)
// ---------------------------------------------------------------------------

export const V8_RELABELS = {
  gatesSeparation: '9 promotion gates, separate from evidence checks',
  regimeShadow: 'v2.5 Shadow, not used by live bots',
  hazardScore: 'Raw p01 hazard score, uncalibrated',
  circuitBreakerLatch: 'Permanent latch: halts until an operator acts',
  pairwiseComparison: 'Pairwise comparison with the best strategy',
  pendingLeg2: 'Pending leg-2 replay',
  alignedSharpeLabel: 'OOS Aligned Sharpe (MBB 95% CI)',
  meanCpcvSharpeLabel: 'Mean CPCV Path Sharpe (point delta)',
} as const;

export const REPORT_CHAPTERS: readonly ReportChapterMeta[] = [
  {
    id: 0,
    slug: 'wall',
    shortLabel: 'Wall',
    title: 'Overview Wall',
    question: 'At-a-glance verdict, lineage, and key answers.',
    wave: 1,
    ticket: 'AB-415',
  },
  {
    id: 1,
    slug: 'take',
    shortLabel: '1 · Take',
    title: 'The Take',
    question: 'Should I trust this?',
    wave: 1,
    ticket: 'AB-416',
  },
  {
    id: 2,
    slug: 'idea',
    shortLabel: '2 · Idea',
    title: 'The Idea',
    question: 'What am I betting on?',
    wave: 1,
    ticket: 'AB-416',
  },
  {
    id: 3,
    slug: 'weather',
    shortLabel: '3 · Weather',
    title: 'The Weather',
    question: 'When does it work, and when is the forecast late?',
    wave: 2,
    ticket: 'AB-417',
  },
  {
    id: 4,
    slug: 'proof',
    shortLabel: '4 · Proof',
    title: 'The Proof',
    question: 'Is it skill, given every try?',
    wave: 2,
    ticket: 'AB-418',
  },
  {
    id: 5,
    slug: 'trade',
    shortLabel: '5 · Trade',
    title: 'The Trade',
    question: 'Where is money made, lost, or left behind?',
    wave: 2,
    ticket: 'AB-419',
  },
  {
    id: 6,
    slug: 'size',
    shortLabel: '6 · Size',
    title: 'The Size',
    question: 'How much should I risk?',
    wave: 2,
    ticket: 'AB-420',
  },
  {
    id: 7,
    slug: 'bot',
    shortLabel: '7 · Bot',
    title: 'The Bot',
    question: 'What will it do without me?',
    wave: 2,
    ticket: 'AB-421',
  },
  {
    id: 8,
    slug: 'handoff',
    shortLabel: '8 · Handoff',
    title: 'The Handoff',
    question: 'What changes if I sign?',
    wave: 2,
    ticket: 'AB-422',
  },
] as const;

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

export function fmtUsd(value: number | null | undefined, signed = false): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function fmtPct(
  value: number | null | undefined,
  decimals = 2,
  signed = true,
): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(decimals)}%`;
}

export function fmtNum(value: number | null | undefined, decimals = 2): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toFixed(decimals);
}

// ---------------------------------------------------------------------------
// Deterministic computations over real trades
// ---------------------------------------------------------------------------

export function computeDropBestK(
  trades: EquityTradeRecord[],
  ks: readonly number[] = [0, 1, 3, 5],
): DropBestKRow[] {
  const closed = trades.filter(
    (t) => t.realized_pnl != null && Number.isFinite(t.realized_pnl),
  );
  const totalPnl = closed.reduce((acc, t) => acc + (t.realized_pnl ?? 0), 0);
  const sortedDesc = [...closed].sort(
    (a, b) => (b.realized_pnl ?? 0) - (a.realized_pnl ?? 0),
  );

  return ks.map((k) => {
    const safeK = Math.min(k, sortedDesc.length);
    const dropped = sortedDesc.slice(0, safeK);
    const remaining = sortedDesc.slice(safeK);
    const netPnlUsd = remaining.reduce((acc, t) => acc + (t.realized_pnl ?? 0), 0);
    const pctReturns = remaining
      .map((t) => t.realized_pnl_pct)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const avgTradePct =
      pctReturns.length > 0
        ? pctReturns.reduce((a, b) => a + b, 0) / pctReturns.length
        : null;
    return {
      k: safeK,
      remainingTrades: remaining.length,
      netPnlUsd,
      pctOfTotalPnl:
        Math.abs(totalPnl) > 1e-6 ? (netPnlUsd / totalPnl) * 100 : null,
      avgTradePct,
      droppedTickersOrDates: dropped.map(
        (t) => `${t.exit_date ?? t.entry_date} (${fmtUsd(t.realized_pnl, true)})`,
      ),
    };
  });
}

export function selectMedianTrade(
  trades: EquityTradeRecord[],
): EquityTradeRecord | null {
  const closed = trades.filter(
    (t) => t.realized_pnl != null && Number.isFinite(t.realized_pnl),
  );
  if (closed.length === 0) return null;
  const sorted = [...closed].sort(
    (a, b) => (a.realized_pnl ?? 0) - (b.realized_pnl ?? 0),
  );
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? null;
}

export function aggregateMonthlyPnl(
  trades: EquityTradeRecord[],
): Array<{ month: string; pnlUsd: number; tradeCount: number }> {
  const buckets = new Map<string, { pnlUsd: number; tradeCount: number }>();
  for (const t of trades) {
    if (t.realized_pnl == null || !Number.isFinite(t.realized_pnl)) continue;
    const rawDate = t.exit_date ?? t.entry_date;
    const month = rawDate ? rawDate.slice(0, 7) : 'Unknown';
    const cur = buckets.get(month) ?? { pnlUsd: 0, tradeCount: 0 };
    cur.pnlUsd += t.realized_pnl;
    cur.tradeCount += 1;
    buckets.set(month, cur);
  }
  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      pnlUsd: Number(v.pnlUsd.toFixed(2)),
      tradeCount: v.tradeCount,
    }));
}

export function buildCumulativeTradeWaterfall(
  trades: EquityTradeRecord[],
): Array<{
  idx: number;
  label: string;
  tradePnlUsd: number;
  cumulativePnlUsd: number;
  exitReason: string;
}> {
  const ordered = [...trades]
    .filter((t) => t.realized_pnl != null && Number.isFinite(t.realized_pnl))
    .sort((a, b) =>
      (a.exit_date ?? a.entry_date).localeCompare(b.exit_date ?? b.entry_date),
    );
  let running = 0;
  return ordered.map((t, i) => {
    const tradePnlUsd = Number((t.realized_pnl ?? 0).toFixed(2));
    running = Number((running + tradePnlUsd).toFixed(2));
    return {
      idx: i + 1,
      label: t.exit_date ?? t.entry_date,
      tradePnlUsd,
      cumulativePnlUsd: running,
      exitReason: t.exit_reason ?? 'Unspecified',
    };
  });
}

// ---------------------------------------------------------------------------
// Evidence Checks vs. 9 Promotion Gates (strictly separated per v8)
// ---------------------------------------------------------------------------

export function buildGateRows(bundle: EquityReportBundle): GateCheckRow[] {
  const p = bundle.passport;
  const isStage2Evaluated = p?.stage2_certification_verdict != null;

  const evidenceChecks: GateCheckRow[] = [
    {
      id: 'ev_psr',
      label: 'PSR ≥ 0.95',
      group: 'evidence',
      passed: p ? p.psr >= 0.95 : null,
      displayValue: p ? p.psr.toFixed(3) : '—',
      detail: 'Probabilistic Sharpe Ratio testing whether true Sharpe exceeds 0.',
    },
    {
      id: 'ev_dsr',
      label: 'DSR ≥ 0.50 (trial-adjusted)',
      group: 'evidence',
      passed: p ? p.dsr >= 0.5 : null,
      displayValue: p ? p.dsr.toFixed(3) : '—',
      detail: bundle.receiptStrategy
        ? `Deflated Sharpe across ${bundle.receiptStrategy.dsr_trials} cumulative trials.`
        : 'Deflated Sharpe Ratio adjusted for selection bias.',
    },
    {
      id: 'ev_ci',
      label: 'Bootstrap Sharpe 95% CI > 0',
      group: 'evidence',
      passed: p ? p.bootstrap_sharpe_ci_lower > 0 : null,
      displayValue: p
        ? `[${p.bootstrap_sharpe_ci_lower.toFixed(2)}, ${p.bootstrap_sharpe_ci_upper.toFixed(2)}]`
        : '—',
      detail: 'Stationary bootstrap confidence interval lower bound.',
    },
    {
      id: 'ev_mintrl',
      label: 'MinTRL Track Length',
      group: 'evidence',
      passed: p ? p.min_trl_passed : null,
      displayValue: p
        ? `${p.actual_trl_observations.toLocaleString()} / ${p.min_trl_observations.toLocaleString()} bars`
        : '—',
      detail: 'Minimum observations needed to distinguish Sharpe from zero.',
    },
    {
      id: 'ev_pbo',
      label: 'PBO ≤ 0.30',
      group: 'evidence',
      passed: p ? p.pbo <= 0.3 : null,
      displayValue: p ? `${(p.pbo * 100).toFixed(0)}%` : '—',
      detail: 'Probability of Backtest Overfitting across CPCV splits.',
    },
    {
      id: 'ev_sensitivity',
      label: 'No Fragile Parameters',
      group: 'evidence',
      passed: p ? p.fragile_parameters.length === 0 : null,
      displayValue: p
        ? p.fragile_parameters.length === 0
          ? '0 fragile'
          : p.fragile_parameters.join(', ')
        : '—',
      detail: 'Sensitivity stability scan across adjacent parameter perturbations.',
    },
    {
      id: 'ev_warped_stress',
      label: 'Warped Stress Branches',
      group: 'evidence',
      passed: p?.warped_stress_passed ?? null,
      displayValue:
        p?.warped_stress_branches_evaluated != null
          ? `${p.warped_stress_branches_evaluated} branches`
          : 'Not evaluated',
      detail: 'Drift-neutral log-return warped stress test.',
    },
    {
      id: 'ev_mcs',
      label: 'Model Confidence Set (MCS)',
      group: 'evidence',
      passed: p ? p.mcs_included : null,
      displayValue: p ? (p.mcs_included ? 'Included' : 'Excluded') : '—',
      detail: V8_RELABELS.pairwiseComparison,
    },
    {
      id: 'ev_spa',
      label: 'SPA Test vs Benchmark',
      group: 'evidence',
      passed: p?.spa_ran ? p.spa_p_value < 0.05 : null,
      displayValue: p?.spa_ran ? `p=${p.spa_p_value.toFixed(3)}` : 'Not evaluated',
      detail: 'Hansen Superior Predictive Ability test.',
    },
    {
      id: 'ev_costed',
      label: 'Cell Verdicts Costed',
      group: 'evidence',
      passed: p ? p.backtest_cell_verdicts_costed : null,
      displayValue: p ? `${p.backtest_cost_pct_per_trade.toFixed(3)}%/trade` : '—',
      detail: 'Tier 0–2 transaction costs charged on every fill.',
    },
  ];

  // Exactly 9 promotion gates mirroring services/paper_to_live.py:163-467.
  // Never show fake pass when Stage 2 / paper-to-live has not evaluated the gate.
  const promotionGates: GateCheckRow[] = [
    {
      id: 'pg_1',
      label: '1. Paper Shadow Window Complete',
      group: 'promotion',
      passed: null,
      displayValue: 'Not evaluated',
      detail: 'Requires live paper soak runtime telemetry.',
    },
    {
      id: 'pg_2',
      label: '2. Live vs. Backtest Slippage Drift',
      group: 'promotion',
      passed: null,
      displayValue: 'Not evaluated',
      detail: 'Evaluated after paper execution fills accumulate.',
    },
    {
      id: 'pg_3',
      label: '3. Regime Calibration Coverage',
      group: 'promotion',
      passed: p && isStage2Evaluated ? p.qualified_regime_coverage_pct >= 0.5 : null,
      displayValue:
        p && isStage2Evaluated
          ? `${(p.qualified_regime_coverage_pct * 100).toFixed(0)}%`
          : 'Not evaluated',
      detail: V8_RELABELS.regimeShadow,
    },
    {
      id: 'pg_4',
      label: '4. Circuit-Breaker Latch Clearance',
      group: 'promotion',
      passed: null,
      displayValue: 'Not evaluated',
      detail: V8_RELABELS.circuitBreakerLatch,
    },
    {
      id: 'pg_5',
      label: '5. Holdout Leg-2 Replay Verdict',
      group: 'promotion',
      passed: isStage2Evaluated ? p?.stage2_certification_verdict === 'pass' : null,
      displayValue: isStage2Evaluated
        ? (p?.stage2_certification_verdict ?? 'Not evaluated')
        : V8_RELABELS.pendingLeg2,
      detail: 'Leg-2 walk-forward out-of-sample execution replay.',
    },
    {
      id: 'pg_6',
      label: '6. Deflated Sharpe Promotion Gate',
      group: 'promotion',
      passed: isStage2Evaluated && p ? p.dsr >= 0.5 : null,
      displayValue: isStage2Evaluated && p ? p.dsr.toFixed(3) : 'Not evaluated',
      detail: 'Fail-closed Gate 6 (requires non-null DSR above threshold).',
    },
    {
      id: 'pg_7',
      label: '7. Sizing & Notional Health',
      group: 'promotion',
      passed: isStage2Evaluated && p ? p.paper_sizing_health === 'adequate' : null,
      displayValue:
        isStage2Evaluated && p ? p.paper_sizing_health : 'Not evaluated',
      detail: 'Checks paper/live minimum trade notional viability.',
    },
    {
      id: 'pg_8',
      label: '8. Multiple-Testing Budget Check',
      group: 'promotion',
      passed: isStage2Evaluated && p ? p.min_trl_passed : null,
      displayValue: isStage2Evaluated ? (p?.min_trl_passed ? 'Pass' : 'Fail') : 'Not evaluated',
      detail: 'Fail-closed Gate 8 verifying trial budget and evidence length.',
    },
    {
      id: 'pg_9',
      label: '9. Deployment Sign-Off Approval',
      group: 'promotion',
      passed: p?.deployment_approved === true ? true : null,
      displayValue: p?.deployment_approved ? 'Approved' : 'Not evaluated',
      detail: 'Final passport deployment gate before live capital routing.',
    },
  ];

  return [...evidenceChecks, ...promotionGates];
}

// ---------------------------------------------------------------------------
// 4x2 Computed-Answer Wall
// ---------------------------------------------------------------------------

export function buildComputedWall(bundle: EquityReportBundle): ComputedWallMetric[] {
  const p = bundle.passport;
  const trades = bundle.trades;
  const closedPnl = trades.reduce((sum, t) => sum + (t.realized_pnl ?? 0), 0);
  const drop1 = computeDropBestK(trades, [1])[0];
  const evidence = buildGateRows(bundle).filter((g) => g.group === 'evidence');
  const evPassed = evidence.filter((g) => g.passed === true).length;
  const evFailed = evidence.filter((g) => g.passed === false).length;
  const promo = buildGateRows(bundle).filter((g) => g.group === 'promotion');
  const promoEval = promo.filter((g) => g.passed !== null).length;

  return [
    {
      id: 'wall_sharpe',
      label: V8_RELABELS.meanCpcvSharpeLabel,
      value: fmtNum(p?.sharpe_mean ?? bundle.summary.sharpe_ratio, 2),
      sub: p
        ? `Std ${p.sharpe_std.toFixed(2)} across ${p.cpcv_n_paths} paths`
        : 'Awaiting passport',
      tone:
        (p?.sharpe_mean ?? 0) >= 1
          ? 'mint'
          : (p?.sharpe_mean ?? 0) > 0
            ? 'warn'
            : 'alert',
      lensId: 'chrome.wall',
    },
    {
      id: 'wall_dsr',
      label: 'Deflated Sharpe (DSR)',
      value: fmtNum(p?.dsr, 3),
      sub: bundle.receiptStrategy
        ? `Trial-adjusted (N=${bundle.receiptStrategy.dsr_trials})`
        : 'Selection-bias adjusted',
      tone: p && p.dsr >= 0.5 ? 'mint' : 'alert',
      lensId: 'ch1.verdict',
    },
    {
      id: 'wall_holdout',
      label: 'Holdout Mean Sharpe',
      value: fmtNum(bundle.holdoutSummary?.mean_sharpe ?? bundle.receiptStrategy?.holdout_sharpe, 2),
      sub: bundle.holdoutSummary
        ? `${bundle.holdoutSummary.sessions} sessions · ${bundle.holdoutSummary.trades} trades`
        : V8_RELABELS.pendingLeg2,
      tone:
        (bundle.holdoutSummary?.mean_sharpe ?? 0) >= 0.5
          ? 'mint'
          : bundle.holdoutSummary
            ? 'warn'
            : 'neutral',
      lensId: 'chrome.wall',
    },
    {
      id: 'wall_pnl',
      label: 'Discovery Net P&L',
      value: fmtUsd(closedPnl, true),
      sub: `${trades.length} closed trades · ${fmtPct(p?.backtest_win_rate != null ? p.backtest_win_rate * 100 : null, 0, false)} win`,
      tone: closedPnl > 0 ? 'mint' : closedPnl < 0 ? 'alert' : 'neutral',
      lensId: 'ch1.monthly_pnl',
    },
    {
      id: 'wall_fragility',
      label: 'Net P&L ex-Best Trade',
      value: drop1 ? fmtUsd(drop1.netPnlUsd, true) : '—',
      sub:
        drop1?.pctOfTotalPnl != null
          ? `${drop1.pctOfTotalPnl.toFixed(0)}% of total profit retained`
          : 'Drop-best-1 fragility',
      tone:
        drop1 && drop1.pctOfTotalPnl != null && drop1.pctOfTotalPnl >= 60
          ? 'mint'
          : 'warn',
      lensId: 'ch1.fragility',
    },
    {
      id: 'wall_cost',
      label: 'Round-Trip Cost Drag',
      value: p ? `${p.backtest_cost_pct_per_trade.toFixed(3)}%` : '—',
      sub: 'Tier 0 reg + Tier 1 spread + Tier 2 impact',
      tone: 'neutral',
      lensId: 'ch2.worked_trade',
    },
    {
      id: 'wall_evidence',
      label: 'Evidence Checks',
      value: `${evPassed} / ${evidence.length}`,
      sub: `${evFailed} failed · ${evidence.length - evPassed - evFailed} not evaluated`,
      tone: evFailed > 0 ? 'warn' : 'mint',
      lensId: 'ch1.gates',
    },
    {
      id: 'wall_promotion',
      label: 'Promotion Gates',
      value: `${promoEval} / ${promo.length} eval`,
      sub: V8_RELABELS.gatesSeparation,
      tone: promoEval === 0 ? 'neutral' : 'warn',
      lensId: 'ch1.gates',
    },
  ];
}

// ---------------------------------------------------------------------------
// Deterministic Speed-1 Narrative Prose Generators
// ---------------------------------------------------------------------------

export function renderHeaderTrustLabel(bundle: EquityReportBundle): 'Signed' | 'Draft' | 'Live' {
  if (bundle.passport?.deployment_approved) return 'Signed';
  return 'Draft';
}

export function renderHoldoutBadgeLabel(status: HoldoutContaminationStatus | undefined): string {
  if (status === 'blind_hunt') return 'Holdout Blind Hunt';
  if (status === 'reused') return 'Holdout Reused';
  return 'Holdout Pristine';
}

export function renderChapter1Verdict(bundle: EquityReportBundle): {
  headline: string;
  body: string;
  tone: 'mint' | 'warn' | 'alert';
} {
  const p = bundle.passport;
  const strategy = bundle.summary.strategy_name ?? bundle.summary.strategy_id;
  if (!p) {
    return {
      headline: `${strategy} has not attached a passport snapshot yet.`,
      body: 'Statistical evidence checks and promotion gates cannot be evaluated until a passport is generated.',
      tone: 'warn',
    };
  }

  const drop1 = computeDropBestK(bundle.trades, [1])[0];
  const ciCrossesZero = p.bootstrap_sharpe_ci_lower <= 0;
  const fragText =
    p.fragile_parameters.length > 0
      ? `Parameter sensitivity flagged ${p.fragile_parameters.join(', ')} as fragile.`
      : 'No parameter cliffs were flagged across the scanned grid (inspect Ch. 4 for flat-axis caveats).';

  const bestTradeClause =
    drop1 && drop1.pctOfTotalPnl != null
      ? `Removing the single best trade retains ${drop1.pctOfTotalPnl.toFixed(0)}% (${fmtUsd(drop1.netPnlUsd, true)}) of net P&L.`
      : '';

  if (p.deployment_approved && p.reliability_passed) {
    return {
      headline: `${strategy} clears discovery checks — proceed to promotion review.`,
      body: `DSR is ${p.dsr.toFixed(3)} with ${V8_RELABELS.meanCpcvSharpeLabel.toLowerCase()} ${p.sharpe_mean.toFixed(2)}. ${fragText} ${bestTradeClause}`.trim(),
      tone: 'mint',
    };
  }

  if (ciCrossesZero || p.dsr < 0.5) {
    return {
      headline: `${strategy} is ${V8_RELABELS.pendingLeg2} — not statistically strong enough to deploy yet.`,
      body: `Mean CPCV Sharpe is ${p.sharpe_mean.toFixed(2)} (PSR ${p.psr.toFixed(2)}), but trial-adjusted DSR is only ${p.dsr.toFixed(3)} and the 95% bootstrap CI [${p.bootstrap_sharpe_ci_lower.toFixed(2)}, ${p.bootstrap_sharpe_ci_upper.toFixed(2)}] crosses zero. You would need ${p.min_trl_observations.toLocaleString()} observations (have ${p.actual_trl_observations.toLocaleString()}) for MinTRL. ${fragText} ${bestTradeClause}`.trim(),
      tone: 'alert',
    };
  }

  return {
    headline: `${strategy} shows partial promise but remains ${V8_RELABELS.pendingLeg2}.`,
    body: `Mean CPCV Sharpe is ${p.sharpe_mean.toFixed(2)} with DSR ${p.dsr.toFixed(3)}. ${fragText} ${bestTradeClause}`.trim(),
    tone: 'warn',
  };
}

export function renderChapter2Narrative(bundle: EquityReportBundle): string {
  const p = bundle.passport;
  if (!p) {
    return 'No passport parameters available for this run.';
  }
  const paramSummary = Object.entries(p.strategy_parameters)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ');
  const riskCount = Object.keys(p.risk_rules).length;
  const riskClause =
    riskCount === 0
      ? 'No explicit risk_rules were attached to this discovery passport — do not assume automated stop-loss or sizing guardrails are configured.'
      : `${riskCount} risk rule(s) are embedded in the passport.`;

  const fillMode = bundle.receipt?.stress_fill_mode;
  const fillClause =
    fillMode === 'TouchDiagnostic'
      ? ' Stress evaluation used TouchDiagnostic mode because equities_pit.parquet omits transactions counts.'
      : '';

  return `${p.strategy_class} runs on ${p.ticker} from ${p.data_start_date} through ${p.data_end_date} (${p.cpcv_n_paths} CPCV paths, ${p.n_trades_total} discovery trades). Parameters: ${paramSummary || 'none'}. ${riskClause}${fillClause}`;
}

export function renderMetricDeltaLabel(delta: MetricDelta): string {
  if (delta.metric_name === 'aligned_sharpe') return V8_RELABELS.alignedSharpeLabel;
  if (delta.metric_name === 'sharpe_mean') return V8_RELABELS.meanCpcvSharpeLabel;
  return delta.metric_name;
}

export function renderDeltaPacketSummary(packet: DeltaPacket): string {
  const headline = packet.distinguishable
    ? 'Candidate differs measurably from baseline.'
    : 'Candidate delta is within bootstrap noise relative to baseline.';
  const trades = packet.trade_diff;
  return `${headline} Trade count changed by ${trades.candidate_trade_count - trades.baseline_trade_count} (${trades.matched_trades} matched, ${trades.added_trades} added, ${trades.removed_trades} removed); net P&L delta ${fmtUsd(trades.net_pnl_delta_usd, true)}.`;
}

export function formatRealityLensBadge(entryId: string): string {
  const map: Record<string, string> = {
    gates: V8_RELABELS.gatesSeparation,
    regime: V8_RELABELS.regimeShadow,
    hazard: V8_RELABELS.hazardScore,
    latch: V8_RELABELS.circuitBreakerLatch,
    mcs: V8_RELABELS.pairwiseComparison,
    leg2: V8_RELABELS.pendingLeg2,
  };
  return map[entryId] ?? entryId;
}
