'use client';

import { ShieldCheck, AlertTriangle, Info, X } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  REALITY_LENS_ENTRIES,
  REALITY_LENS_LEVEL_META,
} from '@/lib/realityLens';
import type { RealityLensEntry, ReportChapterId } from '@/types/equityReport';

interface RealityLensDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedEntryId: string | null;
  activeChapter: ReportChapterId;
  onSelectEntry: (entryId: string) => void;
}

export function RealityLensDrawer({
  open,
  onOpenChange,
  selectedEntryId,
  activeChapter,
  onSelectEntry,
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
        className="w-full sm:max-w-md overflow-y-auto border-hairline-strong bg-surface text-text"
      >
        <SheetHeader className="border-b border-hairline pb-4">
          <div className="flex items-center justify-between gap-2">
            <SheetTitle className="font-display text-2xl font-normal tracking-tight">
              Reality Lens Inspector
            </SheetTitle>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-text-2"
              onClick={() => onOpenChange(false)}
              aria-label="Close Reality Lens inspector"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <SheetDescription className="text-xs text-text-2">
            Provenance, precision tier, and honest caveats for every surface widget.
            Off by default so narrative copy stays uncluttered.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-5 py-4">
          {activeEntry && levelMeta && (
            <section className="rounded-lg border border-hairline-strong bg-surface-2/60 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-wider text-text-2">
                  {activeEntry.id}
                </span>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {activeEntry.precisionTier}
                  </Badge>
                  <Badge variant="outline" className={levelMeta.badgeClass}>
                    {activeEntry.level === 'GREEN' && (
                      <ShieldCheck className="mr-1 h-3 w-3" />
                    )}
                    {activeEntry.level === 'YELLOW' && (
                      <Info className="mr-1 h-3 w-3" />
                    )}
                    {activeEntry.level === 'AMBER' && (
                      <AlertTriangle className="mr-1 h-3 w-3" />
                    )}
                    {activeEntry.level} · {levelMeta.label}
                  </Badge>
                </div>
              </div>

              <div>
                <h3 className="text-sm font-medium text-text">
                  {activeEntry.widget}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-text-2">
                  {activeEntry.caveat}
                </p>
              </div>

              {activeEntry.relabelApplied && (
                <div className="rounded-md border border-warn/30 bg-warn/10 px-2.5 py-2 text-[11px] text-text">
                  <span className="font-mono uppercase text-[9px] text-warn block mb-0.5">
                    v8 Relabel Enforced
                  </span>
                  {activeEntry.relabelApplied}
                </div>
              )}

              <div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-text-3 mb-1">
                  Source Paths
                </div>
                <ul className="space-y-1">
                  {activeEntry.sourcePaths.map((sp) => (
                    <li
                      key={sp}
                      className="rounded bg-bg/70 px-2 py-1 font-mono text-[10px] text-text-2 break-all"
                    >
                      {sp}
                    </li>
                  ))}
                </ul>
              </div>

              {activeEntry.ticket && (
                <div className="text-[10px] font-mono text-text-3">
                  Tracked under YouTrack {activeEntry.ticket}
                </div>
              )}
            </section>
          )}

          <section className="space-y-2">
            <div className="font-mono text-[10px] uppercase tracking-wider text-text-3">
              Audited Widgets (Active Chapter & Chrome)
            </div>
            <div className="space-y-1.5">
              {chapterEntries.map((entry) => {
                const meta = REALITY_LENS_LEVEL_META[entry.level];
                const isSelected = activeEntry?.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => onSelectEntry(entry.id)}
                    className={`w-full rounded-md border px-3 py-2 text-left transition-colors ${
                      isSelected
                        ? 'border-mint/60 bg-mint/10'
                        : 'border-hairline bg-surface hover:bg-surface-2'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-text">
                        {entry.widget}
                      </span>
                      <span
                        className={`rounded-full border px-1.5 py-0.5 font-mono text-[9px] ${meta.badgeClass}`}
                      >
                        {entry.level}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-text-3">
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
