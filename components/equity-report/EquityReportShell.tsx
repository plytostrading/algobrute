'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Eye, GitBranch, ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { V3FaultPanel } from '@/components/v3/primitives/FaultPanel';
import { Skeleton } from '@/components/ui/skeleton';
import { Speed2NarrativePanel } from '@/components/equity-report/Speed2NarrativePanel';
import { useBacktestList } from '@/hooks/useBacktestWorkflow';
import {
  useAB413Bundle,
  useAB413Receipt,
  useAbandonBacktestJob,
  useBacktestKnobs,
  useLiveEquityReportBundle,
  useResubmitBacktestWithLineage,
} from '@/hooks/useEquityReport';
import {
  buildComputedWall,
  renderHeaderTrustLabel,
  renderHoldoutBadgeLabel,
  renderPromotionStatusLabel,
  REPORT_CHAPTERS,
} from '@/lib/speed1Prose';
import type {
  BacktestRunWithLineageRequest,
  DeltaPacket,
  EquityReportBundle,
  ReportChapterId,
  ReportViewMode,
} from '@/types/equityReport';
import { Chapter1Take } from '@/components/equity-report/chapters/Chapter1Take';
import { Chapter2Idea } from '@/components/equity-report/chapters/Chapter2Idea';
import { Chapter3Weather } from '@/components/equity-report/chapters/Chapter3Weather';
import { Chapter4Proof } from '@/components/equity-report/chapters/Chapter4Proof';
import { Chapter5Trade } from '@/components/equity-report/chapters/Chapter5Trade';
import { Chapter6Size } from '@/components/equity-report/chapters/Chapter6Size';
import { Chapter7Bot } from '@/components/equity-report/chapters/Chapter7Bot';
import { Chapter8Handoff } from '@/components/equity-report/chapters/Chapter8Handoff';
import { DraftShortlistDrawer } from '@/components/equity-report/DraftShortlistDrawer';
import { RealityLensDrawer } from '@/components/equity-report/RealityLensDrawer';

const DEFAULT_LENS_BY_CHAPTER: Record<ReportChapterId, string> = {
  0: 'chrome.wall',
  1: 'ch1.verdict',
  2: 'ch2.strategy_dna',
  3: 'ch3.regime_series',
  4: 'ch4.surface',
  5: 'ch5.cost_waterfall',
  6: 'ch6.capital_scaling',
  7: 'ch7.monitors',
  8: 'ch8.delta_packet',
};

interface EquityReportShellProps {
  /** Force Fixture Preview mode (e.g. from `?source=ab413`). */
  forceFixture?: boolean;
  /** Initial AB-413 strategy ID when browsing fixtures. */
  initialStrategyId?: string;
}

