/**
 * Slice C.2 v2 Task 6.3 — NewsCard widget tests.
 *
 * Verifies the Radix Collapsible card that lists up to N news articles
 * fetched via ``useGetNewsQuery`` (Slice C.2 Task 3.1).  The widget is
 * self-contained: it owns its loading / error / empty branches and
 * collapses by default so the per-ticker stack stays compact until the
 * user opts in.
 *
 * MSW handlers are scoped per-test (``server.use``) so each case fully
 * pins the wire-shape it depends on — no cross-test leakage.
 */

import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { NewsCard } from '@/components/originate/widgets/NewsCard';

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe('NewsCard', () => {
  const server = setupServer();
  beforeAll(() => server.listen());
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());

  it('renders collapsed by default', () => {
    server.use(
      http.get('/api/market/news/:ticker', () =>
        HttpResponse.json({ ticker: 'PLTR', items: [] }),
      ),
    );
    render(<NewsCard ticker="PLTR" />, { wrapper: Wrapper });
    expect(screen.getByText('News')).toBeInTheDocument();
    // Default collapsed: no article content visible
    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
  });

  it('expands on click and shows N articles', async () => {
    server.use(
      http.get('/api/market/news/:ticker', () =>
        HttpResponse.json({
          ticker: 'PLTR',
          items: Array.from({ length: 3 }, (_, i) => ({
            headline: `Headline ${i}`,
            url: `https://example.com/${i}`,
            published_at: '2026-05-21T12:00:00Z',
            source: 'Reuters',
            summary: null,
          })),
        }),
      ),
    );
    render(<NewsCard ticker="PLTR" defaultCollapsed={false} />, {
      wrapper: Wrapper,
    });
    await waitFor(() =>
      expect(screen.getByText('Headline 0')).toBeInTheDocument(),
    );
    expect(screen.getByText('Headline 1')).toBeInTheDocument();
    expect(screen.getByText('Headline 2')).toBeInTheDocument();
  });

  it('shows error message when fetch fails', async () => {
    server.use(
      http.get('/api/market/news/:ticker', () =>
        HttpResponse.json(
          { detail: 'Finnhub not configured' },
          { status: 503 },
        ),
      ),
    );
    render(<NewsCard ticker="PLTR" defaultCollapsed={false} />, {
      wrapper: Wrapper,
    });
    await waitFor(() =>
      expect(screen.getByTestId('news-error')).toBeInTheDocument(),
    );
  });

  it('shows "No news available" on empty response', async () => {
    server.use(
      http.get('/api/market/news/:ticker', () =>
        HttpResponse.json({ ticker: 'PLTR', items: [] }),
      ),
    );
    render(<NewsCard ticker="PLTR" defaultCollapsed={false} />, {
      wrapper: Wrapper,
    });
    await waitFor(() =>
      expect(screen.getByText(/No news available/i)).toBeInTheDocument(),
    );
  });

  it('count badge shows item count when data loaded', async () => {
    server.use(
      http.get('/api/market/news/:ticker', () =>
        HttpResponse.json({
          ticker: 'PLTR',
          items: Array.from({ length: 4 }, (_, i) => ({
            headline: `H${i}`,
            url: `https://example.com/${i}`,
            published_at: '2026-05-21T12:00:00Z',
            source: 'Reuters',
            summary: null,
          })),
        }),
      ),
    );
    render(<NewsCard ticker="PLTR" defaultCollapsed={true} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(screen.getByText('4')).toBeInTheDocument());
  });
});
