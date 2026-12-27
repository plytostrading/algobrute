'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  GLOSSARY_CATEGORIES,
  GLOSSARY_TERMS,
  type GlossaryCategoryId,
  type GlossaryTerm,
} from '@/lib/equityReportAnalytics';
import { REPORT_CHAPTERS } from '@/lib/speed1Prose';
import type { ReportChapterId } from '@/types/equityReport';

export interface GlossaryDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Optional glossary term key to scroll into view and gently highlight on open. */
  focusTermKey?: string | null;
  paperTheme?: 'paper' | 'charcoal';
  onJumpToChapter?: (chapterId: ReportChapterId) => void;
}

const CATEGORY_LABEL_BY_ID: Record<GlossaryCategoryId, string> = Object.fromEntries(
  GLOSSARY_CATEGORIES.map((c) => [c.id, c.label]),
) as Record<GlossaryCategoryId, string>;

const CHAPTER_META_BY_ID: Record<ReportChapterId, { title: string; shortLabel: string }> =
  Object.fromEntries(
    REPORT_CHAPTERS.map((ch) => [ch.id, { title: ch.title, shortLabel: ch.shortLabel }]),
  ) as Record<ReportChapterId, { title: string; shortLabel: string }>;

function matchesQuery(entry: GlossaryTerm, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const categoryLabel = CATEGORY_LABEL_BY_ID[entry.category] ?? entry.category;
  const haystack = [
    entry.key,
    entry.term,
    entry.abbreviation ?? '',
    entry.shortLabel,
    entry.category,
    categoryLabel,
    entry.whatItIs,
    entry.whyItMatters,
    entry.howItIsUsed,
    entry.decisionImpact,
    entry.formulaHint,
    entry.goodRange,
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(normalizedQuery);
}

/**
 * Searchable, categorized Plain-English Quantitative Glossary slide-over drawer.
 * Follows strict Warm Paper Editorial visual grammar (hairlines, display serif titles,
 * tabular mono micro-labels, zero pills, zero thick left-margin bars).
 */
export function GlossaryDrawer({
  open,
  onOpenChange,
  focusTermKey = null,
  paperTheme = 'paper',
  onJumpToChapter,
}: GlossaryDrawerProps) {
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | GlossaryCategoryId>('all');
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const entryRefs = useRef<Map<string, HTMLElement>>(new Map());
  const contentRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenCaptureRef = useRef<boolean>(false);
  const wasOpenRestoreRef = useRef<boolean>(false);

  // Capture previously focused element in layout effect BEFORE child FocusScope steals focus
  useLayoutEffect(() => {
    if (open && !wasOpenCaptureRef.current) {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (active instanceof HTMLElement && !contentRef.current?.contains(active)) {
        previousFocusRef.current = active;
      }
    }
    wasOpenCaptureRef.current = open;
  }, [open]);

  // Restore focus in passive effect AFTER SheetContent & Radix FocusScope cleanups detach
  useEffect(() => {
    if (!open && wasOpenRestoreRef.current) {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    }
    wasOpenRestoreRef.current = open;
  }, [open]);

  // Basic Tab focus trap fallback inside the modal drawer
  const handleDrawerKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !contentRef.current) return;
    const focusables = Array.from(
      contentRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true');
    if (focusables.length === 0) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (e.shiftKey) {
      if (active === first || !contentRef.current.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || !contentRef.current.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }, []);

  const normalizedQuery = search.trim().toLowerCase();

  const searchMatched = useMemo(
    () => GLOSSARY_TERMS.filter((entry) => matchesQuery(entry, normalizedQuery)),
    [normalizedQuery],
  );

  const countsByCategory = useMemo(() => {
    const counts: Record<GlossaryCategoryId, number> = {
      returns_risk: 0,
      statistical_proof: 0,
      market_weather: 0,
      execution_costs: 0,
      sizing_live_bot: 0,
    };
    for (const entry of searchMatched) {
      counts[entry.category] += 1;
    }
    return counts;
  }, [searchMatched]);

  const visibleEntries = useMemo(
    () =>
      activeCategory === 'all'
        ? searchMatched
        : searchMatched.filter((entry) => entry.category === activeCategory),
    [searchMatched, activeCategory],
  );

  // When opened with a focused term key, ensure it is not filtered out, highlight it, and scroll it into view.
  useEffect(() => {
    if (!open || !focusTermKey) return undefined;

    const targetEntry = GLOSSARY_TERMS.find((t) => t.key === focusTermKey);
    if (!targetEntry) return undefined;

    setSearch('');
    setActiveCategory('all');
    setHighlightedKey(focusTermKey);

    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    const raf =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(() => {
            const el = entryRefs.current.get(focusTermKey);
            el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          })
        : null;

    clearTimer = setTimeout(() => {
      setHighlightedKey((cur) => (cur === focusTermKey ? null : cur));
    }, 3200);

    return () => {
      if (raf !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(raf);
      }
      if (clearTimer !== null) clearTimeout(clearTimer);
    };
  }, [open, focusTermKey]);

  const activeCategoryMeta =
    activeCategory === 'all'
      ? null
      : GLOSSARY_CATEGORIES.find((c) => c.id === activeCategory) ?? null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        ref={contentRef}
        side="right"
        role="dialog"
        aria-modal="true"
        showCloseButton={false}
        onKeyDown={handleDrawerKeyDown}
        onCloseAutoFocus={(e) => {
          if (previousFocusRef.current?.isConnected) {
            e.preventDefault();
          }
        }}
        data-er-theme={paperTheme}
        data-testid="glossary-drawer"
        className="er-paper er-drawer-body w-full sm:max-w-2xl overflow-y-auto border-hairline-strong bg-surface text-text px-4 sm:px-6"
      >
        <SheetHeader className="border-b border-hairline pb-4 px-0">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-text-3">
                Plain-English Quantitative Reference · {GLOSSARY_TERMS.length} Concepts
              </div>
              <SheetTitle className="font-display text-2xl font-normal tracking-tight text-text">
                Report Glossary
              </SheetTitle>
            </div>

            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close Glossary drawer"
              className="er-drawer-action font-mono text-xs text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer shrink-0 pt-1"
            >
              Close ×
            </button>
          </div>
          <SheetDescription className="text-xs text-text-2 leading-relaxed">
            Every statistical ratio, market-weather model, execution cost tier, and live
            safeguard used across Chapters 1–8 explained in four parts: what it is, why it
            matters, how to read it in context, and how it shapes your decision.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-5 py-5">
          {/* Live Search & Category Filter */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <label htmlFor="glossary-search-input" className="sr-only">
                Search glossary concepts
              </label>
              <input
                id="glossary-search-input"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search terms, abbreviations (DSR, MAE, PSI, bps), or topics…"
                className="flex-1 min-w-0 min-h-[44px] sm:min-h-0 bg-bg border border-hairline-strong px-3 py-2 text-xs text-text placeholder:text-text-3 focus:outline-none focus:border-text transition-colors"
              />
              {search.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="er-drawer-action font-mono text-[11px] text-text-2 hover:text-text underline underline-offset-4 cursor-pointer shrink-0 px-1"
                >
                  Clear
                </button>
              )}
            </div>

            <div
              role="group"
              aria-label="Filter glossary by category"
              className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5 border-b border-hairline pb-3 font-mono text-[11px]"
            >
              <button
                type="button"
                aria-pressed={activeCategory === 'all'}
                onClick={() => setActiveCategory('all')}
                className={`underline-offset-4 transition-colors cursor-pointer ${
                  activeCategory === 'all'
                    ? 'text-text font-medium underline'
                    : 'text-text-2 hover:text-text'
                }`}
              >
                All ({searchMatched.length})
              </button>

              {GLOSSARY_CATEGORIES.map((cat) => {
                const selected = activeCategory === cat.id;
                const count = countsByCategory[cat.id];
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setActiveCategory(cat.id)}
                    className={`underline-offset-4 transition-colors cursor-pointer ${
                      selected
                        ? 'text-text font-medium underline'
                        : 'text-text-2 hover:text-text'
                    }`}
                  >
                    {cat.label} ({count})
                  </button>
                );
              })}
            </div>

            {activeCategoryMeta && (
              <p className="text-xs text-text-3 leading-relaxed">
                {activeCategoryMeta.description}
              </p>
            )}
          </section>

          {/* Matching Glossary Entries */}
          {visibleEntries.length === 0 ? (
            <div className="border-t border-hairline pt-6 space-y-2 text-xs text-text-2">
              <p>No glossary entries matched “{search.trim()}”.</p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setActiveCategory('all');
                }}
                className="font-mono text-[11px] text-text underline underline-offset-4 hover:text-mint cursor-pointer"
              >
                Show all {GLOSSARY_TERMS.length} concepts
              </button>
            </div>
          ) : (
            <div
              className="divide-y divide-hairline border-t border-hairline"
              data-testid="glossary-entry-list"
            >
              {visibleEntries.map((entry) => {
                const isHighlighted = highlightedKey === entry.key;
                const chMeta = CHAPTER_META_BY_ID[entry.chapterRef];
                const categoryLabel = CATEGORY_LABEL_BY_ID[entry.category];

                return (
                  <article
                    key={entry.key}
                    id={`glossary-entry-${entry.key}`}
                    data-glossary-key={entry.key}
                    data-highlighted={isHighlighted ? 'true' : undefined}
                    ref={(el) => {
                      if (el) {
                        entryRefs.current.set(entry.key, el);
                      } else {
                        entryRefs.current.delete(entry.key);
                      }
                    }}
                    className={`py-4 space-y-2.5 transition-colors ${
                      isHighlighted
                        ? 'bg-surface-2/70 border border-hairline-strong px-3.5 my-1'
                        : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <div className="min-w-0">
                        <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                          {categoryLabel}
                          {entry.abbreviation ? ` · ${entry.abbreviation}` : ''}
                        </div>
                        <h3 className="font-display text-[19px] leading-snug font-normal text-text mt-0.5">
                          {entry.term}
                        </h3>
                      </div>

                      {onJumpToChapter && (
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToChapter(entry.chapterRef);
                            onOpenChange(false);
                          }}
                          className="font-mono text-[11px] text-text-2 hover:text-text underline decoration-dotted underline-offset-4 transition-colors cursor-pointer shrink-0"
                        >
                          Jump to Ch. {entry.chapterRef}
                          {chMeta ? ` · ${chMeta.title}` : ''} →
                        </button>
                      )}
                    </div>

                    <dl className="space-y-2 text-xs leading-relaxed text-text-2">
                      <div>
                        <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
                          What it is
                        </dt>
                        <dd className="text-text">{entry.whatItIs}</dd>
                      </div>

                      <div>
                        <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
                          Why it matters
                        </dt>
                        <dd>{entry.whyItMatters}</dd>
                      </div>

                      <div>
                        <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
                          How it is used
                        </dt>
                        <dd>{entry.howItIsUsed}</dd>
                      </div>

                      <div>
                        <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
                          How it affects your decision
                        </dt>
                        <dd>{entry.decisionImpact}</dd>
                      </div>
                    </dl>

                    <div className="pt-2 border-t border-hairline flex flex-col gap-1 font-mono text-[10.5px] text-text-3">
                      <div>
                        <span className="uppercase tracking-[0.05em] text-text-2 mr-1.5">
                          Reference:
                        </span>
                        {entry.goodRange}
                      </div>
                      <div>
                        <span className="uppercase tracking-[0.05em] text-text-2 mr-1.5">
                          Formula:
                        </span>
                        {entry.formulaHint}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
