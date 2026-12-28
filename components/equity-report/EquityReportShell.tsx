'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQueries } from '@tanstack/react-query';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Speed2NarrativePanel } from '@/components/equity-report/Speed2NarrativePanel';
import {
  ChapterFooterNav,
  DEFAULT_SCENARIO_STATE,
  EditorialAsymmetricSpread,
  EditorialBand,
  EquityReportScenarioProvider,
  GlossaryTerm,
  isScenarioModified,
  LensLink,
  ScenarioBar,
  type EquityReportScenarioContextValue,
  type ScenarioState,
} from '@/components/equity-report/EditorialPrimitives';
import { AskReportDrawer } from '@/components/equity-report/AskReportDrawer';
import { GlossaryDrawer } from '@/components/equity-report/GlossaryDrawer';
import {
  ChapterJitComposer,
  JitLayoutEngine,
} from '@/components/equity-report/JitLayoutEngine';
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
  deleteLiveJitSection,
  fetchAB413Bundle,
  fetchLiveJitSections,
  patchLiveJitSection,
} from '@/lib/equityReportApi';
import {
  buildWeatherSeries,
  closedTradesByExit,
  computeCostWaterfall,
  computeMeanCurveMaxDdPct,
  computeRegimeMetrics,
  dailyReturns,
  REGIME_PALETTE,
  SH_CAPABILITIES,
  WATERCOLOR_AVATARS,
} from '@/lib/equityReportAnalytics';
import {
  queryJitSection,
  type JitReportSectionSpec,
} from '@/lib/jitLayoutEngine';
import { queryKeys } from '@/lib/queryKeys';
import {
  buildComputedWall,
  buildGateRows,
  fmtNum,
  fmtUsd,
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

export {
  DEFAULT_SCENARIO_STATE,
  useEquityReportScenario,
  type ScenarioState,
} from '@/components/equity-report/EditorialPrimitives';

const JIT_SECTIONS_STORAGE_KEY = 'algobrute.equityReport.jitSections.v1';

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

// ---------------------------------------------------------------------------
// Helpers: Pinned JIT Section Persistence & Compact Strategy Labels
// ---------------------------------------------------------------------------

function loadPinnedJitSections(): JitReportSectionSpec[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(JIT_SECTIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is JitReportSectionSpec =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as JitReportSectionSpec).id === 'string' &&
            typeof (item as JitReportSectionSpec).title === 'string' &&
            Array.isArray((item as JitReportSectionSpec).blocks),
        ),
    );
  } catch {
    return [];
  }
}

function savePinnedJitSections(sections: readonly JitReportSectionSpec[]): void {
  if (typeof window === 'undefined') return;
  try {
    const pinned = sections.filter((s) => s.pinned);
    window.localStorage.setItem(JIT_SECTIONS_STORAGE_KEY, JSON.stringify(pinned));
  } catch {
    // Ignore storage quota / private-mode errors.
  }
}

function conciseStrategyTitle(strategyId: string, fullName?: string | null): string {
  switch (strategyId) {
    case 'ref_trend_donchian_55_20':
      return 'Donchian 55/20 · Trend';
    case 'ref_mr_connors_rsi2':
      return 'Connors RSI(2) · Mean-Rev';
    case 'ref_mom_dual_sma_50_200':
      return 'Dual SMA 50/200 · Momentum';
    default: {
      if (!fullName) return strategyId;
      const trimmed = fullName
        .replace(/^Reference\s+/i, '')
        .replace(/\s*\(Long-Only\)\s*$/i, '')
        .trim();
      return trimmed && trimmed !== fullName ? trimmed : strategyId;
    }
  }
}

function downsampleSeries(values: readonly number[], maxPoints = 40): number[] {
  if (values.length <= maxPoints) return [...values];
  const out: number[] = [];
  const step = (values.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    out.push(values[Math.round(i * step)]);
  }
  return out;
}

function extractEquitySeries(bundle: EquityReportBundle | null | undefined): number[] {
  if (!bundle?.chartData) return [];
  const pts =
    bundle.chartData.mean_curve && bundle.chartData.mean_curve.length >= 2
      ? bundle.chartData.mean_curve
      : bundle.chartData.paths[0]?.points ?? [];
  return downsampleSeries(
    pts.map((p) => p.equity).filter((v) => Number.isFinite(v)),
    36,
  );
}

function extractDrawdownSeries(equity: readonly number[]): number[] {
  if (equity.length < 2) return [];
  let peak = equity[0];
  return equity.map((e) => {
    if (e > peak) peak = e;
    return peak > 0 ? -((peak - e) / peak) * 100 : 0;
  });
}

// ---------------------------------------------------------------------------
// Crisp Inline Micro-SVG Visuals (Library Wall & Strategy Strip)
// ---------------------------------------------------------------------------

function MiniLineSpark({
  values,
  stroke = 'var(--mint-3)',
  height = 28,
}: {
  values: readonly number[];
  stroke?: string;
  height?: number;
}) {
  const w = 112;
  const h = height;
  if (values.length < 2) {
    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-7 block"
        aria-hidden="true"
      >
        <line
          x1={2}
          x2={w - 2}
          y1={h / 2}
          y2={h / 2}
          stroke="var(--hairline-strong)"
          strokeDasharray="2 3"
        />
      </svg>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min > 1e-9 ? max - min : 1;
  const padY = 3;
  const d = values
    .map((v, i) => {
      const x = 2 + (i / (values.length - 1)) * (w - 4);
      const y = padY + ((max - v) / span) * (h - padY * 2);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const lastX = w - 2;
  const lastY =
    padY + ((max - values[values.length - 1]) / span) * (h - padY * 2);

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-7 block"
      aria-hidden="true"
    >
      <path d={d} fill="none" stroke={stroke} strokeWidth={1.5} />
      <circle cx={lastX} cy={lastY} r={2} fill={stroke} />
    </svg>
  );
}

function MiniBarSpark({
  values,
  positiveColor = 'var(--mint)',
  negativeColor = 'var(--alert)',
}: {
  values: readonly number[];
  positiveColor?: string;
  negativeColor?: string;
}) {
  const w = 112;
  const h = 28;
  if (values.length === 0) {
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-7 block" aria-hidden="true">
        <line
          x1={2}
          x2={w - 2}
          y1={h - 4}
          y2={h - 4}
          stroke="var(--hairline-strong)"
          strokeDasharray="2 3"
        />
      </svg>
    );
  }
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min > 1e-9 ? max - min : 1;
  const zeroY = 3 + (max / span) * (h - 6);
  const slot = (w - 4) / values.length;
  const barW = Math.max(2, slot * 0.72);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-7 block" aria-hidden="true">
      <line
        x1={2}
        x2={w - 2}
        y1={zeroY}
        y2={zeroY}
        stroke="var(--hairline-strong)"
        strokeWidth={0.75}
      />
      {values.map((v, i) => {
        const x = 2 + i * slot + (slot - barW) / 2;
        const yVal = 3 + ((max - v) / span) * (h - 6);
        const yTop = Math.min(zeroY, yVal);
        const bh = Math.max(1.5, Math.abs(yVal - zeroY));
        return (
          <rect
            key={i}
            x={x}
            y={yTop}
            width={barW}
            height={bh}
            fill={v >= 0 ? positiveColor : negativeColor}
            fillOpacity={0.82}
          />
        );
      })}
    </svg>
  );
}

