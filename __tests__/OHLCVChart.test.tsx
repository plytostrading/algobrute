/**
 * Slice C.2 v2 Task 6.2 — OHLCVChart widget tests.
 *
 * Verifies the four data states (loading / error / empty / populated)
 * served by ``useGetOhlcvQuery`` (Task 3.1).  MSW handlers are scoped
 * per-test via ``server.use(...)`` so each state can be exercised in
 * isolation without leaking the default Task 3.1 handler from
 * ``mocks/handlers.ts``.
 *
 * Note: Recharts renders inside a ``ResponsiveContainer`` that requires
 * a non-zero parent size in jsdom.  The widget therefore renders the
 * chart inside a fixed-height wrapper, and assertions target text /
 * data-testid markers rather than SVG geometry — the latter is brittle
 * in jsdom regardless of library choice.
 */

import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { OHLCVChart } from '@/components/originate/widgets/OHLCVChart';

// jsdom does not implement ResizeObserver and recharts'
// ``ResponsiveContainer`` instantiates one on mount.  Polyfill locally
// so the populated-state assertion can exercise the chart without
// touching the shared ``tests/setup.ts`` (other tests don't need it).
if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe(): void {
      /* no-op */
    }
    unobserve(): void {
      /* no-op */
    }
    disconnect(): void {
      /* no-op */
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).ResizeObserver = ResizeObserverStub;
}

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe('OHLCVChart', () => {
  const server = setupServer();
  beforeAll(() => server.listen());
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());

  it('renders skeleton while loading', () => {
    server.use(
      http.get('/api/market/ohlcv/:ticker', async () => {
        await new Promise((r) => setTimeout(r, 100));
        return HttpResponse.json({
          ticker: 'PLTR',
          period: '18m',
          bars: [],
        });
      }),
    );
    render(<OHLCVChart ticker="PLTR" />, { wrapper: Wrapper });
    expect(screen.getByTestId('ohlcv-skeleton')).toBeInTheDocument();
  });

  it('renders error state on 503', async () => {
    server.use(
      http.get('/api/market/ohlcv/:ticker', () =>
        HttpResponse.json(
          { detail: 'Tiingo not configured' },
          { status: 503 },
        ),
      ),
    );
    render(<OHLCVChart ticker="PLTR" />, { wrapper: Wrapper });
    await waitFor(() =>
      expect(screen.getByTestId('ohlcv-error')).toBeInTheDocument(),
    );
  });

  it('renders empty state when bars is empty', async () => {
    server.use(
      http.get('/api/market/ohlcv/:ticker', () =>
        HttpResponse.json({
          ticker: 'UNKNOWN',
          period: '18m',
          bars: [],
        }),
      ),
    );
    render(<OHLCVChart ticker="UNKNOWN" />, { wrapper: Wrapper });
    await waitFor(() =>
      expect(screen.getByTestId('ohlcv-empty')).toBeInTheDocument(),
    );
  });

  it('renders chart when bars are present', async () => {
    server.use(
      http.get('/api/market/ohlcv/:ticker', () =>
        HttpResponse.json({
          ticker: 'PLTR',
          period: '18m',
          bars: [
            {
              date: '2026-05-19',
              open: 100,
              high: 102,
              low: 99,
              close: 101,
              volume: 1_000_000,
            },
            {
              date: '2026-05-20',
              open: 101,
              high: 103,
              low: 100,
              close: 102,
              volume: 950_000,
            },
            {
              date: '2026-05-21',
              open: 102,
              high: 105,
              low: 101,
              close: 104,
              volume: 1_200_000,
            },
          ],
        }),
      ),
    );
    render(<OHLCVChart ticker="PLTR" />, { wrapper: Wrapper });
    await waitFor(() =>
      expect(screen.queryByTestId('ohlcv-skeleton')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('ohlcv-chart')).toBeInTheDocument();
    // Header surfaces ticker + period
    expect(screen.getByText(/PLTR/)).toBeInTheDocument();
    expect(screen.getByText(/18m/)).toBeInTheDocument();
  });
});
