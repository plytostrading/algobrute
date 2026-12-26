'use client';

import { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  ComposedChart,
  Area,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { AlertTriangle, Eye, Table2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { V3Card, V3CardBody, V3CardHead } from '@/components/v3/primitives/Card';
import { Surface3DCanvas } from '@/components/equity-report/charts/Surface3DCanvas';
import {
  buildDsrCurve,
  diagnoseGrid,
  histogram,
  isMcNullEvaluated,
  SERIES_PALETTE,
  sharpeStandardError,
} from '@/lib/equityReportAnalytics';
import {
  fmtNum,
  fmtPct,
  renderChapter4Narrative,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import type { EquityReportBundle, ReportViewMode } from '@/types/equityReport';

interface Chapter4ProofProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
}

type LensLevel = 'GREEN' | 'YELLOW' | 'AMBER';

function LensChip({
  lensId,
  label,
  level,
  lensOn,
  onInspect,
}: {
  lensId: string;
  label: string;
  level: LensLevel;
  lensOn: boolean;
  onInspect: (id: string) => void;
}) {
  if (!lensOn) return null;
  const toneClass =
    level === 'GREEN'
      ? 'border-mint-2/45 bg-mint/10 text-mint-2 hover:bg-mint/20'
      : level === 'AMBER'
        ? 'border-alert/45 bg-alert/10 text-alert hover:bg-alert/20'
        : 'border-warn/50 bg-warn/10 text-text hover:bg-warn/20';

  return (
    <button
      type="button"
      onClick={() => onInspect(lensId)}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider transition-colors ${toneClass}`}
    >
      <Eye className="h-2.5 w-2.5" aria-hidden="true" />
      {label}
    </button>
  );
}

const DSR_MILESTONES = [1, 2, 3, 5, 10, 20, 37, 50, 100];

export function Chapter4Proof({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
}: Chapter4ProofProps) {
  const [dsrTable, setDsrTable] = useState(false);
  const [fanTable, setFanTable] = useState(false);
  const [histTable, setHistTable] = useState(false);

  const p = bundle.passport;
  const grid = bundle.sensitivityGrid;

  const anchorTrials =
    bundle.receiptStrategy?.dsr_trials ?? bundle.holdoutStatus?.cumulative_trials ?? null;

  const maxTrials = Math.max(100, anchorTrials ?? 100);
  const gridDiag = useMemo(() => (grid ? diagnoseGrid(grid) : null), [grid]);
  const dsrCurve = useMemo(
    () => (p ? buildDsrCurve(p, anchorTrials, maxTrials) : null),
    [p, anchorTrials, maxTrials],
  );
  const narrative = useMemo(
    () => renderChapter4Narrative(bundle, gridDiag, dsrCurve),
    [bundle, gridDiag, dsrCurve],
  );

  const seBracket = useMemo(
    () =>
      p
        ? sharpeStandardError(p.actual_trl_observations, dsrCurve?.impliedV ?? 1)
        : null,
    [p, dsrCurve?.impliedV],
  );

  const holdoutSe = useMemo(() => {
    const sessions = bundle.holdoutSummary?.sessions;
    if (sessions == null || sessions <= 1) return null;
    // Blueprint formula: holdout SE ≈ √(252 / sessions) via sharpeStandardError
    return sharpeStandardError(sessions, 1);
  }, [bundle.holdoutSummary?.sessions]);

  const mcEvaluated = p ? isMcNullEvaluated(p) : false;

  // Center trades vs passport headline comparison
  const centerTrades = useMemo(() => {
    if (!grid) return null;
    const ny = grid.trade_count_matrix.length;
    const nx = ny > 0 ? grid.trade_count_matrix[0].length : 0;
    const val = grid.trade_count_matrix[Math.floor(ny / 2)]?.[Math.floor(nx / 2)];
    return val != null && Number.isFinite(val) ? val : null;
  }, [grid]);

  const centerDiffersFromHeadline =
    gridDiag?.center != null &&
    p != null &&
    Math.abs(gridDiag.center - p.sharpe_mean) > 1e-3;

  // Inert parameter override check (e.g., Donchian exit_band_atr marked robust with score 0.0)
  const inertRobustAnalysis = useMemo(() => {
    if (!p || !gridDiag || gridDiag.inertParams.length === 0) return null;
    const inertSet = new Set(gridDiag.inertParams);
    const flaggedRobust = p.robust_parameters.filter((param) => inertSet.has(param));
    const scoreEntries = Object.entries(p.sensitivity_scores);
    const activeScores = scoreEntries
      .filter(([param]) => !inertSet.has(param))
      .map(([, score]) => 1 - score);
    const adjustedRobustness =
      activeScores.length > 0
        ? activeScores.reduce((acc, v) => acc + v, 0) / activeScores.length
        : null;
    return {
      flaggedRobust,
      adjustedRobustness,
      reportedRobustness: p.sensitivity_overall_robustness,
    };
  }, [p, gridDiag]);

  // Prepared fan chart data (ranged areas [p5, p95] and [p25, p75])
  const fanChartData = useMemo(() => {
    return bundle.mcFan.map((pt) => ({
      bar: pt.trade_idx,
      band90: [pt.p5, pt.p95] as [number, number],
      band50: [pt.p25, pt.p75] as [number, number],
      p5: pt.p5,
      p25: pt.p25,
      p50: pt.p50,
      p75: pt.p75,
      p95: pt.p95,
      observed: pt.observed,
    }));
  }, [bundle.mcFan]);

  const fanDomain = useMemo<[number, number]>(() => {
    if (fanChartData.length === 0) return [0.98, 1.02];
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (const pt of fanChartData) {
      lo = Math.min(lo, pt.p5, pt.observed);
      hi = Math.max(hi, pt.p95, pt.observed);
    }
    const pad = Math.max(0.002, (hi - lo) * 0.08);
    return [Number((lo - pad).toFixed(4)), Number((hi + pad).toFixed(4))];
  }, [fanChartData]);

  const fanTableRows = useMemo(() => {
    if (fanChartData.length === 0) return [];
    const lastIdx = fanChartData.length - 1;
    return fanChartData.filter((_, i) => i === 0 || i % 25 === 0 || i === lastIdx);
  }, [fanChartData]);

  // CPCV Split Sharpe Histogram (binWidth = 0.25 anchored at 0)
  const cpcvSplits = useMemo(() => p?.sharpe_distribution ?? [], [p]);
  const cpcvBins = useMemo(() => {
    const raw = histogram(cpcvSplits, 0.25);
    return raw.map((b) => ({
      ...b,
      label: `[${b.x0.toFixed(2)}, ${b.x1.toFixed(2)})`,
      isNonNegative: b.x0 >= 0,
    }));
  }, [cpcvSplits]);

  const rugBounds = useMemo(() => {
    if (cpcvBins.length === 0) return { min: -0.5, max: 1.0 };
    return {
      min: cpcvBins[0].x0,
      max: cpcvBins[cpcvBins.length - 1].x1,
    };
  }, [cpcvBins]);

  // DSR table milestone subset
  const dsrMilestones = useMemo(() => {
    if (!dsrCurve) return [];
    const wanted = new Set(DSR_MILESTONES);
    wanted.add(dsrCurve.anchorN);
    if (dsrCurve.firstNBelowHalf != null) wanted.add(dsrCurve.firstNBelowHalf);
    return dsrCurve.points.filter((pt) => wanted.has(pt.n));
  }, [dsrCurve]);

  const headline = useMemo(() => {
    if (!p) {
      return 'No strategy passport is attached to evaluate statistical skill.';
    }
    if (p.dsr < 0.5) {
      return `After ${anchorTrials ?? 'multiple'} cumulative trials, Deflated Sharpe falls to ${p.dsr.toFixed(3)} — skill is not established.`;
    }
    return `Deflated Sharpe holds at ${p.dsr.toFixed(3)} across ${anchorTrials ?? 'cumulative'} trials.`;
  }, [anchorTrials, p]);

  const fullCpcvPaths =
    p && p.cpcv_n_splits > 0
      ? Math.round((p.cpcv_n_paths * p.cpcv_k_groups) / p.cpcv_n_splits)
      : 5;

  return (
    <div className="space-y-6" data-testid="chapter-4-proof">
      {/* Chapter Header — sole chapter eyebrow */}
      <section className="rounded-lg border border-hairline-strong bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="eyebrow !text-text-2 !mb-0">
            Chapter 04 · The Proof — Is it skill, given every try?
          </span>
          {p && (
            <Badge variant="outline" className="font-mono text-[10px] text-text-2">
              PSR {p.psr.toFixed(3)} · DSR {p.dsr.toFixed(3)} (N={anchorTrials ?? '—'})
            </Badge>
          )}
        </div>
        <h2 className="font-display text-3xl leading-tight font-normal text-text">
          {headline}
        </h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-text-2">{narrative}</p>
        {viewMode === 'evidence' && p && (
          <div className="mt-4 flex flex-wrap gap-3 border-t border-hairline pt-3 font-mono text-[11px] text-text-2">
            <span>sharpe_mean={p.sharpe_mean.toFixed(4)}</span>
            <span>sharpe_std={p.sharpe_std.toFixed(4)}</span>
            {dsrCurve && (
              <>
                <span>implied_V={dsrCurve.impliedV.toFixed(4)}</span>
                <span>kappa={dsrCurve.kappa.toFixed(4)}</span>
                <span>min_trl_repro={dsrCurve.minTrl}</span>
              </>
            )}
            <span>se_discovery={seBracket != null ? seBracket.toFixed(3) : '—'}</span>
          </div>
        )}
      </section>

      {/* Observatory Top Row: 8-col 3D Sensitivity Surface beside 4-col Sticky Evidence Rail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 8 cols: 3D Sensitivity Surface */}
        <V3Card className="lg:col-span-8">
          <V3CardHead className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-2xl font-normal text-text">
                Parameter sensitivity across the 2D discovery grid
              </h3>
              <p className="text-xs text-text-2 mt-0.5">
                {grid
                  ? `${grid.param_names[0] ?? 'x'} × ${grid.param_names[1] ?? 'y'} CPCV Sharpe grid`
                  : 'Sensitivity surface unavailable'}
              </p>
            </div>
            <LensChip
              lensId="ch4.surface"
              label="YELLOW · T2"
              level="YELLOW"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </V3CardHead>

          <V3CardBody className="space-y-4">
            {grid && gridDiag ? (
              <>
                <Surface3DCanvas
                  grid={grid}
                  diagnostics={gridDiag}
                  seBracket={seBracket}
                  headlineSharpe={p?.sharpe_mean ?? null}
                />

                {/* Grid center vs headline passport Sharpe callout */}
                {centerDiffersFromHeadline && p && (
                  <div className="rounded-md border border-hairline-strong bg-surface-2/50 px-3.5 py-2.5 text-xs text-text-2">
                    <strong className="text-text font-medium">
                      Surface center differs from headline Sharpe:
                    </strong>{' '}
                    the center grid cell evaluates to{' '}
                    <span className="font-mono text-text">
                      {gridDiag.center!.toFixed(3)}
                    </span>{' '}
                    ({centerTrades ?? '—'} trades), whereas the passport reports{' '}
                    <span className="font-mono text-text">{p.sharpe_mean.toFixed(3)}</span>{' '}
                    ({p.n_trades_total} trades).
                  </div>
                )}

                {/* Inert-parameter robustness override disclosure (Donchian exit_band_atr) */}
                {inertRobustAnalysis && (
                  <div className="rounded-md border border-warn/45 bg-warn/10 px-3.5 py-2.5 flex items-start gap-2 text-xs text-text">
                    <AlertTriangle
                      className="h-4 w-4 text-warn shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <div className="font-semibold">
                        Robustness override: inert parameter inflates headline stability
                      </div>
                      <p className="text-text-2 leading-relaxed">
                        {inertRobustAnalysis.flaggedRobust.length > 0 ? (
                          <>
                            Passport <span className="font-mono text-text">robust_parameters</span>{' '}
                            marks{' '}
                            <span className="font-mono text-text">
                              {inertRobustAnalysis.flaggedRobust.join(', ')}
                            </span>{' '}
                            as “robust” with sensitivity score{' '}
                            <span className="font-mono text-text">0.000</span> only because that
                            axis never alters any trade.
                          </>
                        ) : (
                          <>
                            Axis{' '}
                            <span className="font-mono text-text">
                              {gridDiag.inertParams.join(', ')}
                            </span>{' '}
                            shows zero Sharpe variation across all slices.
                          </>
                        )}{' '}
                        {inertRobustAnalysis.adjustedRobustness != null && (
                          <>
                            Excluding inert axes drops overall robustness from{' '}
                            <span className="font-mono text-text">
                              {inertRobustAnalysis.reportedRobustness.toFixed(3)}
                            </span>{' '}
                            to{' '}
                            <span className="font-mono font-semibold text-text">
                              {inertRobustAnalysis.adjustedRobustness.toFixed(3)}
                            </span>
                            .
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                )}

                {/* Fragile parameter disclosure (Connors rsi_entry_threshold) */}
                {p && p.fragile_parameters.length > 0 && (
                  <div className="rounded-md border border-alert/40 bg-alert/10 px-3.5 py-2.5 text-xs text-text">
                    <span className="font-semibold text-alert">Fragile parameter flagged:</span>{' '}
                    <span className="font-mono">{p.fragile_parameters.join(', ')}</span> (
                    {p.fragile_parameters
                      .map((fp) =>
                        p.sensitivity_scores[fp] != null
                          ? `score ${p.sensitivity_scores[fp].toFixed(3)}`
                          : null,
                      )
                      .filter(Boolean)
                      .join(', ')}
                    ; overall robustness{' '}
                    <span className="font-mono">
                      {p.sensitivity_overall_robustness.toFixed(3)}
                    </span>
                    ).
                  </div>
                )}
              </>
            ) : (
              <p className="py-10 text-center text-xs text-text-2">
                No 2D parameter sensitivity grid was captured for this run.
              </p>
            )}
          </V3CardBody>
        </V3Card>

        {/* Right 4 cols: Sticky Evidence Rail (static below lg) */}
        <aside
          aria-label="Statistical evidence rail"
          className="lg:col-span-4 lg:sticky lg:top-6 lg:self-start space-y-5"
        >
          {/* Discovery vs Holdout Card */}
          <V3Card>
            <V3CardHead className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-xl font-normal text-text">
                  Discovery vs. Holdout Sharpe
                </h3>
                <p className="text-xs text-text-2 mt-0.5">
                  Separate rows for CPCV mean, holdout, and bootstrap CI.
                </p>
              </div>
              <LensChip
                lensId="ch4.holdout"
                label="YELLOW · T1"
                level="YELLOW"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </V3CardHead>
            <V3CardBody className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5 font-mono">
                <div className="rounded-md border border-hairline bg-surface-2/50 p-3">
                  <div className="text-[10px] uppercase text-text-2">Discovery CPCV</div>
                  <div className="mt-1 text-xl font-semibold text-text">
                    {fmtNum(p?.sharpe_mean, 3)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-text-2">
                    {p ? `${p.n_trades_total} trades · ${p.actual_trl_observations.toLocaleString()} b` : '—'}
                  </div>
                </div>
                <div className="rounded-md border border-hairline bg-surface-2/50 p-3">
                  <div className="text-[10px] uppercase text-text-2">Holdout Mean</div>
                  <div className="mt-1 text-xl font-semibold text-text">
                    {fmtNum(bundle.holdoutSummary?.mean_sharpe, 3)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-text-2">
                    {bundle.holdoutSummary
                      ? `${bundle.holdoutSummary.trades} trades · ${bundle.holdoutSummary.sessions} b`
                      : V8_RELABELS.pendingLeg2}
                  </div>
                </div>
              </div>

              {bundle.holdoutSummary && (
                <div className="rounded border border-hairline bg-surface-2/30 px-3 py-2 text-[11px] text-text-2 leading-relaxed">
                  Holdout spans{' '}
                  <span className="font-mono text-text">
                    {bundle.holdoutSummary.holdout_start} → {bundle.holdoutSummary.holdout_end}
                  </span>{' '}
                  ({bundle.holdoutSummary.sessions} sessions). Annualized Sharpe SE ≈{' '}
                  <span className="font-mono font-semibold text-text">
                    {holdoutSe != null ? holdoutSe.toFixed(2) : '—'}
                  </span>{' '}
                  (√(252/{bundle.holdoutSummary.sessions})), so the discovery-to-holdout gap sits
                  inside sampling noise. Choosing between strategies on holdout consumes holdout
                  pristineness.
                </div>
              )}

              {/* Bootstrap CI as its own distinct row (never an error bar on headline CPCV Sharpe) */}
              {p && (
                <div className="border-t border-hairline pt-2.5 space-y-1">
                  <div className="flex items-center justify-between font-mono text-xs">
                    <span className="text-text-2">Stationary Bootstrap 95% CI</span>
                    <span className="font-semibold text-text">
                      [{p.bootstrap_sharpe_ci_lower.toFixed(2)},{' '}
                      {p.bootstrap_sharpe_ci_upper.toFixed(2)}]
                    </span>
                  </div>
                  <p className="text-[11px] text-text-2 leading-relaxed">
                    Computed over aligned daily returns — reported separately because its midpoint (
                    {((p.bootstrap_sharpe_ci_lower + p.bootstrap_sharpe_ci_upper) / 2).toFixed(2)})
                    is not centered on Mean CPCV Sharpe ({p.sharpe_mean.toFixed(2)}).
                  </p>
                </div>
              )}
            </V3CardBody>
          </V3Card>

          {/* Multiple-Testing & Null Audit Card (MCS / PBO / SPA / MinTRL / MC Null) */}
          <V3Card>
            <V3CardHead className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-xl font-normal text-text">
                  Multiple-testing and null checks
                </h3>
                <p className="text-xs text-text-2 mt-0.5">
                  MCS, PBO, SPA, MinTRL, and Monte Carlo null status.
                </p>
              </div>
              <LensChip
                lensId="ch4.mcs_pbo_spa"
                label="YELLOW · T1"
                level="YELLOW"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </V3CardHead>
            <V3CardBody>
              {!p ? (
                <p className="text-xs text-text-2">Passport unavailable.</p>
              ) : (
                <dl className="divide-y divide-hairline text-xs">
                  <div className="py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <dt className="font-medium text-text">Model Confidence Set (MCS)</dt>
                      <dd className="text-[11px] text-text-2 mt-0.5">
                        {V8_RELABELS.pairwiseComparison}
                        {!p.mcs_included ? ' · no explicit ran flag.' : ''}
                      </dd>
                    </div>
                    <dd className="font-mono font-semibold shrink-0 text-text">
                      {p.mcs_included ? 'Included' : 'Excluded'}
                    </dd>
                  </div>

                  <div className="py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <dt className="font-medium text-text">PBO (Backtest Overfitting)</dt>
                      <dd className="text-[11px] text-text-2 mt-0.5">
                        Discovery gate ≤ 30% across CPCV splits.
                      </dd>
                    </div>
                    <dd
                      className={`font-mono font-semibold shrink-0 ${
                        p.pbo <= 0.3 ? 'text-mint-2' : 'text-alert'
                      }`}
                    >
                      {fmtPct(p.pbo * 100, 0, false)}
                    </dd>
                  </div>

                  <div className="py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <dt className="font-medium text-text">SPA vs. Benchmark</dt>
                      <dd className="text-[11px] text-text-2 mt-0.5">
                        Hansen Superior Predictive Ability ({p.spa_benchmark_ticker || 'benchmark'}
                        ).
                      </dd>
                    </div>
                    <dd className="font-mono font-semibold shrink-0 text-text-2">
                      {p.spa_ran ? `p=${p.spa_p_value.toFixed(3)}` : 'Not evaluated'}
                    </dd>
                  </div>

                  <div className="py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <dt className="font-medium text-text">MinTRL Track Length</dt>
                      <dd className="text-[11px] text-text-2 mt-0.5">
                        Required vs. observed daily bars (95% confidence).
                      </dd>
                    </div>
                    <dd
                      className={`font-mono font-semibold shrink-0 text-right ${
                        p.min_trl_passed ? 'text-mint-2' : 'text-alert'
                      }`}
                    >
                      <div>
                        {p.actual_trl_observations.toLocaleString()} /{' '}
                        {p.min_trl_observations.toLocaleString()}
                      </div>
                      <div className="text-[10px] font-normal text-text-2">
                        {p.min_trl_passed ? 'Pass' : 'Shortfall'}
                      </div>
                    </dd>
                  </div>

                  <div className="py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <dt className="font-medium text-text">MC Null p-values</dt>
                      <dd className="text-[11px] text-text-2 mt-0.5">
                        {mcEvaluated
                          ? `Strategy rank ${p.mc_strategy_sharpe_rank.toFixed(2)} · 95th null ${p.mc_null_sharpe_95th.toFixed(2)}`
                          : 'All 4 variant p-values are 1.0 with null 95th & rank 0.0 (unset defaults).'}
                      </dd>
                    </div>
                    <dd className="font-mono font-semibold shrink-0 text-text-2">
                      {mcEvaluated ? `p=${p.mc_variant_a_p_value.toFixed(3)}` : 'Not evaluated'}
                    </dd>
                  </div>
                </dl>
              )}
            </V3CardBody>
          </V3Card>
        </aside>
      </div>

      {/* Middle Row: 5/7 Grid — Analytical DSR Decay Curve & Resampled Equity Fan (First 252 Bars) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 5 cols: DSR Decay Curve */}
        <V3Card className="lg:col-span-5">
          <V3CardHead className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-2xl font-normal text-text">
                Deflated Sharpe decay across N = 1 to 100 trials
              </h3>
              <p className="text-xs text-text-2 mt-0.5">
                Anchored analytical curve (Bailey &amp; López de Prado 2014).
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={dsrTable ? 'secondary' : 'outline'}
                onClick={() => setDsrTable((v) => !v)}
                aria-pressed={dsrTable}
                className="h-7 px-2 text-xs font-mono"
              >
                <Table2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                {dsrTable ? 'View chart' : 'View as table'}
              </Button>
              <LensChip
                lensId="ch4.dsr_curve"
                label="YELLOW · T1"
                level="YELLOW"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </div>
          </V3CardHead>
          <V3CardBody className="space-y-3">
            {!dsrCurve || !p ? (
              <p className="py-10 text-center text-xs text-text-2">
                Anchored DSR curve unavailable (requires positive Sharpe, valid PSR/DSR in (0,1),
                and N₀ ≥ 2 trials).
              </p>
            ) : dsrTable ? (
              <div className="overflow-x-auto rounded border border-hairline">
                <table className="w-full border-collapse font-mono text-[11px]">
                  <thead className="bg-surface-2 border-b border-hairline-strong text-text-2">
                    <tr>
                      <th className="px-3 py-2 text-left">Trials (N)</th>
                      <th className="px-3 py-2 text-right">DSR(N)</th>
                      <th className="px-3 py-2 text-right">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {dsrMilestones.map((pt) => (
                      <tr key={pt.n}>
                        <td className="px-3 py-1.5 text-text">{pt.n}</td>
                        <td
                          className={`px-3 py-1.5 text-right font-semibold ${
                            pt.dsr >= 0.5 ? 'text-mint-2' : 'text-alert'
                          }`}
                        >
                          {pt.dsr.toFixed(4)}
                        </td>
                        <td className="px-3 py-1.5 text-right text-text-2">
                          {pt.n === 1
                            ? 'PSR anchor'
                            : pt.n === dsrCurve.anchorN
                              ? 'Current passport N'
                              : pt.n === dsrCurve.firstNBelowHalf
                                ? 'First N < 0.50'
                                : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-[265px] w-full">
                <ResponsiveContainer width="100%" height={265}>
                  <LineChart
                    data={dsrCurve.points}
                    margin={{ top: 14, right: 20, left: 16, bottom: 28 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      dataKey="n"
                      type="number"
                      domain={[1, maxTrials]}
                      ticks={[1, 10, 25, dsrCurve.anchorN, 50, 75, 100, maxTrials]
                        .filter((v, i, arr) => v <= maxTrials && arr.indexOf(v) === i)
                        .sort((a, b) => a - b)}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Cumulative Trials Evaluated (N)',
                        position: 'insideBottom',
                        offset: -18,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      domain={[0, 1]}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => v.toFixed(1)}
                      label={{
                        value: 'Deflated Sharpe Ratio (prob.)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -6,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <ReferenceLine
                      y={0.5}
                      stroke="var(--alert)"
                      strokeDasharray="4 4"
                      label={{
                        value: '0.50 Gate',
                        position: 'insideTopRight',
                        fill: 'var(--alert)',
                        fontSize: 10,
                      }}
                    />
                    <ReferenceLine
                      x={dsrCurve.anchorN}
                      stroke="var(--warn)"
                      strokeDasharray="3 3"
                      label={{
                        value: `N=${dsrCurve.anchorN}`,
                        position: 'top',
                        fill: 'var(--text-2)',
                        fontSize: 10,
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                      }}
                      formatter={(val: number) => [val.toFixed(4), 'DSR(N)']}
                      labelFormatter={(n) => `Cumulative trials N = ${String(n)}`}
                    />
                    <Line
                      type="monotone"
                      dataKey="dsr"
                      stroke={SERIES_PALETTE.strategy}
                      strokeWidth={2.2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}

            {dsrCurve && p && (
              <p className="text-[11px] text-text-2 leading-relaxed">
                Bailey &amp; López de Prado (2014) · n ={' '}
                {p.actual_trl_observations.toLocaleString()} bars, anchor N₀ = {dsrCurve.anchorN}{' '}
                trials (PSR {p.psr.toFixed(3)} at N=1 → DSR {p.dsr.toFixed(3)} at N=
                {dsrCurve.anchorN}; crosses 0.50 at N={dsrCurve.firstNBelowHalf ?? '—'}). Return
                skewness and kurtosis are not persisted; their combined non-normality factor V ={' '}
                {dsrCurve.impliedV.toFixed(3)} (κ = {dsrCurve.kappa.toFixed(3)}) is recovered from
                stored PSR and reproduces MinTRL = {dsrCurve.minTrl.toLocaleString()} bars. Exact
                analytical curve — no confidence interval on trial-count anchor.
              </p>
            )}
          </V3CardBody>
        </V3Card>

        {/* Right 7 cols: Resampled Equity Fan — First 252 Bars */}
        <V3Card className="lg:col-span-7">
          <V3CardHead className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-2xl font-normal text-text">
                Resampled equity fan — first 252 bars
              </h3>
              <p className="text-xs text-text-2 mt-0.5">
                Pointwise p5–p95 and p25–p75 quantiles beside observed 2019 equity (not a zero-edge
                null).
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={fanTable ? 'secondary' : 'outline'}
                onClick={() => setFanTable((v) => !v)}
                aria-pressed={fanTable}
                className="h-7 px-2 text-xs font-mono"
              >
                <Table2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                {fanTable ? 'View chart' : 'View as table'}
              </Button>
              <LensChip
                lensId="ch4.mc_fan"
                label="AMBER · T2"
                level="AMBER"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </div>
          </V3CardHead>
          <V3CardBody className="space-y-3">
            {fanChartData.length === 0 ? (
              <p className="py-10 text-center text-xs text-text-2">
                No resampled equity fan data attached to this run.
              </p>
            ) : fanTable ? (
              <div className="max-h-[265px] overflow-auto rounded border border-hairline">
                <table className="w-full border-collapse font-mono text-[11px]">
                  <thead className="sticky top-0 bg-surface-2 border-b border-hairline-strong text-text-2">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left">Bar (0–251)</th>
                      <th className="px-2.5 py-1.5 text-right">p5</th>
                      <th className="px-2.5 py-1.5 text-right">p25</th>
                      <th className="px-2.5 py-1.5 text-right">p50</th>
                      <th className="px-2.5 py-1.5 text-right">p75</th>
                      <th className="px-2.5 py-1.5 text-right">p95</th>
                      <th className="px-2.5 py-1.5 text-right">Observed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {fanTableRows.map((row) => (
                      <tr key={row.bar}>
                        <td className="px-2.5 py-1.5 text-text">{row.bar}</td>
                        <td className="px-2.5 py-1.5 text-right text-text-2">
                          {row.p5.toFixed(4)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-text-2">
                          {row.p25.toFixed(4)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-text">
                          {row.p50.toFixed(4)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-text-2">
                          {row.p75.toFixed(4)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-text-2">
                          {row.p95.toFixed(4)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-semibold text-text">
                          {row.observed.toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <>
                {/* Compact visual legend */}
                <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-text-2">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-2.5 w-4 rounded-xs"
                      style={{ backgroundColor: SERIES_PALETTE.strategy, opacity: 0.18 }}
                    />
                    p5–p95 pointwise
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-2.5 w-4 rounded-xs"
                      style={{ backgroundColor: SERIES_PALETTE.strategy, opacity: 0.34 }}
                    />
                    p25–p75 IQR
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-text-2" />
                    p50 median
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-0.5 w-4"
                      style={{ backgroundColor: SERIES_PALETTE.strategy }}
                    />
                    Observed equity
                  </span>
                </div>

                <div className="h-[245px] w-full">
                  <ResponsiveContainer width="100%" height={245}>
                    <ComposedChart
                      data={fanChartData}
                      margin={{ top: 10, right: 18, left: 20, bottom: 26 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                      <XAxis
                        dataKey="bar"
                        type="number"
                        domain={[0, Math.max(251, fanChartData.length - 1)]}
                        ticks={[0, 50, 100, 150, 200, 251]}
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        label={{
                          value: 'Trading bar (0–251)',
                          position: 'insideBottom',
                          offset: -16,
                          style: { fontSize: 10, fill: 'var(--text-2)' },
                        }}
                      />
                      <YAxis
                        domain={fanDomain}
                        tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                        tickFormatter={(v: number) => v.toFixed(3)}
                        label={{
                          value: 'Equity (start = 1.0)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: -10,
                          style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                        }}
                      />
                      <ReferenceLine y={1.0} stroke="var(--text-2)" strokeDasharray="2 2" />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--surface)',
                          borderColor: 'var(--hairline-strong)',
                          fontSize: 11,
                        }}
                        formatter={(val: number | [number, number], name: string) => {
                          if (Array.isArray(val)) {
                            const label = name === 'band90' ? 'p5–p95' : 'p25–p75';
                            return [`[${val[0].toFixed(4)}, ${val[1].toFixed(4)}]`, label];
                          }
                          const label = name === 'p50' ? 'p50 median' : 'Observed';
                          return [val.toFixed(4), label];
                        }}
                        labelFormatter={(bar) => `Trading bar ${String(bar)}`}
                      />
                      <Area
                        type="monotone"
                        dataKey="band90"
                        stroke="none"
                        fill={SERIES_PALETTE.strategy}
                        fillOpacity={0.14}
                        isAnimationActive={false}
                      />
                      <Area
                        type="monotone"
                        dataKey="band50"
                        stroke="none"
                        fill={SERIES_PALETTE.strategy}
                        fillOpacity={0.28}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="p50"
                        stroke="var(--text-2)"
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="observed"
                        stroke={SERIES_PALETTE.strategy}
                        strokeWidth={2.2}
                        dot={false}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </>
            )}

            <div className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-[11px] text-text leading-relaxed">
              <strong>Scope caveat:</strong> n = {bundle.mcFan.length} trading bars (2019 only —
              first {bundle.mcFan.length} of{' '}
              {p?.actual_trl_observations.toLocaleString() ?? '1,686'} bars). Bands are pointwise
              quantiles from a resample of the strategy&apos;s own returns rather than a zero-edge
              null distribution; no skill claim is made from this fan.
            </div>
          </V3CardBody>
        </V3Card>
      </div>

      {/* Bottom Row: CPCV Split Sharpe Histogram (sole section eyebrow in Ch. 4) */}
      <V3Card>
        <V3CardHead className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="eyebrow !text-text-2">Cross-Validation Dispersion</div>
            <h3 className="font-display text-2xl font-normal text-text">
              CPCV split Sharpe distribution across {cpcvSplits.length} overlapping splits
            </h3>
            <p className="text-xs text-text-2 mt-0.5">
              Bin width 0.25 anchored at 0.00, with individual split rug marks and mean line.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={histTable ? 'secondary' : 'outline'}
              onClick={() => setHistTable((v) => !v)}
              aria-pressed={histTable}
              className="h-7 px-2.5 text-xs font-mono"
            >
              <Table2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {histTable ? 'View chart' : 'View as table'}
            </Button>
            <LensChip
              lensId="ch4.cpcv_hist"
              label="YELLOW · T1"
              level="YELLOW"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </div>
        </V3CardHead>
        <V3CardBody className="space-y-4">
          {cpcvSplits.length === 0 ? (
            <p className="py-8 text-center text-xs text-text-2">
              No CPCV split Sharpe distribution persisted for this passport.
            </p>
          ) : histTable ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="overflow-x-auto rounded border border-hairline">
                <table className="w-full border-collapse font-mono text-[11px]">
                  <thead className="bg-surface-2 border-b border-hairline-strong text-text-2">
                    <tr>
                      <th className="px-3 py-2 text-left">Sharpe Bin (width 0.25)</th>
                      <th className="px-3 py-2 text-right">Splits</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {cpcvBins.map((b) => (
                      <tr key={b.label}>
                        <td className="px-3 py-1.5 text-text">{b.label}</td>
                        <td className="px-3 py-1.5 text-right text-text-2">{b.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="max-h-[240px] overflow-auto rounded border border-hairline">
                <table className="w-full border-collapse font-mono text-[11px]">
                  <thead className="sticky top-0 bg-surface-2 border-b border-hairline-strong text-text-2">
                    <tr>
                      <th className="px-3 py-2 text-left">Split #</th>
                      <th className="px-3 py-2 text-right">Split Sharpe</th>
                      <th className="px-3 py-2 text-right">Deduped Trades</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {cpcvSplits.map((sr, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 text-text-2">Split {i}</td>
                        <td
                          className={`px-3 py-1.5 text-right font-semibold ${
                            sr >= 0 ? 'text-mint-2' : 'text-alert'
                          }`}
                        >
                          {sr.toFixed(3)}
                        </td>
                        <td className="px-3 py-1.5 text-right text-text-2">
                          {p?.n_trades_per_cpcv_path?.[i] ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart
                    data={cpcvBins}
                    margin={{ top: 12, right: 20, left: 16, bottom: 26 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'CPCV Split Annualized Sharpe (bin width = 0.25)',
                        position: 'insideBottom',
                        offset: -16,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Splits (count)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -4,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                      }}
                      formatter={(val: number) => [`${val} split(s)`, 'Count']}
                    />
                    <Bar dataKey="count" isAnimationActive={false} radius={[3, 3, 0, 0]}>
                      {cpcvBins.map((b) => (
                        <Cell
                          key={b.label}
                          fill={b.isNonNegative ? SERIES_PALETTE.strategy : 'var(--alert)'}
                          fillOpacity={0.85}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Continuous Rug Plot & Exact Mean Line */}
              <div className="rounded-md border border-hairline bg-surface-2/40 px-3.5 py-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-text-2">
                  <span>Individual split rug ({cpcvSplits.length} splits)</span>
                  <span className="text-text font-semibold">
                    Mean = {fmtNum(p?.sharpe_mean, 3)} · Std = {fmtNum(p?.sharpe_std, 3)}
                  </span>
                </div>
                <svg
                  viewBox="0 0 600 42"
                  className="w-full h-10 overflow-visible"
                  role="img"
                  aria-label={`Rug plot of ${cpcvSplits.length} CPCV split Sharpes with mean ${fmtNum(p?.sharpe_mean, 3)}`}
                >
                  <line x1={20} y1={24} x2={580} y2={24} stroke="var(--hairline-strong)" strokeWidth={1.5} />
                  {(() => {
                    const span = Math.max(0.25, rugBounds.max - rugBounds.min);
                    const toX = (v: number) => 20 + ((v - rugBounds.min) / span) * 560;
                    const zeroX = toX(0);
                    const meanX = p ? toX(p.sharpe_mean) : null;
                    return (
                      <>
                        {rugBounds.min <= 0 && rugBounds.max >= 0 && (
                          <g>
                            <line
                              x1={zeroX}
                              y1={10}
                              x2={zeroX}
                              y2={34}
                              stroke="var(--text-2)"
                              strokeDasharray="2 2"
                              strokeWidth={1}
                            />
                            <text
                              x={zeroX}
                              y={40}
                              textAnchor="middle"
                              fontSize="9"
                              fill="var(--text-2)"
                              fontFamily="var(--f-mono)"
                            >
                              0.00
                            </text>
                          </g>
                        )}
                        {cpcvSplits.map((sr, i) => {
                          const x = toX(sr);
                          return (
                            <line
                              key={i}
                              x1={x}
                              y1={15}
                              x2={x}
                              y2={31}
                              stroke={sr >= 0 ? SERIES_PALETTE.strategy : 'var(--alert)'}
                              strokeWidth={2}
                            >
                              <title>{`Split ${i}: Sharpe ${sr.toFixed(3)}`}</title>
                            </line>
                          );
                        })}
                        {meanX != null && p && (
                          <g>
                            <line
                              x1={meanX}
                              y1={4}
                              x2={meanX}
                              y2={34}
                              stroke="var(--text)"
                              strokeWidth={2}
                            />
                            <text
                              x={meanX}
                              y={9}
                              textAnchor="middle"
                              fontSize="9"
                              fontWeight="600"
                              fill="var(--text)"
                              fontFamily="var(--f-mono)"
                            >
                              Mean {p.sharpe_mean.toFixed(2)}
                            </text>
                          </g>
                        )}
                      </>
                    );
                  })()}
                </svg>
              </div>
            </div>
          )}

          <p className="text-[11px] text-text-2 leading-relaxed">
            n = {cpcvSplits.length} splits — 15 overlapping splits, not independent (C(
            {p?.cpcv_n_splits ?? 6},{p?.cpcv_k_groups ?? 2}) = {p?.cpcv_n_paths ?? 15} splits ={' '}
            {fullCpcvPaths} full paths). Never divide split std ({fmtNum(p?.sharpe_std, 3)}) by √15
            as a standard error; interval not available from overlapping splits alone. Zeros in{' '}
            <span className="font-mono text-text">n_trades_per_cpcv_path</span> are a first-split
            deduplication artifact.
          </p>
        </V3CardBody>
      </V3Card>
    </div>
  );
}
