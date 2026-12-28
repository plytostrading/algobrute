'use client';

/**
 * TickerPanel — Slice C.2 v2 Task 6.5 (widget wire-up).
 *
 * Per-ticker widget stack inside ``TickerRail``.  Task 6.1 shipped the
 * stack layout with three placeholder slots; this task replaces those
 * slots with the real widgets that landed in:
 *
 *   - Task 6.2 — ``OHLCVChart``  (per-ticker close-price chart)
 *   - Task 6.3 — ``NewsCard``    (collapsed news list, count badge)
 *   - Task 6.4 — ``FundamentalsCard`` (collapsed key metrics)
 *
 * Container layout (classes + outer testid) is preserved verbatim from
 * Task 6.1 so visual-regression baselines and ``TickerRail`` snapshot
 * tests do not shift.
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - text-text-2 (foreground scale on the header)
 */

import { OHLCVChart } from './widgets/OHLCVChart';
import { NewsCard } from './widgets/NewsCard';
import { FundamentalsCard } from './widgets/FundamentalsCard';

interface Props {
  ticker: string;
}

export function TickerPanel({ ticker }: Props) {
  return (
    <div
      className="flex-1 overflow-y-auto p-2 space-y-2"
      data-testid={`ticker-panel-${ticker}`}
    >
      <header
        className="text-xs font-semibold text-text-2 px-1"
        data-testid="ticker-panel-header"
      >
        {ticker}
      </header>
      <OHLCVChart ticker={ticker} period="18m" />
      <NewsCard ticker={ticker} limit={5} defaultCollapsed />
      <FundamentalsCard ticker={ticker} defaultCollapsed />
    </div>
  );
}
