import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  CHAPTER_DEFAULT_SECTION_KEY,
  Speed2NarrativePanel,
  VALID_BACKTEST_SECTION_KEYS,
} from '@/components/equity-report/Speed2NarrativePanel';
import { EquityReportShell } from '@/components/equity-report/EquityReportShell';
import { fetchAB413Bundle } from '@/lib/equityReportApi';
import type { EquityReportBundle, ReportChapterId } from '@/types/equityReport';

const FIXTURE_ROOT = join(process.cwd(), 'public', 'fixtures', 'ab413');
type StrategyId =
  | 'ref_trend_donchian_55_20'
  | 'ref_mr_connors_rsi2'
  | 'ref_mom_dual_sma_50_200';

async function loadFixtureBundle(strategyId: StrategyId): Promise<EquityReportBundle> {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const rel = url.replace('/fixtures/ab413/', '');
    return new Response(readFileSync(join(FIXTURE_ROOT, rel), 'utf8'), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    return await fetchAB413Bundle(strategyId);
  } finally {
    globalThis.fetch = prevFetch;
  }
}

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function stubCanvasAndResize() {
  if (typeof window !== 'undefined' && !window.ResizeObserver) {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  }
  if (typeof window !== 'undefined' && !window.matchMedia) {
    window.matchMedia = (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList;
  }
  if (typeof HTMLCanvasElement !== 'undefined') {
    const stubCtx = {
      setTransform: () => {},
      save: () => {},
      restore: () => {},
      scale: () => {},
      clearRect: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      rect: () => {},
      translate: () => {},
      rotate: () => {},
      beginPath: () => {},
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      setLineDash: () => {},
      fillText: () => {},
      strokeText: () => {},
      measureText: (t: string) => ({ width: t.length * 6 }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'top',
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => stubCtx as unknown as CanvasRenderingContext2D,
    );
  }
}

describe('Speed2NarrativePanel & live preview toggle (Item 2)', () => {
  beforeEach(() => {
    stubCanvasAndResize();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('maps every chapter 0..8 strictly to the 8 valid backend section keys (never executive_summary)', () => {
    const validSet = new Set<string>(VALID_BACKTEST_SECTION_KEYS);
    expect(VALID_BACKTEST_SECTION_KEYS).toHaveLength(8);
    expect(validSet.has('executive_summary')).toBe(false);
    const chapters: ReportChapterId[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    for (const ch of chapters) {
      expect(validSet.has(CHAPTER_DEFAULT_SECTION_KEY[ch])).toBe(true);
    }
  });

  it('makes zero live insight requests in fixture mode and displays Deterministic Speed-1 badge', async () => {
    const donchian = await loadFixtureBundle('ref_trend_donchian_55_20');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    render(
      <Speed2NarrativePanel
        bundle={donchian}
        activeChapter={4}
        viewMode="story"
      />,
      { wrapper: makeWrapper() },
    );

    expect(screen.getByTestId('speed2-fixture-mode')).toBeInTheDocument();
    expect(
      screen.getByText(/Deterministic Speed-1 · Connect Live API for gpt_luna Speed-2/i),
    ).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetches live Speed-2 insight with valid sectionKey, renders cached prose, and falls back gracefully on 503', async () => {
    const donchian = await loadFixtureBundle('ref_trend_donchian_55_20');
    const requestedUrls: string[] = [];
    let force503 = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        requestedUrls.push(url);
        if (force503) {
          return new Response(
            JSON.stringify({ detail: 'AI insight service is not available' }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            summary: 'Live gpt_luna readout: edge remains indistinguishable from noise.',
            sentiment: 'caution',
            cached: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const liveBundle: EquityReportBundle = {
      ...donchian,
      dataSource: 'live',
    };

    const { rerender } = render(
      <Speed2NarrativePanel
        bundle={liveBundle}
        activeChapter={0}
        viewMode="evidence"
      />,
      { wrapper: makeWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByTestId('speed2-live-insight')).toBeInTheDocument();
    });
    expect(
      requestedUrls.some(
        (u) => u.endsWith(`/api/backtest/${liveBundle.summary.job_id}/insight/kpi_overview`),
      ),
    ).toBe(true);
    expect(requestedUrls.some((u) => u.includes('executive_summary'))).toBe(false);
    expect(screen.getByText(/Live gpt_luna readout/i)).toBeInTheDocument();
    expect(screen.getByText(/Cached/)).toBeInTheDocument();
    expect(screen.getByText('Caution')).toBeInTheDocument();

    // Switching chapter triggers valid section key; HTTP 503 falls back cleanly to Speed-1
    force503 = true;
    rerender(
      <Speed2NarrativePanel
        bundle={liveBundle}
        activeChapter={3}
        viewMode="story"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('speed2-fallback')).toBeInTheDocument();
    });
    expect(
      requestedUrls.some(
        (u) =>
          u.endsWith(`/api/backtest/${liveBundle.summary.job_id}/insight/regime_distribution`),
      ),
    ).toBe(true);
    expect(screen.getByText(/Live Speed-2 unavailable \(HTTP 503\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Showing deterministic Speed-1/i)).toBeInTheDocument();
  });

  it('wires reactive explanations across Ch. 6/7/8 and supports Live API <-> Fixtures header toggle', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/fixtures/ab413/')) {
          const rel = url.replace('/fixtures/ab413/', '');
          return new Response(readFileSync(join(FIXTURE_ROOT, rel), 'utf8'), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/api/backtest/knobs')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ detail: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(<EquityReportShell forceFixture />, { wrapper: makeWrapper() });

    await waitFor(() => {
      expect(screen.getByTestId('overview-wall')).toBeInTheDocument();
    });
    expect(screen.getByTestId('speed2-fixture-mode')).toBeInTheDocument();

    // Ch. 6 capital + Half-Kelly updates chapter interactively without redundant fixture callout banner
    await user.click(screen.getByRole('button', { name: /6 · Size/i }));
    await user.click(screen.getByRole('button', { name: /\$25M/i }));
    await user.click(screen.getByRole('button', { name: 'Half-Kelly', pressed: false }));
    await waitFor(() => {
      expect(screen.getByTestId('ch6-applied-notional')).toHaveTextContent(/100%/);
    });
    expect(screen.queryByTestId('speed2-reactive-callout')).not.toBeInTheDocument();

    // Ch. 7 Bot Cockpit defaults to Quarantined Holdout Replay (2025-09-17..2026-12-17) and can switch to Discovery Replay
    await user.click(screen.getByRole('button', { name: /7 · Bot/i }));
    await user.click(screen.getByRole('button', { name: /Jump to first bar/i }));
    await waitFor(() => {
      const botText = screen.getByTestId('chapter-7-bot').textContent ?? '';
      expect(botText).toMatch(/Quarantined Holdout Replay/);
      expect(botText).toMatch(/2025-09-17/);
      expect(botText).toMatch(/2026-12-17/);
    });
    await user.click(screen.getByRole('button', { name: 'Discovery Replay' }));
    await waitFor(() => {
      expect(screen.getByTestId('chapter-7-bot').textContent).toMatch(/2019-01-02/);
    });
    expect(screen.queryByTestId('speed2-reactive-callout')).not.toBeInTheDocument();

    // Ch. 8 DeltaPacket renders cleanly without redundant fixture callout banner
    await user.click(screen.getByRole('button', { name: /8 · Handoff/i }));
    await waitFor(() => {
      expect(screen.getByTestId('chapter-8-handoff').textContent).toMatch(/OOS Aligned Sharpe/i);
    });
    expect(screen.queryByTestId('speed2-reactive-callout')).not.toBeInTheDocument();

    // Explicit header toggle: Live API -> actionable empty/auth state -> one-click switch back to fixtures
    await user.click(screen.getByRole('button', { name: 'Live API' }));
    await waitFor(() => {
      expect(screen.getByTestId('equity-report-empty-state')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Switch to AB-413 Fixtures' }));
    await waitFor(() => {
      expect(screen.getByTestId('chapter-8-handoff')).toBeInTheDocument();
    });
  });
});
