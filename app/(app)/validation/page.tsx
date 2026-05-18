'use client';

/**
 * Validation — v3 page (skeleton).
 *
 * Mirrors App B's Validation surface. Workbench's "Trade Simulation"
 * tab is overlapping in spirit but App B treats Validation as a
 * standalone page with its own chapter-based replay surface. Full
 * build follows in the next wave.
 */

import { V3SectionHeader } from '@/components/v3/primitives/SectionHeader';
import { V3FaultPanel } from '@/components/v3/primitives/FaultPanel';

export default function ValidationPage() {
  return (
    <div className="flex flex-col gap-6">
      <V3SectionHeader
        eyebrow="05 — Validation"
        title="Replay & validate"
        sub="Re-run a completed backtest against a reserved holdout window. See decisions, trades, and counterfactual P&L side by side."
      />
      <V3FaultPanel
        eyebrow="Coming next wave"
        title="Validation replay surface"
        sub="The full v3 replay scrubber, decision telemetry, and OOS-vs-discovery comparison views are queued for the next build. The route exists so the sidebar item lands somewhere coherent."
      />
    </div>
  );
}
