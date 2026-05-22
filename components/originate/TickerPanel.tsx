'use client';

/**
 * TickerPanel — Slice C.2 v2 Task 6.1.
 *
 * Per-ticker widget stack inside ``TickerRail``.  Task 6.1 scaffolds the
 * stack layout + per-ticker context only; widget bodies land in:
 *   - Task 6.2 — OHLCVChart
 *   - Task 6.3 — NewsCard
 *   - Task 6.4 — FundamentalsCard
 *
 * The placeholder slots are intentionally inert so visual regression
 * baselines for the container are captured before widget content
 * shifts the layout.
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - bg-surface-2 (placeholder slot background)
 *   - border-hairline (1px subtle border)
 *   - text-text-2, text-text-3 (foreground scale)
 */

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
      {/* OHLCVChart — Task 6.2 */}
      <div
        data-testid="ohlcv-slot"
        className="h-[180px] bg-surface-2 rounded border border-hairline flex items-center justify-center text-text-3 text-xs"
      >
        OHLCV chart
      </div>
      {/* NewsCard — Task 6.3 */}
      <div
        data-testid="news-slot"
        className="bg-surface-2 rounded border border-hairline px-2 py-1 text-xs text-text-3"
      >
        News
      </div>
      {/* FundamentalsCard — Task 6.4 */}
      <div
        data-testid="fundamentals-slot"
        className="bg-surface-2 rounded border border-hairline px-2 py-1 text-xs text-text-3"
      >
        Fundamentals
      </div>
    </div>
  );
}
