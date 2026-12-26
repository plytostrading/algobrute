'use client';

import { useEffect, useMemo, useState } from 'react';
import { Eye, Sparkles, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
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
  diagnoseGrid,
  scaleCapital,
  computeTotalTradeNotionalUsd,
  resolveSizing,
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

const SENTIMENT_STYLES: Record<
  string,
  { border: string; badge: string; badgeText: string; label: string }
> = {
  positive: {
    border: 'border-l-[3px] border-l-success',
    badge: 'bg-success/10',
    badgeText: 'text-success',
    label: 'Positive',
  },
  neutral: {
    border: 'border-l-[3px] border-l-primary',
    badge: 'bg-mint/10',
    badgeText: 'text-primary',
    label: 'Neutral',
  },
  caution: {
    border: 'border-l-[3px] border-l-warning',
    badge: 'bg-warning/10',
    badgeText: 'text-warning',
    label: 'Caution',
  },
  warning: {
    border: 'border-l-[3px] border-l-destructive',
    badge: 'bg-alert/10',
    badgeText: 'text-alert',
    label: 'Warning',
  },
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
        <div className="flex items-center gap-2">
          <Badge
            variant="outline"
            className="border-hairline-strong bg-surface-2 font-mono text-[10px] text-text-2"
          >
            Loading Speed-2 (gpt_luna)…
          </Badge>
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
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className="border-warn/50 bg-warn/10 font-mono text-[10px] text-text"
          >
            Live Speed-2 unavailable ({statusText})
          </Badge>
          <span className="font-mono text-[10px] text-text-2">
            Showing deterministic Speed-1
          </span>
        </div>
        <p className="text-xs leading-relaxed text-text-2">{fallbackProse}</p>
      </div>
    );
  }

  const style = SENTIMENT_STYLES[data.sentiment] ?? SENTIMENT_STYLES.neutral;

  return (
    <div
      className={`rounded-md border border-hairline bg-surface-2/30 p-3 space-y-1.5 ${style.border}`}
      data-testid="speed2-live-insight"
      role="note"
      aria-label={`Speed-2 AI insight: ${style.label}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3 w-3 text-mint" aria-hidden="true" />
          <span className="font-mono text-[10px] uppercase tracking-wider text-text-2">
            Speed-2 · gpt_luna
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge
            variant="outline"
            className="border-hairline-strong font-mono text-[10px] text-text-2"
          >
            {data.cached ? 'Cached' : 'Fresh'}
          </Badge>
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${style.badge} ${style.badgeText}`}
          >
            {style.label}
          </span>
        </div>
      </div>
      <p className="text-xs leading-relaxed text-text">{data.summary}</p>
      {viewMode === 'evidence' && (
        <div className="font-mono text-[10px] text-text-2 pt-1 border-t border-hairline">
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
      aria-label="Interactive Speed-2 narration"
      className={`rounded-lg border border-hairline-strong bg-surface ${compact ? 'p-3.5 space-y-2.5' : 'p-4 space-y-3 h-full flex flex-col justify-between'} ${className}`}
    >
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="h-3.5 w-3.5 text-mint shrink-0" aria-hidden="true" />
            <span className="font-mono text-[10px] uppercase tracking-wider text-text-2">
              {isLive ? 'Speed-2 Narration' : 'Narrative & Explainer'}
            </span>
            {lensOn && onInspectLens && (
              <button
                type="button"
                onClick={() => onInspectLens('chrome.wall')}
                className="inline-flex items-center gap-1 rounded-full border border-mint/40 bg-mint/10 px-2 py-0.5 font-mono text-[10px] uppercase text-mint"
              >
                <Eye className="h-2.5 w-2.5" aria-hidden="true" />
                Speed-1/2
              </button>
            )}
          </div>

          <Select
            value={selectedSectionKey}
            onValueChange={(val) => setSelectedSectionKey(val as ValidSectionKey)}
          >
            <SelectTrigger
              aria-label="Narration section topic"
              className={`${compact ? 'w-[220px]' : 'w-full sm:w-[200px]'} h-7 text-[11px] font-mono`}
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
            <Badge
              variant="outline"
              className="border-warn/50 bg-warn/10 font-mono text-[10px] text-text whitespace-normal h-auto py-1 text-left leading-snug max-w-full"
            >
              Deterministic Speed-1 · Connect Live API for gpt_luna Speed-2
            </Badge>
            <p className="text-xs leading-relaxed text-text-2">{fallbackProse}</p>
          </div>
        )}
      </div>

      {(reactiveSummary || deltaSummary) && (
        <div
          data-testid="speed2-reactive-callout"
          role="status"
          aria-live="polite"
          className="rounded-md border border-mint/45 bg-mint/10 px-3 py-2 space-y-1"
        >
          <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-mint">
            <Zap className="h-3 w-3 shrink-0" aria-hidden="true" />
            Reactive Explanation
          </div>
          {reactiveSummary && (
            <p className="text-xs leading-relaxed text-text">{reactiveSummary}</p>
          )}
          {deltaSummary && (
            <p className="text-xs leading-relaxed text-text">{deltaSummary}</p>
          )}
        </div>
      )}
    </aside>
  );
}
