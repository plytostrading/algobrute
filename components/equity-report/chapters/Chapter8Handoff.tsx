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
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  GitBranch,
  GitCompare,
  Lock,
  MinusCircle,
  Table as TableIcon,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { V3Card, V3CardBody, V3CardHead } from '@/components/v3/primitives/Card';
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

function LensChip({
  lensId,
  label,
  tone = 'yellow',
  lensOn,
  onInspect,
}: {
  lensId: string;
  label: string;
  tone?: 'yellow' | 'amber';
  lensOn: boolean;
  onInspect: (id: string) => void;
}) {
  if (!lensOn) return null;
  const toneClass =
    tone === 'amber'
      ? 'border-alert/40 bg-alert/10 text-alert hover:bg-alert/20'
      : 'border-warn/50 bg-warn/15 text-text hover:bg-warn/25';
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
    const peerName = peerBundle ? (peerBundle.summary.strategy_name ?? peerBundle.summary.strategy_id) : null;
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

  return (
    <div className="space-y-6" data-testid="chapter-8-handoff">
      {/* Chapter Header & Speed-1 Narrative Lead (1 eyebrow here) */}
      <section className="rounded-lg border border-hairline-strong bg-surface p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="eyebrow !text-text-2 !mb-0">
            Chapter 08 · The Handoff — What changes if I sign?
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-warn/50 bg-warn/15 text-text font-mono text-[10px]"
            >
              {promotionStatus}
            </Badge>
          </div>
        </div>

        <h2 className="font-display text-3xl leading-tight font-normal text-text">
          {headline}
        </h2>

        <p className="max-w-4xl text-sm leading-relaxed text-text-2">{narrative}</p>

        {isPeerFixture && (
          <div
            role="note"
            className="rounded-md border border-warn/50 bg-warn/15 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-text"
          >
            <AlertTriangle className="h-4 w-4 text-warn shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong className="font-semibold">
                Peer comparison (different strategies — not a parent and child)
              </strong>
              <span className="block text-text-2 mt-0.5">
                Baseline: <span className="font-mono text-text">{baselineLabel}</span> · Candidate:{' '}
                <span className="font-mono text-text">{candidateLabel}</span> (paired moving-block
                bootstrap seed=413). Live runs query{' '}
                <code className="font-mono text-text">/api/backtest/{'{job_id}'}/diff-parent</code>.
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Signing Document: 8-col Comparison Document beside 4-col Rollback & Lineage Margin */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 8-col Comparison Document */}
        <div className="lg:col-span-8 space-y-5">
          {isLive && diffParentQuery.isLoading ? (
            <V3Card>
              <V3CardBody className="space-y-3 py-6">
                <Skeleton className="h-6 w-1/2" />
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-20 w-full" />
              </V3CardBody>
            </V3Card>
          ) : isNoParent404 ? (
            <V3Card>
              <V3CardHead className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitCompare className="h-4 w-4 text-text-2" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-text">No parent run</h3>
                </div>
                <Badge variant="outline" className="font-mono text-[10px] text-text-2">
                  HTTP 404
                </Badge>
              </V3CardHead>
              <V3CardBody className="space-y-2 text-xs text-text-2">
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
              </V3CardBody>
            </V3Card>
          ) : isLive && diffParentQuery.isError ? (
            <V3Card>
              <V3CardHead>
                <h3 className="text-sm font-semibold text-alert">
                  Unable to load parent diff packet
                </h3>
              </V3CardHead>
              <V3CardBody className="text-xs text-text-2">
                {diffParentQuery.error instanceof Error
                  ? diffParentQuery.error.message
                  : 'Unexpected API error fetching diff-parent.'}
              </V3CardBody>
            </V3Card>
          ) : !packet ? (
            <V3Card>
              <V3CardHead>
                <h3 className="text-sm font-semibold text-text">No comparison packet loaded</h3>
              </V3CardHead>
              <V3CardBody className="text-xs text-text-2">
                Provide a peer bundle in Fixture Preview mode or link a parent job in Live API mode
                to inspect metric deltas, trade diffs, and gate flips.
              </V3CardBody>
            </V3Card>
          ) : (
            <>
              {/* Metric Deltas Table + Paired Comparison Chart */}
              <V3Card>
                <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-text">
                      Metric deltas — aligned OOS bootstrap versus mean CPCV paths
                    </h3>
                    <p className="text-xs text-text-2 mt-0.5">
                      OOS Aligned Sharpe (MBB 95% CI) and Mean CPCV Path Sharpe (point delta) are
                      reported as two separate rows and never merged.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant="outline"
                      className={`font-mono text-[10px] ${
                        !alignedCiEvaluated
                          ? 'border-hairline-strong bg-surface-2 text-text-2'
                          : packet.distinguishable
                            ? 'border-mint-2/50 bg-mint/10 text-mint-2'
                            : 'border-hairline-strong bg-surface-2 text-text-2'
                      }`}
                    >
                      {!alignedCiEvaluated
                        ? 'Not evaluated'
                        : packet.distinguishable
                          ? 'Distinguishable'
                          : 'Within bootstrap noise'}
                    </Badge>
                    <LensChip
                      lensId="ch8.delta_packet"
                      label="YELLOW · T1"
                      lensOn={lensOn}
                      onInspect={onInspectLens}
                    />
                  </div>
                </V3CardHead>

                <V3CardBody className="space-y-4">
                  {/* Mandatory always-visible Metric Deltas Table */}
                  <div className="overflow-x-auto">
                    <table
                      className="w-full text-left border-collapse text-xs"
                      data-testid="ch8-metric-deltas-table"
                    >
                      <thead>
                        <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                          <th className="py-2 pr-3">Metric</th>
                          <th className="py-2 pr-3 text-right">Baseline</th>
                          <th className="py-2 pr-3 text-right">Candidate</th>
                          <th className="py-2 pr-3 text-right">Delta</th>
                          <th className="py-2 pr-3">95% CI</th>
                          <th className="py-2 pr-3 text-right">Obs (n)</th>
                          <th className="py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {packet.metric_deltas.map((m) => {
                          const label = renderMetricDeltaLabel(m);
                          const deltaFormatted =
                            m.delta != null && Number.isFinite(m.delta)
                              ? `${m.delta > 0 ? '+' : ''}${m.delta.toFixed(3)}`
                              : '—';
                          return (
                            <tr key={m.metric_name} className="border-b border-hairline">
                              <td className="py-2.5 pr-3">
                                <div className="font-medium text-text">{label}</div>
                                {m.note && (
                                  <div className="text-[11px] text-text-2 mt-0.5">{m.note}</div>
                                )}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono text-text-2 numeric-data">
                                {fmtNum(m.baseline, 3)}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono text-text numeric-data">
                                {fmtNum(m.candidate, 3)}
                              </td>
                              <td
                                className={`py-2.5 pr-3 text-right font-mono font-semibold numeric-data ${
                                  (m.delta ?? 0) > 0
                                    ? 'text-mint-2'
                                    : (m.delta ?? 0) < 0
                                      ? 'text-alert'
                                      : 'text-text'
                                }`}
                              >
                                {deltaFormatted}
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-text-2 numeric-data">
                                {m.delta_ci95
                                  ? `[${m.delta_ci95[0].toFixed(3)}, ${m.delta_ci95[1].toFixed(3)}]`
                                  : '—'}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono text-text-2 numeric-data">
                                {m.n_aligned_obs.toLocaleString()}
                              </td>
                              <td className="py-2.5 font-mono text-[11px] text-text-2">
                                {m.delta_ci95 == null
                                  ? 'Point delta'
                                  : m.distinguishable
                                    ? 'Excludes 0'
                                    : 'Crosses 0'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Paired Sharpe visual bar comparison with View-as-table toggle */}
                  <div className="rounded-md border border-hairline bg-surface-2/25 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-medium text-text">
                        Baseline vs. Candidate Sharpe Comparison
                      </span>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => setShowMetricChartTable((prev) => !prev)}
                        aria-pressed={showMetricChartTable}
                      >
                        {showMetricChartTable ? (
                          <>
                            <BarChart3 className="h-3 w-3" aria-hidden="true" />
                            View as chart
                          </>
                        ) : (
                          <>
                            <TableIcon className="h-3 w-3" aria-hidden="true" />
                            View as table
                          </>
                        )}
                      </Button>
                    </div>

                    {showMetricChartTable ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                              <th className="py-1.5 pr-3">Metric</th>
                              <th className="py-1.5 pr-3 text-right">{baselineLabel}</th>
                              <th className="py-1.5 pr-3 text-right">{candidateLabel}</th>
                              <th className="py-1.5">Interval</th>
                            </tr>
                          </thead>
                          <tbody>
                            {metricChartData.map((row) => (
                              <tr key={row.metric} className="border-b border-hairline">
                                <td className="py-1.5 pr-3 text-text">{row.metric}</td>
                                <td className="py-1.5 pr-3 text-right font-mono text-text-2 numeric-data">
                                  {row.baseline != null && Number.isFinite(row.baseline)
                                    ? row.baseline.toFixed(3)
                                    : '—'}
                                </td>
                                <td className="py-1.5 pr-3 text-right font-mono text-text numeric-data">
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

                    <p className="text-[11px] font-mono text-text-2">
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
                </V3CardBody>
              </V3Card>

              {/* Trade Diff Summary */}
              <V3Card>
                <V3CardHead>
                  <div>
                    <h3 className="text-sm font-semibold text-text">
                      Trade diff summary (matched on ticker, side, entry date)
                    </h3>
                    <p className="text-xs text-text-2 mt-0.5">
                      Nullable fields render &ldquo;—&rdquo; explicitly rather than zero when legacy
                      runs omit cost tiers or exit reasons.
                    </p>
                  </div>
                </V3CardHead>
                <V3CardBody className="grid grid-cols-2 sm:grid-cols-4 gap-3">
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
                      packet.trade_diff.net_pnl_delta_usd >= 0 ? 'text-mint-2' : 'text-alert'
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
                  <div className="col-span-2 sm:col-span-4 rounded-md border border-hairline bg-surface-2/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-[11px] uppercase text-text-2">
                      Exit Reason Changes (Matched Trades)
                    </span>
                    <span className="font-mono text-text numeric-data">
                      {packet.trade_diff.exit_reason_changes != null
                        ? String(packet.trade_diff.exit_reason_changes)
                        : '— · Legacy run lacks field (or 0 matched trades)'}
                    </span>
                  </div>
                </V3CardBody>
              </V3Card>

              {/* Gate Flips & Passport Diff */}
              <V3Card>
                <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-text">
                      Gate flips & passport field diff
                    </h3>
                    <p className="text-xs text-text-2 mt-0.5">
                      {flippedGates.length} check{flippedGates.length === 1 ? '' : 's'} flipped
                      direction; {unchangedGateCount} unchanged.
                    </p>
                  </div>
                </V3CardHead>

                <V3CardBody className="space-y-4">
                  {/* Gate Flips */}
                  <div className="space-y-2">
                    <div className="font-mono text-[11px] uppercase tracking-wider text-text-2">
                      Evidence & Promotion Gate Flips
                    </div>
                    {flippedGates.length === 0 ? (
                      <p className="text-xs text-text-2">
                        No evidence checks or promotion gates changed pass/fail status.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {flippedGates.map((g) => {
                          const isFailFlip = g.direction === 'flipped_fail';
                          return (
                            <div
                              key={g.gate_name}
                              className={`rounded-md border px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                                isFailFlip
                                  ? 'border-alert/40 bg-alert/10'
                                  : 'border-mint-2/45 bg-mint/10'
                              }`}
                            >
                              <div className="space-y-0.5">
                                <div className="text-xs font-semibold text-text">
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
                              <Badge
                                variant="outline"
                                className={`font-mono text-[10px] ${
                                  isFailFlip
                                    ? 'border-alert/50 text-alert'
                                    : 'border-mint-2/50 text-mint-2'
                                }`}
                              >
                                {g.direction}
                              </Badge>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {hasSensitivityFlip && (
                      <p className="rounded border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-text">
                        <strong className="font-semibold">Sensitivity caveat:</strong>{' '}
                        {isPeerFixture
                          ? 'Connors flips ev_sensitivity to fail because rsi_entry_threshold is fragile, whereas Donchian’s pass leans on an inert exit_band_atr axis (5 distinct values in 25 grid cells).'
                          : 'A sensitivity check flip can reflect either genuine parameter fragility or an inert grid axis on the baseline; verify both grids in Chapter 4.'}
                      </p>
                    )}
                  </div>

                  {/* Parameter Diffs */}
                  {paramDiffEntries.length > 0 && (
                    <div className="space-y-2 border-t border-hairline pt-3">
                      <div className="font-mono text-[11px] uppercase tracking-wider text-text-2">
                        Strategy Parameter Diffs
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                              <th className="py-1.5 pr-3">Parameter</th>
                              <th className="py-1.5 pr-3">Baseline</th>
                              <th className="py-1.5">Candidate</th>
                            </tr>
                          </thead>
                          <tbody>
                            {paramDiffEntries.map(([key, diff]) => (
                              <tr key={key} className="border-b border-hairline">
                                <td className="py-1.5 pr-3 font-mono text-text">{key}</td>
                                <td className="py-1.5 pr-3 font-mono text-text-2">
                                  {formatDiffValue(diff.baseline)}
                                </td>
                                <td className="py-1.5 font-mono text-text">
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
                  <div className="space-y-2 border-t border-hairline pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] uppercase tracking-wider text-text-2">
                        Passport Snapshot Diff ({passportDiffEntries.length} changed fields)
                      </span>
                      {viewMode !== 'evidence' && passportDiffEntries.length > 8 && (
                        <button
                          type="button"
                          onClick={() => setExpandAllPassportDiffs((prev) => !prev)}
                          className="font-mono text-[11px] text-mint-2 hover:underline underline-offset-4"
                        >
                          {expandAllPassportDiffs
                            ? 'Show fewer'
                            : `Show all ${passportDiffEntries.length}`}
                        </button>
                      )}
                    </div>
                    {passportDiffEntries.length === 0 ? (
                      <p className="text-xs text-text-2">No passport snapshot fields differ.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                              <th className="py-1.5 pr-3">Field</th>
                              <th className="py-1.5 pr-3">Baseline</th>
                              <th className="py-1.5">Candidate</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visiblePassportDiffs.map(([field, diff]) => (
                              <tr key={field} className="border-b border-hairline">
                                <td className="py-1.5 pr-3 font-mono text-text">{field}</td>
                                <td className="py-1.5 pr-3 font-mono text-text-2 break-all">
                                  {formatDiffValue(diff.baseline)}
                                </td>
                                <td className="py-1.5 font-mono text-text break-all">
                                  {formatDiffValue(diff.candidate)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </V3CardBody>
              </V3Card>

              {/* Working Client-Side Exports */}
              <V3Card>
                <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-text">
                      Export auditable handoff packet
                    </h3>
                    <p className="text-xs text-text-2 mt-0.5">
                      Includes provenance, job &amp; passport IDs, bootstrap seed (413), and v8
                      caveats; CSV escapes formula prefixes (RFC 4180).
                    </p>
                  </div>
                </V3CardHead>
                <V3CardBody className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleExport('json')}
                    >
                      <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                      Export JSON
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleExport('csv')}
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                      Export CSV
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleExport('md')}
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      Export Markdown
                    </Button>
                  </div>

                  {exportStatus && (
                    <div
                      role="status"
                      className="rounded border border-mint-2/40 bg-mint/10 px-3 py-1.5 font-mono text-[11px] text-mint-2"
                    >
                      {exportStatus}
                    </div>
                  )}
                </V3CardBody>
              </V3Card>
            </>
          )}
        </div>

        {/* 4-col Rollback & Lineage Margin */}
        <aside className="lg:col-span-4 lg:sticky lg:top-6 space-y-4">
          <V3Card>
            <V3CardHead className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-text-2" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-text">Lineage & rollback margin</h3>
              </div>
              <Badge variant="outline" className="font-mono text-[10px] text-text-2">
                v{p?.passport_version ?? 1}
              </Badge>
            </V3CardHead>
            <V3CardBody className="space-y-3.5">
              {/* Parent Passport / Rollback Target */}
              <div className="rounded-md border border-hairline-strong bg-surface-2/40 p-3 space-y-1">
                <div className="font-mono text-[10px] uppercase tracking-wider text-text-2">
                  Rollback Target (parent_passport_id)
                </div>
                {p?.parent_passport_id ? (
                  <div className="font-mono text-xs text-text break-all">
                    {p.parent_passport_id}
                  </div>
                ) : (
                  <div className="text-xs font-medium text-text">
                    Root passport v1 — no rollback target
                  </div>
                )}
              </div>

              <dl className="space-y-2 font-mono text-[11px]">
                <LineageRow
                  label="Baseline Job ID"
                  value={packet?.baseline_job_id ?? '—'}
                />
                <LineageRow
                  label="Candidate Job ID"
                  value={packet?.candidate_job_id ?? bundle.summary.job_id}
                />
                <LineageRow
                  label="Baseline Passport ID"
                  value={packet?.baseline_passport_id ?? '—'}
                />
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
                <div className="border-t border-hairline pt-3 space-y-1.5">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-text-2">
                    Bot Impact Summary
                  </div>
                  <p className="text-xs leading-relaxed text-text-2">
                    {packet.bot_impact.summary}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1 font-mono text-[10px]">
                    <Badge variant="outline" className="text-text-2">
                      swap={String(packet.bot_impact.requires_passport_swap)}
                    </Badge>
                    <Badge variant="outline" className="text-text-2">
                      approval_changed={String(packet.bot_impact.deployment_approval_changed)}
                    </Badge>
                    <Badge variant="outline" className="text-text-2">
                      sizing_delta={packet.bot_impact.sizing_scale_delta_pct ?? '—'}
                    </Badge>
                  </div>
                </div>
              )}
            </V3CardBody>
          </V3Card>
        </aside>
      </div>

      {/* Full-Width 9 Promotion Gates Sign-Off Strip at Bottom (1 eyebrow allowed here) */}
      <V3Card>
        <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="eyebrow !text-text-2">Promotion Sign-Off</div>
            <h3 className="font-display text-2xl font-normal text-text">
              {V8_RELABELS.gatesSeparation}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-warn/50 bg-warn/15 text-text font-mono text-[10px]"
            >
              {promotionStatus}
            </Badge>
            <LensChip
              lensId="ch8.signoff"
              label="AMBER · T2"
              tone="amber"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </div>
        </V3CardHead>

        <V3CardBody className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {promotionGates.map((gate) => (
              <div
                key={gate.id}
                className="rounded-md border border-hairline-strong bg-surface-2/30 p-3 flex flex-col justify-between gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    {gate.passed === true ? (
                      <CheckCircle2
                        className="h-4 w-4 text-mint-2 shrink-0 mt-0.5"
                        aria-label="Pass"
                      />
                    ) : gate.passed === false ? (
                      <XCircle
                        className="h-4 w-4 text-alert shrink-0 mt-0.5"
                        aria-label="Fail"
                      />
                    ) : (
                      <MinusCircle
                        className="h-4 w-4 text-text-2 shrink-0 mt-0.5"
                        aria-label="Not evaluated"
                      />
                    )}
                    <span className="text-xs font-medium text-text">{gate.label}</span>
                  </div>
                  <span
                    className={`font-mono text-[11px] shrink-0 ${
                      gate.passed === true
                        ? 'text-mint-2'
                        : gate.passed === false
                          ? 'text-alert'
                          : 'text-text-2'
                    }`}
                  >
                    {gate.displayValue}
                  </span>
                </div>
                <p className="text-[11px] text-text-2 leading-relaxed">{gate.detail}</p>
              </div>
            ))}
          </div>

          {/* Explicit Disabled Sign & Approve Footer */}
          <div className="border-t border-hairline-strong pt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-text">
                <Lock className="h-3.5 w-3.5 text-alert" aria-hidden="true" />
                Live deployment sign-off locked
              </div>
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

            <Button
              type="button"
              disabled={!deploymentApproved}
              aria-describedby="ch8-signoff-reason"
              className="shrink-0"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Sign &amp; Approve
            </Button>
          </div>
        </V3CardBody>
      </V3Card>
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
    <div className="rounded-md border border-hairline bg-surface-2/35 p-3">
      <div className="font-mono text-[10px] uppercase text-text-2">{label}</div>
      <div className={`mt-1 font-mono text-sm font-semibold numeric-data ${valueClass}`}>
        {value}
      </div>
      <div className="mt-0.5 text-[11px] text-text-2">{sub}</div>
    </div>
  );
}

function LineageRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-hairline bg-bg/40 px-2.5 py-2">
      <dt className="text-[10px] uppercase text-text-2">{label}</dt>
      <dd className="mt-0.5 text-[11px] text-text break-all">{value}</dd>
    </div>
  );
}
