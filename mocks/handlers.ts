/**
 * Slice C.2 v2 Task 3.1 — MSW handlers for `/api/market/*`.
 *
 * Mirror the wire shapes of Slice B's response models in
 * `src/algobrute/contracts/market.py` (`OHLCVHistory`, `NewsResponse`,
 * `FundamentalsResponse`).  Used by Vitest via `setupServer` from
 * `msw/node`; the browser worker (if/when wired for dev) would reuse
 * the same handler array.
 *
 * Keeping mock payloads deterministic and minimally interesting makes
 * test assertions stable across runs without baking in real vendor
 * responses.
 */

import { http, HttpResponse } from 'msw';

export const handlers = [
  http.get('/api/market/ohlcv/:ticker', ({ params, request }) => {
    const url = new URL(request.url);
    const period = url.searchParams.get('period') ?? '18m';
    return HttpResponse.json({
      ticker: params.ticker as string,
      period,
      bars: [
        {
          date: '2026-05-21',
          open: 100,
          high: 105,
          low: 99,
          close: 104,
          volume: 1_000_000,
        },
      ],
    });
  }),
  http.get('/api/market/news/:ticker', ({ params, request }) => {
    const url = new URL(request.url);
    const limit = parseInt(url.searchParams.get('limit') ?? '5', 10);
    return HttpResponse.json({
      ticker: params.ticker as string,
      items: Array.from({ length: limit }, (_, i) => ({
        headline: `Test headline ${i}`,
        url: `https://example.com/${i}`,
        published_at: '2026-05-21T12:00:00Z',
        source: 'Reuters',
        summary: 'Summary text',
      })),
    });
  }),
  http.get('/api/market/fundamentals/:ticker', ({ params }) => {
    return HttpResponse.json({
      ticker: params.ticker as string,
      market_cap: 15_000_000_000,
      pe_ttm: 25.0,
      pb: 2.5,
      ev_to_ebitda: 18.0,
      revenue_ttm: null,
      eps_ttm: 0.12,
      dividend_yield: 0.0,
    });
  }),
];
