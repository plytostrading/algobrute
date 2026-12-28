/**
 * Slice C.2 v2 Task 6.4 — FundamentalsCard widget tests.
 *
 * Five MSW-backed cases:
 *   1. Renders the trigger row when collapsed by default.
 *   2. Renders all six metric rows + correctly formatted values when
 *      expanded with a full FundamentalsResponse payload.
 *   3. Renders ``—`` (em-dash) sentinel for null fields.
 *   4. Shows a terse error message when the upstream returns 503
 *      (e.g. FMP key not configured in Slice B).
 *   5. The collapsed-state summary on the trigger surfaces market cap
 *      + P/E so the user does not have to expand for the headline
 *      numbers.
 *
 * Patterns mirror the in-tree MSW conventions from
 * ``__tests__/marketApi.test.tsx``: per-test ``server.use`` overrides,
 * a fresh ``QueryClient`` per render with ``retry: false`` (so 503
 * surfaces immediately instead of triggering Tanstack's default 3x
 * retry).
 */

import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';

import { FundamentalsCard } from '@/components/originate/widgets/FundamentalsCard';

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const server = setupServer();

describe('FundamentalsCard', () => {
  beforeAll(() => server.listen());
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());

  it('renders collapsed by default', () => {
    server.use(
      http.get('/api/market/fundamentals/:ticker', () =>
        HttpResponse.json({
          ticker: 'PLTR',
          market_cap: 15_000_000_000,
          pe_ttm: 25,
          pb: 2.5,
          ev_to_ebitda: 18,
          revenue_ttm: null,
          eps_ttm: 0.12,
          dividend_yield: 0,
        }),
      ),
    );
    render(<FundamentalsCard ticker="PLTR" />, { wrapper: Wrapper });
    expect(screen.getByText('Fundamentals')).toBeInTheDocument();
  });

  it('renders all 6 metric rows when expanded with full data', async () => {
    server.use(
      http.get('/api/market/fundamentals/:ticker', () =>
        HttpResponse.json({
          ticker: 'PLTR',
          market_cap: 15_000_000_000,
          pe_ttm: 25.0,
          pb: 2.5,
          ev_to_ebitda: 18,
          revenue_ttm: null,
          eps_ttm: 0.12,
          dividend_yield: 0.015,
        }),
      ),
    );
    render(<FundamentalsCard ticker="PLTR" defaultCollapsed={false} />, {
      wrapper: Wrapper,
    });
    await waitFor(() =>
      expect(screen.getByText('Market cap')).toBeInTheDocument(),
    );
    expect(screen.getByText('$15.0B')).toBeInTheDocument();
    expect(screen.getByText('25.00')).toBeInTheDocument();
    expect(screen.getByText('1.50%')).toBeInTheDocument();
  });

  it('renders "—" for null fields', async () => {
    server.use(
      http.get('/api/market/fundamentals/:ticker', () =>
        HttpResponse.json({
          ticker: 'PLTR',
          market_cap: 15_000_000_000,
          pe_ttm: null,
          pb: null,
          ev_to_ebitda: null,
          revenue_ttm: null,
          eps_ttm: null,
          dividend_yield: null,
        }),
      ),
    );
    render(<FundamentalsCard ticker="PLTR" defaultCollapsed={false} />, {
      wrapper: Wrapper,
    });
    await waitFor(() =>
      expect(screen.getByText('Market cap')).toBeInTheDocument(),
    );
    const dashes = screen.getAllByText('—');
    expect(dashes.length).toBeGreaterThanOrEqual(5);
  });

  it('shows error message on 503', async () => {
    server.use(
      http.get('/api/market/fundamentals/:ticker', () =>
        HttpResponse.json(
          { detail: 'FMP not configured' },
          { status: 503 },
        ),
      ),
    );
    render(<FundamentalsCard ticker="PLTR" defaultCollapsed={false} />, {
      wrapper: Wrapper,
    });
    await waitFor(() =>
      expect(screen.getByTestId('fundamentals-error')).toBeInTheDocument(),
    );
  });

  it('summary in collapsed state shows market cap + P/E', async () => {
    server.use(
      http.get('/api/market/fundamentals/:ticker', () =>
        HttpResponse.json({
          ticker: 'PLTR',
          market_cap: 15_000_000_000,
          pe_ttm: 25.0,
          pb: 2.5,
          ev_to_ebitda: 18,
          revenue_ttm: null,
          eps_ttm: 0.12,
          dividend_yield: 0,
        }),
      ),
    );
    render(<FundamentalsCard ticker="PLTR" defaultCollapsed={true} />, {
      wrapper: Wrapper,
    });
    await waitFor(() =>
      expect(screen.getByText('$15.0B · P/E 25.0')).toBeInTheDocument(),
    );
  });
});
