'use client';

import { useEffect, useMemo, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useBacktestInsight } from '@/hooks/useBacktestWorkflow';
import { HttpError } from '@/lib/api';
import {
  buildBotFrames,
  buildDsrCurve,
  buildWeatherSeries,
  closedTradesByExit,
  computeCapacity,
  computeCostWaterfall,
  computeCusum,
  computeRegimeMetrics,
  computeSetupFunnel,
  computeSprt,
  computeTotalTradeNotionalUsd,
  diagnoseGrid,
  resolveSizing,
  scaleCapital,
} from '@/lib/equityReportAnalytics';
import {
  renderChapter1Verdict,
  renderChapter2Narrative,
  renderChapter3Narrative,
  renderChapter4Narrative,
  renderChapter5Narrative,
  renderChapter6Narrative,
  renderChapter7Narrative,
  renderChapter8Narrative,
  renderDeltaPacketSummary,
} from '@/lib/speed1Prose';
import {
  LensLink,
  StatusWord,
  type StatusTone,
} from '@/components/equity-report/EditorialPrimitives';
import type {
  DeltaPacket,
  EquityReportBundle,
  ReportChapterId,
  ReportViewMode,
} from '@/types/equityReport';

/**
 * Exact set of valid section keys accepted by backend
 * `GET /api/backtest/{job_id}/insight/{section_key}`
 * (`algobrute.annotation.templates.section_insights.VALID_SECTION_KEYS`).
 */
export const VALID_BACKTEST_SECTION_KEYS = [
  'kpi_overview',
  'return_distribution',
  'bootstrap_ci',
  'skill_vs_luck',
  'regime_distribution',
  'detailed_metrics',
  'monte_carlo',
  'skill_vs_luck_regime',
] as const;

export type ValidSectionKey = (typeof VALID_BACKTEST_SECTION_KEYS)[number];

/** Default Speed-2 backend section key per Equity Report chapter (strictly valid keys). */
export const CHAPTER_DEFAULT_SECTION_KEY: Record<ReportChapterId, ValidSectionKey> = {
  0: 'kpi_overview',
  1: 'detailed_metrics',
  2: 'detailed_metrics',
  3: 'regime_distribution',
  4: 'skill_vs_luck',
  5: 'return_distribution',
  6: 'bootstrap_ci',
  7: 'monte_carlo',
  8: 'skill_vs_luck_regime',
};

export const SECTION_KEY_OPTIONS: readonly {
  key: ValidSectionKey;
  label: string;
}[] = [
  { key: 'kpi_overview', label: 'Executive Summary' },
  { key: 'detailed_metrics', label: 'Strategy Metrics' },
  { key: 'regime_distribution', label: 'Weather & Regimes' },
  { key: 'skill_vs_luck', label: 'Skill vs. Luck' },
  { key: 'return_distribution', label: 'Returns & Costs' },
  { key: 'bootstrap_ci', label: 'Sizing & Bounds' },
  { key: 'monte_carlo', label: 'Bot Replay & MC' },
  { key: 'skill_vs_luck_regime', label: 'Regime Skill & Diff' },
];

const SENTIMENT_META: Record<string, { tone: StatusTone; label: string }> = {
  positive: { tone: 'good', label: 'Positive' },
  neutral: { tone: 'muted', label: 'Neutral' },
  caution: { tone: 'warn', label: 'Caution' },
  warning: { tone: 'bad', label: 'Warning' },
};

