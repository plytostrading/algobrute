/**
 * Slice C.2 v2 Task 6.1 — TickerRail container tests.
 *
 * Verifies the right-sidebar container that self-hides into a thin
 * handle when zero tickers are in scope and renders the tab strip +
 * per-ticker panel when populated.  TickerPanel only renders when an
 * activeTicker is selected (even if tickers[] is non-empty).
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TickerRail } from '@/components/originate/TickerRail';

describe('TickerRail', () => {
  it('renders thin collapsed handle when tickers is empty', () => {
    render(
      <TickerRail
        tickers={[]}
        activeTicker={null}
        addTicker={() => {}}
        removeTicker={() => {}}
        setActiveTicker={() => {}}
      />,
    );
    expect(screen.getByTestId('ticker-rail-collapsed')).toBeInTheDocument();
    expect(screen.queryByTestId('ticker-rail')).not.toBeInTheDocument();
  });

  it('renders full rail with tabs + panel when populated', () => {
    render(
      <TickerRail
        tickers={['PLTR']}
        activeTicker="PLTR"
        addTicker={() => {}}
        removeTicker={() => {}}
        setActiveTicker={() => {}}
      />,
    );
    expect(screen.getByTestId('ticker-rail')).toBeInTheDocument();
    expect(screen.getByTestId('ticker-tabs')).toBeInTheDocument();
    expect(screen.getByTestId('ticker-panel-PLTR')).toBeInTheDocument();
  });

  it('does not render TickerPanel when activeTicker is null even with tickers', () => {
    render(
      <TickerRail
        tickers={['PLTR']}
        activeTicker={null}
        addTicker={() => {}}
        removeTicker={() => {}}
        setActiveTicker={() => {}}
      />,
    );
    expect(screen.getByTestId('ticker-rail')).toBeInTheDocument();
    expect(screen.queryByTestId('ticker-panel-PLTR')).not.toBeInTheDocument();
  });
});
