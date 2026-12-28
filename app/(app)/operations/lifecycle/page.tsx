'use client';

/**
 * /operations/lifecycle — single-bot lifecycle inspector.
 *
 * Reads ``?bot=<bot_id>`` from the URL and mounts the LifecyclePanel
 * against the real Lane 3A endpoint.  This route exists so the panel
 * is reachable as a peer surface to the bot detail drawer without
 * requiring a full bot-snapshot prefetch.  The panel itself fetches
 * via ``useLifecycleSummary`` against ``GET /api/v1/bots/{id}/lifecycle``
 * — no synthetic data lives here.
 */

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

import LifecyclePanel from '@/components/operations/LifecyclePanel';

function LifecyclePageInner() {
  const searchParams = useSearchParams();
  const botId = searchParams.get('bot');

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">Bot lifecycle</h2>
        <p className="text-sm text-muted-foreground">
          Per-regime qualification, harness mode, and decay status for the
          selected bot.
        </p>
      </div>
      <LifecyclePanel botId={botId} />
    </div>
  );
}

export default function LifecyclePage() {
  return (
    <Suspense
      fallback={
        <div className="text-sm text-muted-foreground">Loading lifecycle…</div>
      }
    >
      <LifecyclePageInner />
    </Suspense>
  );
}
