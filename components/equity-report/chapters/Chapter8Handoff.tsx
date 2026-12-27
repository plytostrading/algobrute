'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AppendixDrawer,
  ChapterMasthead,
  ChapterSynthesisCard,
  EditorialAsymmetricSpread,
  EditorialBand,
  EditorialExhibit,
  EditorialHoverTooltip,
  EditorialNote,
  EditorialProseColumns,
  ExhibitNarrativeReading,
  ExhibitNarrativeSetup,
  GlossaryTerm,
  LensLink,
  LiveNum,
  StatusWord,
  ToggleTextButton,
  useChapterNarrative,
  useEquityReportScenario,
  useFloatingTooltip,
  type StatusTone,
} from '@/components/equity-report/EditorialPrimitives';
import { useDiffParent } from '@/hooks/useEquityReport';
import { HttpError } from '@/lib/api';
import {
  SERIES_PALETTE,
  buildFixturePeerPacket,
  closedTradesByExit,
  computeMeanCurveMaxDdPct,
  computeTailRibbon,
  computeThreeStrategyFrontier,
  computeTradeProfitLorenz,
  dailyReturns,
  exportFullTradesCsv,
  serializeHandoff,
  type DatedValue,
  type LorenzPoint,
} from '@/lib/equityReportAnalytics';
import {
  V8_RELABELS,
  buildGateRows,
  fmtNum,
  fmtPct,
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
  peerBundles?: readonly EquityReportBundle[];
  onPacketChange?: (packet: DeltaPacket | null) => void;
}

function concisePeerLabel(peer: EquityReportBundle): string {
  switch (peer.summary.strategy_id) {
    case 'ref_trend_donchian_55_20':
      return 'Donchian 55/20';
    case 'ref_mr_connors_rsi2':
      return 'Connors RSI(2)';
    case 'ref_mom_dual_sma_50_200':
      return 'Dual SMA 50/200';
    default:
      return peer.summary.strategy_name ?? peer.summary.strategy_id;
  }
}

