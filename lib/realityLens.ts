import type { RealityLensEntry, RealityLensLevel } from '@/types/equityReport';

/**
 * Reality Lens registry for Step 3 Wave 1 (App Shell chrome + Chapters 1–2).
 *
 * Strictly reflects verified backend provenance and v8 relabel rules:
 *   - OFF by default in the UI so users read clean narrative prose first.
 *   - GREEN  = exact live/verified metric from backend artifacts or DB.
 *   - YELLOW = shadow/diagnostic/derived metric or explicit fixture preview.
 *   - AMBER  = un-evaluated gate, legacy-only placeholder, or missing input.
 */
export const REALITY_LENS_ENTRIES: Record<string, RealityLensEntry> = {
  'chrome.trust_pill': {
    id: 'chrome.trust_pill',
    widget: 'Trust & Certification Pill',
    chapter: 0,
    level: 'YELLOW',
    precisionTier: 'T2',
    sourcePaths: ['passport.json#certification_state', 'passport.json#deployment_approved'],
    caveat:
      'AB-413 runs are discovery snapshots awaiting leg-2 walk-forward replay. Pill displays Draft / Pending leg-2 replay — never Certified.',
    relabelApplied: 'Pending leg-2 replay',
    ticket: 'AB-415',
  },
  'chrome.holdout_badge': {
    id: 'chrome.holdout_badge',
    widget: 'Holdout Contamination Badge',
    chapter: 0,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['/api/backtest/{job_id}/holdout-status', 'ab413_receipt.json#strategies'],
    caveat:
      'Backed by live holdout-status endpoint in API mode; in AB-413 Fixture Preview mode defaults to Pristine (37 cumulative trials in DSR denominator).',
    ticket: 'AB-425',
  },
  'chrome.wall': {
    id: 'chrome.wall',
    widget: '4×2 Computed-Answer Wall',
    chapter: 0,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['passport.json', 'trades.json', 'holdout_summary.json'],
    caveat:
      'All 8 tiles compute directly from passport/trades/holdout JSON with zero hardcoded numbers. Mean CPCV Sharpe and OOS aligned Sharpe are explicitly distinguished.',
    relabelApplied: '9 promotion gates, separate from evidence checks',
    ticket: 'AB-415',
  },
  'chrome.shortlist_drawer': {
    id: 'chrome.shortlist_drawer',
    widget: 'Draft Shortlist & Resubmit Drawer',
    chapter: 0,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['/api/backtest/knobs', 'POST /api/backtest/run', 'POST /api/backtest/{id}/abandon'],
    caveat:
      'Uses server knob registry (fallback schema matches BacktestRequest in Fixture Preview). Resubmit passes parent_passport_id, parent_run_id, and blind_hunt.',
    ticket: 'AB-426',
  },
  'ch1.verdict': {
    id: 'ch1.verdict',
    widget: 'Breaking-Point Verdict',
    chapter: 1,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: ['passport.json#dsr', 'passport.json#bootstrap_sharpe_ci_lower', 'trades.json'],
    caveat:
      'Derived deterministically from DSR (37 trials), bootstrap Sharpe CI, and cost drag. Never recommends live sizing while reliability_passed is false.',
    ticket: 'AB-416',
  },
  'ch1.fragility': {
    id: 'ch1.fragility',
    widget: 'Drop-Best-k Trade Fragility Table',
    chapter: 1,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['trades.json#realized_pnl', 'trades.json#realized_pnl_pct'],
    caveat:
      'Exact client-side drop-best-k calculation over persisted discovery trades (k = 0, 1, 3, 5). No smoothing or synthetic trades.',
    ticket: 'AB-416',
  },
  'ch1.gates': {
    id: 'ch1.gates',
    widget: 'Evidence Checks vs. 9 Promotion Gates',
    chapter: 1,
    level: 'AMBER',
    precisionTier: 'T2',
    sourcePaths: ['passport.json#assurance_decisions', 'services/paper_to_live.py:163-467'],
    caveat:
      'Paper-to-live promotion gates are strictly separated from statistical evidence checks. Unevaluated gates render "Not evaluated" — never fake green checks.',
    relabelApplied: '9 promotion gates, separate from evidence checks',
    ticket: 'AB-416',
  },
  'ch1.monthly_pnl': {
    id: 'ch1.monthly_pnl',
    widget: 'Monthly P&L Bar Chart',
    chapter: 1,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['trades.json#exit_date', 'trades.json#realized_pnl'],
    caveat:
      'Aggregated by exit_date calendar month from real closed discovery trades (USD net of Tier 0–2 fees).',
    ticket: 'AB-416',
  },
  'ch1.trade_waterfall': {
    id: 'ch1.trade_waterfall',
    widget: 'Cumulative Trade P&L Waterfall',
    chapter: 1,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['trades.json#realized_pnl'],
    caveat:
      'Ordered chronologically by exit_date showing each trade contribution and running net P&L in USD.',
    ticket: 'AB-416',
  },
  'ch2.strategy_dna': {
    id: 'ch2.strategy_dna',
    widget: 'Dynamic Strategy DNA & Rule Sheet',
    chapter: 2,
    level: 'YELLOW',
    precisionTier: 'T1',
    sourcePaths: ['passport.json#strategy_parameters', 'passport.json#risk_rules'],
    caveat:
      'Read-only display of actual strategy_parameters and risk_rules. Empty risk_rules {} is surfaced honestly rather than inventing stop/size rules.',
    ticket: 'AB-416',
  },
  'ch2.worked_trade': {
    id: 'ch2.worked_trade',
    widget: 'Worked Median Trade Walkthrough',
    chapter: 2,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: [
      'trades.json#exit_reason',
      'trades.json#tier0_regulatory_usd',
      'trades.json#tier1_spread_usd',
      'trades.json#tier2_impact_usd',
      'trades.json#pnl_path_pct',
    ],
    caveat:
      'Walks the median realized_pnl trade with real entry/exit prices, exit_reason, and Tier 0/1/2 costs. When pnl_path_pct is absent, explicitly states intraday path unavailable.',
    ticket: 'AB-416',
  },
  'ch2.provenance': {
    id: 'ch2.provenance',
    widget: 'Data-Integrity & Provenance Panel',
    chapter: 2,
    level: 'GREEN',
    precisionTier: 'T1',
    sourcePaths: ['passport.json#data_hash', 'diagnostics.json#output_summary', 'ab413_receipt.json'],
    caveat:
      'Verifies custody_0400_touched=false, options_dependencies=0, and surfaces TouchDiagnostic stress fill mode openly (equities_pit.parquet omits transactions).',
    ticket: 'AB-416',
  },
};

export const REALITY_LENS_LEVEL_META: Record<
  RealityLensLevel,
  { label: string; description: string; badgeClass: string }
> = {
  GREEN: {
    label: 'Verified',
    description: 'Computed directly from persisted backend records or artifacts.',
    badgeClass: 'border-mint/40 bg-mint/10 text-mint',
  },
  YELLOW: {
    label: 'Diagnostic',
    description: 'Derived summary, shadow signal, or explicit fixture snapshot preview.',
    badgeClass: 'border-warn/40 bg-warn/10 text-warn',
  },
  AMBER: {
    label: 'Incomplete',
    description: 'Contains unevaluated promotion gates or inputs not yet captured.',
    badgeClass: 'border-alert/40 bg-alert/10 text-alert',
  },
};

export function getRealityLensEntriesForChapter(chapter: number): RealityLensEntry[] {
  return Object.values(REALITY_LENS_ENTRIES).filter(
    (entry) => entry.chapter === chapter || (chapter === 0 && entry.chapter === 0),
  );
}
