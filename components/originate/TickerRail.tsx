'use client';

/**
 * TickerRail — Slice C.2 v2 Task 6.1.
 *
 * Right-sidebar container for the originate dialogue surface that
 * houses per-ticker widgets (chart, news, fundamentals).  Self-hides
 * into a thin (``w-2``) handle when ``tickers`` is empty so existing
 * /originate layouts remain unchanged until tickers enter scope.  When
 * populated, renders ``<TickerTabs>`` at the top and ``<TickerPanel>``
 * for the currently selected ticker below.
 *
 * Subscribes to ``session.tickers + activeTicker`` via props (no Redux
 * — the parent of this component owns session state, consistent with
 * the rest of Slice C.2's prop-drilling convention).
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - bg-surface (populated rail background)
 *   - bg-surface-2 (collapsed handle background)
 *   - border-hairline (left border separating rail from chat surface)
 */

import { TickerTabs } from './TickerTabs';
import { TickerPanel } from './TickerPanel';

interface Props {
  tickers: string[];
  activeTicker: string | null;
  addTicker: (ticker: string) => void;
  removeTicker: (ticker: string) => void;
  setActiveTicker: (ticker: string | null) => void;
}

export function TickerRail({
  tickers,
  activeTicker,
  addTicker,
  removeTicker,
  setActiveTicker,
}: Props) {
  if (tickers.length === 0) {
    return (
      <aside
        className="w-2 bg-surface-2 border-l border-hairline"
        data-testid="ticker-rail-collapsed"
        aria-label="Ticker rail (collapsed; no tickers in scope)"
      />
    );
  }
  return (
    <aside
      className="flex flex-col w-80 border-l border-hairline bg-surface"
      data-testid="ticker-rail"
    >
      <TickerTabs
        tickers={tickers}
        activeTicker={activeTicker}
        addTicker={addTicker}
        removeTicker={removeTicker}
        setActiveTicker={setActiveTicker}
      />
      {activeTicker && <TickerPanel ticker={activeTicker} />}
    </aside>
  );
}
