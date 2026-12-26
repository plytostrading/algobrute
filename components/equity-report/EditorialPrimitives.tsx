'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import {
  CAPITAL_STEPS,
  GLOSSARY_BY_KEY,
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
}

const NOOP_SCENARIO_CONTEXT: EquityReportScenarioContextValue = {
  scenario: DEFAULT_SCENARIO_STATE,
  isModified: false,
  defaultTrialsN: 37,
  setScenario: () => {},
  resetScenario: () => {},
  evidenceMode: false,
  navigateToCollateral: undefined,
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

      <h2 className="font-display text-[32px] leading-[1.16] font-normal tracking-[-0.018em] text-text text-balance max-w-4xl">
        {headline}
      </h2>

      <p className="text-[15px] leading-[1.65] text-text-2 max-w-[74ch]">
        {narrative}
      </p>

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
  title: string;
  subtitle?: string;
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

/**
 * Quiet inline glossary definition trigger (`ⓘ`) backed by `GLOSSARY_BY_KEY`.
 * Opens an accessible floating popover that closes on Escape or outside click.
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
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const handlePointerDown = (e: MouseEvent | PointerEvent) => {
      if (
        containerRef.current &&
        e.target instanceof Node &&
        !containerRef.current.contains(e.target)
      ) {
        setOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  const visibleLabel = children ?? label ?? entry?.shortLabel ?? termKey;

  if (!entry) {
    return <span className={className}>{iconOnly ? null : visibleLabel}</span>;
  }

  return (
    <span
      ref={containerRef}
      className={`relative inline-flex items-baseline gap-1 ${className}`.trim()}
    >
      {!iconOnly && <span>{visibleLabel}</span>}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={`Explain ${entry.term}`}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center justify-center font-mono text-[11px] leading-none text-text-3 hover:text-text focus:outline-none focus-visible:underline cursor-pointer align-baseline"
      >
        ⓘ
      </button>

      {open && (
        <span
          id={popoverId}
          role="dialog"
          aria-label={entry.term}
          className="absolute left-0 top-full z-50 mt-2 w-[300px] sm:w-[340px] bg-surface border border-hairline-strong shadow-md p-4 text-left space-y-2.5 block"
        >
          <span className="flex items-start justify-between gap-3 border-b border-hairline pb-2">
            <span className="font-display text-base leading-snug text-text">
              {entry.term}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={`Close ${entry.term} definition`}
              className="font-mono text-xs text-text-3 hover:text-text leading-none px-1 cursor-pointer"
            >
              ×
            </button>
          </span>

          <span className="block text-xs leading-relaxed text-text-2">
            {entry.plainEnglish}
          </span>

          <span className="block text-[11px] leading-relaxed text-text-2">
            <span className="font-mono uppercase tracking-[0.05em] text-[10px] text-text-3 mr-1.5">
              Why it matters:
            </span>
            {whyItMatters ?? entry.goodRange}
          </span>

          {liveValue != null && String(liveValue).length > 0 && (
            <span className="flex items-baseline justify-between gap-2 border-t border-hairline pt-2 font-mono text-[11px]">
              <span className="text-text-3 uppercase tracking-[0.05em] text-[10px]">
                Current value
              </span>
              <span className="text-text font-medium tabular-nums">
                {String(liveValue)}
              </span>
            </span>
          )}

          <span className="block border-t border-hairline pt-2 font-mono text-[10.5px] text-text-3">
            {entry.formulaHint}
          </span>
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
  /** Multi-paragraph editorial prose rendered inside `.er-prose`. */
  children?: ReactNode;
  className?: string;
}

