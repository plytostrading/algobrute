'use client';

import { X } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import {
  REALITY_LENS_ENTRIES,
  REALITY_LENS_LEVEL_META,
} from '@/lib/realityLens';
import {
  EditorialNote,
  StatusWord,
  type StatusTone,
} from '@/components/equity-report/EditorialPrimitives';
import type { RealityLensEntry, ReportChapterId } from '@/types/equityReport';

interface RealityLensDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedEntryId: string | null;
  activeChapter: ReportChapterId;
  onSelectEntry: (entryId: string) => void;
  paperTheme?: 'paper' | 'charcoal';
}

function levelToTone(level: RealityLensEntry['level']): StatusTone {
  if (level === 'GREEN') return 'good';
  if (level === 'AMBER') return 'warn';
  return 'muted';
}

export function RealityLensDrawer({
  open,
  onOpenChange,
  selectedEntryId,
  activeChapter,
  onSelectEntry,
  paperTheme = 'paper',
}: RealityLensDrawerProps) {
  const allEntries = Object.values(REALITY_LENS_ENTRIES);
  const activeEntry: RealityLensEntry | null =
    (selectedEntryId ? REALITY_LENS_ENTRIES[selectedEntryId] : null) ??
    allEntries.find((e) => e.chapter === activeChapter) ??
    allEntries[0] ??
    null;

  const chapterEntries = allEntries.filter(
    (e) => e.chapter === activeChapter || e.chapter === 0,
  );

  const levelMeta = activeEntry
    ? REALITY_LENS_LEVEL_META[activeEntry.level]
    : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        data-er-theme={paperTheme}
        className="er-paper w-full sm:max-w-md overflow-y-auto border-hairline-strong bg-surface text-text px-6"
      >
        <SheetHeader className="border-b border-hairline pb-4 px-0">
          <div className="flex items-center justify-between gap-2">
            <SheetTitle className="font-display text-2xl font-normal tracking-tight text-text">
              Reality Lens Inspector
            </SheetTitle>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-text-2 hover:text-text"
              onClick={() => onOpenChange(false)}
              aria-label="Close Reality Lens inspector"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <SheetDescription className="text-xs text-text-2">
            Provenance, precision tier, and caveats for every report widget.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 py-5">
          {activeEntry && levelMeta && (
            <section className="space-y-3 border-b border-hairline pb-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-mono text-[11px] uppercase tracking-[0.05em] text-text-2">
                  {activeEntry.id} · {activeEntry.precisionTier}
                </span>
                <StatusWord tone={levelToTone(activeEntry.level)}>
                  {activeEntry.level} · {levelMeta.label}
                </StatusWord>
              </div>

              <div>
                <h3 className="text-sm font-medium text-text">
                  {activeEntry.widget}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-text-2">
                  {activeEntry.caveat}
                </p>
              </div>

              {activeEntry.relabelApplied && (
                <EditorialNote label="Relabel:" tone="warn">
                  {activeEntry.relabelApplied}
                </EditorialNote>
              )}

              <div className="pt-1">
                <div className="font-mono text-[11px] uppercase tracking-[0.05em] text-text-2 mb-1.5">
                  Source Paths
                </div>
                <ul className="space-y-1 font-mono text-[11px] text-text-2">
                  {activeEntry.sourcePaths.map((sp) => (
                    <li key={sp} className="break-all border-b border-hairline py-1 last:border-b-0">
                      {sp}
                    </li>
                  ))}
                </ul>
              </div>

              {activeEntry.ticket && (
                <div className="text-[11px] font-mono text-text-2">
                  Tracked under YouTrack {activeEntry.ticket}
                </div>
              )}
            </section>
          )}

          <section className="space-y-2">
            <div className="font-mono text-[11px] uppercase tracking-[0.05em] text-text-2">
              Audited Widgets (Active Chapter & Chrome)
            </div>
            <div className="divide-y divide-hairline border-t border-hairline">
              {chapterEntries.map((entry) => {
                const isSelected = activeEntry?.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => onSelectEntry(entry.id)}
                    className={`w-full py-2.5 text-left transition-colors ${
                      isSelected ? 'text-text' : 'text-text-2 hover:text-text'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={`text-xs ${isSelected ? 'font-semibold text-text' : 'font-medium text-text'}`}>
                        {entry.widget}
                      </span>
                      <StatusWord tone={levelToTone(entry.level)}>
                        {entry.level}
                      </StatusWord>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-text-2">
                      {entry.id} · {entry.precisionTier}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
