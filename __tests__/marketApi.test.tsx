/**
 * Slice C.2 v2 Task 3.1 — Tanstack Query hook tests for ``lib/marketApi.ts``.
 *
 * Validates the three new hooks that consume Slice B's
 * ``/api/market/*`` REST endpoints:
 *   - ``useGetOhlcvQuery``         (OHLCV history; 24h Slice B cache)
 *   - ``useGetNewsQuery``          (recent news;   15 min Slice B cache)
 *   - ``useGetFundamentalsQuery``  (fundamentals;  24h Slice B cache)
 *
 * Wire-shape parity with the engine Pydantic models in
 * ``src/algobrute/contracts/market.py`` (Slice B) is verified by the
 * MSW handlers in ``../mocks/handlers.ts``: each handler emits a JSON
 * body whose fields match the corresponding response model 1:1, so a
 * runtime drift on either side surfaces as a parse / type failure
 * here.
 *
 * The ``enabled: false`` path (passing ``null`` as the hook argument)
 * is also covered so callers can safely conditionally fetch — e.g.
 * the ticker rail only fires the OHLCV query once a ticker has been
 * extracted.
 */

import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { handlers } from '../mocks/handlers';
import {
  useGetOhlcvQuery,
  useGetNewsQuery,
  useGetFundamentalsQuery,
} from '../lib/marketApi';

const server = setupServer(...handlers);
beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('marketApi', () => {
  it('useGetOhlcvQuery returns parsed OHLCVHistory', async () => {
    const { result } = renderHook(
      () => useGetOhlcvQuery({ ticker: 'PLTR', period: '18m' }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.ticker).toBe('PLTR');
    expect(result.current.data?.period).toBe('18m');
    expect(result.current.data?.bars).toHaveLength(1);
    expect(result.current.data?.bars[0].close).toBe(104);
  });

  it('useGetNewsQuery returns parsed NewsResponse with limit respected', async () => {
    const { result } = renderHook(
      () => useGetNewsQuery({ ticker: 'PLTR', limit: 3 }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.ticker).toBe('PLTR');
    expect(result.current.data?.items).toHaveLength(3);
    expect(result.current.data?.items[0].source).toBe('Reuters');
  });

  it('useGetFundamentalsQuery returns parsed FundamentalsResponse with null revenue_ttm', async () => {
    const { result } = renderHook(
      () => useGetFundamentalsQuery({ ticker: 'PLTR' }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.ticker).toBe('PLTR');
    expect(result.current.data?.market_cap).toBe(15_000_000_000);
    expect(result.current.data?.revenue_ttm).toBeNull();
    expect(result.current.data?.pe_ttm).toBe(25.0);
  });

  it('useGetOhlcvQuery is disabled when args is null', () => {
    const { result } = renderHook(() => useGetOhlcvQuery(null), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(result.current.isFetching).toBe(false);
  });
});
