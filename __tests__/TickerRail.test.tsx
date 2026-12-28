/**
 * Slice C.2 v2 Task 6.1 — TickerRail container tests.
 *
 * Verifies the right-sidebar container that self-hides into a thin
 * handle when zero tickers are in scope and renders the tab strip +
 * per-ticker panel when populated.  TickerPanel only renders when an
 * activeTicker is selected (even if tickers[] is non-empty).
 *
 * Task 6.5 wire-up note: TickerPanel now mounts OHLCVChart, NewsCard,
 * and FundamentalsCard, each of which calls ``useGetXxxQuery`` from
 * ``lib/marketApi``.  The populated-rail test therefore mounts a
 * QueryClientProvider + MSW handlers for the three ``/api/market/*``
 * endpoints so the React-Query hooks don't crash with "No QueryClient
 * set" or hit the network.
 */

import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { TickerRail } from '@/components/originate/TickerRail';

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe('TickerRail', () => {
  const server = setupServer(
    http.get('/api/market/ohlcv/:ticker', () =>
      HttpResponse.json({ ticker: 'PLTR', period: '18m', bars: [] }),
    ),
    http.get('/api/market/news/:ticker', () =>
      HttpResponse.json({ ticker: 'PLTR', items: [] }),
    ),
    http.get('/api/market/fundamentals/:ticker', () =>
      HttpResponse.json({
        ticker: 'PLTR',
        market_cap: null,
        pe_ttm: null,
        pb: null,
        ev_to_ebitda: null,
        revenue_ttm: null,
        eps_ttm: null,
        dividend_yield: null,
      }),
    ),
  );
  beforeAll(() => server.listen());
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());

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
      { wrapper: Wrapper },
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
