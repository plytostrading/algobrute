'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Skeleton } from '@/components/ui/skeleton';
import {
  ChapterLead,
  EditorialExhibit,
  EditorialNote,
  LensLink,
  StatusWord,
  ToggleTextButton,
} from '@/components/equity-report/EditorialPrimitives';
import { useDiffParent } from '@/hooks/useEquityReport';
import { HttpError } from '@/lib/api';
import {
  SERIES_PALETTE,
  buildFixturePeerPacket,
  serializeHandoff,
} from '@/lib/equityReportAnalytics';
import {
  V8_RELABELS,
  buildGateRows,
  fmtNum,
  fmtUsd,
  renderChapter8Narrative,
  renderMetricDeltaLabel,
  renderPromotionStatusLabel,
} from '@/lib/speed1Prose';
import type {
  DeltaPacket,
  EquityReportBundle,
  ReportViewMode,
} from '@/types/equityReport';

export interface Chapter8HandoffProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
  peerBundle?: EquityReportBundle | null;
  onPacketChange?: (packet: DeltaPacket | null) => void;
}

function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '—';
    return Number.isInteger(value) ? String(value) : value.toFixed(4);
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? '[]' : value.map((v) => String(v)).join(', ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function hasHttpStatus(error: unknown, status: number): boolean {
  if (error instanceof HttpError) return error.status === status;
  if (typeof error === 'object' && error !== null && 'status' in error) {
    return (error as { status: unknown }).status === status;
  }
  return false;
}

