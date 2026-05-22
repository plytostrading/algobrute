'use client';

/**
 * /originate — Strategy origination dialogue.
 *
 * Wave 1.A skeleton (chat + phase panel) extended by Slice C.2 v2
 * (Task 7.1) with three new customer-facing surfaces:
 *
 *   - <PreFlightCockpit>: modal that captures pre-conditioning
 *     constraints (tickers, holding period, strategy class, position
 *     sizing, risk tolerance) before the first dialogue turn.  Mounts
 *     on first load when there is no ``?session=`` in the URL; resume
 *     paths skip the cockpit because the engine persists the bundle
 *     into ``DialogueState`` on first ingest.
 *   - <ConstraintStrip>: horizontal pill bar above the chat that lets
 *     the user inspect / edit the captured constraints without
 *     re-opening the modal.  An "Edit all" affordance re-opens the
 *     cockpit.
 *   - <TickerRail>: right-rail container that supplants the
 *     <PhaseStatusPanel> as soon as any ticker enters scope.  When no
 *     tickers are in scope the original PhaseStatusPanel remains
 *     visible — preserves the Wave 1.A baseline for users who never
 *     mention a ticker.
 *
 * URL-param resume: when the URL carries ``?session=<uuid>`` the page
 * fetches the persisted ``DialogueSessionSummary`` from the Slice C.1
 * endpoint ``/api/dialogue/session/{id}`` and hydrates the dialogue
 * hook's pre-conditioning state.  The cockpit is suppressed for the
 * resume path; the user can re-open it manually via "Edit all" if
 * they want to change constraints mid-session.
 */

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import OriginateChat from '@/components/originate/OriginateChat';
import PhaseStatusPanel from '@/components/originate/PhaseStatusPanel';
import { PreFlightCockpit } from '@/components/originate/PreFlightCockpit';
import { ConstraintStrip } from '@/components/originate/ConstraintStrip';
import { TickerRail } from '@/components/originate/TickerRail';
import { useDialogueSession } from '@/hooks/useDialogueSession';
import type { PreConditioningBundle } from '@/types/originate';

interface DialogueSessionSummaryShape {
  pre_conditioning?: PreConditioningBundle | null;
}

export default function OriginatePage() {
  const session = useDialogueSession();
  const searchParams = useSearchParams();
  const sessionIdFromUrl = searchParams?.get('session') ?? null;
  const [cockpitOpen, setCockpitOpen] = useState<boolean>(!sessionIdFromUrl);
  const [resumeAttempted, setResumeAttempted] = useState<boolean>(false);

  // Resume path: when URL has ?session=<uuid>, fetch the persisted
  // session summary and hydrate the dialogue hook's pre-conditioning
  // bundle.  Cockpit stays closed because the engine has already
  // persisted the bundle on the originating turn — re-prompting the
  // user would be redundant.  A failed fetch is intentionally
  // non-fatal: the cockpit stays closed and the user can re-open it
  // via "Edit all" if they want to set fresh constraints.
  useEffect(() => {
    if (!sessionIdFromUrl || resumeAttempted) return;
    setResumeAttempted(true);
    setCockpitOpen(false);
    fetch(`/api/dialogue/session/${sessionIdFromUrl}`, {
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((summary: DialogueSessionSummaryShape | null) => {
        if (summary?.pre_conditioning) {
          session.setPreConditioning(summary.pre_conditioning);
        }
      })
      .catch(() => {
        // Resume failed — leave cockpit closed; user can manually
        // re-open via "Edit all" to set fresh constraints.
      });
  }, [sessionIdFromUrl, resumeAttempted, session]);

  function handleCockpitSubmit(bundle: PreConditioningBundle) {
    session.setPreConditioning(bundle);
    setCockpitOpen(false);
  }

  function handleCockpitSkip() {
    setCockpitOpen(false);
  }

  function handleEditAll() {
    setCockpitOpen(true);
  }

  return (
    <div className="flex flex-col gap-6" data-testid="originate-page">
      <PreFlightCockpit
        isOpen={cockpitOpen}
        onSubmit={handleCockpitSubmit}
        onSkip={handleCockpitSkip}
      />

      <div>
        <h2 className="text-lg font-semibold">Originate</h2>
        <p className="text-sm text-text-2">
          Talk through your strategy idea — our agents validate it with a quick
          backtest before you commit to deploying.
        </p>
      </div>

      <ConstraintStrip
        preConditioning={session.preConditioning}
        setPreConditioning={session.setPreConditioning}
        onEditAll={handleEditAll}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-h-[560px]">
          <OriginateChat session={session} />
        </div>
        <div>
          {session.tickers.length > 0 ? (
            <TickerRail
              tickers={session.tickers}
              activeTicker={session.activeTicker}
              addTicker={session.addTicker}
              removeTicker={session.removeTicker}
              setActiveTicker={session.setActiveTicker}
            />
          ) : (
            <PhaseStatusPanel
              phase={session.phase}
              lightBacktest={session.lightBacktest}
            />
          )}
        </div>
      </div>
    </div>
  );
}