function resolveDailyReturns(bundle: EquityReportBundle): DatedValue[] {
  if (bundle.dailyReturns && bundle.dailyReturns.length >= 2) {
    return bundle.dailyReturns
      .filter((d) => Number.isFinite(d.daily_return))
      .map((d) => ({ date: d.date, value: d.daily_return }));
  }
  return dailyReturns(bundle.chartData);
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

function formatCompactUsd(value: number | null | undefined, signed = false): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = signed && value > 0 ? '+' : value < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(abs >= 10e6 ? 1 : 2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(abs >= 100e3 ? 0 : 1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function hasHttpStatus(error: unknown, status: number): boolean {
  if (error instanceof HttpError) return error.status === status;
  if (typeof error === 'object' && error !== null && 'status' in error) {
    return (error as { status: unknown }).status === status;
  }
  return false;
}

function interpolateLorenzAt(curve: readonly LorenzPoint[], xShare: number): number | null {
  if (curve.length === 0) return null;
  if (xShare <= 0) return 0;
  if (xShare >= 1) return 100;
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1];
    const curr = curve[i];
    if (curr.tradeShare >= xShare) {
      const span = curr.tradeShare - prev.tradeShare;
      const frac = span > 1e-12 ? (xShare - prev.tradeShare) / span : 0;
      return (prev.profitShare + frac * (curr.profitShare - prev.profitShare)) * 100;
    }
  }
  return 100;
}

function triggerClientDownload(filename: string, mime: string, content: string): void {
  if (typeof window === 'undefined' || typeof Blob === 'undefined') return;
  const blob = new Blob([content], { type: mime });
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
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

export function Chapter8Handoff({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
  peerBundle = null,
  peerBundles,
  onPacketChange,
}: Chapter8HandoffProps) {
  const { scenario, evidenceMode } = useEquityReportScenario();
  const isEvidence = viewMode === 'evidence' || evidenceMode;

  const isLive = bundle.dataSource === 'live';
  const diffParentQuery = useDiffParent(bundle.summary.job_id, isLive);

  const [showMetricChartTable, setShowMetricChartTable] = useState<boolean>(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(null);

  // Deduplicate all available peers (supports peerBundles[] while staying backward-compatible with peerBundle)
  const availablePeers = useMemo(() => {
    const seen = new Set<string>([bundle.summary.strategy_id]);
    const list: EquityReportBundle[] = [];
    for (const candidate of peerBundles ?? []) {
      if (candidate && !seen.has(candidate.summary.strategy_id)) {
        seen.add(candidate.summary.strategy_id);
        list.push(candidate);
      }
    }
    if (peerBundle && !seen.has(peerBundle.summary.strategy_id)) {
      seen.add(peerBundle.summary.strategy_id);
      list.push(peerBundle);
    }
    return list;
  }, [bundle.summary.strategy_id, peerBundles, peerBundle]);

  const activePeerBundle = useMemo<EquityReportBundle | null>(() => {
    if (availablePeers.length === 0) return null;
    if (selectedPeerId) {
      const matched = availablePeers.find((p) => p.summary.strategy_id === selectedPeerId);
      if (matched) return matched;
    }
    return availablePeers[0];
  }, [availablePeers, selectedPeerId]);

  const narrative = useChapterNarrative(8, bundle, availablePeers);
  const navSlot = (id: string) => narrative.exhibits[id];
  const frontierTip = useFloatingTooltip();

  // Fixture peer ordering: keep Donchian as baseline when paired with it, else active peer as baseline
  const peerPair = useMemo(() => {
    if (isLive || !activePeerBundle) return null;
    if (bundle.summary.strategy_id === 'ref_trend_donchian_55_20') {
      return { baseline: bundle, candidate: activePeerBundle };
    }
    return { baseline: activePeerBundle, candidate: bundle };
  }, [isLive, bundle, activePeerBundle]);

  const fixturePacket: DeltaPacket | null = useMemo(() => {
    if (!peerPair) return null;
    return buildFixturePeerPacket(peerPair.baseline, peerPair.candidate);
  }, [peerPair]);

  const packet: DeltaPacket | null = isLive
    ? (diffParentQuery.data ?? null)
    : fixturePacket;

  const isPeerFixture = !isLive && peerPair != null;
  const isNoParent404 =
    isLive && diffParentQuery.isError && hasHttpStatus(diffParentQuery.error, 404);

  // Notify parent when packet identity changes
  const lastPacketKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = packet
      ? `${packet.packet_hash}|${packet.baseline_job_id}|${packet.candidate_job_id}`
      : 'null';
    if (key === lastPacketKeyRef.current) return;
    lastPacketKeyRef.current = key;
    onPacketChange?.(packet);
  }, [packet, onPacketChange]);

  // Multi-strategy Risk-Return Efficient Frontier & Trade Profit Lorenz (all loaded strategies)
  const comparisonBundles = useMemo(
    () => [bundle, ...availablePeers],
    [bundle, availablePeers],
  );

  const frontier = useMemo(
    () => computeThreeStrategyFrontier(comparisonBundles),
    [comparisonBundles],
  );
  const activeLorenz = useMemo(
    () => computeTradeProfitLorenz(bundle.trades),
    [bundle.trades],
  );
  const peerLorenz = useMemo(
    () => (activePeerBundle ? computeTradeProfitLorenz(activePeerBundle.trades) : null),
    [activePeerBundle],
  );

  // Build aligned 21-point Lorenz chart series (0%..100% of winning trades)
  const lorenzChartData = useMemo(() => {
    if (activeLorenz.lorenzCurve.length === 0) return [];
    const rows: Array<{
      tradePct: number;
      equalityPct: number;
      activePct: number | null;
      peerPct: number | null;
    }> = [];
    for (let step = 0; step <= 20; step++) {
      const share = step / 20;
      rows.push({
        tradePct: step * 5,
        equalityPct: step * 5,
        activePct: interpolateLorenzAt(activeLorenz.lorenzCurve, share),
        peerPct:
          peerLorenz && peerLorenz.lorenzCurve.length > 0
            ? interpolateLorenzAt(peerLorenz.lorenzCurve, share)
            : null,
      });
    }
    return rows;
  }, [activeLorenz.lorenzCurve, peerLorenz]);

  const frontierPlotPoints = useMemo(() => {
    const paretoSet = new Set(frontier.paretoFrontierIds);
    const activePeerId = activePeerBundle?.summary.strategy_id ?? null;
    return frontier.points
      .filter((pt) => pt.annVolPct != null && pt.annReturnPct != null)
      .map((pt) => ({
        ...pt,
        volPct: pt.annVolPct!,
        retPct: pt.annReturnPct!,
        isActive: pt.strategyId === bundle.summary.strategy_id,
        isSelectedPeer: activePeerId != null && pt.strategyId === activePeerId,
        isPareto: paretoSet.has(pt.strategyId),
      }));
  }, [frontier, bundle.summary.strategy_id, activePeerBundle?.summary.strategy_id]);

  const frontierDomains = useMemo(() => {
    const maxVol = frontierPlotPoints.reduce((m, pt) => Math.max(m, pt.volPct), 5);
    const maxRet = frontierPlotPoints.reduce((m, pt) => Math.max(m, pt.retPct), 5);
    const minRet = frontierPlotPoints.reduce((m, pt) => Math.min(m, pt.retPct), 0);
    return {
      xMax: Number((Math.ceil(maxVol * 1.25 * 10) / 10).toFixed(1)),
      yMin: Number((Math.min(0, Math.floor(minRet - 1))).toFixed(1)),
      yMax: Number((Math.max(4, Math.ceil(maxRet * 1.3))).toFixed(1)),
    };
  }, [frontierPlotPoints]);

  // Dollar loss risk statement metrics at scenario.capitalUsd
  const dailyRets = useMemo(() => resolveDailyReturns(bundle), [bundle]);
  const tailRibbon = useMemo(
    () => computeTailRibbon(dailyRets, bundle.trades),
    [dailyRets, bundle.trades],
  );
  const derivedMaxDdPct = useMemo(
    () => computeMeanCurveMaxDdPct(bundle.chartData),
    [bundle.chartData],
  );
  const closedTrades = useMemo(() => closedTradesByExit(bundle.trades), [bundle.trades]);
  const worstSingleTradeUsd = useMemo(() => {
    let worst = 0;
    for (const t of closedTrades) {
      if (t.realized_pnl != null && t.realized_pnl < worst) {
        worst = t.realized_pnl;
      }
    }
    return worst * (scenario.capitalUsd / 100_000);
  }, [closedTrades, scenario.capitalUsd]);

  const maxDdDollars =
    derivedMaxDdPct != null ? (derivedMaxDdPct / 100) * scenario.capitalUsd : null;
  const cvar95Dollars =
    tailRibbon.cvar95Pct != null
      ? (Math.abs(tailRibbon.cvar95Pct) / 100) * scenario.capitalUsd
      : null;

  const allGates = useMemo(() => buildGateRows(bundle), [bundle]);
  const promotionGates = useMemo(
    () => allGates.filter((g) => g.group === 'promotion'),
    [allGates],
  );
  const passedPromoCount = useMemo(
    () => promotionGates.filter((g) => g.passed === true).length,
    [promotionGates],
  );
  const gateLabelById = useMemo(
    () => new Map(allGates.map((g) => [g.id, g.label])),
    [allGates],
  );

  const legacyNarrative = useMemo(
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

  const hasSensitivityFlip = flippedGates.some((g) => g.gate_name === 'ev_sensitivity');
  const p = bundle.passport;
  const deploymentApproved = p?.deployment_approved === true;

  const promotionStatus = renderPromotionStatusLabel(bundle);
  const alignedDelta =
    packet?.metric_deltas.find((m) => m.metric_name === 'aligned_sharpe') ?? null;
  const alignedCiEvaluated = alignedDelta?.delta_ci95 != null;

  const blockingReasons = useMemo(() => {
    const reasons = new Set<string>();
    if (!deploymentApproved) {
      reasons.add('deployment_approved=false');
      if (p?.stage2_certification_verdict === 'fail') {
        reasons.add('second-stage holdout replay failed');
      } else if (p?.stage2_certification_verdict !== 'pass') {
        reasons.add('second-stage holdout replay pending');
      }
    }
    if (p?.assurance_decisions) {
      for (const dec of p.assurance_decisions) {
        for (const r of dec.blocking_reasons) reasons.add(r);
      }
    }
    return Array.from(reasons);
  }, [deploymentApproved, p?.stage2_certification_verdict, p?.assurance_decisions]);

  // Read-only 4-Item Paper-Soak Readiness Checklist
  const soakChecklist = useMemo(() => {
    const dsrOk = p != null && p.dsr >= 0.5 && p.bootstrap_sharpe_ci_lower > 0;
    const costedCount = closedTrades.filter(
      (t) =>
        t.tier0_regulatory_usd != null &&
        t.tier1_spread_usd != null &&
        t.tier2_impact_usd != null,
    ).length;
    const costOk = closedTrades.length > 0 && costedCount === closedTrades.length;
    const leg2Verdict = p?.stage2_certification_verdict ?? null;

    return [
      {
        id: 'stat',
        title: '1. Statistical Evidence & Holdout Quarantine',
        status: dsrOk ? 'Pass' : 'Not Met',
        tone: (dsrOk ? 'good' : 'bad') as StatusTone,
        detail: p
          ? `DSR ${p.dsr.toFixed(3)} (gate ≥ 0.50) · 95% Sharpe CI [${p.bootstrap_sharpe_ci_lower.toFixed(2)}, ${p.bootstrap_sharpe_ci_upper.toFixed(2)}] · Holdout ${bundle.holdoutStatus?.status ?? 'pristine'}.`
          : 'Passport missing statistical evidence fields.',
      },
      {
        id: 'cost',
        title: '2. Execution Cost Accounting & Fill Mode Audit',
        status: costOk ? 'Verified (Tier 0–2)' : 'Incomplete',
        tone: (costOk ? 'good' : 'warn') as StatusTone,
        detail: `${costedCount}/${closedTrades.length} fills carry itemized Tier 0–2 costs${bundle.receipt?.stress_fill_mode ? ` · fill_mode=${bundle.receipt.stress_fill_mode}` : ''}.`,
      },
      {
        id: 'leg2',
        title: '3. Paper-Soak Second-Stage Holdout Replay Certification',
        status:
          leg2Verdict === 'pass'
            ? 'Passed'
            : leg2Verdict === 'fail'
              ? 'Failed'
              : V8_RELABELS.pendingLeg2,
        tone: (
          leg2Verdict === 'pass' ? 'good' : leg2Verdict === 'fail' ? 'bad' : 'warn'
        ) as StatusTone,
        detail:
          leg2Verdict === 'pass'
            ? 'Out-of-sample paper replay matched backtest expectations.'
            : 'Requires fresh second-stage holdout paper-soak replay before live routing eligibility.',
      },
      {
        id: 'signoff',
        title: '4. Live Passport Approval & Rollback Target',
        status: deploymentApproved ? 'Approved' : 'Locked',
        tone: (deploymentApproved ? 'good' : 'bad') as StatusTone,
        detail: p?.parent_passport_id
          ? `deployment_approved=${String(deploymentApproved)} · rollback target ${p.parent_passport_id.slice(0, 12)}…`
          : `deployment_approved=${String(deploymentApproved)} · root passport v${p?.passport_version ?? 1} (no rollback target).`,
      },
    ];
  }, [p, closedTrades, bundle.holdoutStatus?.status, bundle.receipt?.stress_fill_mode, deploymentApproved]);

  const handleExport = (format: 'json' | 'csv' | 'md') => {
    if (!packet) return;
    const peerName = activePeerBundle
      ? (activePeerBundle.summary.strategy_name ?? activePeerBundle.summary.strategy_id)
      : null;
    const { filename, mime, content } = serializeHandoff(packet, bundle, format, peerName);
    triggerClientDownload(filename, mime, content);
    setExportStatus(`Exported ${filename} (${content.length.toLocaleString()} bytes)`);
  };

  const handleExportFullTrades = () => {
    const csv = exportFullTradesCsv(bundle.trades);
    const filename = `${bundle.summary.strategy_id}_${bundle.summary.ticker}_full_trades.csv`;
    triggerClientDownload(filename, 'text/csv;charset=utf-8', csv);
    setExportStatus(
      `Exported ${filename} (${bundle.trades.length} trades, ${csv.length.toLocaleString()} bytes)`,
    );
  };

  const headline = isNoParent404
    ? 'No parent run linked — root passport awaits second-stage holdout replay.'
    : packet
      ? !alignedCiEvaluated
        ? 'Paired bootstrap confidence interval not evaluated — promotion sign-off remains locked.'
        : packet.distinguishable
          ? 'Paired bootstrap detects a measurable Sharpe difference — promotion sign-off remains locked.'
          : 'Paired Sharpe delta lies within bootstrap noise — promotion sign-off remains locked.'
      : 'Handoff comparison unavailable — promotion sign-off remains locked.';

  const exportBtnClass =
    'border border-hairline-strong bg-surface px-3 py-1.5 font-mono text-xs text-text transition-colors hover:border-text cursor-pointer';

  return (
    <div className="space-y-10" data-testid="chapter-8-handoff">
      {/* Chapter Masthead with Watercolor Avatar & Decision Prose */}
      <ChapterMasthead
        chapterId={8}
        eyebrow="Chapter 08 · The Handoff — How does it compare, and what changes if I sign?"
        headline={headline}
        meta={
          <StatusWord tone={deploymentApproved ? 'good' : 'warn'}>{promotionStatus}</StatusWord>
        }
        evidenceMode={isEvidence}
        evidenceStrip={
          <>
            <span>
              promo_gates_pass={passedPromoCount}/{promotionGates.length}
            </span>
            <span>deployment_approved={String(deploymentApproved)}</span>
            <span>passport_diff_fields={passportDiffEntries.length}</span>
            <span>
              gini={activeLorenz.gini != null ? activeLorenz.gini.toFixed(3) : '—'}
            </span>
            <span>packet_hash={packet ? `${packet.packet_hash.slice(0, 12)}…` : '—'}</span>
          </>
        }
      >
        <p>
          Promotion is never decided in a vacuum — it is a comparative decision between this
          candidate, its benchmark peers, and the cost of waiting for cleaner evidence. Across the
          loaded strategies, we compare annualized return, volatility, profit concentration, and a
          paired moving-block <GlossaryTerm termKey="bootstrap_ci" /> on aligned daily returns so
          apparent <GlossaryTerm termKey="sharpe" liveValue={p ? p.sharpe_mean.toFixed(2) : '—'} />{' '}
          differences are tested against sampling noise before touching capital.
        </p>
        <p>
          Right now, <LiveNum>{passedPromoCount}</LiveNum> of{' '}
          <LiveNum>{promotionGates.length}</LiveNum> promotion gates pass (
          <GlossaryTerm termKey="dsr" liveValue={p ? p.dsr.toFixed(3) : '—'} /> /{' '}
          <GlossaryTerm termKey="psr" liveValue={p ? p.psr.toFixed(3) : '—'} />) and live
          deployment remains{' '}
          <LiveNum tone={deploymentApproved ? 'good' : 'warn'}>{promotionStatus}</LiveNum>. At your{' '}
          <LiveNum>{formatCompactUsd(scenario.capitalUsd)}</LiveNum> scenario allocation, signing
          would expose the account to roughly{' '}
          <LiveNum tone="warn">
            {maxDdDollars != null ? `−${formatCompactUsd(maxDdDollars)}` : '—'}
          </LiveNum>{' '}
          in historical peak-to-trough drawdown while winning-trade profit concentration sits at
          Gini{' '}
          <LiveNum>
            {activeLorenz.gini != null ? activeLorenz.gini.toFixed(2) : '—'}
          </LiveNum>
          .
        </p>
        {isPeerFixture && (
          <div className="space-y-1.5 text-xs text-warn">
            <p>
              <span className="font-medium">Peer comparison:</span> Different strategies — not a
              parent and child. Baseline:{' '}
              <span className="font-mono text-text">{baselineLabel}</span> · Candidate:{' '}
              <span className="font-mono text-text">{candidateLabel}</span> (paired moving-block
              bootstrap seed=413). Live runs query{' '}
              <code className="font-mono text-text">/api/backtest/{'{job_id}'}/diff-parent</code>.
            </p>
            {availablePeers.length > 1 && (
              <div
                className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-text-2"
                role="group"
                aria-label="Select pairwise MBB comparison peer"
              >
                <span className="uppercase tracking-[0.04em] text-text-3">MBB Peer:</span>
                {availablePeers.map((peer) => {
                  const isSelected = activePeerBundle?.summary.strategy_id === peer.summary.strategy_id;
                  return (
                    <ToggleTextButton
                      key={peer.summary.strategy_id}
                      active={isSelected}
                      onClick={() => setSelectedPeerId(peer.summary.strategy_id)}
                    >
                      {concisePeerLabel(peer)}
                    </ToggleTextButton>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {isEvidence && <p className="text-xs text-text-3">{legacyNarrative}</p>}
      </ChapterMasthead>

      {/* Exhibit 1: Strategy Comparison Table + Risk-Return Frontier + Lorenz Curve */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch8_frontier_lorenz')?.setup ?? ''} />

        <EditorialExhibit
          id="er-exhibit-ch8_frontier_lorenz"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Strategy Comparison, Risk-Return Frontier &amp; Profit Concentration</span>
              <GlossaryTerm termKey="volatility" iconOnly />
              <GlossaryTerm termKey="lorenz_gini" iconOnly />
            </span>
          }
        subtitle="Annualized return vs. volatility against constant-Sharpe reference lines, paired with the winning-trade Lorenz curve and Gini coefficient."
        footnote={
          <>
            Frontier isolines trace constant Sharpe ratios (0.25, 0.50, 1.00, 1.50, 2.00). Lorenz
            curve orders winning closed trades smallest-to-largest; Gini = 0 is perfectly uniform
            wins, Gini → 1 means one trade dominates total profit.
          </>
        }
      >
        <div className="space-y-6">
          {/* Strategy Comparison Matrix */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                  <th className="py-2 pr-3 font-normal">Strategy</th>
                  <th className="py-2 px-2 text-right font-normal">
                    Annual Return <GlossaryTerm termKey="cagr" iconOnly />
                  </th>
                  <th className="py-2 px-2 text-right font-normal">
                    Annual Volatility <GlossaryTerm termKey="volatility" iconOnly />
                  </th>
                  <th className="py-2 px-2 text-right font-normal">
                    Sharpe <GlossaryTerm termKey="sharpe" iconOnly />
                  </th>
                  <th className="py-2 px-2 text-right font-normal">
                    Max Drawdown <GlossaryTerm termKey="max_drawdown" iconOnly />
                  </th>
                  <th className="py-2 px-2 text-right font-normal">Win Rate</th>
                  <th className="py-2 px-2 text-right font-normal">
                    Profit Factor <GlossaryTerm termKey="profit_factor" iconOnly />
                  </th>
                  <th className="py-2 px-2 text-right font-normal">
                    Deflated Sharpe <GlossaryTerm termKey="dsr" iconOnly />
                  </th>
                  <th className="py-2 px-2 text-right font-normal">
                    Gini <GlossaryTerm termKey="lorenz_gini" iconOnly />
                  </th>
                  <th className="py-2 pl-2 text-right font-normal">Frontier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline font-mono tabular-nums">
                {frontier.points.map((pt) => {
                  const isActive = pt.strategyId === bundle.summary.strategy_id;
                  const isSelectedPeer =
                    !isActive && activePeerBundle?.summary.strategy_id === pt.strategyId;
                  const isPareto = frontier.paretoFrontierIds.includes(pt.strategyId);
                  const rowContext = isPareto
                    ? 'On the Pareto efficient frontier: no peer delivers higher return at lower volatility.'
                    : 'Dominated on risk-return: at least one peer delivers higher return with less volatility.';
                  return (
                    <tr
                      key={pt.strategyId}
                      className={`${isActive ? 'bg-bg-2 font-medium' : 'hover:bg-bg-2/60'} transition-colors`}
                      onMouseEnter={(e) =>
                        frontierTip.showTooltip(e, {
                          title: `${pt.label}${isActive ? ' (Active)' : isSelectedPeer ? ' (MBB Peer)' : ''}`,
                          rows: [
                            { label: 'Annualized Return', value: pt.annReturnPct != null ? fmtPct(pt.annReturnPct, 2) : '—' },
                            { label: 'Annualized Volatility', value: pt.annVolPct != null ? `${pt.annVolPct.toFixed(2)}%` : '—' },
                            { label: 'Sharpe / Deflated Sharpe', value: `${fmtNum(pt.sharpe, 2)} / ${fmtNum(pt.dsr, 3)}` },
                            { label: 'Maximum Drawdown / Gini', value: `${pt.maxDdPct != null ? `−${pt.maxDdPct.toFixed(2)}%` : '—'} · Gini ${pt.gini != null ? pt.gini.toFixed(2) : '—'}` },
                          ],
                          context: rowContext,
                        })
                      }
                      onMouseMove={(e) => frontierTip.moveTooltip(e)}
                      onMouseLeave={() => frontierTip.hideTooltip()}
                    >
                      <td className="py-2.5 pr-3 font-sans text-text">
                        <span className="font-medium">{pt.label}</span>
                        {isActive && (
                          <span className="ml-2 font-mono text-[10px] uppercase text-text-2">
                            (Active)
                          </span>
                        )}
                        {isSelectedPeer && (
                          <span className="ml-2 font-mono text-[10px] uppercase text-text-3">
                            (MBB Peer)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right text-text">
                        {pt.annReturnPct != null ? fmtPct(pt.annReturnPct, 2) : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right text-text-2">
                        {pt.annVolPct != null ? `${pt.annVolPct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right text-text">
                        {fmtNum(pt.sharpe, 2)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-alert">
                        {pt.maxDdPct != null ? `−${pt.maxDdPct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right text-text-2">
                        {pt.winRate != null ? `${(pt.winRate * 100).toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right text-text-2">
                        {pt.profitFactor != null ? `${pt.profitFactor.toFixed(2)}×` : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right text-text-2">
                        {fmtNum(pt.dsr, 3)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-text-2">
                        {pt.gini != null ? pt.gini.toFixed(2) : '—'}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <StatusWord tone={isPareto ? 'good' : 'muted'}>
                          {isPareto ? 'Pareto' : 'Dominated'}
                        </StatusWord>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 7-col Efficient Frontier Scatter + 5-col Lorenz Curve */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start border-t border-hairline pt-4">
            <div className="lg:col-span-7 space-y-2">
              <div className="flex items-baseline justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                <span>Risk-Return Efficient Frontier (Sharpe Isolines)</span>
                <span className="text-text-3">
                  {availablePeers.length > 1
                    ? 'Blue = Active · Plum = MBB Peer · Teal = Other Peer'
                    : 'Blue = Active · Plum = Peer'}
                </span>
              </div>
              {frontierPlotPoints.length === 0 ? (
                <p className="py-10 text-center text-xs text-text-2">
                  Daily return curves are required to render the risk-return frontier.
                </p>
              ) : (
                <div className="h-[245px] w-full">
                  <ResponsiveContainer width="100%" height={245}>
                    <ScatterChart margin={{ top: 14, right: 24, left: 16, bottom: 26 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                      <XAxis
                        type="number"
                        dataKey="volPct"
                        domain={[0, frontierDomains.xMax]}
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                        label={{
                          value: 'Annualized Volatility (%)',
                          position: 'insideBottom',
                          offset: -16,
                          style: { fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' },
                        }}
                      />
                      <YAxis
                        type="number"
                        dataKey="retPct"
                        domain={[frontierDomains.yMin, frontierDomains.yMax]}
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                        label={{
                          value: 'Annualized Return (%)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: -4,
                          style: {
                            fontSize: 10,
                            fill: 'var(--text-2)',
                            textAnchor: 'middle',
                            fontFamily: 'var(--f-mono)',
                          },
                        }}
                      />
                      <ReferenceLine y={0} stroke="var(--text-2)" />
                      {frontier.isolines.map((iso) => {
                        const xEnd = Math.min(
                          frontierDomains.xMax,
                          iso.sharpe > 0 ? frontierDomains.yMax / iso.sharpe : frontierDomains.xMax,
                        );
                        const yEnd = iso.sharpe * xEnd;
                        if (xEnd <= 0 || yEnd > frontierDomains.yMax * 1.05) return null;
                        return (
                          <ReferenceLine
                            key={iso.sharpe}
                            segment={[
                              { x: 0, y: 0 },
                              { x: Number(xEnd.toFixed(2)), y: Number(yEnd.toFixed(2)) },
                            ]}
                            stroke="var(--hairline-strong)"
                            strokeDasharray="3 3"
                            label={{
                              value: `Sharpe ${iso.sharpe}`,
                              position: 'insideTopRight',
                              fill: 'var(--text-3)',
                              fontSize: 9,
                              fontFamily: 'var(--f-mono)',
                            }}
                          />
                        );
                      })}
                      <Tooltip
                        cursor={{ strokeDasharray: '3 3' }}
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const pt = payload[0]?.payload as (typeof frontierPlotPoints)[number] | undefined;
                          if (!pt) return null;
                          return (
                            <div className="er-chart-tip max-w-[260px]">
                              <div className="er-chart-tip-title">{pt.label}</div>
                              <div className="er-chart-tip-row">
                                <span>Annualized Return / Volatility</span>
                                <span>{fmtPct(pt.retPct, 2)} / {pt.volPct.toFixed(2)}%</span>
                              </div>
                              <div className="er-chart-tip-row">
                                <span>Sharpe / Maximum Drawdown</span>
                                <span>{fmtNum(pt.sharpe, 2)} / {pt.maxDdPct != null ? `−${pt.maxDdPct.toFixed(2)}%` : '—'}</span>
                              </div>
                              <div className="er-chart-tip-ctx">
                                {pt.isPareto
                                  ? 'Pareto efficient: optimal return-per-unit volatility among loaded candidates.'
                                  : 'Inside the frontier: another strategy achieves stronger return per unit risk.'}
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Scatter
                        name="Strategies"
                        data={frontierPlotPoints}
                        isAnimationActive={false}
                      >
                        {frontierPlotPoints.map((pt) => (
                          <Cell
                            key={pt.strategyId}
                            fill={
                              pt.isActive
                                ? SERIES_PALETTE.strategy
                                : pt.isSelectedPeer
                                  ? SERIES_PALETTE.peer
                                  : '#009E73'
                            }
                            stroke={pt.isPareto ? 'var(--text)' : 'none'}
                            strokeWidth={pt.isPareto ? 2 : 0}
                          />
                        ))}
                      </Scatter>
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 space-y-2">
              <div className="flex items-baseline justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                <span>Trade Profit Lorenz Curve</span>
                <span className="tabular-nums text-text">
                  Gini <LiveNum>{activeLorenz.gini != null ? activeLorenz.gini.toFixed(2) : '—'}</LiveNum>
                  {' · '}Top 10%{' '}
                  <LiveNum>
                    {activeLorenz.top10PctProfitShare != null
                      ? `${(activeLorenz.top10PctProfitShare * 100).toFixed(0)}%`
                      : '—'}
                  </LiveNum>
                </span>
              </div>
              {lorenzChartData.length === 0 ? (
                <p className="py-10 text-center text-xs text-text-2">
                  No positive winning trades available to construct a Lorenz curve.
                </p>
              ) : (
                <div className="h-[245px] w-full">
                  <ResponsiveContainer width="100%" height={245}>
                    <ComposedChart
                      data={lorenzChartData}
                      margin={{ top: 14, right: 16, left: 10, bottom: 26 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                      <XAxis
                        dataKey="tradePct"
                        type="number"
                        domain={[0, 100]}
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        tickFormatter={(v: number) => `${v}%`}
                        label={{
                          value: 'Cumulative Share of Winning Trades (%)',
                          position: 'insideBottom',
                          offset: -16,
                          style: { fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' },
                        }}
                      />
                      <YAxis
                        domain={[0, 100]}
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        tickFormatter={(v: number) => `${v}%`}
                        label={{
                          value: 'Cumulative Profit (%)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: 2,
                          style: {
                            fontSize: 10,
                            fill: 'var(--text-2)',
                            textAnchor: 'middle',
                            fontFamily: 'var(--f-mono)',
                          },
                        }}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const row = payload[0]?.payload as (typeof lorenzChartData)[number] | undefined;
                          if (!row) return null;
                          return (
                            <div className="er-chart-tip max-w-[260px]">
                              <div className="er-chart-tip-title">Bottom {row.tradePct}% of winning trades</div>
                              <div className="er-chart-tip-row">
                                <span>{bundle.summary.strategy_name ?? bundle.summary.strategy_id}</span>
                                <span>{row.activePct != null ? `${row.activePct.toFixed(1)}% of wins` : '—'}</span>
                              </div>
                              {row.peerPct != null && (
                                <div className="er-chart-tip-row">
                                  <span>{activePeerBundle?.summary.strategy_name ?? 'Peer'}</span>
                                  <span>{row.peerPct.toFixed(1)}% of wins</span>
                                </div>
                              )}
                              <div className="er-chart-tip-row">
                                <span>Uniform Equality</span>
                                <span>{row.equalityPct}%</span>
                              </div>
                              <div className="er-chart-tip-ctx">
                                Wider sag below the 45° equality line signals heavier reliance on a few breakout winners.
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Line
                        type="linear"
                        dataKey="equalityPct"
                        name="equalityPct"
                        stroke="var(--hairline-strong)"
                        strokeDasharray="4 4"
                        strokeWidth={1.25}
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="activePct"
                        name="activePct"
                        stroke={SERIES_PALETTE.strategy}
                        strokeWidth={2.25}
                        dot={false}
                        isAnimationActive={false}
                      />
                      {peerLorenz && peerLorenz.lorenzCurve.length > 0 && (
                        <Line
                          type="monotone"
                          dataKey="peerPct"
                          name="peerPct"
                          stroke={SERIES_PALETTE.peer}
                          strokeWidth={1.75}
                          strokeDasharray="5 3"
                          dot={false}
                          isAnimationActive={false}
                        />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        </div>
        </EditorialExhibit>
        {navSlot('ch8_frontier_lorenz') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch8_frontier_lorenz')!.reading}
            crossReference={navSlot('ch8_frontier_lorenz')!.cross_reference}
            collateralLinks={navSlot('ch8_frontier_lorenz')!.collateralLinks}
          />
        )}
      </div>

      {/* Exhibit 2: Paired Moving-Block Bootstrap Peer Diff */}
      {isLive && diffParentQuery.isLoading ? (
        <div className="border-t border-hairline pt-5 space-y-3">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : isNoParent404 ? (
        <EditorialExhibit
          id="er-exhibit-ch8_metric_deltas"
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
          id="er-exhibit-ch8_metric_deltas"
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
        <EditorialExhibit
          id="er-exhibit-ch8_metric_deltas"
          title="No comparison packet loaded"
        >
          <p className="text-xs leading-relaxed text-text-2">
            Provide a peer bundle in Fixture Preview mode or link a parent job in Live API mode to
            inspect metric deltas, trade diffs, and gate flips.
          </p>
        </EditorialExhibit>
      ) : (
        <div className="space-y-8">
          {/* Metric Deltas Table + Paired Comparison Chart */}
          <div className="space-y-4">
            <ExhibitNarrativeSetup text={navSlot('ch8_metric_deltas')?.setup ?? ''} />
            <EditorialExhibit
              id="er-exhibit-ch8_metric_deltas"
              title={
                <span className="inline-flex flex-wrap items-baseline gap-1.5">
                  <span>Metric Deltas — Out-of-Sample Aligned Bootstrap vs. Mean CPCV Paths</span>
                  <GlossaryTerm termKey="moving_block_bootstrap" iconOnly />
                  <GlossaryTerm termKey="cpcv" iconOnly />
                </span>
              }
            subtitle="OOS Aligned Sharpe (MBB 95% CI) and Mean CPCV Path Sharpe (point delta) are reported as two separate rows and never merged."
            actions={
              <>
                {!isLive && availablePeers.length > 1 && (
                  <div className="flex items-center gap-2 border-r border-hairline pr-3 font-mono text-[11px]">
                    <span className="text-[10px] uppercase tracking-[0.05em] text-text-3">
                      Peer:
                    </span>
                    {availablePeers.map((peer) => (
                      <ToggleTextButton
                        key={peer.summary.strategy_id}
                        active={activePeerBundle?.summary.strategy_id === peer.summary.strategy_id}
                        onClick={() => setSelectedPeerId(peer.summary.strategy_id)}
                      >
                        {concisePeerLabel(peer)}
                      </ToggleTextButton>
                    ))}
                  </div>
                )}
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

              {/* Paired Sharpe Bar Chart */}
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
                          <th className="py-1.5 pr-3 text-right font-normal">{baselineLabel}</th>
                          <th className="py-1.5 pr-3 text-right font-normal">{candidateLabel}</th>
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
            {navSlot('ch8_metric_deltas') && (
              <ExhibitNarrativeReading
                reading={navSlot('ch8_metric_deltas')!.reading}
                crossReference={navSlot('ch8_metric_deltas')!.cross_reference}
                collateralLinks={navSlot('ch8_metric_deltas')!.collateralLinks}
              />
            )}
          </div>

          {/* Matched Trade Diff & Gate Flips Row */}
          <EditorialBand cols={2} gap="wide">
            <div className="space-y-4 min-w-0">
              <ExhibitNarrativeSetup text={navSlot('ch8_trade_diff')?.setup ?? ''} />
              <EditorialExhibit
                id="er-exhibit-ch8_trade_diff"
                title="Matched trade diff summary"
              subtitle="Matched on (ticker, side, entry_date); nullable legacy fields render “—” explicitly."
            >
              <div>
                <div className="grid grid-cols-2 gap-px bg-hairline border-y border-hairline">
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
                    Exit Reason Changes (Matched)
                  </span>
                  <span className="font-mono text-text tabular-nums">
                    {packet.trade_diff.exit_reason_changes != null
                      ? String(packet.trade_diff.exit_reason_changes)
                      : '— · Legacy run lacks field (or 0 matched)'}
                  </span>
                </div>
              </div>
              </EditorialExhibit>
              {navSlot('ch8_trade_diff') && (
                <ExhibitNarrativeReading
                  reading={navSlot('ch8_trade_diff')!.reading}
                  crossReference={navSlot('ch8_trade_diff')!.cross_reference}
                  collateralLinks={navSlot('ch8_trade_diff')!.collateralLinks}
                />
              )}
            </div>

            <div className="space-y-4 min-w-0">
              <ExhibitNarrativeSetup text={navSlot('ch8_gate_flips')?.setup ?? ''} />
              <EditorialExhibit
                id="er-exhibit-ch8_gate_flips"
                title="Gate flips & parameter differences"
              subtitle={`${flippedGates.length} check${flippedGates.length === 1 ? '' : 's'} flipped; ${unchangedGateCount} unchanged. Full ${passportDiffEntries.length}-field passport diff in Technical Appendix.`}
            >
              <div className="space-y-4">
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
                          className="py-2 flex flex-wrap items-baseline justify-between gap-2"
                        >
                          <div>
                            <div className="text-xs font-medium text-text">
                              {gateLabelById.get(g.gate_name) ?? g.gate_name}{' '}
                              <span className="font-mono text-[11px] text-text-2">
                                ({g.gate_name})
                              </span>
                            </div>
                            <div className="font-mono text-[11px] text-text-2">
                              Baseline: {String(g.baseline_passed ?? 'Not evaluated')} → Candidate:{' '}
                              {String(g.candidate_passed ?? 'Not evaluated')}
                            </div>
                          </div>
                          <StatusWord tone={isFailFlip ? 'bad' : 'good'}>{g.direction}</StatusWord>
                        </div>
                      );
                    })}
                  </div>
                )}

                {hasSensitivityFlip && (
                  <EditorialNote label="Sensitivity caveat:" tone="warn">
                    A sensitivity check flip can reflect either genuine parameter fragility or an
                    inert grid axis on one of the compared strategies; verify both sensitivity grids
                    in Chapter 4.
                  </EditorialNote>
                )}

                {paramDiffEntries.length > 0 && (
                  <div className="border-t border-hairline pt-3 space-y-1.5">
                    <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                      Strategy Parameter Diffs
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                            <th className="py-1 pr-3 font-normal">Parameter</th>
                            <th className="py-1 pr-3 font-normal">Baseline</th>
                            <th className="py-1 font-normal">Candidate</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-hairline font-mono tabular-nums">
                          {paramDiffEntries.map(([key, diff]) => (
                            <tr key={key}>
                              <td className="py-1 pr-3 text-text">{key}</td>
                              <td className="py-1 pr-3 text-text-2">
                                {formatDiffValue(diff.baseline)}
                              </td>
                              <td className="py-1 text-text">{formatDiffValue(diff.candidate)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
              </EditorialExhibit>
              {navSlot('ch8_gate_flips') && (
                <ExhibitNarrativeReading
                  reading={navSlot('ch8_gate_flips')!.reading}
                  crossReference={navSlot('ch8_gate_flips')!.cross_reference}
                  collateralLinks={navSlot('ch8_gate_flips')!.collateralLinks}
                />
              )}
            </div>
          </EditorialBand>
        </div>
      )}

      {/* Exhibit 5: Paper-Soak Cutover Gate, Plain-English Dollar Loss Statement & 9-Gate Grid */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch8_governance_handoff')?.setup ?? ''} />
        <EditorialExhibit
          id="er-exhibit-ch8_governance_handoff"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>{V8_RELABELS.gatesSeparation}</span>
              <GlossaryTerm termKey="promotion_gates" iconOnly />
            </span>
          }
        subtitle="Paper-soak readiness checklist, dollar risk statement at active capital, promotion gates, and auditable exports."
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
          {/* Plain-English Dollar Loss Statement at scenario.capitalUsd */}
          <div className="border-y border-hairline py-4 space-y-2">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
              Plain-English Dollar Loss Statement · Active Scenario Capital{' '}
              {formatCompactUsd(scenario.capitalUsd)}
            </div>
            <EditorialProseColumns columns={2}>
              <p className="text-sm leading-relaxed text-text">
                Running this strategy at{' '}
                <LiveNum>{formatCompactUsd(scenario.capitalUsd)}</LiveNum> starting capital means
                accepting a historical peak-to-trough drawdown near{' '}
                <LiveNum tone="warn">
                  {maxDdDollars != null ? `−${formatCompactUsd(maxDdDollars)}` : '—'}
                </LiveNum>{' '}
                ({derivedMaxDdPct != null ? `−${derivedMaxDdPct.toFixed(2)}%` : '—'}).
              </p>
              <p className="text-sm leading-relaxed text-text">
                It also carries an average{' '}
                <GlossaryTerm
                  termKey="var_cvar"
                  label="worst-5% losing day (CVaR-95)"
                  liveValue={cvar95Dollars != null ? `−${formatCompactUsd(cvar95Dollars)}` : '—'}
                />{' '}
                near{' '}
                <LiveNum tone="bad">
                  {cvar95Dollars != null ? `−${formatCompactUsd(cvar95Dollars)}` : '—'}
                </LiveNum>
                , and a worst single realized trade of{' '}
                <LiveNum tone="bad">
                  {worstSingleTradeUsd < 0 ? fmtUsd(worstSingleTradeUsd, true) : '—'}
                </LiveNum>{' '}
                before additional live slippage or regime shifts.
              </p>
            </EditorialProseColumns>
          </div>

          {/* 4-Item Read-Only Paper-Soak Readiness Checklist + Compact Lineage Summary */}
          <EditorialAsymmetricSpread
            ratio="62/38"
            primary={
              <div className="space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                  Paper-Soak Readiness Checklist (Read-Only)
                </div>
              <div className="border-y border-hairline divide-y divide-hairline">
                {soakChecklist.map((item) => (
                  <div
                    key={item.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-medium text-text">{item.title}</div>
                      <p className="text-[11px] text-text-2 leading-relaxed">{item.detail}</p>
                    </div>
                    <StatusWord tone={item.tone} className="shrink-0">
                      {item.status}
                    </StatusWord>
                  </div>
                ))}
              </div>
            </div>
            }
            secondary={
              <aside className="border-t border-hairline pt-3 space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                  Lineage &amp; Rollback Rail
                </span>
                <span className="font-mono text-[11px] text-text-2">
                  v{p?.passport_version ?? 1}
                </span>
              </div>
              <div className="border-y border-hairline py-2.5 space-y-1">
                <div className="font-mono text-[10px] uppercase text-text-3">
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
              <div className="space-y-1 font-mono text-[11px] text-text-2">
                <div>
                  Job: <span className="text-text">{bundle.summary.job_id.slice(0, 12)}…</span>
                </div>
                <div>
                  Passport:{' '}
                  <span className="text-text">
                    {p?.passport_id ? `${p.passport_id.slice(0, 12)}…` : '—'}
                  </span>
                </div>
                {packet?.bot_impact && (
                  <p className="font-sans text-[11px] text-text-2 pt-1 leading-relaxed">
                    {packet.bot_impact.summary}
                  </p>
                )}
              </div>
            </aside>
            }
          />

          {/* 9-Promotion-Gate 3x3 Grid */}
          <EditorialBand cols={3} hairlineGrid>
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
          </EditorialBand>

          {/* Explicit Disabled Sign & Approve Footer + Auditable Exports */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-1">
            <div className="space-y-1">
              <StatusWord tone={deploymentApproved ? 'good' : 'bad'}>
                {deploymentApproved
                  ? 'Live deployment sign-off eligible'
                  : 'Live deployment sign-off locked'}
              </StatusWord>
              <p id="ch8-signoff-reason" className="font-mono text-[11px] text-text-2">
                {deploymentApproved
                  ? 'deployment_approved=true — passport eligible for live routing.'
                  : `deployment_approved=false; second-stage holdout replay pending${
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

          {/* Client-Side Auditable Exports */}
          <div className="border-t border-hairline pt-4 space-y-2.5">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
              Export Auditable Handoff &amp; Full Trade Ledger (RFC 4180)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!packet}
                className={`${exportBtnClass} disabled:opacity-40 disabled:cursor-not-allowed`}
                onClick={() => handleExport('json')}
              >
                Export JSON
              </button>
              <button
                type="button"
                disabled={!packet}
                className={`${exportBtnClass} disabled:opacity-40 disabled:cursor-not-allowed`}
                onClick={() => handleExport('csv')}
              >
                Export CSV
              </button>
              <button
                type="button"
                disabled={!packet}
                className={`${exportBtnClass} disabled:opacity-40 disabled:cursor-not-allowed`}
                onClick={() => handleExport('md')}
              >
                Export Markdown
              </button>
              <button
                type="button"
                className={exportBtnClass}
                onClick={handleExportFullTrades}
              >
                Export Full Trades CSV
              </button>
            </div>
            {exportStatus && (
              <p role="status" className="font-mono text-[11px] text-mint">
                {exportStatus}
              </p>
            )}
          </div>
        </div>
        </EditorialExhibit>
        {navSlot('ch8_governance_handoff') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch8_governance_handoff')!.reading}
            crossReference={navSlot('ch8_governance_handoff')!.cross_reference}
            collateralLinks={navSlot('ch8_governance_handoff')!.collateralLinks}
          />
        )}
      </div>

      {/* Chapter 8 Synthesis */}
      <ChapterSynthesisCard
        synthesis={narrative.chapter_synthesis}
        nextBridge={narrative.next_chapter_bridge}
        nextChapterId={narrative.next_chapter_id}
      />

      <EditorialHoverTooltip tooltip={frontierTip.tooltip} />

      {/* Layer 3: Technical Appendix Drawer (Full Passport Diff, UUID Lineage, Schema & Security Notes) */}
      <AppendixDrawer
        title="Technical Appendix — Full Passport Diff, UUID Lineage & Export Security"
        summary={`Complete ${passportDiffEntries.length}-field raw passport diff, full UUID lineage, deployment_approved schema, and RFC 4180 formula escaping`}
        countLabel={`${passportDiffEntries.length} diff fields · ${blockingReasons.length} blockers`}
        evidenceMode={isEvidence}
      >
        <div className="space-y-6 text-xs leading-relaxed text-text-2">
          {/* Full Raw Passport Diff */}
          <div className="space-y-2">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
              Raw Passport Snapshot Diff ({passportDiffEntries.length} changed fields)
            </div>
            {passportDiffEntries.length === 0 ? (
              <p>No passport snapshot fields differ (or no comparison packet loaded).</p>
            ) : (
              <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-bg">
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                      <th className="py-1.5 pr-3 font-normal">Field</th>
                      <th className="py-1.5 pr-3 font-normal">Baseline</th>
                      <th className="py-1.5 font-normal">Candidate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline font-mono">
                    {passportDiffEntries.map(([field, diff]) => (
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

          {/* UUID Lineage & Rollback Target Details */}
          <div className="border-t border-hairline pt-4 space-y-2">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
              UUID Lineage, Packet Hashes &amp; Bot Impact Flags
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 divide-y divide-hairline font-mono text-[11px]">
              <LineageRow label="Baseline Job ID" value={packet?.baseline_job_id ?? '—'} />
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
              <LineageRow
                label="Rollback Target (parent_passport_id)"
                value={p?.parent_passport_id ?? 'None (root passport v1)'}
              />
              <LineageRow label="packet_hash" value={packet?.packet_hash ?? '—'} />
              <LineageRow label="generated_at" value={packet?.generated_at ?? '—'} />
              <LineageRow label="data_hash" value={p?.data_hash ?? '—'} />
            </dl>
            {packet?.bot_impact && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-text-2 pt-2">
                <span>
                  requires_passport_swap=
                  <span className="text-text">
                    {String(packet.bot_impact.requires_passport_swap)}
                  </span>
                </span>
                <span>
                  deployment_approval_changed=
                  <span className="text-text">
                    {String(packet.bot_impact.deployment_approval_changed)}
                  </span>
                </span>
                <span>
                  sizing_scale_delta_pct=
                  <span className="text-text">
                    {packet.bot_impact.sizing_scale_delta_pct ?? '—'}
                  </span>
                </span>
              </div>
            )}
          </div>

          {/* deployment_approved=false Schema Notes */}
          <div className="border-t border-hairline pt-4 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
              Deployment Approval &amp; Assurance Schema Notes
            </div>
            <p>
              Passport field <code className="font-mono text-text">deployment_approved</code>{' '}
              defaults to <code className="font-mono text-text">false</code> until all 9 promotion
              gates pass and second-stage holdout replay certifies execution fidelity. Active blocking
              reasons:{' '}
              <span className="font-mono text-text">
                {blockingReasons.length > 0 ? blockingReasons.join('; ') : 'None'}
              </span>
              .
            </p>
          </div>

          {/* Export Formula-Injection Security Notes */}
          <div className="border-t border-hairline pt-4 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
              Export Formula-Injection Security (RFC 4180)
            </div>
            <p>
              Both handoff packet CSV and full trades CSV route every cell through{' '}
              <code className="font-mono text-text">escapeCsvCell</code>, quoting delimiters and
              neutralizing leading formula triggers (<code className="font-mono text-text">=</code>,{' '}
              <code className="font-mono text-text">+</code>,{' '}
              <code className="font-mono text-text">-</code>,{' '}
              <code className="font-mono text-text">@</code>, tab, carriage return) with a leading
              apostrophe so exported spreadsheets cannot execute injected formulas on open.
            </p>
          </div>
        </div>
      </AppendixDrawer>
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