export function Chapter8Handoff({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
  peerBundle = null,
  onPacketChange,
}: Chapter8HandoffProps) {
  const isLive = bundle.dataSource === 'live';
  const diffParentQuery = useDiffParent(bundle.summary.job_id, isLive);

  const [showMetricChartTable, setShowMetricChartTable] = useState<boolean>(false);
  const [expandAllPassportDiffs, setExpandAllPassportDiffs] = useState<boolean>(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  // Fixture peer ordering: keep Donchian as baseline & Connors as candidate when both are present
  const peerPair = useMemo(() => {
    if (isLive || !peerBundle) return null;
    if (bundle.summary.strategy_id === 'ref_trend_donchian_55_20') {
      return { baseline: bundle, candidate: peerBundle };
    }
    return { baseline: peerBundle, candidate: bundle };
  }, [isLive, bundle, peerBundle]);

  const fixturePacket: DeltaPacket | null = useMemo(() => {
    if (!peerPair) return null;
    return buildFixturePeerPacket(peerPair.baseline, peerPair.candidate);
  }, [peerPair]);

  const packet: DeltaPacket | null = isLive
    ? (diffParentQuery.data ?? null)
    : fixturePacket;

  const isPeerFixture = !isLive && peerPair != null;
  const isNoParent404 = isLive && diffParentQuery.isError && hasHttpStatus(diffParentQuery.error, 404);

  // Notify parent when packet identity changes (guards against un-memoized callbacks)
  const lastPacketKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = packet
      ? `${packet.packet_hash}|${packet.baseline_job_id}|${packet.candidate_job_id}`
      : 'null';
    if (key === lastPacketKeyRef.current) return;
    lastPacketKeyRef.current = key;
    onPacketChange?.(packet);
  }, [packet, onPacketChange]);

  const allGates = useMemo(() => buildGateRows(bundle), [bundle]);
  const promotionGates = useMemo(
    () => allGates.filter((g) => g.group === 'promotion'),
    [allGates],
  );
  const gateLabelById = useMemo(
    () => new Map(allGates.map((g) => [g.id, g.label])),
    [allGates],
  );

  const narrative = useMemo(
    () => renderChapter8Narrative(bundle, packet, isPeerFixture),
    [bundle, packet, isPeerFixture],
  );

  const baselineLabel = peerPair
    ? (peerPair.baseline.summary.strategy_name ?? peerPair.baseline.summary.strategy_id)
    : packet
      ? `Parent (${packet.baseline_job_id.slice(0, 8)})`
      : 'Baseline';
  const candidateLabel = peerPair
    ? (peerPair.candidate.summary.strategy_name ?? peerPair.candidate.summary.strategy_id)
    : (bundle.summary.strategy_name ?? bundle.summary.strategy_id);

  const metricChartData = useMemo(() => {
    if (!packet) return [];
    return packet.metric_deltas.map((m) => ({
      metric: renderMetricDeltaLabel(m),
      shortMetric:
        m.metric_name === 'aligned_sharpe'
          ? 'OOS Aligned Sharpe'
          : m.metric_name === 'sharpe_mean'
            ? 'Mean CPCV Sharpe'
            : m.metric_name,
      baseline: m.baseline,
      candidate: m.candidate,
      delta: m.delta,
      ciText: m.delta_ci95
        ? `[${m.delta_ci95[0].toFixed(2)}, ${m.delta_ci95[1].toFixed(2)}]`
        : m.metric_name === 'aligned_sharpe'
          ? 'Not evaluated'
          : 'Point delta (no MBB CI)',
      nObs: m.n_aligned_obs,
    }));
  }, [packet]);

  const flippedGates = useMemo(
    () => (packet ? packet.gate_flips.filter((g) => g.direction !== 'unchanged') : []),
    [packet],
  );
  const unchangedGateCount = packet ? packet.gate_flips.length - flippedGates.length : 0;

  const passportDiffEntries = useMemo(
    () => (packet ? Object.entries(packet.passport_diff) : []),
    [packet],
  );
  const paramDiffEntries = useMemo(
    () => (packet ? Object.entries(packet.parameter_diffs) : []),
    [packet],
  );
  const visiblePassportDiffs =
    viewMode === 'evidence' || expandAllPassportDiffs
      ? passportDiffEntries
      : passportDiffEntries.slice(0, 8);

  const hasSensitivityFlip = flippedGates.some((g) => g.gate_name === 'ev_sensitivity');
  const p = bundle.passport;
  const deploymentApproved = p?.deployment_approved === true;

  const promotionStatus = renderPromotionStatusLabel(bundle);
  const alignedDelta = packet?.metric_deltas.find((m) => m.metric_name === 'aligned_sharpe') ?? null;
  const alignedCiEvaluated = alignedDelta?.delta_ci95 != null;

  const blockingReasons = useMemo(() => {
    const reasons = new Set<string>();
    if (!deploymentApproved) {
      reasons.add('deployment_approved=false');
      if (p?.stage2_certification_verdict === 'fail') {
        reasons.add('leg-2 replay failed');
      } else if (p?.stage2_certification_verdict !== 'pass') {
        reasons.add('leg-2 replay pending');
      }
    }
    if (p?.assurance_decisions) {
      for (const dec of p.assurance_decisions) {
        for (const r of dec.blocking_reasons) reasons.add(r);
      }
    }
    return Array.from(reasons);
  }, [deploymentApproved, p?.stage2_certification_verdict, p?.assurance_decisions]);

  const handleExport = (format: 'json' | 'csv' | 'md') => {
    if (!packet) return;
    const peerName = peerBundle
      ? (peerBundle.summary.strategy_name ?? peerBundle.summary.strategy_id)
      : null;
    const { filename, mime, content } = serializeHandoff(packet, bundle, format, peerName);
    if (typeof window !== 'undefined' && typeof Blob !== 'undefined') {
      const blob = new Blob([content], { type: mime });
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = filename;
          anchor.style.display = 'none';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        } finally {
          if (typeof URL.revokeObjectURL === 'function') {
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        }
      }
    }
    setExportStatus(`Exported ${filename} (${content.length.toLocaleString()} bytes)`);
  };

  const headline = isNoParent404
    ? 'No parent run linked — root passport awaits leg-2 replay.'
    : packet
      ? !alignedCiEvaluated
        ? 'Paired bootstrap confidence interval not evaluated — promotion sign-off remains locked.'
        : packet.distinguishable
          ? 'Paired bootstrap detects a measurable Sharpe difference — promotion sign-off remains locked.'
          : 'Paired Sharpe delta lies within bootstrap noise — promotion sign-off remains locked.'
      : 'Handoff comparison unavailable — promotion sign-off remains locked.';

  const exportBtnClass =
    'border border-hairline-strong bg-surface px-3 py-1.5 font-mono text-xs text-text transition-colors hover:border-text';

  return (
    <div className="space-y-10" data-testid="chapter-8-handoff">
      <ChapterLead
        eyebrow="Chapter 08 · The Handoff — What changes if I sign?"
        headline={headline}
        narrative={narrative}
        meta={
          <StatusWord tone={deploymentApproved ? 'good' : 'warn'}>{promotionStatus}</StatusWord>
        }
      >
        {isPeerFixture && (
          <div role="note" className="pt-1">
            <EditorialNote label="Peer comparison:" tone="warn">
              Different strategies — not a parent and child. Baseline:{' '}
              <span className="font-mono text-text">{baselineLabel}</span> · Candidate:{' '}
              <span className="font-mono text-text">{candidateLabel}</span> (paired moving-block
              bootstrap seed=413). Live runs query{' '}
              <code className="font-mono text-text">/api/backtest/{'{job_id}'}/diff-parent</code>.
            </EditorialNote>
          </div>
        )}
      </ChapterLead>

      {/* Signing Document: 8-col Comparison Document beside 4-col Lineage & Rollback Margin */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-8 space-y-10">
          {isLive && diffParentQuery.isLoading ? (
            <div className="border-t border-hairline pt-5 space-y-3">
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : isNoParent404 ? (
            <EditorialExhibit
              title="No parent run"
              actions={<StatusWord tone="muted">HTTP 404</StatusWord>}
            >
              <div className="space-y-2 text-xs leading-relaxed text-text-2">
                <p>
                  The backend returned <span className="font-mono text-text">404</span> for{' '}
                  <code className="font-mono text-text">
                    /api/backtest/{bundle.summary.job_id}/diff-parent
                  </code>
                  . This job has no parent run recorded, so no parent-child delta packet exists yet.
                </p>
                <p>
                  Submit a child experiment from the Draft Shortlist drawer with{' '}
                  <code className="font-mono text-text">parent_run_id</code> attached to generate a
                  paired comparison packet.
                </p>
              </div>
            </EditorialExhibit>
          ) : isLive && diffParentQuery.isError ? (
            <EditorialExhibit
              title="Unable to load parent diff packet"
              actions={<StatusWord tone="bad">Request failed</StatusWord>}
            >
              <p className="text-xs leading-relaxed text-text-2">
                {diffParentQuery.error instanceof Error
                  ? diffParentQuery.error.message
                  : 'Unexpected API error fetching diff-parent.'}
              </p>
            </EditorialExhibit>
          ) : !packet ? (
            <EditorialExhibit title="No comparison packet loaded">
              <p className="text-xs leading-relaxed text-text-2">
                Provide a peer bundle in Fixture Preview mode or link a parent job in Live API mode
                to inspect metric deltas, trade diffs, and gate flips.
              </p>
            </EditorialExhibit>
          ) : (
            <>
              {/* Metric Deltas Table + Paired Comparison Chart */}
              <EditorialExhibit
                title="Metric deltas — aligned OOS bootstrap versus mean CPCV paths"
                subtitle="OOS Aligned Sharpe (MBB 95% CI) and Mean CPCV Path Sharpe (point delta) are reported as two separate rows and never merged."
                actions={
                  <>
                    <StatusWord
                      tone={
                        !alignedCiEvaluated
                          ? 'muted'
                          : packet.distinguishable
                            ? 'good'
                            : 'muted'
                      }
                    >
                      {!alignedCiEvaluated
                        ? 'Not evaluated'
                        : packet.distinguishable
                          ? 'Distinguishable'
                          : 'Within bootstrap noise'}
                    </StatusWord>
                    <LensLink
                      lensId="ch8.delta_packet"
                      label="YELLOW · T1"
                      lensOn={lensOn}
                      onInspect={onInspectLens}
                    />
                  </>
                }
              >
                <div className="space-y-6">
                  {/* Mandatory always-visible Metric Deltas Table */}
                  <div className="overflow-x-auto">
                    <table
                      className="w-full text-left border-collapse text-xs"
                      data-testid="ch8-metric-deltas-table"
                    >
                      <thead>
                        <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                          <th className="py-2 pr-3 font-normal">Metric</th>
                          <th className="py-2 pr-3 text-right font-normal">Baseline</th>
                          <th className="py-2 pr-3 text-right font-normal">Candidate</th>
                          <th className="py-2 pr-3 text-right font-normal">Delta</th>
                          <th className="py-2 pr-3 font-normal">95% CI</th>
                          <th className="py-2 pr-3 text-right font-normal">Obs (n)</th>
                          <th className="py-2 font-normal">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-hairline">
                        {packet.metric_deltas.map((m) => {
                          const label = renderMetricDeltaLabel(m);
                          const deltaFormatted =
                            m.delta != null && Number.isFinite(m.delta)
                              ? `${m.delta > 0 ? '+' : ''}${m.delta.toFixed(3)}`
                              : '—';
                          return (
                            <tr key={m.metric_name}>
                              <td className="py-2.5 pr-3">
                                <div className="font-medium text-text">{label}</div>
                                {m.note && (
                                  <div className="text-[11px] text-text-2 mt-0.5">{m.note}</div>
                                )}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono text-text-2 tabular-nums">
                                {fmtNum(m.baseline, 3)}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono text-text tabular-nums">
                                {fmtNum(m.candidate, 3)}
                              </td>
                              <td
                                className={`py-2.5 pr-3 text-right font-mono font-semibold tabular-nums ${
                                  (m.delta ?? 0) > 0
                                    ? 'text-mint'
                                    : (m.delta ?? 0) < 0
                                      ? 'text-alert'
                                      : 'text-text'
                                }`}
                              >
                                {deltaFormatted}
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-text-2 tabular-nums">
                                {m.delta_ci95
                                  ? `[${m.delta_ci95[0].toFixed(3)}, ${m.delta_ci95[1].toFixed(3)}]`
                                  : '—'}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono text-text-2 tabular-nums">
                                {m.n_aligned_obs.toLocaleString()}
                              </td>
                              <td className="py-2.5">
                                <StatusWord
                                  tone={
                                    m.delta_ci95 == null
                                      ? 'muted'
                                      : m.distinguishable
                                        ? 'good'
                                        : 'muted'
                                  }
                                >
                                  {m.delta_ci95 == null
                                    ? 'Point delta'
                                    : m.distinguishable
                                      ? 'Excludes 0'
                                      : 'Crosses 0'}
                                </StatusWord>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Paired Sharpe visual bar comparison with View-as-table toggle */}
                  <div className="border-t border-hairline pt-4 space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                        Baseline vs. Candidate Sharpe Comparison
                      </span>
                      <ToggleTextButton
                        active={showMetricChartTable}
                        onClick={() => setShowMetricChartTable((prev) => !prev)}
                      >
                        {showMetricChartTable ? 'View as chart' : 'View as table'}
                      </ToggleTextButton>
                    </div>

                    {showMetricChartTable ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                              <th className="py-1.5 pr-3 font-normal">Metric</th>
                              <th className="py-1.5 pr-3 text-right font-normal">
                                {baselineLabel}
                              </th>
                              <th className="py-1.5 pr-3 text-right font-normal">
                                {candidateLabel}
                              </th>
                              <th className="py-1.5 font-normal">Interval</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-hairline">
                            {metricChartData.map((row) => (
                              <tr key={row.metric}>
                                <td className="py-1.5 pr-3 text-text">{row.metric}</td>
                                <td className="py-1.5 pr-3 text-right font-mono text-text-2 tabular-nums">
                                  {row.baseline != null && Number.isFinite(row.baseline)
                                    ? row.baseline.toFixed(3)
                                    : '—'}
                                </td>
                                <td className="py-1.5 pr-3 text-right font-mono text-text tabular-nums">
                                  {row.candidate != null && Number.isFinite(row.candidate)
                                    ? row.candidate.toFixed(3)
                                    : '—'}
                                </td>
                                <td className="py-1.5 font-mono text-text-2">{row.ciText}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="h-[190px] w-full">
                        <ResponsiveContainer width="100%" height={190}>
                          <BarChart
                            data={metricChartData}
                            margin={{ top: 10, right: 16, left: 16, bottom: 24 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                            <XAxis
                              dataKey="shortMetric"
                              tick={{
                                fontSize: 10,
                                fill: 'var(--text-2)',
                                fontFamily: 'var(--f-mono)',
                              }}
                              label={{
                                value: 'Sharpe Estimator (Separate Rows)',
                                position: 'insideBottom',
                                offset: -16,
                                style: {
                                  fontSize: 10,
                                  fill: 'var(--text-2)',
                                  fontFamily: 'var(--f-mono)',
                                },
                              }}
                            />
                            <YAxis
                              tick={{
                                fontSize: 10,
                                fill: 'var(--text-2)',
                                fontFamily: 'var(--f-mono)',
                              }}
                              tickFormatter={(v: number) => v.toFixed(2)}
                              label={{
                                value: 'Annualized Sharpe',
                                angle: -90,
                                position: 'insideLeft',
                                offset: -2,
                                style: {
                                  fontSize: 10,
                                  fill: 'var(--text-2)',
                                  textAnchor: 'middle',
                                  fontFamily: 'var(--f-mono)',
                                },
                              }}
                            />
                            <ReferenceLine y={0} stroke="var(--text-2)" />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: 'var(--surface)',
                                borderColor: 'var(--hairline-strong)',
                                fontSize: 11,
                                fontFamily: 'var(--f-mono)',
                              }}
                              formatter={(val: number, name: string) => [
                                Number.isFinite(val) ? val.toFixed(3) : '—',
                                name === 'baseline' ? baselineLabel : candidateLabel,
                              ]}
                            />
                            <Legend
                              verticalAlign="top"
                              height={28}
                              wrapperStyle={{ fontSize: 10, fontFamily: 'var(--f-mono)' }}
                              formatter={(value: string) =>
                                value === 'baseline' ? baselineLabel : candidateLabel
                              }
                            />
                            <Bar
                              dataKey="baseline"
                              name="baseline"
                              fill={SERIES_PALETTE.strategy}
                              radius={[3, 3, 0, 0]}
                              isAnimationActive={false}
                            />
                            <Bar
                              dataKey="candidate"
                              name="candidate"
                              fill={SERIES_PALETTE.peer}
                              radius={[3, 3, 0, 0]}
                              isAnimationActive={false}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}

                    <p className="text-[11px] font-mono text-text-2 tabular-nums">
                      n ={' '}
                      {packet.metric_deltas
                        .find((m) => m.metric_name === 'aligned_sharpe')
                        ?.n_aligned_obs.toLocaleString() ?? '—'}{' '}
                      aligned daily returns{' '}
                      {isLive
                        ? '(paired MBB 95% CI from live API comparison)'
                        : '(paired MBB 95% CI, L = 12, B = 2,000, seed = 413)'}
                      ; Mean CPCV Path Sharpe shows point delta only (interval not available).
                    </p>
                  </div>
                </div>
              </EditorialExhibit>

              {/* Trade Diff Summary */}
              <EditorialExhibit
                title="Trade diff summary (matched on ticker, side, entry date)"
                subtitle="Nullable fields render “—” explicitly rather than zero when legacy runs omit cost tiers or exit reasons."
              >
                <div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-hairline border-y border-hairline">
                    <DiffTile
                      label="Baseline → Candidate"
                      value={`${packet.trade_diff.baseline_trade_count} → ${packet.trade_diff.candidate_trade_count}`}
                      sub={`Δ ${
                        packet.trade_diff.candidate_trade_count -
                          packet.trade_diff.baseline_trade_count >=
                        0
                          ? '+'
                          : ''
                      }${
                        packet.trade_diff.candidate_trade_count -
                        packet.trade_diff.baseline_trade_count
                      } trades`}
                    />
                    <DiffTile
                      label="Matched / Added / Removed"
                      value={`${packet.trade_diff.matched_trades} / +${packet.trade_diff.added_trades} / -${packet.trade_diff.removed_trades}`}
                      sub="Key: (ticker, side, entry_date)"
                    />
                    <DiffTile
                      label="Net P&L Delta"
                      value={fmtUsd(packet.trade_diff.net_pnl_delta_usd, true)}
                      valueClass={
                        packet.trade_diff.net_pnl_delta_usd >= 0 ? 'text-mint' : 'text-alert'
                      }
                      sub={`Mean hold Δ ${packet.trade_diff.mean_hold_bars_delta.toFixed(2)} bars`}
                    />
                    <DiffTile
                      label="Total Cost Delta"
                      value={
                        packet.trade_diff.total_cost_delta_usd != null
                          ? fmtUsd(packet.trade_diff.total_cost_delta_usd, true)
                          : '—'
                      }
                      sub={
                        packet.trade_diff.total_cost_delta_usd == null
                          ? 'Legacy run lacks field'
                          : 'Tier 0–2 + borrow delta'
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline py-2.5 text-xs">
                    <span className="font-mono text-[11px] uppercase tracking-[0.04em] text-text-2">
                      Exit Reason Changes (Matched Trades)
                    </span>
                    <span className="font-mono text-text tabular-nums">
                      {packet.trade_diff.exit_reason_changes != null
                        ? String(packet.trade_diff.exit_reason_changes)
                        : '— · Legacy run lacks field (or 0 matched trades)'}
                    </span>
                  </div>
                </div>
              </EditorialExhibit>

              {/* Gate Flips & Passport Diff */}
              <EditorialExhibit
                title="Gate flips & passport field diff"
                subtitle={`${flippedGates.length} check${flippedGates.length === 1 ? '' : 's'} flipped direction; ${unchangedGateCount} unchanged.`}
              >
                <div className="space-y-6">
                  {/* Gate Flips */}
                  <div className="space-y-2.5">
                    <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                      Evidence &amp; Promotion Gate Flips
                    </div>
                    {flippedGates.length === 0 ? (
                      <p className="text-xs text-text-2">
                        No evidence checks or promotion gates changed pass/fail status.
                      </p>
                    ) : (
                      <div className="border-y border-hairline divide-y divide-hairline">
                        {flippedGates.map((g) => {
                          const isFailFlip = g.direction === 'flipped_fail';
                          return (
                            <div
                              key={g.gate_name}
                              className="py-2.5 flex flex-wrap items-baseline justify-between gap-2"
                            >
                              <div className="space-y-0.5">
                                <div className="text-xs font-medium text-text">
                                  {gateLabelById.get(g.gate_name) ?? g.gate_name}{' '}
                                  <span className="font-mono text-[11px] text-text-2">
                                    ({g.gate_name})
                                  </span>
                                </div>
                                <div className="font-mono text-[11px] text-text-2">
                                  Baseline: {String(g.baseline_passed ?? 'Not evaluated')} →
                                  Candidate: {String(g.candidate_passed ?? 'Not evaluated')}
                                </div>
                              </div>
                              <StatusWord tone={isFailFlip ? 'bad' : 'good'}>
                                {g.direction}
                              </StatusWord>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {hasSensitivityFlip && (
                      <EditorialNote label="Sensitivity caveat:" tone="warn">
                        {isPeerFixture
                          ? 'Connors flips ev_sensitivity to fail because rsi_entry_threshold is fragile, whereas Donchian’s pass leans on an inert exit_band_atr axis (5 distinct values in 25 grid cells).'
                          : 'A sensitivity check flip can reflect either genuine parameter fragility or an inert grid axis on the baseline; verify both grids in Chapter 4.'}
                      </EditorialNote>
                    )}
                  </div>

                  {/* Parameter Diffs */}
                  {paramDiffEntries.length > 0 && (
                    <div className="space-y-2 border-t border-hairline pt-4">
                      <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                        Strategy Parameter Diffs
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                              <th className="py-1.5 pr-3 font-normal">Parameter</th>
                              <th className="py-1.5 pr-3 font-normal">Baseline</th>
                              <th className="py-1.5 font-normal">Candidate</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-hairline font-mono tabular-nums">
                            {paramDiffEntries.map(([key, diff]) => (
                              <tr key={key}>
                                <td className="py-1.5 pr-3 text-text">{key}</td>
                                <td className="py-1.5 pr-3 text-text-2">
                                  {formatDiffValue(diff.baseline)}
                                </td>
                                <td className="py-1.5 text-text">
                                  {formatDiffValue(diff.candidate)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Passport Diff */}
                  <div className="space-y-2 border-t border-hairline pt-4">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                        Passport Snapshot Diff ({passportDiffEntries.length} changed fields)
                      </span>
                      {viewMode !== 'evidence' && passportDiffEntries.length > 8 && (
                        <ToggleTextButton
                          active={expandAllPassportDiffs}
                          onClick={() => setExpandAllPassportDiffs((prev) => !prev)}
                        >
                          {expandAllPassportDiffs
                            ? 'Show fewer'
                            : `Show all ${passportDiffEntries.length}`}
                        </ToggleTextButton>
                      )}
                    </div>
                    {passportDiffEntries.length === 0 ? (
                      <p className="text-xs text-text-2">No passport snapshot fields differ.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                              <th className="py-1.5 pr-3 font-normal">Field</th>
                              <th className="py-1.5 pr-3 font-normal">Baseline</th>
                              <th className="py-1.5 font-normal">Candidate</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-hairline font-mono">
                            {visiblePassportDiffs.map(([field, diff]) => (
                              <tr key={field}>
                                <td className="py-1.5 pr-3 text-text">{field}</td>
                                <td className="py-1.5 pr-3 text-text-2 break-all">
                                  {formatDiffValue(diff.baseline)}
                                </td>
                                <td className="py-1.5 text-text break-all">
                                  {formatDiffValue(diff.candidate)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </EditorialExhibit>

              {/* Working Client-Side Exports */}
              <EditorialExhibit
                title="Export auditable handoff packet"
                subtitle="Includes provenance, job & passport IDs, bootstrap seed (413), and v8 caveats; CSV escapes formula prefixes (RFC 4180)."
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={exportBtnClass}
                      onClick={() => handleExport('json')}
                    >
                      Export JSON
                    </button>
                    <button
                      type="button"
                      className={exportBtnClass}
                      onClick={() => handleExport('csv')}
                    >
                      Export CSV
                    </button>
                    <button
                      type="button"
                      className={exportBtnClass}
                      onClick={() => handleExport('md')}
                    >
                      Export Markdown
                    </button>
                  </div>

                  {exportStatus && (
                    <p role="status" className="font-mono text-[11px] text-mint">
                      {exportStatus}
                    </p>
                  )}
                </div>
              </EditorialExhibit>
            </>
          )}
        </div>

        {/* 4-col Rollback & Lineage Margin */}
        <aside className="lg:col-span-4 lg:sticky lg:top-6 border-t border-hairline pt-5 space-y-5">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="font-display text-[22px] leading-[1.25] font-normal tracking-[-0.012em] text-text">
              Lineage &amp; rollback margin
            </h3>
            <span className="font-mono text-[11px] text-text-2">
              v{p?.passport_version ?? 1}
            </span>
          </div>

          {/* Parent Passport / Rollback Target */}
          <div className="border-y border-hairline py-3 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
              Rollback Target (parent_passport_id)
            </div>
            {p?.parent_passport_id ? (
              <div className="font-mono text-xs text-text break-all">{p.parent_passport_id}</div>
            ) : (
              <div className="text-xs font-medium text-text">
                Root passport v1 — no rollback target
              </div>
            )}
          </div>

          <dl className="divide-y divide-hairline font-mono text-[11px]">
            <LineageRow label="Baseline Job ID" value={packet?.baseline_job_id ?? '—'} />
            <LineageRow
              label="Candidate Job ID"
              value={packet?.candidate_job_id ?? bundle.summary.job_id}
            />
            <LineageRow label="Baseline Passport ID" value={packet?.baseline_passport_id ?? '—'} />
            <LineageRow
              label="Candidate Passport ID"
              value={packet?.candidate_passport_id ?? p?.passport_id ?? '—'}
            />
            <LineageRow label="packet_hash" value={packet?.packet_hash ?? '—'} />
            <LineageRow label="generated_at" value={packet?.generated_at ?? '—'} />
            {viewMode === 'evidence' && (
              <LineageRow label="data_hash" value={p?.data_hash ?? '—'} />
            )}
          </dl>

          {packet?.bot_impact && (
            <div className="border-t border-hairline pt-4 space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                Bot Impact Summary
              </div>
              <p className="text-xs leading-relaxed text-text-2">{packet.bot_impact.summary}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-text-2">
                <span>
                  swap=<span className="text-text">{String(packet.bot_impact.requires_passport_swap)}</span>
                </span>
                <span>
                  approval_changed=
                  <span className="text-text">
                    {String(packet.bot_impact.deployment_approval_changed)}
                  </span>
                </span>
                <span>
                  sizing_delta=
                  <span className="text-text">
                    {packet.bot_impact.sizing_scale_delta_pct ?? '—'}
                  </span>
                </span>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Full-Width 9 Promotion Gates Sign-Off Strip */}
      <EditorialExhibit
        title={V8_RELABELS.gatesSeparation}
        subtitle="Promotion sign-off requires all deployment gates to pass and leg-2 replay approval."
        actions={
          <>
            <StatusWord tone={deploymentApproved ? 'good' : 'warn'}>{promotionStatus}</StatusWord>
            <LensLink
              lensId="ch8.signoff"
              label="AMBER · T2"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </>
        }
      >
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-hairline border-y border-hairline">
            {promotionGates.map((gate) => {
              const statusLabel =
                gate.passed === true ? 'Pass' : gate.passed === false ? 'Fail' : 'Not evaluated';
              const statusTone =
                gate.passed === true ? 'good' : gate.passed === false ? 'bad' : 'muted';
              const showValue = gate.displayValue !== statusLabel;
              return (
                <div
                  key={gate.id}
                  className="bg-surface p-4 flex flex-col justify-between gap-2"
                >
                  <div className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-text">{gate.label}</span>
                      <StatusWord tone={statusTone}>{statusLabel}</StatusWord>
                    </div>
                    {showValue && (
                      <div className="font-mono text-[11px] tabular-nums text-text-2">
                        {gate.displayValue}
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-text-2 leading-relaxed">{gate.detail}</p>
                </div>
              );
            })}
          </div>

          {/* Explicit Disabled Sign & Approve Footer */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-1">
            <div className="space-y-1">
              <StatusWord tone={deploymentApproved ? 'good' : 'bad'}>
                {deploymentApproved
                  ? 'Live deployment sign-off eligible'
                  : 'Live deployment sign-off locked'}
              </StatusWord>
              <p id="ch8-signoff-reason" className="font-mono text-[11px] text-text-2">
                {deploymentApproved
                  ? 'deployment_approved=true — passport eligible for live routing.'
                  : `deployment_approved=false; leg-2 replay pending${
                      blockingReasons.length > 2
                        ? ` (${blockingReasons.slice(2).join(', ')})`
                        : ''
                    }`}
              </p>
            </div>

            <button
              type="button"
              disabled={!deploymentApproved}
              aria-describedby="ch8-signoff-reason"
              className="shrink-0 border border-hairline-strong bg-surface px-4 py-2 font-mono text-xs font-medium text-text transition-colors hover:border-text disabled:cursor-not-allowed disabled:opacity-45"
            >
              Sign &amp; Approve
            </button>
          </div>
        </div>
      </EditorialExhibit>
    </div>
  );
}

function DiffTile({
  label,
  value,
  sub,
  valueClass = 'text-text',
}: {
  label: string;
  value: string;
  sub: string;
  valueClass?: string;
}) {
  return (
    <div className="bg-surface p-3.5">
      <div className="font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">{label}</div>
      <div className={`mt-1 font-mono text-sm font-medium tabular-nums ${valueClass}`}>
        {value}
      </div>
      <div className="mt-0.5 text-[11px] text-text-2">{sub}</div>
    </div>
  );
}

function LineageRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="py-2">
      <dt className="text-[10px] uppercase tracking-[0.04em] text-text-2">{label}</dt>
      <dd className="mt-0.5 text-[11px] text-text break-all">{value}</dd>
    </div>
  );
}
