'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Speed2NarrativePanel } from '@/components/equity-report/Speed2NarrativePanel';
import { LensLink } from '@/components/equity-report/EditorialPrimitives';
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
  renderDeltaPacketSummary,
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

export type PaperTheme = 'paper' | 'charcoal';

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
  const [paperTheme, setPaperTheme] = useState<PaperTheme>('paper');
  const [lensOn, setLensOn] = useState(false);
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

  const deltaSummary = useMemo(
    () => (activeDeltaPacket ? renderDeltaPacketSummary(activeDeltaPacket) : null),
    [activeDeltaPacket],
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
      <div className="er-paper min-h-full" data-er-theme={paperTheme}>
        <div className="max-w-[1220px] mx-auto px-6 py-10 space-y-6">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-6 w-full" />
          <div className="grid grid-cols-1 md:grid-cols-4 gap-px bg-hairline border-y border-hairline">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full rounded-none" />
            ))}
          </div>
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
      <div className="er-paper min-h-full" data-er-theme={paperTheme}>
        <div
          className="max-w-[1220px] mx-auto px-6 py-16 space-y-4"
          data-testid="equity-report-empty-state"
        >
          <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
            Equity Report · Live API
          </div>
          <h1 className="font-display text-3xl font-normal text-text">
            {isExplicitLiveEmpty
              ? liveListQuery.isError
                ? 'Live API could not load backtests'
                : 'No completed live backtests found'
              : 'Unable to load backtest report'}
          </h1>
          <p className="text-sm text-text-2 max-w-2xl leading-relaxed">
            {isExplicitLiveEmpty
              ? liveListQuery.isError
                ? 'Check authentication and backend status (port 4001), or switch back to the AB-413 fixture snapshot.'
                : 'Run and complete an equity backtest in Live API mode, or browse the real AB-413 fixture snapshot.'
              : 'Neither a completed live backtest nor the AB-413 fixture snapshot could be loaded.'}
          </p>
          <div className="flex flex-wrap items-center gap-5 pt-2 border-t border-hairline">
            {isExplicitLiveEmpty && (
              <button
                type="button"
                onClick={() => selectSource('fixture')}
                className="font-mono text-xs text-text underline underline-offset-4 hover:text-mint"
              >
                Switch to AB-413 Fixtures
              </button>
            )}
            <Link
              href="/insights"
              className="font-mono text-xs text-text-2 hover:text-text underline-offset-4 hover:underline"
            >
              ← Back to classic Insights
            </Link>
          </div>
        </div>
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
    <div className="er-paper min-h-full" data-er-theme={paperTheme}>
      <div className="max-w-[1220px] mx-auto px-5 sm:px-8 py-7 space-y-6">
        {/* Top quiet editorial header */}
        <header className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 font-mono text-[11px] text-text-2">
            <div className="flex items-center gap-3">
              <Link
                href="/insights"
                className="inline-flex items-center gap-1 hover:text-text transition-colors"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                Classic Insights
              </Link>
              <span aria-hidden="true">·</span>
              <span className="uppercase tracking-[0.06em]">
                Equities · Research Report
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {useFixtureMode && <span>Fixture Preview · AB-413</span>}
              {useFixtureMode && <span aria-hidden="true">·</span>}
              <span data-testid="trust-pill">
                {trustState} · {promotionStatus}
              </span>
              <span aria-hidden="true">·</span>
              <span data-testid="holdout-badge">
                {holdoutBadge} · {trialsCount != null ? `${trialsCount} trials` : '— trials'}
              </span>
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <h1 className="font-display text-[38px] sm:text-[42px] leading-[1.1] font-normal tracking-[-0.02em] text-text text-balance">
              {bundle.summary.strategy_name ?? bundle.summary.strategy_id}
            </h1>
            <p className="text-xs text-text-2 font-mono">
              {bundle.summary.ticker} · {bundle.summary.start_date} → {bundle.summary.end_date} ·
              job {bundle.summary.job_id.slice(0, 8)}
              {bundle.passport ? ` · passport v${bundle.passport.passport_version}` : ''}
            </p>
          </div>

          {/* Flat single-line hairline utility bar */}
          <div className="border-y border-hairline py-2.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <div className="flex items-center gap-2">
                <Label
                  htmlFor="equity-strategy-select"
                  className="font-mono text-[11px] uppercase tracking-[0.05em] text-text-2"
                >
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
                      className="h-7 w-[240px] border-0 bg-transparent px-1 text-xs font-mono shadow-none hover:bg-surface-2 focus:ring-0"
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
                      className="h-7 w-[240px] border-0 bg-transparent px-1 text-xs font-mono shadow-none hover:bg-surface-2 focus:ring-0"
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

              <div
                className="flex items-center gap-2 font-mono text-[11px]"
                role="group"
                aria-label="Data source mode"
              >
                <button
                  type="button"
                  onClick={() => selectSource('live')}
                  aria-pressed={!useFixtureMode}
                  className={`underline-offset-4 transition-colors ${
                    !useFixtureMode
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Live API
                </button>
                <span className="text-hairline-strong" aria-hidden="true">/</span>
                <button
                  type="button"
                  onClick={() => selectSource('fixture')}
                  aria-pressed={useFixtureMode}
                  className={`underline-offset-4 transition-colors ${
                    useFixtureMode
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  AB-413 Fixtures
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-[11px]">
              <div
                className="flex items-center gap-2"
                role="group"
                aria-label="Report view mode"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('story')}
                  aria-pressed={viewMode === 'story'}
                  className={`underline-offset-4 transition-colors ${
                    viewMode === 'story'
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Story
                </button>
                <span className="text-hairline-strong" aria-hidden="true">/</span>
                <button
                  type="button"
                  onClick={() => setViewMode('evidence')}
                  aria-pressed={viewMode === 'evidence'}
                  className={`underline-offset-4 transition-colors ${
                    viewMode === 'evidence'
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Evidence
                </button>
              </div>

              <div
                className="flex items-center gap-2"
                role="group"
                aria-label="Report paper theme"
              >
                <button
                  type="button"
                  onClick={() => setPaperTheme('paper')}
                  aria-pressed={paperTheme === 'paper'}
                  className={`underline-offset-4 transition-colors ${
                    paperTheme === 'paper'
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Paper
                </button>
                <span className="text-hairline-strong" aria-hidden="true">/</span>
                <button
                  type="button"
                  onClick={() => setPaperTheme('charcoal')}
                  aria-pressed={paperTheme === 'charcoal'}
                  className={`underline-offset-4 transition-colors ${
                    paperTheme === 'charcoal'
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Charcoal
                </button>
              </div>

              <div className="flex items-center gap-2">
                <Switch
                  id="reality-lens-toggle"
                  checked={lensOn}
                  onCheckedChange={(checked) => setLensOn(checked)}
                />
                <Label
                  htmlFor="reality-lens-toggle"
                  className="font-mono text-[11px] text-text-2 cursor-pointer"
                >
                  Reality Lens
                </Label>
                <button
                  type="button"
                  onClick={() => openLens(DEFAULT_LENS_BY_CHAPTER[activeChapter])}
                  className="text-text-2 hover:text-text underline decoration-dotted underline-offset-4"
                  aria-label="Open Reality Lens inspector"
                >
                  Inspect
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShortlistOpen(true)}
                className="text-text font-medium underline underline-offset-4 hover:text-mint transition-colors"
              >
                Draft Shortlist
              </button>
            </div>
          </div>

          {/* Underline chapter navigation */}
          <nav
            className="flex items-center gap-5 overflow-x-auto border-b border-hairline"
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
                  className={`shrink-0 pb-2.5 -mb-px text-[13px] transition-colors border-b-2 ${
                    isActive
                      ? 'border-text text-text font-medium'
                      : 'border-transparent text-text-2 hover:text-text'
                  }`}
                >
                  {ch.shortLabel}
                </button>
              );
            })}
          </nav>
        </header>

        {/* Main content area (section avoids nesting <main> inside app shell <main>) */}
        <section aria-label="Equity report chapter content" className="space-y-8 pb-8">
          {activeChapter === 0 && (
            <div className="space-y-8" data-testid="overview-wall">
              {/* Frameless 2-column editorial lead */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 pb-2">
                <div className="xl:col-span-7 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                      4×2 Computed-Answer Wall
                    </span>
                    <LensLink
                      lensId="chrome.wall"
                      label="GREEN · T1"
                      lensOn={lensOn}
                      onInspect={openLens}
                    />
                  </div>
                  <h2 className="font-display text-[32px] leading-[1.16] font-normal tracking-[-0.018em] text-text text-balance">
                    One strategy, eight verifiable answers — zero black-box scores.
                  </h2>
                  <p className="text-[15px] leading-[1.65] text-text-2 max-w-[60ch]">
                    Every figure below is computed directly from{' '}
                    {useFixtureMode ? 'the AB-413 AAPL snapshot' : 'your live backend job'}. Start
                    with{' '}
                    <button
                      type="button"
                      onClick={() => selectChapter(1)}
                      className="text-text underline decoration-hairline-strong underline-offset-4 hover:decoration-text"
                    >
                      Chapter 1 · The Take
                    </button>{' '}
                    for the verdict, or{' '}
                    <button
                      type="button"
                      onClick={() => selectChapter(2)}
                      className="text-text underline decoration-hairline-strong underline-offset-4 hover:decoration-text"
                    >
                      Chapter 2 · The Idea
                    </button>{' '}
                    to inspect the median trade and provenance hashes.
                  </p>
                </div>

                <div className="xl:col-span-5 xl:border-l xl:border-hairline xl:pl-8">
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

              {/* Clean v7 hairline 4x2 grid */}
              <div
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-hairline border-y border-hairline"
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
                      className="bg-surface p-5 flex flex-col justify-between gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs text-text-2 leading-snug">
                          {tile.label}
                        </span>
                        <LensLink
                          lensId={tile.lensId}
                          label="Src"
                          lensOn={lensOn}
                          onInspect={openLens}
                        />
                      </div>
                      <div className={`font-mono text-[26px] leading-tight font-medium tracking-[-0.02em] tabular-nums ${valueColor}`}>
                        {tile.value}
                      </div>
                      <div className="text-[11px] font-mono text-text-2">{tile.sub}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* On Chapters 1-8, show Speed2NarrativePanel ONLY in live mode; in fixture mode show only a quiet one-line update after user interaction */}
          {activeChapter !== 0 && bundle.dataSource === 'live' && (
            <Speed2NarrativePanel
              bundle={bundle}
              activeChapter={activeChapter}
              viewMode={viewMode}
              reactiveSummary={reactiveSummary}
              deltaPacket={activeDeltaPacket}
              lensOn={lensOn}
              onInspectLens={openLens}
              compact
            />
          )}

          {activeChapter !== 0 &&
            bundle.dataSource !== 'live' &&
            (reactiveSummary || deltaSummary) && (
              <div
                data-testid="speed2-reactive-callout"
                role="status"
                aria-live="polite"
                className="border-b border-hairline pb-3 text-xs leading-relaxed text-text"
              >
                <span className="font-mono text-[11px] uppercase tracking-[0.05em] text-text-2 mr-2">
                  Updated
                </span>
                {reactiveSummary && <span>{reactiveSummary}</span>}
                {reactiveSummary && deltaSummary && (
                  <span className="mx-1.5 text-text-2">·</span>
                )}
                {deltaSummary && <span>{deltaSummary}</span>}
              </div>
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
          paperTheme={paperTheme}
        />

        <RealityLensDrawer
          open={lensDrawerOpen}
          onOpenChange={setLensDrawerOpen}
          selectedEntryId={selectedLensId}
          activeChapter={activeChapter}
          onSelectEntry={setSelectedLensId}
          paperTheme={paperTheme}
        />
      </div>
    </div>
  );
}