function MiniRegimeStrip({ counts }: { counts: readonly number[] }) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total <= 0) {
    return (
      <div className="h-2.5 w-full bg-surface-2 border border-hairline" aria-hidden="true" />
    );
  }
  return (
    <div className="h-2.5 w-full flex overflow-hidden border border-hairline" aria-hidden="true">
      {([0, 1, 2, 3] as const).map((r) => {
        const pct = (counts[r] / total) * 100;
        if (pct <= 0) return null;
        return (
          <span
            key={r}
            style={{
              width: `${pct.toFixed(1)}%`,
              backgroundColor: REGIME_PALETTE[r].color,
            }}
            className="h-full block opacity-85"
          />
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main EquityReportShell (Version 10 Architecture)
// ---------------------------------------------------------------------------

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
  const [askDrawerOpen, setAskDrawerOpen] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [glossaryFocusKey, setGlossaryFocusKey] = useState<string | null>(null);
  const [mobileRailExpanded, setMobileRailExpanded] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileAskOpen, setMobileAskOpen] = useState(false);
  const [pendingFocusJitId, setPendingFocusJitId] = useState<string | null>(null);
  const mobileNavTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileAskTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileAskSubmittedRef = useRef(false);
  const wasMobileNavOpenRef = useRef(false);
  const wasMobileAskOpenRef = useRef(false);
  const [sourcePreference, setSourcePreference] = useState<'auto' | 'live' | 'fixture'>(
    forceFixture ? 'fixture' : 'auto',
  );
  const [reactiveSummary, setReactiveSummary] = useState<string | null>(null);
  const [activeDeltaPacket, setActiveDeltaPacket] = useState<DeltaPacket | null>(null);

  // Global scenario state (shared with ScenarioBar and child chapters via context)
  const [scenario, setScenarioState] = useState<ScenarioState>(DEFAULT_SCENARIO_STATE);

  // JIT dynamic sections (inline per-chapter + popped-out tabs + persisted pinned sections)
  const [jitSections, setJitSections] = useState<JitReportSectionSpec[]>(() =>
    loadPinnedJitSections(),
  );
  const [activeDynamicSectionId, setActiveDynamicSectionId] = useState<string | null>(null);
  const [chapterJitLoading, setChapterJitLoading] = useState(false);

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

  const fixtureBundleQuery = useAB413Bundle(selectedFixtureId, useFixtureMode);

  // Load all fixture strategies (supports 2, 3, or N strategies cleanly via shared RQ cache)
  const allFixtureBundleQueries = useQueries({
    queries: useFixtureMode
      ? fixtureStrategies.map((s) => ({
          queryKey: queryKeys.backtest.equityReport.ab413Bundle(s.strategy_id),
          queryFn: () => fetchAB413Bundle(s.strategy_id),
          staleTime: Infinity,
        }))
      : [],
  });

  const loadedFixtureBundlesById = useMemo(() => {
    const map = new Map<string, EquityReportBundle>();
    for (const q of allFixtureBundleQueries) {
      if (q.data) {
        map.set(q.data.summary.strategy_id, q.data);
      }
    }
    if (fixtureBundleQuery.data) {
      map.set(fixtureBundleQuery.data.summary.strategy_id, fixtureBundleQuery.data);
    }
    return map;
  }, [allFixtureBundleQueries, fixtureBundleQuery.data]);

  const liveBundleQuery = useLiveEquityReportBundle(
    selectedLiveSummary,
    !useFixtureMode && !!selectedLiveSummary,
  );

  const bundle: EquityReportBundle | undefined = useFixtureMode
    ? fixtureBundleQuery.data
    : liveBundleQuery.data;

  const peerBundles = useMemo(() => {
    if (!useFixtureMode || !bundle) return [] as EquityReportBundle[];
    const out: EquityReportBundle[] = [];
    for (const s of fixtureStrategies) {
      if (s.strategy_id === bundle.summary.strategy_id) continue;
      const peer = loadedFixtureBundlesById.get(s.strategy_id);
      if (peer) out.push(peer);
    }
    return out;
  }, [useFixtureMode, bundle, fixtureStrategies, loadedFixtureBundlesById]);

  const primaryPeerBundle = peerBundles[0] ?? null;

  const clearReactiveState = () => {
    setReactiveSummary(null);
    setActiveDeltaPacket(null);
  };

  const pendingAnchorRef = useRef<string | null>(null);

  const selectChapter = useCallback(
    (chapter: ReportChapterId) => {
      setActiveDynamicSectionId(null);
      if (chapter !== activeChapter) {
        clearReactiveState();
        setActiveChapter(chapter);
      }
    },
    [activeChapter],
  );

  const navigateToCollateral = useCallback(
    (targetChapter: ReportChapterId, targetAnchor?: string) => {
      setActiveDynamicSectionId(null);
      if (targetAnchor) {
        pendingAnchorRef.current = targetAnchor;
      }
      if (targetChapter !== activeChapter) {
        clearReactiveState();
        setActiveChapter(targetChapter);
      } else if (targetAnchor && typeof document !== 'undefined') {
        const el = document.getElementById(`er-exhibit-${targetAnchor}`);
        el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        pendingAnchorRef.current = null;
      }
    },
    [activeChapter],
  );

  useEffect(() => {
    const anchor = pendingAnchorRef.current;
    if (!anchor || typeof document === 'undefined') return;
    const raf = window.requestAnimationFrame(() => {
      const el = document.getElementById(`er-exhibit-${anchor}`);
      if (el) {
        el.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }
      pendingAnchorRef.current = null;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeChapter]);

  const selectSource = (pref: 'live' | 'fixture') => {
    clearReactiveState();
    setActiveDynamicSectionId(null);
    setSourcePreference(pref);
  };

  const isLoading = useFixtureMode
    ? receiptQuery.isLoading || fixtureBundleQuery.isLoading
    : liveListQuery.isLoading || liveBundleQuery.isLoading;

  const knobsQuery = useBacktestKnobs(useFixtureMode);
  const abandonMutation = useAbandonBacktestJob();
  const resubmitMutation = useResubmitBacktestWithLineage();

  const trialsCount: number | null =
    bundle?.holdoutStatus?.cumulative_trials ??
    bundle?.receiptStrategy?.dsr_trials ??
    null;
  const defaultTrialsN = trialsCount ?? 37;

  const setScenario = useCallback(
    (updater: Partial<ScenarioState> | ((prev: ScenarioState) => ScenarioState)) => {
      setScenarioState((prev) =>
        typeof updater === 'function' ? updater(prev) : { ...prev, ...updater },
      );
    },
    [],
  );

  const resetScenario = useCallback(() => {
    setScenarioState(DEFAULT_SCENARIO_STATE);
  }, []);

  const openGlossary = useCallback((termKey?: string) => {
    setGlossaryFocusKey(termKey ?? null);
    setGlossaryOpen(true);
  }, []);

  const scenarioContextValue = useMemo<EquityReportScenarioContextValue>(
    () => ({
      scenario,
      isModified: isScenarioModified(scenario, defaultTrialsN),
      defaultTrialsN,
      setScenario,
      resetScenario,
      evidenceMode: viewMode === 'evidence',
      navigateToCollateral,
      openGlossary,
    }),
    [scenario, defaultTrialsN, setScenario, resetScenario, viewMode, navigateToCollateral, openGlossary],
  );

  const jitSectionsRef = useRef<JitReportSectionSpec[]>(jitSections);
  jitSectionsRef.current = jitSections;
  const [liveJitHydrated, setLiveJitHydrated] = useState(false);

  // Hydrate JIT sections: Live API (`GET /api/backtest/{jobId}/jit-sections`) when in Live mode,
  // preserving `localStorage` fallback in Fixture mode or if Live JIT endpoint is unavailable.
  const activeLiveJobId =
    !useFixtureMode && bundle?.dataSource === 'live' ? bundle.summary.job_id : null;

  useEffect(() => {
    if (!activeLiveJobId) {
      setLiveJitHydrated(false);
      setJitSections(loadPinnedJitSections());
      return;
    }

    let cancelled = false;
    void (async () => {
      const remote = await fetchLiveJitSections(activeLiveJobId);
      if (cancelled) return;
      if (remote !== null) {
        setLiveJitHydrated(true);
        setJitSections(remote);
      } else {
        setLiveJitHydrated(false);
        setJitSections(loadPinnedJitSections());
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeLiveJobId]);

  // Persist pinned local/fixture JIT sections to localStorage (never clobbering with Live DB rows)
  useEffect(() => {
    if (!activeLiveJobId || !liveJitHydrated) {
      savePinnedJitSections(jitSections.filter((s) => s.source !== 'live_api'));
    }
  }, [jitSections, activeLiveJobId, liveJitHydrated]);

  const savedSectionIds = useMemo(
    () => new Set(jitSections.map((s) => s.id)),
    [jitSections],
  );
  const pinnedSectionIds = useMemo(
    () => new Set(jitSections.filter((s) => s.pinned).map((s) => s.id)),
    [jitSections],
  );

  const upsertJitSection = useCallback(
    (
      spec: JitReportSectionSpec,
      patch?: Partial<Pick<JitReportSectionSpec, 'pinned' | 'poppedOut'>>,
    ) => {
      setJitSections((prev) => {
        const existing = prev.find((item) => item.id === spec.id);
        const merged: JitReportSectionSpec = existing
          ? { ...existing, ...spec, ...patch }
          : { ...spec, ...patch };
        return [merged, ...prev.filter((item) => item.id !== spec.id)];
      });
    },
    [],
  );

  const handleTogglePinById = useCallback(
    (sectionId: string) => {
      const target = jitSectionsRef.current.find((s) => s.id === sectionId);
      if (!target) return;
      const nextPinned = !target.pinned;
      setJitSections((prev) =>
        prev.map((s) => (s.id === sectionId ? { ...s, pinned: nextPinned } : s)),
      );
      if (activeLiveJobId && target.source === 'live_api') {
        void patchLiveJitSection(activeLiveJobId, sectionId, { pinned: nextPinned });
      }
    },
    [activeLiveJobId],
  );

  const handlePinFromDrawer = useCallback(
    (spec: JitReportSectionSpec) => {
      const existing = jitSectionsRef.current.find((item) => item.id === spec.id);
      const nextPinned = existing ? !existing.pinned : true;
      setJitSections((prev) => {
        const cur = prev.find((item) => item.id === spec.id);
        if (cur) {
          return prev.map((s) =>
            s.id === spec.id ? { ...s, pinned: nextPinned } : s,
          );
        }
        return [{ ...spec, pinned: nextPinned }, ...prev];
      });
      if (activeLiveJobId && (existing?.source ?? spec.source) === 'live_api') {
        void patchLiveJitSection(activeLiveJobId, spec.id, { pinned: nextPinned });
      }
    },
    [activeLiveJobId],
  );

  const handleTogglePopOutById = useCallback(
    (sectionId: string) => {
      const target = jitSectionsRef.current.find((s) => s.id === sectionId);
      if (!target) return;
      const nextPopped = !target.poppedOut;
      if (nextPopped) {
        setActiveDynamicSectionId(sectionId);
      } else {
        setActiveDynamicSectionId((cur) => (cur === sectionId ? null : cur));
        setActiveChapter(target.chapterScope);
      }
      setJitSections((prev) =>
        prev.map((s) =>
          s.id === sectionId ? { ...s, poppedOut: nextPopped } : s,
        ),
      );
      if (activeLiveJobId && target.source === 'live_api') {
        void patchLiveJitSection(activeLiveJobId, sectionId, { popped_out: nextPopped });
      }
    },
    [activeLiveJobId],
  );

  const handlePopOutFromDrawer = useCallback(
    (spec: JitReportSectionSpec) => {
      upsertJitSection(spec, { poppedOut: true });
      setActiveDynamicSectionId(spec.id);
      if (activeLiveJobId && spec.source === 'live_api') {
        void patchLiveJitSection(activeLiveJobId, spec.id, { popped_out: true });
      }
    },
    [upsertJitSection, activeLiveJobId],
  );

  const handleRemoveJitSection = useCallback(
    (sectionId: string) => {
      const target = jitSectionsRef.current.find((s) => s.id === sectionId);
      setJitSections((prev) => prev.filter((s) => s.id !== sectionId));
      setActiveDynamicSectionId((cur) => (cur === sectionId ? null : cur));
      if (activeLiveJobId && target?.source === 'live_api') {
        void deleteLiveJitSection(activeLiveJobId, sectionId);
      }
    },
    [activeLiveJobId],
  );

  const handleChapterJitSubmit = useCallback(
    async (question: string) => {
      if (!bundle) return;
      setChapterJitLoading(true);
      try {
        const result = await queryJitSection({
          mode: bundle.dataSource,
          jobId: bundle.summary.job_id,
          question,
          chapterScope: activeChapter,
          bundle,
          peerBundles,
        });
        setActiveDynamicSectionId(null);
        upsertJitSection(result, { poppedOut: false });
        setPendingFocusJitId(result.id);
      } finally {
        setChapterJitLoading(false);
      }
    },
    [bundle, activeChapter, peerBundles, upsertJitSection],
  );

  // Scroll & focus newly submitted dynamic section inside the active chapter
  useEffect(() => {
    if (!pendingFocusJitId || typeof document === 'undefined') return undefined;
    const raf = window.requestAnimationFrame(() => {
      const candidates = document.querySelectorAll<HTMLElement>('[data-jit-section-id]');
      const match = Array.from(candidates).find(
        (el) => el.getAttribute('data-jit-section-id') === pendingFocusJitId,
      );
      if (match) {
        match.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        match.focus?.({ preventScroll: true });
      }
      setPendingFocusJitId(null);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingFocusJitId, jitSections, activeChapter]);

  // Accessible focus restore when closing mobile chapter navigation drawer
  useEffect(() => {
    if (!mobileNavOpen && wasMobileNavOpenRef.current) {
      mobileNavTriggerRef.current?.focus();
    }
    wasMobileNavOpenRef.current = mobileNavOpen;
  }, [mobileNavOpen]);

  // Accessible focus restore when dismissing mobile Ask Ch. X sheet without submitting
  useEffect(() => {
    if (!mobileAskOpen && wasMobileAskOpenRef.current) {
      if (mobileAskSubmittedRef.current) {
        mobileAskSubmittedRef.current = false;
      } else {
        mobileAskTriggerRef.current?.focus();
      }
    }
    wasMobileAskOpenRef.current = mobileAskOpen;
  }, [mobileAskOpen]);

  const handleRequestTierB = useCallback(() => {
    setShortlistOpen(true);
  }, []);

  // Derived wall & chapter rail analytics
  const wallMetrics = useMemo(
    () => (bundle ? buildComputedWall(bundle) : []),
    [bundle],
  );

  const equitySeries = useMemo(() => extractEquitySeries(bundle), [bundle]);
  const drawdownSeries = useMemo(
    () => extractDrawdownSeries(equitySeries),
    [equitySeries],
  );

  const wallAnalytics = useMemo(() => {
    if (!bundle) return null;
    const p = bundle.passport;
    const bars = buildWeatherSeries(bundle.chartData);
    const regimeMetrics = computeRegimeMetrics(bundle.trades, p, bars);
    const regimeCounts = regimeMetrics.map((m) => m.nBars);
    const topRegime =
      [...regimeMetrics].sort((a, b) => b.nTrades - a.nTrades)[0] ?? null;
    const closed = closedTradesByExit(bundle.trades);
    const tradePnls = downsampleSeries(
      closed.map((t) => t.realized_pnl ?? 0),
      12,
    );
    const waterfall = computeCostWaterfall(bundle.trades);
    const maxDdPct = computeMeanCurveMaxDdPct(bundle.chartData);
    const gates = buildGateRows(bundle);
    const evGates = gates.filter((g) => g.group === 'evidence');
    const promoGates = gates.filter((g) => g.group === 'promotion');
    const evPassed = evGates.filter((g) => g.passed === true).length;
    const promoEval = promoGates.filter((g) => g.passed !== null).length;
    const shActiveCount = SH_CAPABILITIES.filter((c) => c.status === 'active').length;
    const rets = dailyReturns(bundle.chartData);
    const rollingSlices: number[] = [];
    if (rets.length >= 12) {
      const bucketSize = Math.max(1, Math.floor(rets.length / 10));
      for (let i = 0; i < 10; i++) {
        const slice = rets.slice(i * bucketSize, (i + 1) * bucketSize);
        if (slice.length > 0) {
          rollingSlices.push(
            slice.reduce((acc, r) => acc + r.value, 0) * 100,
          );
        }
      }
    }

    const totalCostUsd = waterfall
      ? waterfall.tier0Usd + waterfall.tier1Usd + waterfall.tier2Usd + waterfall.borrowUsd
      : 0;

    return {
      regimeCounts,
      topRegime,
      closedCount: closed.length,
      tradePnls,
      waterfall,
      totalCostUsd,
      maxDdPct,
      evPassed,
      evTotal: evGates.length,
      promoEval,
      promoTotal: promoGates.length,
      shActiveCount,
      barsCount: bars.length,
      rollingSlices,
      sharpeDist: p?.sharpe_distribution ?? [],
    };
  }, [bundle]);

  const railMetrics = useMemo<Record<ReportChapterId, string>>(() => {
    if (!bundle || !wallAnalytics) {
      return {
        0: '—',
        1: '—',
        2: '—',
        3: '—',
        4: '—',
        5: '—',
        6: '—',
        7: '—',
        8: '—',
      };
    }
    const p = bundle.passport;
    const sr = p?.sharpe_mean ?? bundle.summary.sharpe_ratio;
    const stratCount = useFixtureMode
      ? Math.max(1, fixtureStrategies.length)
      : Math.max(1, completedLive.length);
    return {
      0: `${stratCount} ${stratCount === 1 ? 'run' : 'runs'}`,
      1: `Sharpe ${fmtNum(sr, 2)}`,
      2: `${wallAnalytics.closedCount} trades`,
      3: wallAnalytics.topRegime ? wallAnalytics.topRegime.name : '4 regimes',
      4: `DSR ${fmtNum(p?.dsr, 2)}`,
      5: p ? `${p.backtest_cost_pct_per_trade.toFixed(2)}%` : '—',
      6:
        wallAnalytics.maxDdPct != null
          ? `-${wallAnalytics.maxDdPct.toFixed(1)}%`
          : '—',
      7: `${wallAnalytics.barsCount} bars`,
      8: `${wallAnalytics.promoEval}/${wallAnalytics.promoTotal} gates`,
    };
  }, [bundle, wallAnalytics, useFixtureMode, fixtureStrategies.length, completedLive.length]);

  const dynamicRailSections = useMemo(
    () => jitSections.filter((s) => s.poppedOut || s.pinned),
    [jitSections],
  );

  const activeDynamicSection = useMemo(
    () =>
      activeDynamicSectionId
        ? jitSections.find((s) => s.id === activeDynamicSectionId) ?? null
        : null,
    [activeDynamicSectionId, jitSections],
  );

  const activeChapterInlineSections = useMemo(
    () =>
      jitSections.filter(
        (s) => s.chapterScope === activeChapter && !s.poppedOut,
      ),
    [jitSections, activeChapter],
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
        <div className="er-container py-10 space-y-6">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-6 w-full" />
          <div className="grid grid-cols-1 md:grid-cols-4 gap-px bg-hairline border-y border-hairline">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-28 w-full rounded-none" />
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
          className="er-container py-16 space-y-4"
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
                className="font-mono text-xs text-text underline underline-offset-4 hover:text-mint cursor-pointer"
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

  // Build 8 clickable chapter story cards for the Library Wall (Ch. 1..8)
  const chapterStoryCards = (() => {
    const byId = new Map(wallMetrics.map((m) => [m.id, m]));
    const p = bundle.passport;
    const sharpeTile = byId.get('wall_sharpe');
    const dsrTile = byId.get('wall_dsr');
    const holdoutTile = byId.get('wall_holdout');
    const pnlTile = byId.get('wall_pnl');
    const fragilityTile = byId.get('wall_fragility');
    const costTile = byId.get('wall_cost');
    const evidenceTile = byId.get('wall_evidence');
    const promoTile = byId.get('wall_promotion');

    return [
      {
        chapterId: 1 as ReportChapterId,
        termKey: 'sharpe',
        label: sharpeTile?.label ?? 'Mean CPCV Path Sharpe',
        value: sharpeTile?.value ?? fmtNum(p?.sharpe_mean, 2),
        sub: sharpeTile?.sub ?? `${trustState} · ${promotionStatus}`,
        tone: sharpeTile?.tone ?? 'neutral',
        lensId: sharpeTile?.lensId ?? 'ch1.verdict',
        visual: (
          <MiniLineSpark
            values={equitySeries}
            stroke={
              (p?.sharpe_mean ?? 0) >= 0.5 ? 'var(--mint)' : 'var(--mint-3)'
            }
          />
        ),
      },
      {
        chapterId: 2 as ReportChapterId,
        termKey: 'pnl',
        label: 'Discovery Net Profit & Loss (P&L)',
        value: pnlTile?.value ?? fmtUsd(0, true),
        sub:
          pnlTile?.sub ??
          `${wallAnalytics?.closedCount ?? 0} trades · ${p?.strategy_class ?? 'Equity'}`,
        tone: pnlTile?.tone ?? 'neutral',
        lensId: 'ch2.strategy_dna',
        visual: (
          <MiniBarSpark values={wallAnalytics?.tradePnls ?? []} />
        ),
      },
      {
        chapterId: 3 as ReportChapterId,
        termKey: 'market_regime',
        label: 'Market Volatility Regimes',
        value: wallAnalytics?.topRegime?.name ?? '4 Regimes',
        sub: wallAnalytics?.topRegime
          ? `${wallAnalytics.topRegime.nTrades} trades in ${wallAnalytics.topRegime.name} · ${wallAnalytics.barsCount} sessions`
          : 'v2.5 Shadow (Research Preview — Not Live Trading Authority)',
        tone: 'neutral' as const,
        lensId: 'ch3.regime_series',
        visual: (
          <div className="pt-2 pb-1">
            <MiniRegimeStrip counts={wallAnalytics?.regimeCounts ?? [0, 0, 0, 0]} />
          </div>
        ),
      },
      {
        chapterId: 4 as ReportChapterId,
        termKey: 'dsr',
        label: 'Deflated Sharpe Ratio (DSR)',
        value: dsrTile?.value ?? fmtNum(p?.dsr, 3),
        sub:
          dsrTile?.sub ??
          `Holdout Sharpe ${holdoutTile?.value ?? '—'} · ${trialsCount ?? '—'} trials`,
        tone: dsrTile?.tone ?? 'alert',
        lensId: 'ch4.surface',
        visual: (
          <MiniBarSpark
            values={
              wallAnalytics && wallAnalytics.sharpeDist.length > 0
                ? wallAnalytics.sharpeDist
                : [p?.sharpe_mean ?? 0]
            }
            positiveColor="var(--mint-3)"
          />
        ),
      },
      {
        chapterId: 5 as ReportChapterId,
        termKey: 'tier1_spread',
        label: costTile?.label ?? 'Round-Trip Cost Drag',
        value: costTile?.value ?? '—',
        sub:
          fragilityTile?.sub ??
          `Excluding best trade: ${fragilityTile?.value ?? '—'}`,
        tone: fragilityTile?.tone ?? 'neutral',
        lensId: 'ch5.cost_waterfall',
        visual: (
          <MiniBarSpark
            values={
              wallAnalytics?.waterfall
                ? [
                    wallAnalytics.waterfall.grossUsd,
                    -wallAnalytics.totalCostUsd,
                    wallAnalytics.waterfall.netUsd,
                  ]
                : []
            }
          />
        ),
      },
      {
        chapterId: 6 as ReportChapterId,
        termKey: 'max_drawdown',
        label: 'Max Drawdown & Position Size',
        value:
          wallAnalytics?.maxDdPct != null
            ? `-${wallAnalytics.maxDdPct.toFixed(1)}%`
            : '—',
        sub: `Holdout Sharpe ${holdoutTile?.value ?? '—'} · $100K baseline`,
        tone:
          (wallAnalytics?.maxDdPct ?? 0) > 12
            ? ('alert' as const)
            : (wallAnalytics?.maxDdPct ?? 0) > 6
              ? ('warn' as const)
              : ('mint' as const),
        lensId: 'ch6.capital_scaling',
        visual: (
          <MiniLineSpark
            values={drawdownSeries}
            stroke="var(--warn)"
          />
        ),
      },
      {
        chapterId: 7 as ReportChapterId,
        termKey: 'circuit_breaker_counterfactual',
        label: 'Live Bot Guardrails',
        value: `${wallAnalytics?.shActiveCount ?? 5} Active Safeguards`,
        sub: `${wallAnalytics?.barsCount ?? 0} replay sessions · Permanent latch`,
        tone: 'neutral' as const,
        lensId: 'ch7.monitors',
        visual: (
          <MiniBarSpark
            values={wallAnalytics?.rollingSlices ?? []}
            positiveColor="var(--mint-3)"
            negativeColor="var(--warn)"
          />
        ),
      },
      {
        chapterId: 8 as ReportChapterId,
        termKey: 'promotion_gates',
        label: promoTile?.label ?? 'Promotion Gates',
        value: promoTile?.value ?? '0 / 9 eval',
        sub: `Discovery Evidence ${evidenceTile?.value ?? '—'} · ${promotionStatus}`,
        tone: evidenceTile?.tone ?? 'neutral',
        lensId: 'ch8.delta_packet',
        visual: (
          <MiniBarSpark
            values={[
              wallAnalytics?.evPassed ?? 0,
              -((wallAnalytics?.evTotal ?? 10) - (wallAnalytics?.evPassed ?? 0)),
              wallAnalytics?.promoEval ?? 0,
            ]}
            positiveColor="var(--mint)"
            negativeColor="var(--warn)"
          />
        ),
      },
    ];
  })();

  // Strategy comparison items (2 or 3+ strategies in fixture mode, or completed live runs)
  const comparisonStrategies = useFixtureMode
    ? fixtureStrategies.map((s) => {
        const loaded = loadedFixtureBundlesById.get(s.strategy_id) ?? null;
        const eq = extractEquitySeries(loaded);
        const maxDd =
          (loaded ? computeMeanCurveMaxDdPct(loaded.chartData) : null) ??
          s.max_drawdown_pct ??
          null;
        return {
          key: s.strategy_id,
          id: s.strategy_id,
          title: conciseStrategyTitle(
            s.strategy_id,
            loaded?.summary.strategy_name ?? s.strategy_name,
          ),
          ticker: loaded?.summary.ticker ?? receiptQuery.data?.ticker ?? 'AAPL',
          sharpe: loaded?.passport?.sharpe_mean ?? s.mean_sharpe,
          maxDd,
          trades: loaded?.trades.length ?? s.disc_trades,
          dsr: loaded?.passport?.dsr ?? s.dsr,
          equity: eq,
          isActive: s.strategy_id === selectedFixtureId,
          onSelect: () => {
            clearReactiveState();
            setActiveDynamicSectionId(null);
            setSelectedFixtureId(s.strategy_id);
          },
        };
      })
    : completedLive.slice(0, 6).map((j) => {
        const isActive = j.job_id === selectedLiveJobId;
        const loaded = isActive ? bundle : null;
        return {
          key: j.job_id,
          id: j.strategy_id,
          title: conciseStrategyTitle(j.strategy_id, j.strategy_name),
          ticker: j.ticker,
          sharpe: j.sharpe_ratio ?? null,
          maxDd: loaded ? computeMeanCurveMaxDdPct(loaded.chartData) : null,
          trades: loaded ? loaded.trades.length : null,
          dsr: loaded?.passport?.dsr ?? null,
          equity: extractEquitySeries(loaded),
          isActive,
          onSelect: () => {
            clearReactiveState();
            setActiveDynamicSectionId(null);
            setSelectedLiveJobId(j.job_id);
          },
        };
      });

  const activeChapterMeta =
    REPORT_CHAPTERS.find((c) => c.id === activeChapter) ?? REPORT_CHAPTERS[0];

  return (
    <EquityReportScenarioProvider value={scenarioContextValue}>
      <div
        className="er-paper min-h-full flex flex-col"
        data-er-theme={paperTheme}
      >
        {/* Sticky Fluid Editorial Topbar */}
        <header className="er-sticky-topbar">
          <div className="er-container min-h-[48px] py-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            {/* Brand + Mobile Chapter Drawer Trigger + Strategy Selector */}
            <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1 min-w-0">
              <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                <button
                  ref={mobileNavTriggerRef}
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label="Open chapter navigation"
                  aria-expanded={mobileNavOpen}
                  aria-controls="er-mobile-chapter-drawer"
                  className="er-mobile-nav-btn border border-hairline-strong px-2 py-1 font-mono text-[11px] text-text hover:bg-surface-2 transition-colors cursor-pointer"
                >
                  <span aria-hidden="true">☰</span>
                  <span>Ch. {activeChapter}</span>
                </button>
                <Link
                  href="/insights"
                  aria-label="Back to classic Insights"
                  className="er-tap-target font-mono text-xs text-text-3 hover:text-text transition-colors px-1"
                >
                  ←
                </Link>
                <button
                  type="button"
                  onClick={() => selectChapter(0)}
                  className="er-tap-target font-display text-[18px] sm:text-[19px] leading-none tracking-[-0.01em] text-text hover:opacity-80 transition-opacity cursor-pointer"
                >
                  AlgoBrute Takes
                </button>
              </div>

              <span
                className="hidden sm:inline-block h-3.5 w-px bg-hairline-strong"
                aria-hidden="true"
              />

              <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                {useFixtureMode ? (
                  <Select
                    value={selectedFixtureId}
                    onValueChange={(val) => {
                      clearReactiveState();
                      setActiveDynamicSectionId(null);
                      setSelectedFixtureId(val);
                    }}
                  >
                    <SelectTrigger
                      id="equity-strategy-select"
                      className="h-8 sm:h-7 w-[178px] sm:w-[236px] lg:w-[250px] border-0 bg-transparent px-1.5 text-xs font-mono shadow-none hover:bg-surface-2 focus:ring-0"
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
                          {s.strategy_id} · Sharpe {s.mean_sharpe.toFixed(2)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Select
                    value={selectedLiveJobId ?? ''}
                    onValueChange={(val) => {
                      clearReactiveState();
                      setActiveDynamicSectionId(null);
                      setSelectedLiveJobId(val || null);
                    }}
                  >
                    <SelectTrigger
                      id="equity-strategy-select"
                      className="h-8 sm:h-7 w-[178px] sm:w-[236px] lg:w-[250px] border-0 bg-transparent px-1.5 text-xs font-mono shadow-none hover:bg-surface-2 focus:ring-0"
                      aria-label="Select strategy"
                    >
                      <SelectValue placeholder="Choose live backtest" />
                    </SelectTrigger>
                    <SelectContent>
                      {completedLive.map((j) => (
                        <SelectItem
                          key={j.job_id}
                          value={j.job_id}
                          className="text-xs font-mono"
                        >
                          {j.strategy_id} ({j.ticker})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>

            {/* Quiet Utility Toggles & Drawer Triggers */}
            <div className="er-topbar-controls flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1 font-mono text-[11px]">
              <div
                className="flex items-center gap-1.5"
                role="group"
                aria-label="Report view mode"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('story')}
                  aria-pressed={viewMode === 'story'}
                  className={`underline-offset-4 transition-colors cursor-pointer ${
                    viewMode === 'story'
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Story
                </button>
                <span className="text-hairline-strong" aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => setViewMode('evidence')}
                  aria-pressed={viewMode === 'evidence'}
                  className={`underline-offset-4 transition-colors cursor-pointer ${
                    viewMode === 'evidence'
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Evidence
                </button>
              </div>

              <div
                className="flex items-center gap-1.5"
                role="group"
                aria-label="Report paper theme"
              >
                <button
                  type="button"
                  onClick={() => setPaperTheme('paper')}
                  aria-pressed={paperTheme === 'paper'}
                  className={`underline-offset-4 transition-colors cursor-pointer ${
                    paperTheme === 'paper'
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Paper
                </button>
                <span className="text-hairline-strong" aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => setPaperTheme('charcoal')}
                  aria-pressed={paperTheme === 'charcoal'}
                  className={`underline-offset-4 transition-colors cursor-pointer ${
                    paperTheme === 'charcoal'
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Charcoal
                </button>
              </div>

              <div
                className="flex items-center gap-1.5"
                role="group"
                aria-label="Data source mode"
              >
                <button
                  type="button"
                  onClick={() => selectSource('live')}
                  aria-pressed={!useFixtureMode}
                  className={`underline-offset-4 transition-colors cursor-pointer ${
                    !useFixtureMode
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Live API
                </button>
                <span className="text-hairline-strong" aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => selectSource('fixture')}
                  aria-pressed={useFixtureMode}
                  className={`underline-offset-4 transition-colors cursor-pointer ${
                    useFixtureMode
                      ? 'text-text font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  AB-413 Fixtures
                </button>
              </div>

              <span
                className="hidden md:inline-block h-3.5 w-px bg-hairline-strong"
                aria-hidden="true"
              />

              <button
                type="button"
                onClick={() => setAskDrawerOpen(true)}
                className="text-text hover:text-mint underline underline-offset-4 transition-colors cursor-pointer"
              >
                Ask Report
              </button>

              <button
                type="button"
                onClick={() => openGlossary()}
                className="text-text-2 hover:text-text underline-offset-4 hover:underline transition-colors cursor-pointer"
              >
                Glossary
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-label="Reality Lens"
                  aria-checked={lensOn}
                  data-state={lensOn ? 'checked' : 'unchecked'}
                  onClick={() => setLensOn((v) => !v)}
                  className={`underline-offset-4 transition-colors cursor-pointer ${
                    lensOn
                      ? 'text-mint font-medium underline'
                      : 'text-text-2 hover:text-text'
                  }`}
                >
                  Reality Lens
                </button>
                <button
                  type="button"
                  onClick={() => openLens(DEFAULT_LENS_BY_CHAPTER[activeChapter])}
                  className="text-text-3 hover:text-text underline decoration-dotted underline-offset-4 cursor-pointer"
                  aria-label="Open Reality Lens inspector"
                >
                  Inspect
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShortlistOpen(true)}
                className="text-text-2 hover:text-text underline-offset-4 hover:underline transition-colors cursor-pointer"
              >
                Draft Shortlist
              </button>
            </div>
          </div>
        </header>

        {/* Body Layout: Fluid Multi-Device Grid with 248px Sticky Left Rail */}
        <div className="flex-1 w-full er-container py-5 sm:py-6">
          <div className="er-shell-grid">
            {/* Sticky Left Chapter Rail (248px desktop, collapsible tablet strip, slide-out drawer on phone) */}
            <aside className="er-rail pb-3 lg:pb-0">
              <div className="flex items-center justify-between lg:hidden pb-2">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-text-3">
                  Chapters · {activeChapterMeta.shortLabel}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileRailExpanded((v) => !v)}
                  className="font-mono text-[11px] text-text-2 hover:text-text cursor-pointer"
                >
                  {mobileRailExpanded ? 'Collapse' : 'Show chapters'}
                </button>
              </div>

              <nav
                aria-label="Equity report chapters"
                className={`${
                  mobileRailExpanded ? 'flex' : 'hidden lg:flex'
                } flex-row lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0`}
              >
                {REPORT_CHAPTERS.map((ch) => {
                  const isActive = !activeDynamicSection && activeChapter === ch.id;
                  const av = WATERCOLOR_AVATARS[ch.id];
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => selectChapter(ch.id)}
                      aria-label={ch.shortLabel}
                      aria-current={isActive ? 'page' : undefined}
                      className={`shrink-0 lg:w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors cursor-pointer border-b lg:border-b-0 ${
                        isActive
                          ? 'bg-surface-2 text-text border-text lg:border-transparent'
                          : 'text-text-2 hover:text-text hover:bg-surface-2/50 border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="er-avatar-frame w-6 h-6">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={av.imagePath}
                            alt=""
                            width={24}
                            height={24}
                            className="w-6 h-6 object-contain select-none"
                          />
                        </span>
                        <span
                          className={`text-[12.5px] truncate ${
                            isActive ? 'font-medium text-text' : 'text-text-2'
                          }`}
                        >
                          {ch.shortLabel}
                        </span>
                      </span>
                      <span className="hidden lg:inline font-mono text-[10px] tabular-nums text-text-3 shrink-0">
                        {railMetrics[ch.id]}
                      </span>
                    </button>
                  );
                })}
              </nav>

              {/* Pinned Left-Rail "Ask this Chapter" Composer (immediately below 0–8 chapters, above Dynamic Sections) */}
              <div className="er-rail-ask-wrap">
                <ChapterJitComposer
                  variant="rail"
                  idPrefix="rail-jit-prompt"
                  chapterId={activeChapter}
                  chapterTitle={activeChapterMeta.title}
                  onSubmitQuestion={handleChapterJitSubmit}
                  loading={chapterJitLoading}
                  maxStarters={3}
                />
              </div>

              {/* Dynamic Sections sub-list (popped-out & pinned JIT analyses) */}
              {dynamicRailSections.length > 0 && (
                <div
                  className="mt-4 pt-4 border-t border-hairline space-y-1.5"
                  aria-label="Dynamic sections"
                >
                  <div className="px-2.5 font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                    Dynamic Sections ({dynamicRailSections.length})
                  </div>
                  <div className="flex flex-row lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
                    {dynamicRailSections.map((sec) => {
                      const isTabActive = activeDynamicSection?.id === sec.id;
                      return (
                        <div
                          key={sec.id}
                          className={`shrink-0 lg:w-full flex items-center justify-between gap-2 px-2.5 py-1.5 transition-colors ${
                            isTabActive
                              ? 'bg-surface-2 text-text'
                              : 'text-text-2 hover:bg-surface-2/50 hover:text-text'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setActiveDynamicSectionId(sec.id)}
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="text-xs truncate text-text">
                              {sec.title}
                            </div>
                            <div className="font-mono text-[10px] text-text-3 truncate">
                              Ch {sec.chapterScope}
                              {sec.pinned ? ' · Pinned' : ''}
                              {sec.poppedOut ? ' · Tab' : ''}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveJitSection(sec.id)}
                            aria-label={`Remove dynamic section ${sec.title}`}
                            className="font-mono text-[11px] text-text-3 hover:text-alert px-1 cursor-pointer shrink-0"
                          >
                            ×
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </aside>

            {/* Main Content Column */}
            <section
              aria-label="Equity report chapter content"
              className="min-w-0 space-y-7 pb-10"
            >
              {/* Quiet Editorial Document Title & Trust Provenance Strip */}
              <div className="space-y-1.5 border-b border-hairline pb-4">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[11px] text-text-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {useFixtureMode && <span>Fixture Preview · AB-413</span>}
                    {useFixtureMode && <span aria-hidden="true">·</span>}
                    <span data-testid="trust-pill">
                      {trustState} · {promotionStatus}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span data-testid="holdout-badge">
                      {holdoutBadge} ·{' '}
                      {trialsCount != null ? `${trialsCount} trials` : '— trials'}
                    </span>
                  </div>

                  <span className="text-text-3">
                    {bundle.summary.ticker} · {bundle.summary.start_date} →{' '}
                    {bundle.summary.end_date} · job {bundle.summary.job_id.slice(0, 8)}
                    {bundle.passport
                      ? ` · v${bundle.passport.passport_version}`
                      : ''}
                  </span>
                </div>

                <h1
                  className={`font-display font-normal tracking-[-0.02em] text-text text-balance ${
                    activeChapter === 0 && !activeDynamicSection
                      ? 'text-[34px] sm:text-[40px] leading-[1.1]'
                      : 'text-[22px] sm:text-[24px] leading-[1.2] text-text-2'
                  }`}
                >
                  {bundle.summary.strategy_name ?? bundle.summary.strategy_id}
                </h1>
              </div>

              {/* Popped-out Dynamic Section Tab View */}
              {activeDynamicSection ? (
                <div
                  className="space-y-4"
                  data-testid="dynamic-jit-tab-view"
                >
                  <div className="flex items-center justify-between gap-3 font-mono text-[11px] text-text-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = activeDynamicSection.chapterScope;
                        setActiveDynamicSectionId(null);
                        setActiveChapter(target);
                      }}
                      className="hover:text-text underline underline-offset-4 cursor-pointer"
                    >
                      ← Back to Chapter {activeDynamicSection.chapterScope}
                    </button>
                    <span className="text-text-3">
                      Dynamic Analysis Tab
                    </span>
                  </div>

                  <JitLayoutEngine
                    section={activeDynamicSection}
                    onTogglePin={handleTogglePinById}
                    onTogglePopOut={handleTogglePopOutById}
                    onRemove={handleRemoveJitSection}
                    onRequestTierB={handleRequestTierB}
                  />
                </div>
              ) : (
                <>
                  {/* Chapter 0: Tiled Character & Strategy Library Wall */}
                  {activeChapter === 0 && (
                    <div className="space-y-8" data-testid="overview-wall">
                      {/* Frameless asymmetric editorial lead + Reading Notes */}
                      <EditorialAsymmetricSpread
                        ratio="58/42"
                        ruled
                        primary={
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                                Strategy Library & Report Wall
                              </span>
                              <LensLink
                                lensId="chrome.wall"
                                label="GREEN · T1"
                                lensOn={lensOn}
                                onInspect={openLens}
                              />
                            </div>
                            <h2 className="font-display text-[28px] sm:text-[32px] leading-[1.16] font-normal tracking-[-0.018em] text-text text-balance">
                              One strategy, eight verifiable chapters — zero black-box scores.
                            </h2>
                            <p className="er-prose">
                              Every figure below is computed directly from{' '}
                              {useFixtureMode
                                ? 'the AB-413 AAPL snapshot'
                                : 'your live backend job'}
                              . Open{' '}
                              <button
                                type="button"
                                onClick={() => selectChapter(1)}
                                className="text-text underline decoration-hairline-strong underline-offset-4 hover:decoration-text cursor-pointer"
                              >
                                Chapter 1 · The Take
                              </button>{' '}
                              for the verdict, or{' '}
                              <button
                                type="button"
                                onClick={() => setAskDrawerOpen(true)}
                                className="text-text underline decoration-hairline-strong underline-offset-4 hover:decoration-text cursor-pointer"
                              >
                                Ask Report
                              </button>{' '}
                              for an instant deterministic slice across any chapter.
                            </p>
                          </div>
                        }
                        secondary={
                          <Speed2NarrativePanel
                            bundle={bundle}
                            activeChapter={activeChapter}
                            viewMode={viewMode}
                            reactiveSummary={reactiveSummary}
                            deltaPacket={activeDeltaPacket}
                            lensOn={lensOn}
                            onInspectLens={openLens}
                          />
                        }
                      />

                      {/* Strategy Comparison Strip (2 or 3+ strategies) */}
                      {comparisonStrategies.length > 0 && (
                        <section
                          aria-label="Strategy comparison strip"
                          className="space-y-3"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                              Loaded Strategies ({comparisonStrategies.length})
                            </span>
                            <span className="font-mono text-[11px] text-text-3">
                              Select a strategy to switch active dossier
                            </span>
                          </div>

                          <EditorialBand
                            cols={comparisonStrategies.length >= 3 ? 3 : 2}
                            hairlineGrid
                          >
                            {comparisonStrategies.map((item) => (
                              <button
                                key={item.key}
                                type="button"
                                onClick={item.onSelect}
                                aria-pressed={item.isActive}
                                className={`p-4 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3 ${
                                  item.isActive
                                    ? 'bg-surface-2/75'
                                    : 'bg-surface hover:bg-surface-2/40'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="font-display text-lg leading-snug text-text truncate">
                                      {item.title}
                                    </div>
                                    <div className="font-mono text-[10.5px] text-text-3 truncate">
                                      {item.id} · {item.ticker}
                                    </div>
                                  </div>
                                  {item.isActive && (
                                    <span className="font-mono text-[10.5px] uppercase tracking-[0.05em] text-mint shrink-0">
                                      Active
                                    </span>
                                  )}
                                </div>

                                <MiniLineSpark
                                  values={item.equity}
                                  stroke={
                                    item.isActive ? 'var(--mint)' : 'var(--mint-3)'
                                  }
                                />

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-hairline font-mono text-[11px] tabular-nums">
                                  <div>
                                    <div className="text-[9.5px] uppercase text-text-3">
                                      Sharpe Ratio
                                    </div>
                                    <div className="text-text font-medium">
                                      {fmtNum(item.sharpe, 2)}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[9.5px] uppercase text-text-3">
                                      Max Drawdown
                                    </div>
                                    <div className="text-text">
                                      {item.maxDd != null
                                        ? `-${item.maxDd.toFixed(1)}%`
                                        : '—'}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[9.5px] uppercase text-text-3">
                                      Trades
                                    </div>
                                    <div className="text-text">
                                      {item.trades ?? '—'}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[9.5px] uppercase text-text-3">
                                      Deflated Sharpe
                                    </div>
                                    <div
                                      className={
                                        item.dsr != null && item.dsr >= 0.5
                                          ? 'text-mint'
                                          : 'text-alert'
                                      }
                                    >
                                      {fmtNum(item.dsr, 3)}
                                    </div>
                                  </div>
                                </div>
                              </button>
                            ))}
                          </EditorialBand>
                        </section>
                      )}

                      {/* 8 Clickable Watercolor Character Chapter Story Cards */}
                      <section className="space-y-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                            Chapters 1–8 · Computed-Answer Story Wall
                          </span>
                          <span className="font-mono text-[11px] text-text-3">
                            Click any card to read the chapter
                          </span>
                        </div>

                        <EditorialBand
                          cols={4}
                          hairlineGrid
                          ariaLabel="Computed answer wall"
                        >
                          {chapterStoryCards.map((card) => {
                            const chMeta =
                              REPORT_CHAPTERS.find((c) => c.id === card.chapterId) ??
                              REPORT_CHAPTERS[card.chapterId];
                            const avatar = WATERCOLOR_AVATARS[card.chapterId];
                            const valueColor =
                              card.tone === 'mint'
                                ? 'text-mint'
                                : card.tone === 'warn'
                                  ? 'text-warn'
                                  : card.tone === 'alert'
                                    ? 'text-alert'
                                    : 'text-text';

                            return (
                              <div
                                key={card.chapterId}
                                className="bg-surface hover:bg-surface-2/45 transition-colors flex flex-col justify-between"
                              >
                                <div className="px-4 pt-3.5 flex items-center justify-between gap-2">
                                  <span className="font-mono text-[10.5px] uppercase tracking-[0.05em] text-text-3 inline-flex items-baseline gap-1.5">
                                    <span>Ch. {card.chapterId} · {chMeta.title}</span>
                                    <GlossaryTerm
                                      termKey={card.termKey}
                                      iconOnly
                                      liveValue={card.value}
                                    />
                                  </span>
                                  <LensLink
                                    lensId={card.lensId}
                                    label="Source"
                                    lensOn={lensOn}
                                    onInspect={openLens}
                                  />
                                </div>

                                <button
                                  type="button"
                                  onClick={() => selectChapter(card.chapterId)}
                                  aria-label={`Open Chapter ${card.chapterId}: ${chMeta.title}`}
                                  className="flex-1 p-4 pt-2.5 text-left flex flex-col justify-between gap-3 cursor-pointer group focus:outline-none focus-visible:bg-surface-2/60"
                                >
                                  <div className="flex items-start gap-3">
                                    <div className="er-avatar-frame w-[76px] h-[76px]">
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={avatar.imagePath}
                                        alt={avatar.alt}
                                        width={76}
                                        height={76}
                                        className="w-[76px] h-[76px] object-contain select-none"
                                      />
                                    </div>
                                    <div className="min-w-0 flex-1 space-y-1">
                                      <div className="font-display italic text-[15px] leading-snug text-text group-hover:underline underline-offset-4 decoration-hairline-strong">
                                        {avatar.question}
                                      </div>
                                      <div className="font-mono text-[10px] text-text-3">
                                        {avatar.characterName}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="space-y-1.5 pt-1 border-t border-hairline">
                                    <div className="flex items-baseline justify-between gap-2">
                                      <span className="text-[11px] text-text-2 truncate">
                                        {card.label}
                                      </span>
                                      <span
                                        className={`font-mono text-lg leading-tight font-medium tabular-nums shrink-0 ${valueColor}`}
                                      >
                                        {card.value}
                                      </span>
                                    </div>
                                    {card.visual}
                                    <div className="font-mono text-[10.5px] text-text-3 truncate">
                                      {card.sub}
                                    </div>
                                  </div>
                                </button>
                              </div>
                            );
                          })}
                        </EditorialBand>
                      </section>
                    </div>
                  )}

                  {/* Subtle inline Live API editorial commentary on Chapters 1–8 (no redundant fixture callout banner) */}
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
                      peerBundle={useFixtureMode ? primaryPeerBundle : null}
                      peerBundles={useFixtureMode ? peerBundles : []}
                      viewMode={viewMode}
                      lensOn={lensOn}
                      onInspectLens={openLens}
                      onPacketChange={setActiveDeltaPacket}
                    />
                  )}

                  {/* Per-Chapter Inline Dynamic JIT Analyses (populated from pinned Left-Rail or Mobile Ask Sheet) */}
                  {activeChapterInlineSections.length > 0 && (
                    <div
                      className="space-y-6 pt-2"
                      aria-label="Chapter dynamic analyses"
                    >
                      {activeChapterInlineSections.map((section) => (
                        <JitLayoutEngine
                          key={section.id}
                          section={section}
                          onTogglePin={handleTogglePinById}
                          onTogglePopOut={handleTogglePopOutById}
                          onRemove={handleRemoveJitSection}
                          onRequestTierB={handleRequestTierB}
                        />
                      ))}
                    </div>
                  )}

                  {/* Sequential Footer Nav below Chapters 1–8 (Ask composer now lives pinned in Left Rail / Mobile Dock) */}
                  {activeChapter !== 0 && (
                    <ChapterFooterNav
                      activeChapter={activeChapter}
                      onSelectChapter={selectChapter}
                    />
                  )}
                </>
              )}
            </section>
          </div>
        </div>

        {/* Sticky Bottom Dock: Mobile/Tablet "Ask Ch. X" Trigger + Quiet Scenario Bar */}
        <div className="er-bottom-dock">
          <div className="er-mobile-ask-dock">
            <button
              ref={mobileAskTriggerRef}
              type="button"
              onClick={() => setMobileAskOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={mobileAskOpen}
              data-testid="mobile-ask-trigger"
              className="er-mobile-ask-trigger"
            >
              <span className="truncate">
                Ask Ch. {activeChapter} · {activeChapterMeta.title}
              </span>
              <span className="shrink-0 opacity-80" aria-hidden="true">
                ↑
              </span>
            </button>
          </div>

          <ScenarioBar defaultTrialsN={defaultTrialsN} />
        </div>

        {/* Mobile Slide-Out Chapter Navigation Drawer (<= 767px) */}
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetContent
            id="er-mobile-chapter-drawer"
            side="left"
            role="dialog"
            aria-modal="true"
            showCloseButton={false}
            data-er-theme={paperTheme}
            data-testid="mobile-chapter-drawer"
            className="er-paper er-drawer-body w-[86vw] max-w-[320px] overflow-y-auto border-hairline-strong bg-surface text-text px-4 py-4"
          >
            <SheetHeader className="border-b border-hairline pb-3 px-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                    Equity Report Navigation
                  </div>
                  <SheetTitle className="font-display text-xl font-normal text-text">
                    Chapters 0–8
                  </SheetTitle>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Close chapter navigation"
                  className="er-drawer-action font-mono text-xs text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer px-2"
                >
                  Close ×
                </button>
              </div>
              <SheetDescription className="text-xs text-text-2">
                {bundle.summary.strategy_id} · {bundle.summary.ticker}
              </SheetDescription>
            </SheetHeader>

            <nav aria-label="Mobile chapter list" className="divide-y divide-hairline py-2">
              {REPORT_CHAPTERS.map((ch) => {
                const isActive = !activeDynamicSection && activeChapter === ch.id;
                const av = WATERCOLOR_AVATARS[ch.id];
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      selectChapter(ch.id);
                      setMobileNavOpen(false);
                    }}
                    aria-current={isActive ? 'page' : undefined}
                    className={`er-drawer-nav-btn w-full min-h-[44px] flex items-center justify-between gap-2.5 px-2 py-2 text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-surface-2 text-text font-medium'
                        : 'text-text-2 hover:bg-surface-2/50 hover:text-text'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="er-avatar-frame w-7 h-7">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={av.imagePath}
                          alt=""
                          width={28}
                          height={28}
                          className="w-7 h-7 object-contain select-none"
                        />
                      </span>
                      <span className="text-[13px] truncate">{ch.shortLabel}</span>
                    </span>
                    <span className="font-mono text-[10.5px] tabular-nums text-text-3 shrink-0">
                      {railMetrics[ch.id]}
                    </span>
                  </button>
                );
              })}
            </nav>

            {dynamicRailSections.length > 0 && (
              <div className="pt-3 border-t border-hairline space-y-1.5">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                  Dynamic Sections ({dynamicRailSections.length})
                </div>
                <div className="space-y-1">
                  {dynamicRailSections.map((sec) => (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => {
                        setActiveDynamicSectionId(sec.id);
                        setMobileNavOpen(false);
                      }}
                      className="er-drawer-nav-btn w-full min-h-[44px] flex items-center justify-between gap-2 px-2 py-1.5 text-left text-xs text-text-2 hover:bg-surface-2/50 hover:text-text cursor-pointer"
                    >
                      <span className="truncate text-text">{sec.title}</span>
                      <span className="font-mono text-[10px] text-text-3 shrink-0">
                        Ch {sec.chapterScope}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-3 mt-2 border-t border-hairline flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setMobileAskOpen(true);
                }}
                className="w-full min-h-[44px] px-3 py-2 bg-text text-bg font-mono text-xs text-left flex items-center justify-between cursor-pointer"
              >
                <span>Ask Ch. {activeChapter} · {activeChapterMeta.title}</span>
                <span aria-hidden="true">→</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  openGlossary();
                }}
                className="w-full min-h-[44px] px-2 font-mono text-xs text-text-2 hover:text-text text-left underline underline-offset-4 cursor-pointer"
              >
                Open Report Glossary
              </button>
            </div>
          </SheetContent>
        </Sheet>

        {/* Mobile / Tablet Bottom Sheet "Ask Ch. X" Composer (< 1024px) */}
        <Sheet open={mobileAskOpen} onOpenChange={setMobileAskOpen}>
          <SheetContent
            side="bottom"
            role="dialog"
            aria-modal="true"
            showCloseButton={false}
            data-er-theme={paperTheme}
            data-testid="mobile-ask-sheet"
            className="er-paper er-drawer-body max-h-[85vh] overflow-y-auto border-hairline-strong bg-surface text-text px-4 sm:px-6 py-4"
          >
            <SheetHeader className="border-b border-hairline pb-3 px-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                    {activeChapterMeta.shortLabel} · Grounded Analysis
                  </div>
                  <SheetTitle className="font-display text-2xl font-normal text-text">
                    Ask Ch. {activeChapter} · {activeChapterMeta.title}
                  </SheetTitle>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileAskOpen(false);
                      setAskDrawerOpen(true);
                    }}
                    className="er-drawer-action font-mono text-[11px] text-text-2 hover:text-text underline decoration-dotted underline-offset-4 cursor-pointer"
                  >
                    Full drawer →
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileAskOpen(false)}
                    aria-label="Close Ask this chapter sheet"
                    className="er-drawer-action font-mono text-xs text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer px-1"
                  >
                    Close ×
                  </button>
                </div>
              </div>
              <SheetDescription className="text-xs text-text-2">
                Appends an inline verified analysis directly into {activeChapterMeta.title}.
              </SheetDescription>
            </SheetHeader>

            <div className="py-4">
              <ChapterJitComposer
                variant="sheet"
                idPrefix="mobile-jit-prompt"
                chapterId={activeChapter}
                chapterTitle={activeChapterMeta.title}
                onSubmitQuestion={handleChapterJitSubmit}
                loading={chapterJitLoading}
                autoFocus
                onSubmitted={() => {
                  mobileAskSubmittedRef.current = true;
                  setMobileAskOpen(false);
                }}
              />
            </div>
          </SheetContent>
        </Sheet>

        {/* Slide-Over Drawers */}
        <AskReportDrawer
          open={askDrawerOpen}
          onOpenChange={setAskDrawerOpen}
          bundle={bundle}
          peerBundles={peerBundles}
          activeChapter={activeChapter}
          paperTheme={paperTheme}
          onAddToChapter={(sec) => upsertJitSection(sec, { poppedOut: false })}
          onPopOutToTab={handlePopOutFromDrawer}
          onPinSection={handlePinFromDrawer}
          onRequestTierB={handleRequestTierB}
          savedSectionIds={savedSectionIds}
          pinnedSectionIds={pinnedSectionIds}
        />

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

        <GlossaryDrawer
          open={glossaryOpen}
          onOpenChange={setGlossaryOpen}
          focusTermKey={glossaryFocusKey}
          paperTheme={paperTheme}
          onJumpToChapter={(ch) => {
            selectChapter(ch);
            setGlossaryOpen(false);
          }}
        />
      </div>
    </EquityReportScenarioProvider>
  );
}
