/**
 * Slice C.2 v2 Task 6.5 — TickerPanel widget wire-up tests.
 *
 * Verifies that ``TickerPanel`` renders the three real widgets landed
 * in Tasks 6.2 (OHLCVChart), 6.3 (NewsCard), and 6.4 (FundamentalsCard)
 * in place of the placeholder slots from Task 6.1.
 *
 * Widgets perform per-ticker vendor calls through React Query so the
 * test mounts a fresh ``QueryClientProvider`` and stubs the three
 * ``/api/market/*`` endpoints with MSW.
 */

import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { TickerPanel } from '@/components/originate/TickerPanel';

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe('TickerPanel', () => {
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

  it('renders header with ticker symbol', () => {
    render(<TickerPanel ticker="PLTR" />, { wrapper: Wrapper });
    expect(screen.getByTestId('ticker-panel-header')).toHaveTextContent(
      'PLTR',
    );
  });

  it('renders 3 widget components (OHLCV, News, Fundamentals)', () => {
    render(<TickerPanel ticker="PLTR" />, { wrapper: Wrapper });
    // The 3 widgets identify themselves via these testids/labels:
    expect(screen.getByText('News')).toBeInTheDocument();
    expect(screen.getByText('Fundamentals')).toBeInTheDocument();
    // OHLCV has skeleton/error/empty state depending on data; check
    // that the outer panel container is present.
    expect(screen.getByTestId('ticker-panel-PLTR')).toBeInTheDocument();
    // The widget Collapsible.Root containers should be mounted —
    // these are not exposed by the Task 6.1 placeholder slots, so
    // their presence pins the wire-up.
    expect(screen.getByTestId('news-card')).toBeInTheDocument();
    expect(screen.getByTestId('fundamentals-card')).toBeInTheDocument();
    // Placeholder slots from Task 6.1 must be gone.
    expect(screen.queryByTestId('ohlcv-slot')).not.toBeInTheDocument();
    expect(screen.queryByTestId('news-slot')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fundamentals-slot')).not.toBeInTheDocument();
  });
});