export function EquityReportShell({
  forceFixture = false,
  initialStrategyId,
}: EquityReportShellProps) {
  const [activeChapter, setActiveChapter] = useState<ReportChapterId>(0);
  const [viewMode, setViewMode] = useState<ReportViewMode>('story');
  const [lensOn, setLensOn] = useState(false); // OFF by default per v8
  const [lensDrawerOpen, setLensDrawerOpen] = useState(false);
  const [selectedLensId, setSelectedLensId] = useState<string | null>(null);
  const [shortlistOpen, setShortlistOpen] = useState(false);
  const [sourcePreference, setSourcePreference] = useState<'auto' | 'live' | 'fixture'>(
    forceFixture ? 'fixture' : 'auto',
  );
  const [reactiveSummary, setReactiveSummary] = useState<string | null>(null);
  const [activeDeltaPacket, setActiveDeltaPacket] = useState<DeltaPacket | null>(null);

  const liveListQuery = useBacktestList();
  const completedLive = useMemo(
    () => (liveListQuery.data ?? []).filter((j) => j.status === 'complete'),
    [liveListQuery.data],
  );

  // Explicit toggle overrides auto-fallback; auto falls back to AB-413 fixtures when backend is unreachable or empty
  const useFixtureMode =
    sourcePreference === 'fixture'
      ? true
      : sourcePreference === 'live'
        ? false
        : liveListQuery.isError || (!liveListQuery.isLoading && completedLive.length === 0);

  const receiptQuery = useAB413Receipt(useFixtureMode);
  const fixtureStrategies = useMemo(
    () => receiptQuery.data?.strategies ?? [],
    [receiptQuery.data],
  );

  const [selectedFixtureId, setSelectedFixtureId] = useState<string>(
    initialStrategyId ?? 'ref_trend_donchian_55_20',
  );
  const [selectedLiveJobId, setSelectedLiveJobId] = useState<string | null>(null);

  useEffect(() => {
    if (
      useFixtureMode &&
      fixtureStrategies.length > 0 &&
      !fixtureStrategies.some((s) => s.strategy_id === selectedFixtureId)
    ) {
      setSelectedFixtureId(fixtureStrategies[0].strategy_id);
    }
  }, [useFixtureMode, fixtureStrategies, selectedFixtureId]);

  useEffect(() => {
    if (!useFixtureMode && !selectedLiveJobId && completedLive.length > 0) {
      setSelectedLiveJobId(completedLive[0].job_id);
    }
  }, [useFixtureMode, selectedLiveJobId, completedLive]);

  const selectedLiveSummary = useMemo(
    () => completedLive.find((j) => j.job_id === selectedLiveJobId) ?? null,
    [completedLive, selectedLiveJobId],
  );

  const peerFixtureId = useMemo(() => {
    if (!useFixtureMode || fixtureStrategies.length < 2) return null;
    return (
      fixtureStrategies.find((s) => s.strategy_id !== selectedFixtureId)?.strategy_id ?? null
    );
  }, [useFixtureMode, fixtureStrategies, selectedFixtureId]);

  const fixtureBundleQuery = useAB413Bundle(selectedFixtureId, useFixtureMode);
  const peerBundleQuery = useAB413Bundle(peerFixtureId, useFixtureMode && !!peerFixtureId);
  const liveBundleQuery = useLiveEquityReportBundle(
    selectedLiveSummary,
    !useFixtureMode && !!selectedLiveSummary,
  );

  const bundle: EquityReportBundle | undefined = useFixtureMode
    ? fixtureBundleQuery.data
    : liveBundleQuery.data;

  const clearReactiveState = () => {
    setReactiveSummary(null);
    setActiveDeltaPacket(null);
  };

  const selectChapter = (chapter: ReportChapterId) => {
    if (chapter !== activeChapter) {
      clearReactiveState();
      setActiveChapter(chapter);
    }
  };

  const selectSource = (pref: 'live' | 'fixture') => {
    clearReactiveState();
    setSourcePreference(pref);
  };

  const isLoading = useFixtureMode
    ? receiptQuery.isLoading || fixtureBundleQuery.isLoading
    : liveListQuery.isLoading || liveBundleQuery.isLoading;

  const knobsQuery = useBacktestKnobs(useFixtureMode);
  const abandonMutation = useAbandonBacktestJob();
  const resubmitMutation = useResubmitBacktestWithLineage();

  const wallMetrics = useMemo(
    () => (bundle ? buildComputedWall(bundle) : []),
    [bundle],
  );

  const openLens = (entryId: string) => {
    setSelectedLensId(entryId);
    setLensDrawerOpen(true);
  };

  const handleResubmit = async (payload: BacktestRunWithLineageRequest) => {
    const res = await resubmitMutation.mutateAsync(payload);
    return res.job_id;
  };

  const handleAbandon = async (lesson: string) => {
    if (!bundle) return;
    await abandonMutation.mutateAsync({ jobId: bundle.summary.job_id, lesson });
  };

  if (isLoading && !bundle) {
    return (
      <div className="space-y-5 p-6 max-w-[1440px] mx-auto">
        <Skeleton className="h-12 w-2/3" />
        <Skeleton className="h-10 w-full" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (!bundle) {
    const isExplicitLiveEmpty =
      sourcePreference === 'live' &&
      !liveListQuery.isLoading &&
      (liveListQuery.isError || completedLive.length === 0);
    return (
      <div className="p-6 max-w-[1440px] mx-auto" data-testid="equity-report-empty-state">
        <V3FaultPanel
          eyebrow="Equity Report · Live API"
          title={
            isExplicitLiveEmpty
              ? liveListQuery.isError
                ? 'Live API could not load backtests'
                : 'No completed live backtests found'
              : 'Unable to load backtest report'
          }
          sub={
            isExplicitLiveEmpty
              ? liveListQuery.isError
                ? 'Check authentication and backend status (port 4001), or switch back to the AB-413 fixture snapshot.'
                : 'Run and complete an equity backtest in Live API mode, or browse the real AB-413 fixture snapshot.'
              : 'Neither a completed live backtest nor the AB-413 fixture snapshot could be loaded.'
          }
          action={
            <div className="flex flex-wrap items-center gap-3">
              {isExplicitLiveEmpty && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => selectSource('fixture')}
                  className="font-mono text-xs"
                >
                  Switch to AB-413 Fixtures
                </Button>
              )}
              <Link
                href="/insights"
                className="font-mono text-xs text-mint underline-offset-4 hover:underline"
              >
                ← Back to classic Insights
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  const trustState = renderHeaderTrustLabel(bundle);
  const promotionStatus = renderPromotionStatusLabel(bundle);
  const holdoutBadge = bundle.holdoutStatus
    ? renderHoldoutBadgeLabel(bundle.holdoutStatus.status)
    : 'Holdout not evaluated';
  const trialsCount: number | null =
    bundle.holdoutStatus?.cumulative_trials ?? bundle.receiptStrategy?.dsr_trials ?? null;

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Top navigation & strategy strip */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/insights"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-text-2 hover:text-text transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Classic Insights
            </Link>
            <span className="text-hairline-strong">|</span>
            <span className="eyebrow !text-text-2">Equities · Interactive Research Report</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {useFixtureMode && (
              <Badge
                variant="outline"
                className="border-warn/50 bg-warn/10 text-warn font-mono text-[10px]"
              >
                Fixture Preview · AB-413
              </Badge>
            )}
            <Badge
              variant="outline"
              className={`font-mono text-[10px] ${
                trustState === 'Signed'
                  ? 'border-mint/50 bg-mint/10 text-mint'
                  : 'border-warn/50 bg-warn/10 text-warn'
              }`}
              data-testid="trust-pill"
            >
              {trustState} · {promotionStatus}
            </Badge>
            <Badge
              variant="outline"
              className="font-mono text-[10px] border-hairline-strong text-text-2"
              data-testid="holdout-badge"
            >
              {holdoutBadge} · {trialsCount != null ? `${trialsCount} trials` : '— trials'}
            </Badge>
          </div>
        </div>

        {/* Hero row with switcher + controls */}
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 border-b border-hairline-strong pb-5">
          <div className="space-y-1.5 min-w-0">
            <h1 className="font-display text-4xl leading-tight font-normal tracking-tight text-text">
              {bundle.summary.strategy_name ?? bundle.summary.strategy_id}
            </h1>
            <p className="text-xs text-text-2 font-mono">
              {bundle.summary.ticker} · {bundle.summary.start_date} → {bundle.summary.end_date} ·
              job {bundle.summary.job_id.slice(0, 8)}
              {bundle.passport ? ` · passport v${bundle.passport.passport_version}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Data source toggle: Live API | AB-413 Fixtures */}
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-text-2">Source</span>
              <div
                className="inline-flex rounded-md border border-hairline-strong bg-surface-2 p-0.5"
                role="group"
                aria-label="Data source mode"
              >
                <button
                  type="button"
                  onClick={() => selectSource('live')}
                  aria-pressed={!useFixtureMode}
                  className={`px-2.5 py-1 text-xs rounded transition-colors ${
                    !useFixtureMode
                      ? 'bg-surface text-text font-medium shadow-sm'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Live API
                </button>
                <button
                  type="button"
                  onClick={() => selectSource('fixture')}
                  aria-pressed={useFixtureMode}
                  className={`px-2.5 py-1 text-xs rounded transition-colors ${
                    useFixtureMode
                      ? 'bg-surface text-text font-medium shadow-sm'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  AB-413 Fixtures
                </button>
              </div>
            </div>

            {/* Strategy switcher */}
            <div className="flex flex-col gap-1">
              <Label htmlFor="equity-strategy-select" className="text-[10px] font-mono uppercase text-text-2">
                Strategy
              </Label>
              {useFixtureMode ? (
                <Select
                  value={selectedFixtureId}
                  onValueChange={(val) => {
                    clearReactiveState();
                    setSelectedFixtureId(val);
                  }}
                >
                  <SelectTrigger
                    id="equity-strategy-select"
                    className="w-[260px] h-8 text-xs font-mono"
                    aria-label="Select strategy"
                  >
                    <SelectValue placeholder="Choose AB-413 strategy" />
                  </SelectTrigger>
                  <SelectContent>
                    {fixtureStrategies.map((s) => (
                      <SelectItem
                        key={s.strategy_id}
                        value={s.strategy_id}
                        className="text-xs font-mono"
                      >
                        {s.strategy_id} · SR {s.mean_sharpe.toFixed(2)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Select
                  value={selectedLiveJobId ?? ''}
                  onValueChange={(val) => {
                    clearReactiveState();
                    setSelectedLiveJobId(val || null);
                  }}
                >
                  <SelectTrigger
                    id="equity-strategy-select"
                    className="w-[260px] h-8 text-xs font-mono"
                    aria-label="Select strategy"
                  >
                    <SelectValue placeholder="Choose live backtest" />
                  </SelectTrigger>
                  <SelectContent>
                    {completedLive.map((j) => (
                      <SelectItem key={j.job_id} value={j.job_id} className="text-xs font-mono">
                        {j.strategy_id} ({j.ticker})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* Story | Evidence toggle */}
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-text-2">View</span>
              <div
                className="inline-flex rounded-md border border-hairline-strong bg-surface-2 p-0.5"
                role="group"
                aria-label="Report view mode"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('story')}
                  aria-pressed={viewMode === 'story'}
                  className={`px-2.5 py-1 text-xs rounded transition-colors ${
                    viewMode === 'story'
                      ? 'bg-surface text-text font-medium shadow-sm'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Story
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('evidence')}
                  aria-pressed={viewMode === 'evidence'}
                  className={`px-2.5 py-1 text-xs rounded transition-colors ${
                    viewMode === 'evidence'
                      ? 'bg-surface text-text font-medium shadow-sm'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Evidence
                </button>
              </div>
            </div>

            {/* Reality Lens toggle (OFF by default) */}
            <div className="flex flex-col gap-1">
              <Label
                htmlFor="reality-lens-toggle"
                className="text-[10px] font-mono uppercase text-text-2"
              >
                Reality Lens
              </Label>
              <div className="flex items-center gap-2 h-8 px-2.5 rounded-md border border-hairline-strong bg-surface">
                <Switch
                  id="reality-lens-toggle"
                  checked={lensOn}
                  onCheckedChange={(checked) => setLensOn(checked)}
                />
                <span className="text-xs font-mono text-text-2">
                  {lensOn ? 'On' : 'Off'}
                </span>
                <button
                  type="button"
                  onClick={() => openLens(DEFAULT_LENS_BY_CHAPTER[activeChapter])}
                  className="ml-1 text-text-2 hover:text-text"
                  aria-label="Open Reality Lens inspector"
                >
                  <Eye className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Draft Shortlist trigger */}
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-text-2">Lineage</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShortlistOpen(true)}
                className="h-8 text-xs"
              >
                <GitBranch className="mr-1.5 h-3.5 w-3.5 text-mint" />
                Draft Shortlist
              </Button>
            </div>
          </div>
        </div>

        {/* 8-chapter rail */}
        <nav
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
          aria-label="Equity report chapters"
        >
          {REPORT_CHAPTERS.map((ch) => {
            const isActive = activeChapter === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => selectChapter(ch.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`shrink-0 inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors ${
                  isActive
                    ? 'border-mint/60 bg-mint/10 text-text font-medium'
                    : 'border-hairline bg-surface text-text-2 hover:bg-surface-2 hover:text-text'
                }`}
              >
                <span>{ch.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main content area (section avoids nesting <main> inside app shell <main>) */}
      <section aria-label="Equity report chapter content">
        {activeChapter === 0 && (
          <div className="space-y-6" data-testid="overview-wall">
            {/* Speed-1 narrative lead + Speed-2 insight hook */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <section className="xl:col-span-8 rounded-lg border border-hairline-strong bg-surface p-6 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="eyebrow !text-text-2">4×2 Computed-Answer Wall</span>
                  {lensOn && (
                    <button
                      type="button"
                      onClick={() => openLens('chrome.wall')}
                      className="inline-flex items-center gap-1 rounded-full border border-mint/40 bg-mint/10 px-2 py-0.5 font-mono text-[9px] uppercase text-mint"
                    >
                      <Eye className="h-2.5 w-2.5" /> GREEN · T1
                    </button>
                  )}
                </div>
                <h2 className="font-display text-3xl font-normal text-text">
                  One strategy, eight verifiable answers — zero black-box scores.
                </h2>
                <p className="text-sm text-text-2 leading-relaxed">
                  Every tile below is computed live from{' '}
                  {useFixtureMode ? 'real AB-413 AAPL fixture JSON' : 'your live backend job'}.
                  Start with{' '}
                  <button
                    type="button"
                    onClick={() => selectChapter(1)}
                    className="text-mint underline-offset-4 hover:underline"
                  >
                    Chapter 1 · The Take
                  </button>{' '}
                  for the breaking-point verdict, or{' '}
                  <button
                    type="button"
                    onClick={() => selectChapter(2)}
                    className="text-mint underline-offset-4 hover:underline"
                  >
                    Chapter 2 · The Idea
                  </button>{' '}
                  to walk through the median trade and provenance hashes.
                </p>
              </section>

              <div className="xl:col-span-4 space-y-3">
                <Speed2NarrativePanel
                  bundle={bundle}
                  activeChapter={activeChapter}
                  viewMode={viewMode}
                  reactiveSummary={reactiveSummary}
                  deltaPacket={activeDeltaPacket}
                  lensOn={lensOn}
                  onInspectLens={openLens}
                />
              </div>
            </div>

            {/* 4x2 Wall grid */}
            <section
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
              aria-label="Computed answer wall"
            >
              {wallMetrics.map((tile) => {
                const valueColor =
                  tile.tone === 'mint'
                    ? 'text-mint'
                    : tile.tone === 'warn'
                      ? 'text-warn'
                      : tile.tone === 'alert'
                        ? 'text-alert'
                        : 'text-text';
                return (
                  <div
                    key={tile.id}
                    className="rounded-lg border border-hairline-strong bg-surface p-4 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[11px] text-text-2 leading-snug">
                        {tile.label}
                      </span>
                      {lensOn && (
                        <button
                          type="button"
                          onClick={() => openLens(tile.lensId)}
                          className="text-text-2 hover:text-text shrink-0"
                          aria-label={`Inspect provenance for ${tile.label}`}
                        >
                          <Eye className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <div className={`font-mono text-2xl font-semibold tracking-tight ${valueColor}`}>
                      {tile.value}
                    </div>
                    <div className="text-[10px] font-mono text-text-2">{tile.sub}</div>
                  </div>
                );
              })}
            </section>
          </div>
        )}

        {activeChapter !== 0 && (
          <Speed2NarrativePanel
            bundle={bundle}
            activeChapter={activeChapter}
            viewMode={viewMode}
            reactiveSummary={reactiveSummary}
            deltaPacket={activeDeltaPacket}
            lensOn={lensOn}
            onInspectLens={openLens}
            compact
            className="mb-6"
          />
        )}

        {activeChapter === 1 && (
          <Chapter1Take
            bundle={bundle}
            viewMode={viewMode}
            lensOn={lensOn}
            onInspectLens={openLens}
          />
        )}

        {activeChapter === 2 && (
          <Chapter2Idea
            bundle={bundle}
            viewMode={viewMode}
            lensOn={lensOn}
            onInspectLens={openLens}
          />
        )}

        {activeChapter === 3 && (
          <Chapter3Weather
            bundle={bundle}
            viewMode={viewMode}
            lensOn={lensOn}
            onInspectLens={openLens}
          />
        )}

        {activeChapter === 4 && (
          <Chapter4Proof
            bundle={bundle}
            viewMode={viewMode}
            lensOn={lensOn}
            onInspectLens={openLens}
          />
        )}

        {activeChapter === 5 && (
          <Chapter5Trade
            bundle={bundle}
            viewMode={viewMode}
            lensOn={lensOn}
            onInspectLens={openLens}
            onWhatIfChange={setReactiveSummary}
          />
        )}

        {activeChapter === 6 && (
          <Chapter6Size
            bundle={bundle}
            viewMode={viewMode}
            lensOn={lensOn}
            onInspectLens={openLens}
            onWhatIfChange={setReactiveSummary}
          />
        )}

        {activeChapter === 7 && (
          <Chapter7Bot
            bundle={bundle}
            viewMode={viewMode}
            lensOn={lensOn}
            onInspectLens={openLens}
            onFrameChange={setReactiveSummary}
          />
        )}

        {activeChapter === 8 && (
          <Chapter8Handoff
            bundle={bundle}
            peerBundle={useFixtureMode ? (peerBundleQuery.data ?? null) : null}
            viewMode={viewMode}
            lensOn={lensOn}
            onInspectLens={openLens}
            onPacketChange={setActiveDeltaPacket}
          />
        )}
      </section>

      <DraftShortlistDrawer
        open={shortlistOpen}
        onOpenChange={setShortlistOpen}
        bundle={bundle}
        knobs={knobsQuery.data ?? []}
        onResubmit={handleResubmit}
        onAbandon={handleAbandon}
      />

      <RealityLensDrawer
        open={lensDrawerOpen}
        onOpenChange={setLensDrawerOpen}
        selectedEntryId={selectedLensId}
        activeChapter={activeChapter}
        onSelectEntry={setSelectedLensId}
      />
    </div>
  );
}