function computeFallbackSpeed1Prose(
  bundle: EquityReportBundle,
  activeChapter: ReportChapterId,
  deltaPacket: DeltaPacket | null,
): string {
  switch (activeChapter) {
    case 0:
    case 1: {
      const v = renderChapter1Verdict(bundle);
      return `${v.headline} ${v.body}`;
    }
    case 2:
      return renderChapter2Narrative(bundle);
    case 3: {
      const bars = buildWeatherSeries(bundle.chartData);
      const metrics = computeRegimeMetrics(bundle.trades, bundle.passport, bars);
      return renderChapter3Narrative(bundle, bars, metrics);
    }
    case 4: {
      const gridDiag = bundle.sensitivityGrid
        ? diagnoseGrid(bundle.sensitivityGrid)
        : null;
      const dsrCurve = bundle.passport
        ? buildDsrCurve(
            bundle.passport,
            bundle.holdoutStatus?.cumulative_trials ??
              bundle.receiptStrategy?.dsr_trials ??
              37,
          )
        : null;
      return renderChapter4Narrative(bundle, gridDiag, dsrCurve);
    }
    case 5: {
      const waterfall = computeCostWaterfall(bundle.trades);
      const closedCount = closedTradesByExit(bundle.trades).length;
      const funnel =
        bundle.setupAttribution.length > 0
          ? computeSetupFunnel(
              bundle.setupAttribution,
              bundle.setupAttributionTotal,
              bundle.passport?.cpcv_n_splits ?? 6,
              bundle.passport?.cpcv_k_groups ?? 2,
              closedCount,
            )
          : null;
      return renderChapter5Narrative(bundle, waterfall, funnel);
    }
    case 6: {
      const waterfall = computeCostWaterfall(bundle.trades);
      const totalNotional = computeTotalTradeNotionalUsd(bundle.trades);
      const sizing = bundle.passport
        ? resolveSizing(bundle.passport, { kind: 'as_tested' })
        : null;
      const appliedNotional = sizing?.appliedNotional ?? 0.1;
      const point = waterfall
        ? scaleCapital(waterfall, totalNotional, 100_000, appliedNotional)
        : null;
      const capacity = waterfall
        ? computeCapacity(waterfall, bundle.trades, appliedNotional)
        : null;
      return renderChapter6Narrative(bundle, point, capacity, sizing);
    }
    case 7: {
      const bars = buildWeatherSeries(bundle.chartData);
      const p0 = bundle.passport?.backtest_win_rate ?? 0.5;
      const payoff = bundle.passport?.backtest_payoff_ratio ?? 1;
      const p1 = payoff > 0 ? 1 / (1 + payoff) : 0.4;
      const sprt =
        p1 > 0 && p1 < p0 && p0 < 1
          ? computeSprt(bundle.trades, { p0, p1, alpha: 0.05, beta: 0.1 })
          : null;
      const cusum = bundle.passport
        ? computeCusum(
            bundle.trades,
            {
              mean: bundle.passport.backtest_avg_return,
              std: bundle.passport.backtest_return_std,
            },
            0.5,
            5.0,
          )
        : [];
      const frames = buildBotFrames(bars, bundle.trades, cusum, sprt);
      const lastFrame = frames.length > 0 ? frames[frames.length - 1] : null;
      return renderChapter7Narrative(bundle, lastFrame, sprt);
    }
    case 8:
      return renderChapter8Narrative(
        bundle,
        deltaPacket,
        bundle.dataSource === 'fixture' && deltaPacket != null,
      );
  }
}

function formatHttpErrorStatus(error: unknown): string {
  if (error instanceof HttpError) return `HTTP ${error.status}`;
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof (error as { status: unknown }).status === 'number'
  ) {
    return `HTTP ${(error as { status: number }).status}`;
  }
  return 'network error';
}