/**
 * Editorial chapter masthead pairing the chapter's watercolor animal avatar
 * with eyebrow metadata, serif headline, multi-paragraph prose, and optional evidence strip.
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
          <div className="er-avatar-frame w-[72px] h-[72px] sm:w-[112px] sm:h-[112px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolvedAvatar.src}
              alt={resolvedAvatar.alt}
              width={112}
              height={112}
              className="w-[72px] h-[72px] sm:w-[112px] sm:h-[112px] object-contain select-none"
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

          <h2 className="font-display text-[32px] leading-[1.15] font-normal tracking-[-0.018em] text-text text-balance max-w-4xl">
            {headline}
          </h2>

          {children && <div className="er-prose">{children}</div>}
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
  all: 'All regimes',
  exclude_crisis: 'Skip Crisis',
  exclude_stressed: 'Skip Elev + Crisis',
  calm_normal_only: 'Calm & Normal',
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
      ? `Stop ${scenario.stopLossPct != null ? `${scenario.stopLossPct}%` : '—'} / Tgt ${scenario.targetPct != null ? `${scenario.targetPct}%` : '—'}`
      : 'Stops base';

  return (
    <div
      data-testid="scenario-bar"
      className={`er-scenario-bar ${className}`.trim()}
      role="region"
      aria-label="Scenario controls"
    >
      {expanded && (
        <div className="max-w-[1380px] mx-auto px-5 sm:px-8 py-3.5 border-b border-hairline">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3 items-end font-mono text-[11px]">
            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 block">
                Capital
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
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 block">
                Regime Filter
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
                Stop Preview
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
                    {v == null ? 'Strategy base' : `-${v}% stop`}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 block">
                Target Preview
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
                    {v == null ? 'Strategy base' : `+${v}% target`}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 block">
                Trials N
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
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 block">
                Shock Mult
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
                <span>Drop Top 3</span>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Compact ~40px collapsed summary bar */}
      <div className="max-w-[1380px] mx-auto px-5 sm:px-8 h-10 flex items-center justify-between gap-4 font-mono text-[11px]">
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
          <span className="tabular-nums">N={effectiveTrials}</span>
          <span aria-hidden="true" className="text-hairline-strong">·</span>
          <span className="tabular-nums">{scenario.shockMult.toFixed(scenario.shockMult % 1 === 0 ? 1 : 2)}× shock</span>
          {scenario.dropTop3 && (
            <>
              <span aria-hidden="true" className="text-hairline-strong">·</span>
              <span className="text-warn">ex-Top 3</span>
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
      className={`border-t border-hairline pt-6 mt-8 flex flex-wrap items-center justify-between gap-4 text-xs ${className}`.trim()}
    >
      <div className="min-w-[140px]">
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

      <div className="min-w-[140px] text-right">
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
 * Zero box, zero border, zero pills.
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
    <div className={`er-prose ${className}`.trim()}>
      <p>{text}</p>
    </div>
  );
}

export interface ExhibitNarrativeReadingProps {
  reading?: string | null;
  crossReference?: string | null;
  collateralLinks?: readonly CollateralEdge[];
  onJumpCollateral?: (targetChapter: ReportChapterId, targetAnchor: string) => void;
  className?: string;
}

/**
 * Plain-English insight extraction + self-referential collateral bridge below an exhibit.
 * Uses quiet dotted inline links—zero tinted box, zero left-margin bars, zero pills.
 */
export function ExhibitNarrativeReading({
  reading,
  crossReference,
  collateralLinks = [],
  onJumpCollateral,
  className = '',
}: ExhibitNarrativeReadingProps) {
  const { navigateToCollateral } = useEquityReportScenario();
  const handleJump = onJumpCollateral ?? navigateToCollateral;

  if (!reading && !crossReference) return null;

  return (
    <div
      className={`er-prose pt-2 space-y-2 ${className}`.trim()}
      data-er-narrative-reading="true"
    >
      {reading && <p>{reading}</p>}
      {(crossReference || collateralLinks.length > 0) && (
        <p className="text-[13.5px] leading-[1.62] text-text-2">
          {crossReference}
          {collateralLinks.length > 0 && (
            <span className="inline-flex flex-wrap items-baseline gap-x-2.5 gap-y-1 ml-2 font-mono text-[11px]">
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
            </span>
          )}
        </p>
      )}
    </div>
  );
}

export interface ChapterSynthesisCardProps {
  synthesis?: string | null;
  nextBridge?: string | null;
  nextChapterId?: ReportChapterId | null;
  onNavigateChapter?: (targetChapter: ReportChapterId) => void;
  className?: string;
}

/**
 * Quiet top-hairline editorial synthesis tying all exhibits in a chapter together
 * as mutually reinforcing collateral before the Layer 3 Technical Appendix.
 */
export function ChapterSynthesisCard({
  synthesis,
  nextBridge,
  nextChapterId,
  onNavigateChapter,
  className = '',
}: ChapterSynthesisCardProps) {
  const { navigateToCollateral } = useEquityReportScenario();
  const handleNav =
    onNavigateChapter ??
    (navigateToCollateral ? (ch: ReportChapterId) => navigateToCollateral(ch) : undefined);

  if (!synthesis) return null;

  const nextMeta =
    nextChapterId != null
      ? REPORT_CHAPTERS.find((c) => c.id === nextChapterId) ?? null
      : null;

  return (
    <section
      aria-label="Chapter synthesis"
      data-er-chapter-synthesis="true"
      className={`border-t border-hairline pt-5 space-y-2.5 ${className}`.trim()}
    >
      <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-text-3">
        Chapter Synthesis
      </div>
      <div className="er-prose space-y-2.5">
        <p>{synthesis}</p>
        {nextBridge && (
          <p className="text-[13.5px] leading-[1.62] text-text-2">
            {nextBridge}
            {nextMeta && handleNav && (
              <button
                type="button"
                onClick={() => handleNav(nextMeta.id)}
                className="ml-2 font-mono text-[11px] text-text hover:text-mint underline decoration-dotted underline-offset-4 transition-colors cursor-pointer"
              >
                Continue to Ch. {nextMeta.id} · {nextMeta.title} →
              </button>
            )}
          </p>
        )}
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
