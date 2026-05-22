/**
 * Slice C.2 v2 Task 3.1 — Tanstack Query hooks for `/api/market/*`.
 *
 * Three hooks consume Slice B's REST endpoints (engine repo,
 * `src/algobrute/contracts/market.py:OHLCVHistory`, `NewsResponse`,
 * `FundamentalsResponse`):
 *   - `useGetOhlcvQuery`         — OHLCV history (Tiingo;  24 h TTL)
 *   - `useGetNewsQuery`          — recent news   (Finnhub;  15 min TTL)
 *   - `useGetFundamentalsQuery`  — fundamentals  (FMP;     24 h TTL)
 *
 * `staleTime` per hook matches the upstream Redis cache TTL so the
 * client and server agree on when data is "fresh enough" — no point
 * refetching from a still-warm cache.
 *
 * Each hook accepts `null` as its sole argument to opt out of fetching
 * (Tanstack Query's `enabled: false` path).  Callers use this when the
 * ticker isn't known yet (e.g. before Detective extracts it from the
 * user's free-text intent).
 *
 * Auth: the access token is read from the module-level store in
 * `lib/api.ts` (`getAccessToken`) and added as a `Bearer` header.  The
 * 401-refresh + retry path that `apiFetch` provides is intentionally
 * NOT used here because Tanstack Query handles retries via its own
 * config; layering both would double-retry on auth failures.  If a
 * 401 surfaces, callers should rely on the dispatched `auth:expired`
 * event from `apiFetch` elsewhere in the app (token-store is shared).
 */

import { useQuery } from '@tanstack/react-query';
import { getAccessToken } from '@/lib/api';

// ──────────────────────────────────────────────────────────────────
// Wire-shape types — mirror Slice B's Pydantic models 1:1.
// All optional fields are nullable (not `undefined`) because the
// engine emits explicit `null` for "data unavailable".
// ──────────────────────────────────────────────────────────────────

export interface OHLCVBar {
  date: string; // ISO date YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OHLCVHistory {
  ticker: string;
  bars: OHLCVBar[]; // engine tuple → JSON array
  period: string;
}

export interface NewsItem {
  headline: string;
  url: string;
  published_at: string; // ISO datetime UTC
  source: string;
  summary: string | null;
}

export interface NewsResponse {
  ticker: string;
  items: NewsItem[];
}

export interface FundamentalsResponse {
  ticker: string;
  market_cap: number | null;
  pe_ttm: number | null;
  pb: number | null;
  ev_to_ebitda: number | null;
  revenue_ttm: number | null;
  eps_ttm: number | null;
  dividend_yield: number | null;
}

// ──────────────────────────────────────────────────────────────────
// Fetchers
// ──────────────────────────────────────────────────────────────────

const API_BASE = '/api'; // Next.js rewrite forwards to NEXT_PUBLIC_API_URL

function authHeaders(): HeadersInit {
  const token = getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchOhlcv(
  ticker: string,
  period: string,
): Promise<OHLCVHistory> {
  const url = `${API_BASE}/market/ohlcv/${encodeURIComponent(
    ticker,
  )}?period=${encodeURIComponent(period)}`;
  const r = await fetch(url, {
    credentials: 'include',
    headers: authHeaders(),
  });
  if (!r.ok) throw new Error(`OHLCV fetch failed: ${r.status}`);
  return r.json() as Promise<OHLCVHistory>;
}

async function fetchNews(
  ticker: string,
  limit: number,
): Promise<NewsResponse> {
  const url = `${API_BASE}/market/news/${encodeURIComponent(
    ticker,
  )}?limit=${limit}`;
  const r = await fetch(url, {
    credentials: 'include',
    headers: authHeaders(),
  });
  if (!r.ok) throw new Error(`News fetch failed: ${r.status}`);
  return r.json() as Promise<NewsResponse>;
}

async function fetchFundamentals(
  ticker: string,
): Promise<FundamentalsResponse> {
  const url = `${API_BASE}/market/fundamentals/${encodeURIComponent(ticker)}`;
  const r = await fetch(url, {
    credentials: 'include',
    headers: authHeaders(),
  });
  if (!r.ok) throw new Error(`Fundamentals fetch failed: ${r.status}`);
  return r.json() as Promise<FundamentalsResponse>;
}

// ──────────────────────────────────────────────────────────────────
// Hooks
// ──────────────────────────────────────────────────────────────────

export function useGetOhlcvQuery(
  args: { ticker: string; period: string } | null,
) {
  return useQuery({
    queryKey: ['market', 'ohlcv', args?.ticker, args?.period],
    queryFn: () => fetchOhlcv(args!.ticker, args!.period),
    staleTime: 24 * 60 * 60 * 1000, // 24 h — matches Slice B Tiingo cache
    enabled: args !== null && !!args.ticker,
  });
}

export function useGetNewsQuery(
  args: { ticker: string; limit: number } | null,
) {
  return useQuery({
    queryKey: ['market', 'news', args?.ticker, args?.limit],
    queryFn: () => fetchNews(args!.ticker, args!.limit),
    staleTime: 15 * 60 * 1000, // 15 min — matches Slice B Finnhub cache
    enabled: args !== null && !!args.ticker,
  });
}

export function useGetFundamentalsQuery(args: { ticker: string } | null) {
  return useQuery({
    queryKey: ['market', 'fundamentals', args?.ticker],
    queryFn: () => fetchFundamentals(args!.ticker),
    staleTime: 24 * 60 * 60 * 1000, // 24 h — matches Slice B FMP cache
    enabled: args !== null && !!args.ticker,
  });
}
