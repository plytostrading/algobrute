'use client';

import { useMemo, useState, type FormEvent } from 'react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { JitLayoutEngine } from '@/components/equity-report/JitLayoutEngine';
import { WATERCOLOR_AVATARS } from '@/lib/equityReportAnalytics';
import {
  chapterStarterQuestions,
  queryJitSection,
  type JitReportSectionSpec,
  type JitTierBHandoffBlock,
} from '@/lib/jitLayoutEngine';
import { REPORT_CHAPTERS } from '@/lib/speed1Prose';
import type { EquityReportBundle, ReportChapterId } from '@/types/equityReport';

export interface AskReportDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bundle: EquityReportBundle;
  peerBundles: readonly EquityReportBundle[];
  activeChapter: ReportChapterId;
  paperTheme?: 'paper' | 'charcoal';
  onAddToChapter: (section: JitReportSectionSpec) => void;
  onPopOutToTab: (section: JitReportSectionSpec) => void;
  onPinSection: (section: JitReportSectionSpec) => void;
  onRequestTierB?: (
    block: JitTierBHandoffBlock,
    section: JitReportSectionSpec,
  ) => void;
  savedSectionIds?: ReadonlySet<string>;
  pinnedSectionIds?: ReadonlySet<string>;
}

/**
 * Quiet editorial slide-over Q&A drawer for asking analytical questions across any chapter.
 * Runs deterministic Tier A local queries (or Live API when connected) and renders
 * grounded blocks via `<JitLayoutEngine />`.
 */
