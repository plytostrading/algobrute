'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import {
  CAPITAL_STEPS,
  GLOSSARY_BY_KEY,
  GLOSSARY_CATEGORIES,
  WATERCOLOR_AVATARS,
  type GlossaryTerm as GlossaryEntry,
} from '@/lib/equityReportAnalytics';
import {
  buildChapterNarrative,
  type ChapterNarrativeSpec,
  type CollateralEdge,
  type NarrativeChapterId,
} from '@/lib/chapterNarrativeEngine';
import {
  fetchLiveChapterNarrative,
  mergeChapterNarrative,
} from '@/lib/equityReportApi';
import { REPORT_CHAPTERS } from '@/lib/speed1Prose';
import type { EquityReportBundle, ReportChapterId } from '@/types/equityReport';

export type EditorialTone = 'neutral' | 'warn' | 'alert';
export type StatusTone = 'good' | 'warn' | 'bad' | 'muted';

// ---------------------------------------------------------------------------
// Scenario State & Context (shared across Shell, ScenarioBar & Chapters)
// ---------------------------------------------------------------------------

export type ScenarioRegimeFilter =
  | 'all'
  | 'exclude_crisis'
  | 'exclude_stressed'
  | 'calm_normal_only';

export interface ScenarioState {
  /** Portfolio starting capital in USD (default $100,000). */
  capitalUsd: number;
  /** Regime slice filter (default 'all'). */
  regimeFilter: ScenarioRegimeFilter;
  /** Ex-post stop-loss preview % (null = strategy baseline / off). */
  stopLossPct: number | null;
  /** Ex-post entry/take-profit target preview % (null = strategy baseline / off). */
  targetPct: number | null;
  /** DSR cumulative trial count override N (null = use strategy receipt/holdout N). */
  trialsN: number | null;
  /** Cost / stress shock multiplier (default 1.0 = baseline). */
  shockMult: number;
  /** Drop top 3 winning trades to test outlier concentration (default false). */
  dropTop3: boolean;
}

export const DEFAULT_SCENARIO_STATE: ScenarioState = {
  capitalUsd: 100_000,
  regimeFilter: 'all',
  stopLossPct: null,
  targetPct: null,
  trialsN: null,
  shockMult: 1.0,
  dropTop3: false,
};

export function isScenarioModified(
  state: ScenarioState,
  defaultTrialsN: number | null = null,
): boolean {
  return (
    state.capitalUsd !== DEFAULT_SCENARIO_STATE.capitalUsd ||
    state.regimeFilter !== DEFAULT_SCENARIO_STATE.regimeFilter ||
    state.stopLossPct !== null ||
    state.targetPct !== null ||
    (state.trialsN !== null && state.trialsN !== defaultTrialsN) ||
    Math.abs(state.shockMult - DEFAULT_SCENARIO_STATE.shockMult) > 1e-9 ||
    state.dropTop3 !== DEFAULT_SCENARIO_STATE.dropTop3
  );
}

export interface EquityReportScenarioContextValue {
  scenario: ScenarioState;
  isModified: boolean;
  defaultTrialsN: number;
  setScenario: (
    updater: Partial<ScenarioState> | ((prev: ScenarioState) => ScenarioState),
  ) => void;
  resetScenario: () => void;
  evidenceMode: boolean;
  /** Optional chapter/exhibit anchor navigator wired by EquityReportShell for self-referential collateral jumps. */
  navigateToCollateral?: (targetChapter: ReportChapterId, targetAnchor?: string) => void;
  /** Optional glossary slide-over opener wired by EquityReportShell for deep concept lookup. */
  openGlossary?: (termKey?: string) => void;
}

const NOOP_SCENARIO_CONTEXT: EquityReportScenarioContextValue = {
  scenario: DEFAULT_SCENARIO_STATE,
  isModified: false,
  defaultTrialsN: 37,
  setScenario: () => {},
  resetScenario: () => {},
  evidenceMode: false,
  navigateToCollateral: undefined,
  openGlossary: undefined,
};

export const EquityReportScenarioContext =
  createContext<EquityReportScenarioContextValue>(NOOP_SCENARIO_CONTEXT);

export function EquityReportScenarioProvider({
  value,
  children,
}: {
  value: EquityReportScenarioContextValue;
  children: ReactNode;
}) {
  return (
    <EquityReportScenarioContext.Provider value={value}>
      {children}
    </EquityReportScenarioContext.Provider>
  );
}

export function useEquityReportScenario(): EquityReportScenarioContextValue {
  return useContext(EquityReportScenarioContext);
}

// ---------------------------------------------------------------------------
// Existing Warm Paper Editorial Primitives (Preserved Backward-Compatibly)
// ---------------------------------------------------------------------------

/**
 * Quiet dotted-underline provenance link. Renders nothing when Reality Lens is OFF.
 * Replaces pill badges and Eye icons throughout the Equity Report.
 */
export function LensLink({
  lensId,
  label,
  lensOn,
  onInspect,
  className = '',
}: {
  lensId: string;
  label: string;
  lensOn: boolean;
  onInspect: (id: string) => void;
  className?: string;
}) {
  if (!lensOn) return null;
  return (
    <button
      type="button"
      onClick={() => onInspect(lensId)}
      className={`font-mono text-[11px] text-text-2 underline decoration-dotted underline-offset-4 hover:text-text transition-colors shrink-0 ${className}`}
    >
      {label}
    </button>
  );
}

/**
 * Plain inline status text using color strictly for semantic meaning.
 * Zero pill, zero border, zero background fill.
 */