function LiveSpeed2Body({
  jobId,
  sectionKey,
  viewMode,
  fallbackProse,
}: {
  jobId: string;
  sectionKey: ValidSectionKey;
  viewMode: ReportViewMode;
  fallbackProse: string;
}) {
  const { data, isLoading, isError, error } = useBacktestInsight(jobId, sectionKey);

  if (isLoading) {
    return (
      <div className="space-y-2" data-testid="speed2-loading">
        <div className="font-mono text-[11px] text-text-2">
          Loading live summary…
        </div>
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-[88%]" />
        <Skeleton className="h-3 w-[68%]" />
      </div>
    );
  }

  if (isError || !data) {
    const statusText = isError ? formatHttpErrorStatus(error) : 'unavailable';
    return (
      <div
        className="space-y-2"
        data-testid="speed2-fallback"
        role="status"
        aria-live="polite"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-text-2">
          <StatusWord tone="warn">Live Speed-2 unavailable ({statusText})</StatusWord>
          <span>· Showing deterministic Speed-1</span>
        </div>
        <p className="text-[13.5px] leading-[1.65] text-text-2">{fallbackProse}</p>
      </div>
    );
  }

  const meta = SENTIMENT_META[data.sentiment] ?? SENTIMENT_META.neutral;

  return (
    <div
      className="space-y-2"
      data-testid="speed2-live-insight"
      role="note"
      aria-label={`Speed-2 AI insight: ${meta.label}`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-text-2">
        <span>Live · gpt_luna</span>
        <span>· {data.cached ? 'Cached' : 'Fresh'}</span>
        <span>·</span>
        <StatusWord tone={meta.tone}>{meta.label}</StatusWord>
      </div>
      <p className="text-[13.5px] leading-[1.65] text-text">{data.summary}</p>
      {viewMode === 'evidence' && (
        <div className="font-mono text-[11px] text-text-2 pt-2 border-t border-hairline">
          app_key=insight:backtest_section · section={sectionKey} · cached=
          {String(data.cached)}
        </div>
      )}
    </div>
  );
}

export interface Speed2NarrativePanelProps {
  bundle: EquityReportBundle;
  activeChapter: ReportChapterId;
  viewMode: ReportViewMode;
  reactiveSummary?: string | null;
  deltaPacket?: DeltaPacket | null;
  lensOn?: boolean;
  onInspectLens?: (id: string) => void;
  compact?: boolean;
  className?: string;
}

export function Speed2NarrativePanel({
  bundle,
  activeChapter,
  viewMode,
  reactiveSummary = null,
  deltaPacket = null,
  lensOn = false,
  onInspectLens,
  compact = false,
  className = '',
}: Speed2NarrativePanelProps) {
  const defaultSectionKey = CHAPTER_DEFAULT_SECTION_KEY[activeChapter];
  const [selectedSectionKey, setSelectedSectionKey] =
    useState<ValidSectionKey>(defaultSectionKey);

  useEffect(() => {
    setSelectedSectionKey(defaultSectionKey);
  }, [defaultSectionKey]);

  const fallbackProse = useMemo(
    () => computeFallbackSpeed1Prose(bundle, activeChapter, deltaPacket),
    [bundle, activeChapter, deltaPacket],
  );

  const deltaSummary = useMemo(
    () => (deltaPacket ? renderDeltaPacketSummary(deltaPacket) : null),
    [deltaPacket],
  );

  const isLive = bundle.dataSource === 'live';
  const activeOptionLabel =
    SECTION_KEY_OPTIONS.find((opt) => opt.key === selectedSectionKey)?.label ??
    'Executive Summary';

  return (
    <aside
      data-testid="speed2-narrative-panel"
      aria-label="Report summary"
      className={`${compact ? 'border-b border-hairline pb-4 space-y-2' : 'space-y-2.5'} ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
            {isLive ? 'Summary' : 'Reading Notes'}
          </span>
          {lensOn && onInspectLens && (
            <LensLink
              lensId="chrome.wall"
              label="Speed-1/2"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          )}
        </div>

        <Select
          value={selectedSectionKey}
          onValueChange={(val) => setSelectedSectionKey(val as ValidSectionKey)}
        >
          <SelectTrigger
            aria-label="Narration section topic"
            className="h-7 w-auto min-w-[160px] border-0 bg-transparent px-1 font-mono text-[11px] text-text-2 shadow-none hover:text-text focus:ring-0"
          >
            <SelectValue placeholder="Choose topic">{activeOptionLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {SECTION_KEY_OPTIONS.map((opt) => (
              <SelectItem
                key={opt.key}
                value={opt.key}
                className="text-[11px] font-mono"
              >
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLive ? (
        <LiveSpeed2Body
          jobId={bundle.summary.job_id}
          sectionKey={selectedSectionKey}
          viewMode={viewMode}
          fallbackProse={fallbackProse}
        />
      ) : (
        <div className="space-y-2" data-testid="speed2-fixture-mode">
          <div className="font-mono text-[11px] text-text-2">
            Deterministic Speed-1 · Connect Live API for gpt_luna Speed-2
          </div>
          <p className="text-[13.5px] leading-[1.65] text-text-2">{fallbackProse}</p>
        </div>
      )}

      {(reactiveSummary || deltaSummary) && (
        <div
          data-testid="speed2-reactive-callout"
          role="status"
          aria-live="polite"
          className="border-t border-hairline pt-2.5 text-xs leading-relaxed text-text"
        >
          <span className="font-mono text-[11px] uppercase tracking-[0.05em] text-text-2 mr-2">
            Updated
          </span>
          {reactiveSummary && <span>{reactiveSummary}</span>}
          {reactiveSummary && deltaSummary && <span className="mx-1.5 text-text-2">·</span>}
          {deltaSummary && <span>{deltaSummary}</span>}
        </div>
      )}
    </aside>
  );
}