export function AskReportDrawer({
  open,
  onOpenChange,
  bundle,
  peerBundles,
  activeChapter,
  paperTheme = 'paper',
  onAddToChapter,
  onPopOutToTab,
  onPinSection,
  onRequestTierB,
  savedSectionIds,
  pinnedSectionIds,
}: AskReportDrawerProps) {
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<JitReportSectionSpec[]>([]);
  const [activeResultId, setActiveResultId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const chapterMeta =
    REPORT_CHAPTERS.find((c) => c.id === activeChapter) ?? REPORT_CHAPTERS[0];
  const avatar = WATERCOLOR_AVATARS[activeChapter];
  const starters = useMemo(
    () => chapterStarterQuestions(activeChapter),
    [activeChapter],
  );

  const activeResult = useMemo(
    () =>
      history.find((s) => s.id === activeResultId) ?? history[0] ?? null,
    [history, activeResultId],
  );

  const runQuestion = async (rawQuestion: string) => {
    const cleaned = rawQuestion.trim();
    if (!cleaned || loading) return;
    setLoading(true);
    setFeedback(null);
    try {
      const result = await queryJitSection({
        mode: bundle.dataSource,
        jobId: bundle.summary.job_id,
        question: cleaned,
        chapterScope: activeChapter,
        bundle,
        peerBundles,
      });
      setHistory((prev) => [
        result,
        ...prev.filter((item) => item.id !== result.id),
      ]);
      setActiveResultId(result.id);
      setDraft('');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runQuestion(draft);
  };

  const isSaved = activeResult
    ? Boolean(savedSectionIds?.has(activeResult.id))
    : false;
  const isPinned = activeResult
    ? Boolean(pinnedSectionIds?.has(activeResult.id) || activeResult.pinned)
    : false;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        role="dialog"
        aria-modal="true"
        showCloseButton={false}
        data-er-theme={paperTheme}
        className="er-paper er-drawer-body w-full sm:max-w-2xl overflow-y-auto border-hairline-strong bg-surface text-text px-4 sm:px-6"
      >
        <SheetHeader className="border-b border-hairline pb-4 px-0">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="er-avatar-frame w-12 h-12">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={avatar.imagePath}
                  alt={avatar.alt}
                  width={48}
                  height={48}
                  className="w-12 h-12 object-contain select-none"
                />
              </div>
              <div className="min-w-0">
                <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-text-3">
                  {chapterMeta.shortLabel} · {avatar.characterName}
                </div>
                <SheetTitle className="font-display text-2xl font-normal tracking-tight text-text">
                  Ask Report
                </SheetTitle>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close Ask Report drawer"
              className="er-drawer-action font-mono text-xs text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer shrink-0 pt-1"
            >
              Close ×
            </button>
          </div>
          <SheetDescription className="text-xs text-text-2 leading-relaxed">
            Grounded analytical queries over{' '}
            <span className="font-mono text-text">
              {bundle.summary.strategy_id}
            </span>{' '}
            ({bundle.summary.ticker}). Tier A runs instantaneously with zero
            Deflated Sharpe Ratio (DSR) trial cost; rule changes preview first
            and ask before a +1 Search Trial second-stage backtest.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 py-5">
          {/* Question composer */}
          <section className="space-y-3">
            <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
              <label htmlFor="ask-report-input" className="sr-only">
                Ask a question about this report
              </label>
              <input
                id="ask-report-input"
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                disabled={loading}
                placeholder={`Ask ${avatar.characterName} about ${chapterMeta.title.toLowerCase()}…`}
                className="flex-1 min-w-0 min-h-[44px] sm:min-h-0 bg-bg border border-hairline-strong px-3 py-2 text-xs text-text placeholder:text-text-3 focus:outline-none focus:border-text transition-colors"
              />
              <button
                type="submit"
                disabled={loading || draft.trim().length === 0}
                className="er-drawer-action justify-center px-4 py-2 bg-text text-bg font-mono text-[11px] tracking-[0.03em] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer shrink-0"
              >
                {loading ? 'Analyzing…' : 'Ask'}
              </button>
            </form>

            {/* Starter questions as quiet underlined links (zero pills) */}
            <div className="space-y-1.5">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Suggested for {chapterMeta.title}
              </div>
              <div className="flex flex-col items-start gap-1.5">
                {starters.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={loading}
                    onClick={() => void runQuestion(q)}
                    className="text-left text-xs text-text-2 hover:text-text underline decoration-hairline-strong underline-offset-4 hover:decoration-text transition-colors cursor-pointer disabled:opacity-40"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Session query selector when multiple answers exist */}
          {history.length > 1 && (
            <section className="border-t border-hairline pt-3 space-y-1.5">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Recent in this session ({history.length})
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {history.map((item) => {
                  const selected = activeResult?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveResultId(item.id)}
                      className={`font-mono text-[11px] underline-offset-4 cursor-pointer transition-colors ${
                        selected
                          ? 'text-text font-medium underline'
                          : 'text-text-2 hover:text-text'
                      }`}
                    >
                      {item.title}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Active JIT answer + placement controls */}
          {activeResult ? (
            <section className="space-y-3" data-testid="ask-report-result">
              <div className="flex flex-wrap items-center justify-between gap-3 border-y border-hairline py-2 font-mono text-[11px]">
                <span className="text-text-3">
                  Place result in report:
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      onAddToChapter(activeResult);
                      setFeedback(`Added "${activeResult.title}" to ${chapterMeta.title}.`);
                    }}
                    className="text-text hover:text-mint underline underline-offset-4 cursor-pointer"
                  >
                    {isSaved ? 'In chapter ✓' : 'Add to chapter'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onPopOutToTab(activeResult);
                      onOpenChange(false);
                    }}
                    className="text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer"
                  >
                    Pop out to tab
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onPinSection(activeResult);
                      setFeedback(
                        isPinned
                          ? `Unpinned "${activeResult.title}".`
                          : `Pinned "${activeResult.title}" to report.`,
                      );
                    }}
                    className="text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer"
                  >
                    {isPinned ? 'Pinned ✓' : 'Pin'}
                  </button>
                </div>
              </div>

              {feedback && (
                <div
                  role="status"
                  className="font-mono text-[11px] text-mint"
                >
                  {feedback}
                </div>
              )}

              <JitLayoutEngine
                section={{ ...activeResult, pinned: isPinned }}
                onTogglePin={() => onPinSection(activeResult)}
                onTogglePopOut={() => {
                  onPopOutToTab(activeResult);
                  onOpenChange(false);
                }}
                onRequestTierB={(block, sec) => {
                  onOpenChange(false);
                  onRequestTierB?.(block, sec);
                }}
              />
            </section>
          ) : (
            <div className="border-t border-hairline pt-5 text-xs text-text-3 leading-relaxed">
              Choose a suggested question above or type your own to compute a
              grounded editorial section directly from this run’s verified
              artifacts.
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