export function StatusWord({
  tone = 'muted',
  children,
  className = '',
}: {
  tone?: StatusTone;
  children: ReactNode;
  className?: string;
}) {
  const toneClass =
    tone === 'good'
      ? 'text-mint'
      : tone === 'warn'
        ? 'text-warn'
        : tone === 'bad'
          ? 'text-alert'
          : 'text-text-2';

  return (
    <span
      className={`font-mono text-[11px] font-medium whitespace-nowrap ${toneClass} ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * Plain typographic caveat or explanatory note.
 * Zero background box, zero border, zero left-margin bar, zero icon.
 */
export function EditorialNote({
  label,
  tone = 'neutral',
  children,
  className = '',
}: {
  label?: string;
  tone?: EditorialTone;
  children: ReactNode;
  className?: string;
}) {
  const labelColor =
    tone === 'warn'
      ? 'text-warn'
      : tone === 'alert'
        ? 'text-alert'
        : 'text-text';

  return (
    <p className={`text-xs leading-relaxed text-text-2 ${className}`}>
      {label && (
        <>
          <span className={`font-medium ${labelColor}`}>{label}</span>{' '}
        </>
      )}
      {children}
    </p>
  );
}

/**
 * Frameless chapter lead header: eyebrow metadata, serif headline, one calm prose paragraph.
 */
export function ChapterLead({
  eyebrow,
  headline,
  narrative,
  meta,
  lens,
  evidenceStrip,
  children,
  className = '',
}: {
  eyebrow: string;
  headline: string;
  narrative: string;
  meta?: ReactNode;
  lens?: {
    id: string;
    label: string;
    onInspect: (id: string) => void;
    lensOn: boolean;
  };
  evidenceStrip?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`pb-7 border-b border-hairline space-y-3 ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
          {eyebrow}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          {meta && (
            <span className="font-mono text-[11px] text-text-2">{meta}</span>
          )}
          {lens && (
            <LensLink
              lensId={lens.id}
              label={lens.label}
              lensOn={lens.lensOn}
              onInspect={lens.onInspect}
            />
          )}
        </div>
      </div>

      <h2 className="font-display text-[30px] sm:text-[32px] leading-[1.16] font-normal tracking-[-0.018em] text-text text-balance">
        {headline}
      </h2>

      <div className="er-prose-cols er-prose-cols--2">
        <p>{narrative}</p>
      </div>

      {children}

      {evidenceStrip && (
        <div className="pt-3 border-t border-hairline flex flex-wrap gap-x-5 gap-y-1.5 font-mono text-[11px] text-text-2">
          {evidenceStrip}
        </div>
      )}
    </header>
  );
}

/**
 * Frameless hairline exhibit container: top 1px rule, clean title, quiet actions, footnote.
 */
export function EditorialExhibit({
  id,
  title,
  subtitle,
  actions,
  footnote,
  className = '',
  children,
}: {
  id?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  footnote?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={`border-t border-hairline pt-5 space-y-4 min-w-0 scroll-mt-20 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-0.5">
          <h3 className="font-display text-[22px] leading-[1.25] font-normal tracking-[-0.012em] text-text">
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs leading-relaxed text-text-2">{subtitle}</p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-3 shrink-0 pt-0.5">
            {actions}
          </div>
        )}
      </div>

      <div className="min-w-0">{children}</div>

      {footnote && (
        <div className="text-[11px] leading-relaxed text-text-2 pt-1">
          {footnote}
        </div>
      )}
    </section>
  );
}

/**
 * Quiet inline text button for secondary view toggles (e.g. Table / Chart).
 */
export function ToggleTextButton({
  active = false,
  onClick,
  children,
  className = '',
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`font-mono text-[11px] underline-offset-4 transition-colors ${
        active
          ? 'text-text underline decoration-text'
          : 'text-text-2 hover:text-text hover:underline'
      } ${className}`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Version 10 Editorial Primitives
// ---------------------------------------------------------------------------

/**
 * Inline reactive numeric span with tabular figures, dotted underline,
 * and a gentle warm flash highlight when the value updates.
 */
export function LiveNum({
  children,
  title,
  ariaLabel,
  flashKey,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  title?: string;
  ariaLabel?: string;
  flashKey?: string | number;
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
  className?: string;
}) {
  const serialized =
    flashKey !== undefined
      ? String(flashKey)
      : typeof children === 'string' || typeof children === 'number'
        ? String(children)
        : null;
  const prevRef = useRef<string | null>(serialized);
  const [flashing, setFlashing] = useState(false);

  useEffect(() => {
    if (serialized === null) return;
    if (prevRef.current !== null && prevRef.current !== serialized) {
      setFlashing(true);
      const timer = setTimeout(() => setFlashing(false), 720);
      prevRef.current = serialized;
      return () => clearTimeout(timer);
    }
    prevRef.current = serialized;
    return undefined;
  }, [serialized]);

  const toneClass =
    tone === 'good'
      ? '!text-mint'
      : tone === 'warn'
        ? '!text-warn'
        : tone === 'bad'
          ? '!text-alert'
          : '';

  return (
    <span
      className={`er-live ${toneClass} ${className}`.trim()}
      title={title}
      aria-label={ariaLabel}
      data-er-flash={flashing ? 'true' : undefined}
    >
      {children}
    </span>
  );
}

export interface GlossaryTermProps {
  termKey: string;
  /** Optional custom inline label; defaults to glossary entry shortLabel unless iconOnly is true. */
  label?: ReactNode;
  /** Optional children alternative to label. */
  children?: ReactNode;
  /** Render only the inline ⓘ trigger without repeating the term text. */
  iconOnly?: boolean;
  /** Optional live strategy value displayed inside the popover. */
  liveValue?: string | number | null;
  /** Optional contextual "why it matters" override. */
  whyItMatters?: string;
  className?: string;
}

const GLOSSARY_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  GLOSSARY_CATEGORIES.map((c) => [c.id, c.label]),
);

const HOVER_CLOSE_GRACE_MS = 140;
const POPOVER_VIEWPORT_MARGIN = 12;
const POPOVER_GAP = 8;

/**
 * Quiet inline 4-part concept overlay trigger (`ⓘ`) backed by `GLOSSARY_BY_KEY`.
 * Opens smoothly on hover (with a short hover-intent grace so users can reach
 * "Open in Glossary →") or pins open on click; clamps automatically to viewport
 * edges and closes on Escape or outside click.
 */
export function GlossaryTerm({
  termKey,
  label,
  children,
  iconOnly = false,
  liveValue,
  whyItMatters,
  className = '',
}: GlossaryTermProps) {
  const entry: GlossaryEntry | undefined = GLOSSARY_BY_KEY[termKey];
  const ctx = useEquityReportScenario();
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [fixedStyle, setFixedStyle] = useState<CSSProperties | null>(null);
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLSpanElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popoverId = useId();

  const open = hoverOpen || pinnedOpen;

  const cancelCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeAll = useCallback(() => {
    cancelCloseTimer();
    setHoverOpen(false);
    setPinnedOpen(false);
  }, [cancelCloseTimer]);

  const scheduleHoverClose = useCallback(() => {
    cancelCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setHoverOpen(false);
      closeTimerRef.current = null;
    }, HOVER_CLOSE_GRACE_MS);
  }, [cancelCloseTimer]);

  const handleMouseEnter = useCallback(() => {
    cancelCloseTimer();
    setHoverOpen(true);
  }, [cancelCloseTimer]);

  const handleMouseLeave = useCallback(() => {
    if (!pinnedOpen) {
      scheduleHoverClose();
    }
  }, [pinnedOpen, scheduleHoverClose]);

  useEffect(() => {
    return () => {
      cancelCloseTimer();
    };
  }, [cancelCloseTimer]);

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const active = document.activeElement;
        const shouldRestore =
          (active instanceof Node && (popoverRef.current?.contains(active) ?? false)) ||
          pinnedOpen;
        closeAll();
        if (shouldRestore) {
          triggerRef.current?.focus();
        }
      }
    };
    const handlePointerDown = (e: MouseEvent | PointerEvent) => {
      if (!(e.target instanceof Node)) return;
      const inContainer = containerRef.current?.contains(e.target) ?? false;
      const inPopover = popoverRef.current?.contains(e.target) ?? false;
      if (!inContainer && !inPopover) {
        closeAll();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open, pinnedOpen, closeAll]);

  const recomputePosition = useCallback(() => {
    if (typeof window === 'undefined' || !triggerRef.current || !popoverRef.current) {
      setFixedStyle(null);
      return;
    }
    const tRect = triggerRef.current.getBoundingClientRect();
    // Gracefully handle jsdom where layout rects are all zero.
    if (tRect.width === 0 && tRect.height === 0 && tRect.top === 0 && tRect.left === 0) {
      setFixedStyle(null);
      return;
    }

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const pRect = popoverRef.current.getBoundingClientRect();
    const popW = pRect.width > 0 ? pRect.width : Math.min(372, vw - POPOVER_VIEWPORT_MARGIN * 2);
    const popH = pRect.height > 0 ? pRect.height : 340;

    let left = tRect.left;
    if (left + popW > vw - POPOVER_VIEWPORT_MARGIN) {
      left = vw - popW - POPOVER_VIEWPORT_MARGIN;
    }
    if (left < POPOVER_VIEWPORT_MARGIN) {
      left = POPOVER_VIEWPORT_MARGIN;
    }

    let top = tRect.bottom + POPOVER_GAP;
    if (top + popH > vh - POPOVER_VIEWPORT_MARGIN) {
      const aboveTop = tRect.top - popH - POPOVER_GAP;
      if (aboveTop >= POPOVER_VIEWPORT_MARGIN) {
        top = aboveTop;
      } else {
        top = Math.max(POPOVER_VIEWPORT_MARGIN, vh - popH - POPOVER_VIEWPORT_MARGIN);
      }
    }

    setFixedStyle({
      position: 'fixed',
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      maxHeight: `calc(100vh - ${POPOVER_VIEWPORT_MARGIN * 2}px)`,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setFixedStyle(null);
      return undefined;
    }
    recomputePosition();
    window.addEventListener('resize', recomputePosition);
    window.addEventListener('scroll', recomputePosition, true);
    return () => {
      window.removeEventListener('resize', recomputePosition);
      window.removeEventListener('scroll', recomputePosition, true);
    };
  }, [open, recomputePosition]);

  const visibleLabel = children ?? label ?? entry?.shortLabel ?? termKey;

  if (!entry) {
    return <span className={className}>{iconOnly ? null : visibleLabel}</span>;
  }

  const categoryLabel = GLOSSARY_CATEGORY_LABEL[entry.category] ?? entry.category;

  return (
    <span
      ref={containerRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`relative inline-flex items-baseline gap-1 ${className}`.trim()}
    >
      {!iconOnly && <span>{visibleLabel}</span>}
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={`Explain ${entry.term}`}
        onClick={(e) => {
          e.stopPropagation();
          cancelCloseTimer();
          if (pinnedOpen) {
            setPinnedOpen(false);
            setHoverOpen(false);
          } else {
            setPinnedOpen(true);
            setHoverOpen(true);
          }
        }}
        className="inline-flex items-center justify-center font-mono text-[11px] leading-none text-text-3 hover:text-text focus:outline-none focus-visible:underline cursor-pointer align-baseline"
      >
        ⓘ
      </button>

      {open && (
        <span
          ref={popoverRef}
          id={popoverId}
          role="dialog"
          aria-label={entry.term}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onClick={(e) => e.stopPropagation()}
          style={fixedStyle ?? undefined}
          className={`${
            fixedStyle ? 'fixed' : 'absolute left-0 top-full mt-2'
          } z-[80] w-[320px] sm:w-[376px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-24px)] overflow-y-auto bg-surface border border-hairline-strong shadow-lg p-4 text-left font-sans font-normal normal-case tracking-normal space-y-2.5 block`}
        >
          <span className="flex items-start justify-between gap-3 border-b border-hairline pb-2">
            <span className="min-w-0 block">
              <span className="block font-mono text-[9.5px] uppercase tracking-[0.06em] text-text-3">
                {categoryLabel}
              </span>
              <span className="block font-display text-[17px] leading-snug text-text mt-0.5">
                {entry.term}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                closeAll();
                triggerRef.current?.focus();
              }}
              aria-label={`Close ${entry.term} definition`}
              className="font-mono text-xs text-text-3 hover:text-text leading-none px-1 pt-0.5 cursor-pointer shrink-0"
            >
              ×
            </button>
          </span>

          {liveValue != null && String(liveValue).length > 0 && (
            <span className="flex items-baseline justify-between gap-2 border-b border-hairline pb-2 font-mono text-[11px]">
              <span className="text-text-3 uppercase tracking-[0.05em] text-[10px]">
                Current value
              </span>
              <span className="text-text font-medium tabular-nums">
                {String(liveValue)}
              </span>
            </span>
          )}

          <span className="block space-y-2 text-[11.5px] leading-[1.52] text-text-2">
            <span className="block">
              <span className="block font-mono uppercase tracking-[0.05em] text-[9.5px] text-text-3">
                What it is
              </span>
              <span className="block text-text">{entry.whatItIs}</span>
            </span>

            <span className="block">
              <span className="block font-mono uppercase tracking-[0.05em] text-[9.5px] text-text-3">
                Why it matters
              </span>
              <span className="block">{whyItMatters ?? entry.whyItMatters}</span>
            </span>

            <span className="block">
              <span className="block font-mono uppercase tracking-[0.05em] text-[9.5px] text-text-3">
                How it is used
              </span>
              <span className="block">{entry.howItIsUsed}</span>
            </span>

            <span className="block">
              <span className="block font-mono uppercase tracking-[0.05em] text-[9.5px] text-text-3">
                How it affects your decision
              </span>
              <span className="block">{entry.decisionImpact}</span>
            </span>
          </span>

          <span className="block border-t border-hairline pt-2 space-y-1 font-mono text-[10px] text-text-3">
            <span className="block">
              <span className="uppercase tracking-[0.05em] text-text-2 mr-1.5">
                Reference:
              </span>
              {entry.goodRange}
            </span>
            <span className="block">{entry.formulaHint}</span>
          </span>

          {ctx.openGlossary && (
            <span className="flex items-center justify-end border-t border-hairline pt-2">
              <button
                type="button"
                onClick={() => {
                  closeAll();
                  ctx.openGlossary?.(entry.key);
                }}
                className="font-mono text-[11px] text-text hover:text-mint underline decoration-dotted underline-offset-4 transition-colors cursor-pointer"
              >
                Open in Glossary →
              </button>
            </span>
          )}
        </span>
      )}
    </span>
  );
}

export interface AppendixDrawerProps {
  title: string;
  summary?: string;
  countLabel?: string;
  /** Synced with Story/Evidence toggle: closed in Story, auto-expanded in Evidence, always user-toggleable. */
  evidenceMode?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * Native `<details>` Technical Appendix drawer with quiet hairline rule and `+ / −` marker.
 */
export function AppendixDrawer({
  title,
  summary,
  countLabel,
  evidenceMode,
  defaultOpen = false,
  children,
  className = '',
}: AppendixDrawerProps) {
  const [isOpen, setIsOpen] = useState<boolean>(
    Boolean(evidenceMode || defaultOpen),
  );

  useEffect(() => {
    if (evidenceMode !== undefined) {
      setIsOpen(evidenceMode || Boolean(defaultOpen));
    }
  }, [evidenceMode, defaultOpen]);

  return (
    <details
      className={`er-appendix ${className}`.trim()}
      open={isOpen}
    >
      <summary
        onClick={(e) => {
          e.preventDefault();
          setIsOpen((prev) => !prev);
        }}
      >
        <span className="flex items-baseline gap-2.5 min-w-0">
          <span className="er-appendix-marker shrink-0" aria-hidden="true" />
          <span className="font-display text-lg font-normal text-text leading-snug">
            {title}
          </span>
          {summary && (
            <span className="hidden sm:inline text-xs text-text-3 truncate">
              — {summary}
            </span>
          )}
        </span>
        {countLabel && (
          <span className="font-mono text-[11px] text-text-3 shrink-0 tabular-nums">
            {countLabel}
          </span>
        )}
      </summary>
      {summary && (
        <p className="sm:hidden mt-1 pl-5 text-xs text-text-3">{summary}</p>
      )}
      <div className="er-appendix-body">{children}</div>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Version 10.4 Mixed 1/2/3/4-Column + Floated Text-Wrap Editorial Primitives
// ---------------------------------------------------------------------------

export interface EditorialProseColumnsProps {
  /** Balanced magazine column count on desktop (>= 1024px for 2, >= 1600px for 3). Default 2. */
  columns?: 2 | 3;
  /** On >= 2200px ultrawide displays, allow 2-column prose to expand to 3 columns to preserve 48ch–70ch measure. Default true. */
  ultrawideExpand?: boolean;
  /** Render subtle 1px hairline column-rule between columns. Default true. */
  ruled?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * Balanced multi-column editorial prose with hairline `column-rule`.
 * Collapses cleanly to 1 column on < 1024px viewports and inside narrow spread slots.
 */
export function EditorialProseColumns({
  columns = 2,
  ultrawideExpand = true,
  ruled = true,
  children,
  className = '',
}: EditorialProseColumnsProps) {
  const classes = [
    'er-prose-cols',
    columns === 3 ? 'er-prose-cols--3' : 'er-prose-cols--2',
    !ruled ? 'er-prose-cols--unruled' : '',
    columns === 2 && !ultrawideExpand ? 'er-prose-cols--no-ultrawide' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes} data-er-prose-columns={columns}>
      {children}
    </div>
  );
}

export interface EditorialFloatSpreadProps {
  /** Side on which to float the visual at >= 900px / >= 1024px. Default 'right'. */
  side?: 'right' | 'left';
  /** Percentage width of the floated visual on >= 1024px desktops (50 | 52 | 54). Default 52. */
  visualWidth?: 50 | 52 | 54;
  /** Floated chart, figure, or table. Un-floats to 100% width on < 900px screens. */
  visual: ReactNode;
  /** Narrative prose / commentary wrapping beside and underneath the floated visual. */
  children: ReactNode;
  className?: string;
}

/**
 * True CSS `float: right` / `float: left` editorial spread with `flow-root` clearfix.
 * Narrative flows beside and underneath the figure on landscape tablet & desktop,
 * and stacks cleanly at 100% width on portrait tablet and phone.
 */
export function EditorialFloatSpread({
  side = 'right',
  visualWidth = 52,
  visual,
  children,
  className = '',
}: EditorialFloatSpreadProps) {
  const visualStyle = {
    '--er-float-w': `${visualWidth}%`,
  } as CSSProperties;

  return (
    <div
      className={`er-float-spread ${className}`.trim()}
      data-er-float-side={side}
    >
      <div
        className={`er-float-visual ${
          side === 'left' ? 'er-float-visual--left' : 'er-float-visual--right'
        }`}
        style={visualStyle}
      >
        {visual}
      </div>
      <div className="er-float-body">{children}</div>
    </div>
  );
}

export type AsymmetricRatio = '62/38' | '38/62' | '58/42' | '42/58';

export interface EditorialAsymmetricSpreadProps {
  /** Column split ratio on >= 900px viewports. Default '62/38'. */
  ratio?: AsymmetricRatio;
  /** Left column content (e.g. primary visual or framing column). */
  primary: ReactNode;
  /** Right column content (e.g. reading/collateral column or visual). */
  secondary: ReactNode;
  /** Quiet 1px hairline divider between columns. Default true. */
  ruled?: boolean;
  /** Vertical grid alignment. Default 'start'. */
  align?: 'start' | 'stretch' | 'center';
  className?: string;
}

const ASYMMETRIC_CLASS_BY_RATIO: Record<AsymmetricRatio, string> = {
  '62/38': 'er-asymmetric--62-38',
  '38/62': 'er-asymmetric--38-62',
  '58/42': 'er-asymmetric--58-42',
  '42/58': 'er-asymmetric--42-58',
};

/**
 * Asymmetric 2-column editorial spread pairing a visual with framing, reading, or collateral.
 * Collapses cleanly to a single column on portrait tablet & phone (< 900px).
 */
export function EditorialAsymmetricSpread({
  ratio = '62/38',
  primary,
  secondary,
  ruled = true,
  align = 'start',
  className = '',
}: EditorialAsymmetricSpreadProps) {
  const alignClass =
    align === 'stretch'
      ? 'er-asymmetric--align-stretch'
      : align === 'center'
        ? 'er-asymmetric--align-center'
        : '';

  const classes = [
    'er-asymmetric',
    ASYMMETRIC_CLASS_BY_RATIO[ratio],
    ruled ? 'er-asymmetric--ruled' : '',
    alignClass,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes} data-er-asymmetric-ratio={ratio}>
      <div className="min-w-0">{primary}</div>
      <div className="min-w-0">{secondary}</div>
    </div>
  );
}

export interface EditorialBandProps {
  /** Column count on wide displays; collapses cleanly 4→2→1, 3→2→1, 2→1. */
  cols: 1 | 2 | 3 | 4;
  /** Render 1px hairline cell borders across the band (Warm Paper editorial grid). Default false. */
  hairlineGrid?: boolean;
  /** Spacing density when hairlineGrid is false. Default 'normal'. */
  gap?: 'tight' | 'normal' | 'wide';
  /** Optional accessible label applied to the grid container. */
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Multi-column editorial band supporting 1, 2, 3, or 4 columns with responsive cascade:
 * 4 → 2 → 1, 3 → 2 → 1, 2 → 1 across ultrawide, 24" display, tablet, and phone.
 */
export function EditorialBand({
  cols,
  hairlineGrid = false,
  gap = 'normal',
  ariaLabel,
  children,
  className = '',
}: EditorialBandProps) {
  const classes = [
    'er-band',
    `er-band--${cols}`,
    hairlineGrid ? 'er-band--hairline' : '',
    !hairlineGrid && gap === 'tight' ? 'er-band--tight' : '',
    !hairlineGrid && gap === 'wide' ? 'er-band--wide' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={classes}
      aria-label={ariaLabel}
      data-er-band-cols={cols}
    >
      {children}
    </div>
  );
}

export interface ChapterMastheadProps {
  chapterId?: ReportChapterId;
  avatar?: {
    src: string;
    alt: string;
    characterName?: string;
  };
  eyebrow: string;
  headline: string;
  meta?: ReactNode;
  lens?: {
    id: string;
    label: string;
    onInspect: (id: string) => void;
    lensOn: boolean;
  };
  evidenceStrip?: ReactNode;
  /** When explicitly false, hides evidenceStrip (Story mode). Defaults to true when evidenceStrip is provided. */
  evidenceMode?: boolean;
  /** Optional right-hand marginalia column paired beside the opening prose. */
  marginalia?: ReactNode;
  /** Balanced column count for opening prose when marginalia is omitted. Default 2. */
  proseColumns?: 1 | 2 | 3;
  /** Multi-paragraph editorial prose flowing across balanced columns or beside marginalia. */
  children?: ReactNode;
  className?: string;
}

/**
 * Editorial chapter masthead pairing the chapter's watercolor animal avatar
 * with eyebrow metadata, serif headline, balanced multi-column opening prose
 * (or prose + right marginalia), and optional evidence strip.
 */
export function ChapterMasthead({
  chapterId,
  avatar,
  eyebrow,
  headline,
  meta,
  lens,
  evidenceStrip,
  evidenceMode = true,
  marginalia,
  proseColumns = 2,
  children,
  className = '',
}: ChapterMastheadProps) {
  const defaultAvatarMeta =
    chapterId !== undefined ? WATERCOLOR_AVATARS[chapterId] : undefined;
  const resolvedAvatar = avatar ?? (defaultAvatarMeta
    ? {
        src: defaultAvatarMeta.imagePath,
        alt: defaultAvatarMeta.alt,
        characterName: defaultAvatarMeta.characterName,
      }
    : null);

  return (
    <header className={`pb-7 border-b border-hairline space-y-4 ${className}`.trim()}>
      <div className="flex flex-col sm:flex-row sm:items-start gap-5">
        {resolvedAvatar && (
          <div className="er-avatar-frame w-[72px] h-[72px] sm:w-[104px] sm:h-[104px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolvedAvatar.src}
              alt={resolvedAvatar.alt}
              width={104}
              height={104}
              className="w-[72px] h-[72px] sm:w-[104px] sm:h-[104px] object-contain select-none"
            />
          </div>
        )}

        <div className="flex-1 min-w-0 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
              {eyebrow}
              {resolvedAvatar?.characterName ? ` · ${resolvedAvatar.characterName}` : ''}
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {meta && (
                <span className="font-mono text-[11px] text-text-2">{meta}</span>
              )}
              {lens && (
                <LensLink
                  lensId={lens.id}
                  label={lens.label}
                  lensOn={lens.lensOn}
                  onInspect={lens.onInspect}
                />
              )}
            </div>
          </div>

          <h2 className="font-display text-[28px] sm:text-[32px] leading-[1.15] font-normal tracking-[-0.018em] text-text text-balance">
            {headline}
          </h2>

          {marginalia ? (
            <div className="er-masthead-split">
              {children && (
                <div className="er-prose er-masthead-prose-inner">{children}</div>
              )}
              <aside
                className="er-masthead-marginalia"
                aria-label="Chapter marginalia"
              >
                {marginalia}
              </aside>
            </div>
          ) : (
            children &&
            (proseColumns === 1 ? (
              <div className="er-prose">{children}</div>
            ) : (
              <EditorialProseColumns columns={proseColumns}>
                {children}
              </EditorialProseColumns>
            ))
          )}
        </div>
      </div>

      {evidenceStrip && evidenceMode && (
        <div className="pt-3 border-t border-hairline flex flex-wrap gap-x-5 gap-y-1.5 font-mono text-[11px] text-text-2">
          {evidenceStrip}
        </div>
      )}
    </header>
  );
}

// ---------------------------------------------------------------------------
// Sticky Collapsible Scenario Bar
// ---------------------------------------------------------------------------

const REGIME_FILTER_LABELS: Record<ScenarioRegimeFilter, string> = {
  all: 'All market regimes',
  exclude_crisis: 'Skip Crisis',
  exclude_stressed: 'Skip Elevated + Crisis',
  calm_normal_only: 'Calm & Normal only',
};

const STOP_PREVIEW_OPTIONS: readonly (number | null)[] = [null, 1, 2, 3, 5, 8];
const TARGET_PREVIEW_OPTIONS: readonly (number | null)[] = [null, 2, 4, 6, 10];
const SHOCK_MULT_OPTIONS: readonly number[] = [1.0, 1.25, 1.5, 2.0, 2.5, 3.0];

function fmtCompactCapital(usd: number): string {
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(usd % 1_000_000 === 0 ? 0 : 1)}M`;
  if (usd >= 1_000) return `$${Math.round(usd / 1_000)}k`;
  return `$${usd}`;
}

export interface ScenarioBarProps {
  scenario?: ScenarioState;
  defaultTrialsN?: number;
  onChange?: (
    updater: Partial<ScenarioState> | ((prev: ScenarioState) => ScenarioState),
  ) => void;
  onReset?: () => void;
  className?: string;
}

/**
 * Quiet sticky bottom scenario bar (~40px collapsed) with an expandable control drawer
 * for Capital, Regime Filter, Entry/Stop Preview, Trials N, Shock Mult, Drop Top 3, and Reset.
 */
export function ScenarioBar({
  scenario: controlledScenario,
  defaultTrialsN: propDefaultTrialsN,
  onChange,
  onReset,
  className = '',
}: ScenarioBarProps) {
  const ctx = useEquityReportScenario();
  const scenario = controlledScenario ?? ctx.scenario;
  const defaultTrialsN = propDefaultTrialsN ?? ctx.defaultTrialsN;
  const update = onChange ?? ctx.setScenario;
  const reset = onReset ?? ctx.resetScenario;
  const modified = isScenarioModified(scenario, defaultTrialsN);
  const [expanded, setExpanded] = useState(false);

  const effectiveTrials = scenario.trialsN ?? defaultTrialsN;
  const stopTargetSummary =
    scenario.stopLossPct != null || scenario.targetPct != null
      ? `Stop ${scenario.stopLossPct != null ? `-${scenario.stopLossPct}%` : '—'} / Target ${scenario.targetPct != null ? `+${scenario.targetPct}%` : '—'}`
      : 'Baseline stops';

  return (
    <div
      data-testid="scenario-bar"
      className={`er-scenario-bar ${className}`.trim()}
      role="region"
      aria-label="Scenario controls"
    >
      {expanded && (
        <div className="er-container py-3.5 border-b border-hairline">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3 items-end font-mono text-[11px]">
            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 block">
                Starting Capital
              </span>
              <select
                aria-label="Scenario capital"
                value={scenario.capitalUsd}
                onChange={(e) =>
                  update({ capitalUsd: Number(e.target.value) })
                }
                className="w-full h-7 bg-surface border border-hairline-strong px-2 text-[11px] text-text focus:outline-none focus:border-text"
              >
                {CAPITAL_STEPS.map((step) => (
                  <option key={step} value={step}>
                    {fmtCompactCapital(step)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 inline-flex items-baseline gap-1">
                <span>Market Regime Filter</span>
                <GlossaryTerm termKey="market_regime" iconOnly />
              </span>
              <select
                aria-label="Scenario regime filter"
                value={scenario.regimeFilter}
                onChange={(e) =>
                  update({
                    regimeFilter: e.target.value as ScenarioRegimeFilter,
                  })
                }
                className="w-full h-7 bg-surface border border-hairline-strong px-2 text-[11px] text-text focus:outline-none focus:border-text"
              >
                {(Object.keys(REGIME_FILTER_LABELS) as ScenarioRegimeFilter[]).map(
                  (key) => (
                    <option key={key} value={key}>
                      {REGIME_FILTER_LABELS[key]}
                    </option>
                  ),
                )}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 block">
                Stop-Loss Preview
              </span>
              <select
                aria-label="Scenario stop-loss preview"
                value={scenario.stopLossPct ?? ''}
                onChange={(e) =>
                  update({
                    stopLossPct: e.target.value ? Number(e.target.value) : null,
                  })
                }
                className="w-full h-7 bg-surface border border-hairline-strong px-2 text-[11px] text-text focus:outline-none focus:border-text"
              >
                {STOP_PREVIEW_OPTIONS.map((v) => (
                  <option key={String(v)} value={v ?? ''}>
                    {v == null ? 'Strategy baseline' : `-${v}% stop`}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 block">
                Take-Profit Preview
              </span>
              <select
                aria-label="Scenario target preview"
                value={scenario.targetPct ?? ''}
                onChange={(e) =>
                  update({
                    targetPct: e.target.value ? Number(e.target.value) : null,
                  })
                }
                className="w-full h-7 bg-surface border border-hairline-strong px-2 text-[11px] text-text focus:outline-none focus:border-text"
              >
                {TARGET_PREVIEW_OPTIONS.map((v) => (
                  <option key={String(v)} value={v ?? ''}>
                    {v == null ? 'Strategy baseline' : `+${v}% target`}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 inline-flex items-baseline gap-1">
                <span>Search Trials (N)</span>
                <GlossaryTerm termKey="dsr" iconOnly />
              </span>
              <input
                type="number"
                aria-label="Scenario trials N"
                min={1}
                max={500}
                step={1}
                value={effectiveTrials}
                onChange={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 500) {
                    update({ trialsN: parsed });
                  }
                }}
                className="w-full h-7 bg-surface border border-hairline-strong px-2 text-[11px] tabular-nums text-text focus:outline-none focus:border-text"
              />
            </label>

            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 inline-flex items-baseline gap-1">
                <span>Stress Shock</span>
                <GlossaryTerm termKey="shock_breaking_point" iconOnly />
              </span>
              <select
                aria-label="Scenario shock multiplier"
                value={scenario.shockMult}
                onChange={(e) =>
                  update({ shockMult: Number(e.target.value) })
                }
                className="w-full h-7 bg-surface border border-hairline-strong px-2 text-[11px] tabular-nums text-text focus:outline-none focus:border-text"
              >
                {SHOCK_MULT_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m.toFixed(m % 1 === 0 ? 1 : 2)}×
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center justify-between gap-2 h-7">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-text-2 hover:text-text">
                <input
                  type="checkbox"
                  checked={scenario.dropTop3}
                  onChange={(e) => update({ dropTop3: e.target.checked })}
                  className="accent-text cursor-pointer"
                />
                <span>Drop Top 3 Winners</span>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Compact ~40px collapsed summary bar */}
      <div className="er-container er-scenario-bar-inner h-10 flex items-center justify-between gap-4 font-mono text-[11px]">
        <div className="flex items-center gap-x-3 gap-y-1 min-w-0 overflow-x-auto whitespace-nowrap text-text-2">
          <span className="uppercase tracking-[0.06em] text-[10px] text-text-3 shrink-0">
            Scenario
          </span>
          <span className="text-text tabular-nums">
            {fmtCompactCapital(scenario.capitalUsd)}
          </span>
          <span aria-hidden="true" className="text-hairline-strong">·</span>
          <span>{REGIME_FILTER_LABELS[scenario.regimeFilter]}</span>
          <span aria-hidden="true" className="text-hairline-strong hidden sm:inline">·</span>
          <span className="hidden sm:inline">{stopTargetSummary}</span>
          <span aria-hidden="true" className="text-hairline-strong">·</span>
          <span className="tabular-nums">{effectiveTrials} search trials</span>
          <span aria-hidden="true" className="text-hairline-strong">·</span>
          <span className="tabular-nums">{scenario.shockMult.toFixed(scenario.shockMult % 1 === 0 ? 1 : 2)}× shock stress</span>
          {scenario.dropTop3 && (
            <>
              <span aria-hidden="true" className="text-hairline-strong">·</span>
              <span className="text-warn">Excluding Top 3 Winners</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {modified && (
            <button
              type="button"
              onClick={reset}
              className="text-warn hover:text-text underline underline-offset-4 cursor-pointer"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer"
          >
            {expanded ? 'Hide controls ▾' : 'Adjust scenario ▴'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sequential Chapter Footer Navigation
// ---------------------------------------------------------------------------

export interface ChapterFooterNavProps {
  activeChapter: ReportChapterId;
  onSelectChapter: (chapter: ReportChapterId) => void;
  className?: string;
}

/**
 * Sequential editorial footer navigation below every chapter (1..8):
 * `← Previous: {label}` · `Back to Library Wall` · `Next: {label} →`
 */
export function ChapterFooterNav({
  activeChapter,
  onSelectChapter,
  className = '',
}: ChapterFooterNavProps) {
  const prevChapter =
    activeChapter > 1
      ? REPORT_CHAPTERS.find((c) => c.id === ((activeChapter - 1) as ReportChapterId)) ?? null
      : null;
  const nextChapter =
    activeChapter < 8
      ? REPORT_CHAPTERS.find((c) => c.id === ((activeChapter + 1) as ReportChapterId)) ?? null
      : null;

  return (
    <nav
      aria-label="Chapter sequence navigation"
      className={`er-footer-nav border-t border-hairline pt-6 mt-8 flex flex-wrap items-center justify-between gap-4 text-xs ${className}`.trim()}
    >
      <div className="min-w-0 sm:min-w-[140px]">
        {prevChapter ? (
          <button
            type="button"
            onClick={() => onSelectChapter(prevChapter.id)}
            className="text-text-2 hover:text-text transition-colors cursor-pointer text-left"
          >
            <span className="font-mono text-[11px] text-text-3 mr-1">← Previous:</span>
            <span className="font-display text-base text-text hover:underline underline-offset-4">
              {prevChapter.title}
            </span>
          </button>
        ) : (
          <span className="font-mono text-[11px] text-text-3">Chapter 1 of 8</span>
        )}
      </div>

      <button
        type="button"
        onClick={() => onSelectChapter(0)}
        className="font-mono text-[11px] text-text-2 hover:text-text underline decoration-hairline-strong underline-offset-4 hover:decoration-text transition-colors cursor-pointer"
      >
        Back to Library Wall
      </button>

      <div className="min-w-0 sm:min-w-[140px] text-right">
        {nextChapter ? (
          <button
            type="button"
            onClick={() => onSelectChapter(nextChapter.id)}
            className="text-text-2 hover:text-text transition-colors cursor-pointer text-right"
          >
            <span className="font-mono text-[11px] text-text-3 mr-1">Next:</span>
            <span className="font-display text-base text-text hover:underline underline-offset-4">
              {nextChapter.title}
            </span>
            <span className="font-mono text-[11px] text-text-3 ml-1">→</span>
          </button>
        ) : (
          <span className="font-mono text-[11px] text-text-3">End of dossier</span>
        )}
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Version 10.2 Self-Referential Narrative Primitives (Strict Warm Paper)
// ---------------------------------------------------------------------------

/**
 * Plain-English framing paragraph placed directly above an exhibit.
 * Flows cleanly across balanced columns on wide displays with zero box, zero border, zero pills.
 */
export function ExhibitNarrativeSetup({
  text,
  className = '',
}: {
  text?: string | null;
  className?: string;
}) {
  if (!text) return null;
  return (
    <div className={`er-setup-prose ${className}`.trim()}>
      <p>{text}</p>
    </div>
  );
}

export interface ExhibitNarrativeReadingProps {
  reading?: string | null;
  crossReference?: string | null;
  collateralLinks?: readonly CollateralEdge[];
  onJumpCollateral?: (targetChapter: ReportChapterId, targetAnchor: string) => void;
  /** Optional custom heading for the left column. Default 'Reading the evidence'. */
  readingLabel?: string;
  /** Optional custom heading for the right column. Default 'Cross-exhibit collateral'. */
  collateralLabel?: string;
  /** Default 'split' renders 2 balanced columns below full-width exhibits; 'stack' forces 1 column. */
  layout?: 'split' | 'stack';
  className?: string;
}

/**
 * Plain-English 2-column reading split below full-width exhibits:
 * Left: Reading the evidence · Right: Cross-exhibit collateral & jump links.
 * Collapses cleanly to 1 column on narrow viewports or inside compact spread columns.
 */
export function ExhibitNarrativeReading({
  reading,
  crossReference,
  collateralLinks = [],
  onJumpCollateral,
  readingLabel = 'Reading the evidence',
  collateralLabel = 'Cross-exhibit collateral',
  layout = 'split',
  className = '',
}: ExhibitNarrativeReadingProps) {
  const { navigateToCollateral } = useEquityReportScenario();
  const handleJump = onJumpCollateral ?? navigateToCollateral;

  const hasCollateral = Boolean(crossReference || collateralLinks.length > 0);
  if (!reading && !hasCollateral) return null;

  if (reading && !hasCollateral) {
    return (
      <div
        className={`pt-3 border-t border-hairline space-y-1.5 ${className}`.trim()}
        data-er-narrative-reading="true"
      >
        <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
          {readingLabel}
        </div>
        <EditorialProseColumns columns={2} ruled={false}>
          <p>{reading}</p>
        </EditorialProseColumns>
      </div>
    );
  }

  return (
    <div
      className={`er-reading-split ${
        layout === 'stack' ? 'er-reading-split--stack' : ''
      } ${className}`.trim()}
      data-er-narrative-reading="true"
    >
      {reading && (
        <div className="er-reading-col space-y-1.5">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
            {readingLabel}
          </div>
          <p>{reading}</p>
        </div>
      )}

      {hasCollateral && (
        <div className="er-collateral-col space-y-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
            {collateralLabel}
          </div>
          {crossReference && (
            <p className="text-[13.5px] leading-[1.62] text-text-2">
              {crossReference}
            </p>
          )}
          {collateralLinks.length > 0 && (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5 pt-0.5 font-mono text-[11px]">
              {collateralLinks.map((edge, idx) => (
                <button
                  key={`${edge.targetChapter}-${edge.targetAnchor}-${idx}`}
                  type="button"
                  onClick={() => handleJump?.(edge.targetChapter, edge.targetAnchor)}
                  className="text-text-2 hover:text-text underline decoration-dotted underline-offset-4 transition-colors cursor-pointer"
                >
                  {edge.label} →
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Deterministic sentence splitter for legacy single-string chapter syntheses so
 * existing callers automatically gain a balanced 3-column editorial spread with
 * zero text loss or invented figures.
 */
function splitSynthesisSentences(text: string): [string, string | null] {
  const trimmed = text.trim();
  if (!trimmed) return ['', null];

  // Match sentence breaks followed by a capital letter, avoiding `Ch. 1` / `v2.5` / `e.g.`
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < trimmed.length - 2; i += 1) {
    const ch = trimmed[i];
    if ((ch === '.' || ch === '!' || ch === '?') && trimmed[i + 1] === ' ') {
      const nextChar = trimmed[i + 2];
      const prefix = trimmed.slice(Math.max(0, i - 3), i + 1);
      const isAbbrev = /(?:Ch|vs|Dr|Mr|Ms|St|No|Eq)\.$/.test(prefix);
      if (!isAbbrev && nextChar >= 'A' && nextChar <= 'Z') {
        parts.push(trimmed.slice(start, i + 1).trim());
        start = i + 2;
      }
    }
  }
  const remainder = trimmed.slice(start).trim();
  if (remainder) parts.push(remainder);

  if (parts.length >= 2) {
    const splitIdx = Math.ceil(parts.length / 2);
    return [parts.slice(0, splitIdx).join(' '), parts.slice(splitIdx).join(' ')];
  }
  return [trimmed, null];
}

export interface ChapterSynthesisCardProps {
  synthesis?: string | null;
  nextBridge?: string | null;
  nextChapterId?: ReportChapterId | null;
  onNavigateChapter?: (targetChapter: ReportChapterId) => void;
  /** Optional explicit Column 1 ("What works") content overriding automatic split of `synthesis`. */
  whatWorks?: ReactNode;
  /** Optional explicit Column 2 ("Where it breaks") content overriding automatic split of `synthesis`. */
  whereItBreaks?: ReactNode;
  /** Optional explicit Column 3 ("Decision & next chapter") takeaway rendered above `nextBridge`. */
  decisionTakeaway?: ReactNode;
  /** Optional custom column eyebrow labels. */
  whatWorksLabel?: string;
  whereItBreaksLabel?: string;
  decisionLabel?: string;
  className?: string;
}

/**
 * Quiet top-hairline 3-column editorial synthesis spread tying all exhibits in a chapter together:
 * What works · Where it breaks · Decision & next chapter bridge.
 * Collapses cleanly to 1 column on narrow viewports.
 */
export function ChapterSynthesisCard({
  synthesis,
  nextBridge,
  nextChapterId,
  onNavigateChapter,
  whatWorks,
  whereItBreaks,
  decisionTakeaway,
  whatWorksLabel = 'What works',
  whereItBreaksLabel = 'Where it breaks',
  decisionLabel = 'Decision & next chapter',
  className = '',
}: ChapterSynthesisCardProps) {
  const { navigateToCollateral } = useEquityReportScenario();
  const handleNav =
    onNavigateChapter ??
    (navigateToCollateral ? (ch: ReportChapterId) => navigateToCollateral(ch) : undefined);

  if (!synthesis && !whatWorks && !whereItBreaks && !decisionTakeaway) return null;

  const [autoFirst, autoSecond] = synthesis
    ? splitSynthesisSentences(synthesis)
    : ['', null];

  const col1 = whatWorks ?? (autoFirst || null);
  const col2 = whereItBreaks ?? autoSecond;
  const nextMeta =
    nextChapterId != null
      ? REPORT_CHAPTERS.find((c) => c.id === nextChapterId) ?? null
      : null;

  return (
    <section
      aria-label="Chapter synthesis"
      data-er-chapter-synthesis="true"
      className={`border-t border-hairline pt-5 space-y-3.5 ${className}`.trim()}
    >
      <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-text-3">
        Chapter Synthesis
      </div>

      <div className="er-synthesis-grid">
        <div
          className={`er-synthesis-col space-y-1.5 ${
            !col2 ? 'lg:col-span-2' : ''
          }`.trim()}
        >
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-mint">
            {whatWorksLabel}
          </div>
          {typeof col1 === 'string' ? <p>{col1}</p> : col1}
        </div>

        {col2 && (
          <div className="er-synthesis-col space-y-1.5">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-warn">
              {whereItBreaksLabel}
            </div>
            {typeof col2 === 'string' ? <p>{col2}</p> : col2}
          </div>
        )}

        <div className="er-synthesis-col space-y-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
            {decisionLabel}
          </div>
          {decisionTakeaway && (
            <div className="text-[14px] leading-[1.62] text-text">
              {decisionTakeaway}
            </div>
          )}
          {nextBridge && (
            <p className="text-[13.5px] leading-[1.62] text-text-2">
              {nextBridge}
            </p>
          )}
          {nextMeta && handleNav ? (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => handleNav(nextMeta.id)}
                className="font-mono text-[11px] text-text hover:text-mint underline decoration-dotted underline-offset-4 transition-colors cursor-pointer"
              >
                Continue to Ch. {nextMeta.id} · {nextMeta.title} →
              </button>
            </div>
          ) : (
            handleNav && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => handleNav(0)}
                  className="font-mono text-[11px] text-text-2 hover:text-text underline decoration-dotted underline-offset-4 transition-colors cursor-pointer"
                >
                  Return to Library Wall →
                </button>
              </div>
            )
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * Synchronously resolves deterministic narrative for any chapter (1..8) and
 * optionally hydrates from `GET /api/backtest/{jobId}/chapter-narrative/{chapterId}`
 * in Live API mode when the scenario is unmodified (404-tolerant).
 */
export function useChapterNarrative(
  chapterId: NarrativeChapterId,
  bundle: EquityReportBundle,
  peerBundles?: readonly EquityReportBundle[],
): ChapterNarrativeSpec {
  const { scenario, isModified } = useEquityReportScenario();

  const localSpec = useMemo(
    () => buildChapterNarrative(chapterId, bundle, scenario, peerBundles),
    [chapterId, bundle, scenario, peerBundles],
  );

  const [liveSpec, setLiveSpec] = useState<ChapterNarrativeSpec | null>(null);
  const jobId = bundle.dataSource === 'live' ? bundle.summary.job_id : null;

  useEffect(() => {
    setLiveSpec(null);
    if (!jobId || isModified) return undefined;
    let cancelled = false;
    void fetchLiveChapterNarrative(jobId, chapterId).then((res) => {
      if (!cancelled && res) {
        setLiveSpec(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [jobId, chapterId, isModified]);

  return useMemo(
    () => (!isModified && liveSpec ? mergeChapterNarrative(localSpec, liveSpec) : localSpec),
    [isModified, liveSpec, localSpec],
  );
}

// ---------------------------------------------------------------------------
// Universal Viewport-Clamped Warm Paper Floating Tooltip
// ---------------------------------------------------------------------------

export interface FloatingTooltipRow {
  label: string;
  value: string;
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
}

export interface FloatingTooltipContent {
  title: string;
  subtitle?: string;
  rows?: readonly FloatingTooltipRow[];
  context?: string;
}

export interface FloatingTooltipState {
  x: number;
  y: number;
  content: FloatingTooltipContent;
}

const TOOLTIP_EST_W = 316;
const TOOLTIP_EST_H = 176;
const TOOLTIP_OFFSET = 14;
const VIEWPORT_MARGIN = 12;

function clampTooltipPosition(clientX: number, clientY: number): { x: number; y: number } {
  if (typeof window === 'undefined') {
    return { x: clientX + TOOLTIP_OFFSET, y: clientY + TOOLTIP_OFFSET };
  }
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;

  let x = clientX + TOOLTIP_OFFSET;
  if (x + TOOLTIP_EST_W > vw - VIEWPORT_MARGIN) {
    x = Math.max(VIEWPORT_MARGIN, clientX - TOOLTIP_EST_W - TOOLTIP_OFFSET);
  }

  let y = clientY + TOOLTIP_OFFSET;
  if (y + TOOLTIP_EST_H > vh - VIEWPORT_MARGIN) {
    y = Math.max(VIEWPORT_MARGIN, clientY - TOOLTIP_EST_H - TOOLTIP_OFFSET);
  }

  return { x, y };
}

export function useFloatingTooltip() {
  const [tooltip, setTooltip] = useState<FloatingTooltipState | null>(null);

  const showTooltip = useCallback(
    (e: ReactMouseEvent<Element>, content: FloatingTooltipContent) => {
      const pos = clampTooltipPosition(e.clientX, e.clientY);
      setTooltip({ x: pos.x, y: pos.y, content });
    },
    [],
  );

  const moveTooltip = useCallback(
    (e: ReactMouseEvent<Element>, content?: FloatingTooltipContent) => {
      const pos = clampTooltipPosition(e.clientX, e.clientY);
      setTooltip((prev) => {
        const resolved = content ?? prev?.content;
        if (!resolved) return null;
        return { x: pos.x, y: pos.y, content: resolved };
      });
    },
    [],
  );

  const hideTooltip = useCallback(() => {
    setTooltip(null);
  }, []);

  return { tooltip, showTooltip, moveTooltip, hideTooltip };
}

/**
 * Viewport-clamped `position: fixed; pointer-events: none; z-index: 9999`
 * Warm Paper floating tooltip with serif title, tabular-nums mono rows,
 * and 1-line plain-English context.
 */
export function EditorialHoverTooltip({
  tooltip,
}: {
  tooltip: FloatingTooltipState | null;
}) {
  if (!tooltip) return null;
  const { x, y, content } = tooltip;

  const toneClass = (tone?: 'neutral' | 'good' | 'warn' | 'bad') => {
    if (tone === 'good') return 'text-mint';
    if (tone === 'warn') return 'text-warn';
    if (tone === 'bad') return 'text-alert';
    return 'text-text';
  };

  return (
    <div
      role="tooltip"
      className="er-float-tip space-y-1.5"
      style={{ left: `${x}px`, top: `${y}px` }}
    >
      <div className="border-b border-hairline pb-1.5">
        <div className="font-display text-[15px] leading-snug font-normal text-text">
          {content.title}
        </div>
        {content.subtitle && (
          <div className="font-mono text-[10px] text-text-3 mt-0.5">
            {content.subtitle}
          </div>
        )}
      </div>

      {content.rows && content.rows.length > 0 && (
        <dl className="space-y-1 font-mono text-[11px] tabular-nums">
          {content.rows.map((row, idx) => (
            <div
              key={`${row.label}-${idx}`}
              className="flex items-baseline justify-between gap-3"
            >
              <dt className="text-text-3 text-[10.5px]">{row.label}</dt>
              <dd className={`font-medium text-right ${toneClass(row.tone)}`}>
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {content.context && (
        <p className="pt-1 border-t border-hairline text-[11px] leading-snug text-text-2">
          {content.context}
        </p>
      )}
    </div>
  );
}
