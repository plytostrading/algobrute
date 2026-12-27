import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EquityReportShell } from '@/components/equity-report/EquityReportShell';
import { fetchAB413Bundle, hydrateV25Climate } from '@/lib/equityReportApi';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function createFixtureFetchMock() {
  const publicRoot = path.resolve(process.cwd(), 'public');
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('/fixtures/ab413/')) {
      const filePath = path.join(publicRoot, url.replace(/^\//, ''));
      const content = fs.readFileSync(filePath, 'utf8');
      return new Response(content, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/api/backtest') {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ detail: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

function renderShell(initialStrategyId?: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <EquityReportShell forceFixture initialStrategyId={initialStrategyId} />
    </QueryClientProvider>,
  );
}

describe('Milestone 1 Audit Regressions (CRITICAL-1..2, MAJOR-2..5)', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.stubGlobal('fetch', createFixtureFetchMock());
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      setTransform: vi.fn(),
      scale: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fillText: vi.fn(),
      strokeText: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      rect: vi.fn(),
      strokeRect: vi.fn(),
      measureText: vi.fn(() => ({ width: 20 })),
      setLineDash: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('MAJOR-4: compacts stress_branches.json (< 50 KB total) and strips all 64-bit opportunity_id fields', () => {
    const root = path.resolve(process.cwd(), 'public/fixtures/ab413');
    const strategies = [
      'ref_trend_donchian_55_20',
      'ref_mr_connors_rsi2',
      'ref_mom_dual_sma_50_200',
    ];

    let totalStressBytes = 0;
    for (const strat of strategies) {
      const sbPath = path.join(root, strat, 'stress_branches.json');
      const sbRaw = fs.readFileSync(sbPath, 'utf8');
      totalStressBytes += Buffer.byteLength(sbRaw, 'utf8');
      expect(sbRaw).not.toContain('equity_curve_cents');
      expect(sbRaw).not.toContain('opportunity_id');

      const sb = JSON.parse(sbRaw) as {
        strategy_id: string;
        n_branches: number;
        branch_summaries: Array<{
          branch_idx: number;
          final_return_pct: number;
          max_dd_pct: number;
          trades: number;
          sharpe: number;
        }>;
      };
      expect(sb.strategy_id).toBe(strat);
      expect(sb.n_branches).toBe(24);
      expect(sb.branch_summaries).toHaveLength(24);
      for (const row of sb.branch_summaries) {
        expect(Number.isFinite(row.final_return_pct)).toBe(true);
        expect(Number.isFinite(row.max_dd_pct)).toBe(true);
        expect(Number.isInteger(row.trades)).toBe(true);
        expect(Number.isFinite(row.sharpe)).toBe(true);
      }

      const saRaw = fs.readFileSync(path.join(root, strat, 'setup_attribution.json'), 'utf8');
      expect(saRaw).not.toContain('"opportunity_id"');
    }
    expect(totalStressBytes).toBeLessThan(50 * 1024);
  });

  it('MAJOR-3: fetchAB413Bundle hydrates columnar v25_climate.json to 1686 discovery-only series points & current_cell (zero holdout leak)', async () => {
    const bundle = await fetchAB413Bundle('ref_trend_donchian_55_20');
    expect(bundle.v25Climate).not.toBeNull();
    expect(bundle.v25Climate?.series).toHaveLength(1686);
    expect(bundle.v25Climate?.current_cell).toBe('bull.calm');
    expect(bundle.v25Climate?.hazard_p01).toBeCloseTo(0.021848, 5);
    expect(bundle.v25Climate?.series?.[0]).toEqual({
      date: '2019-01-02',
      market_regime: 'bull',
      stress_level: 'normal',
      cell_key: 'bull.normal',
      transition_phase: 'none',
      hazard_p01: 0.0714,
    });
    expect(bundle.v25Climate?.transition_matrix).toBeTruthy();

    // Backward-compatible with pre-hydrated series[] payloads
    const preHydrated = hydrateV25Climate({
      current_cell: 'bull.calm',
      hazard_p01: 0.04,
      series: [
        {
          date: '2025-01-02',
          market_regime: 'bull',
          stress_level: 'calm',
          cell_key: 'bull.calm',
          transition_phase: 'none',
          hazard_p01: 0.04,
        },
      ],
    });
    expect(preHydrated?.series).toHaveLength(1);
    expect(preHydrated?.current_cell).toBe('bull.calm');
    expect(preHydrated?.hazard_p01).toBe(0.04);
  });

  it('CRITICAL-1: Ch. 7 Quarantined Holdout Replay isolates holdout trades (0 on Day 1, 8 total) and reads real invested/cash', async () => {
    const user = userEvent.setup();
    renderShell('ref_trend_donchian_55_20');
    await screen.findByRole('heading', {
      name: 'Reference Trend Donchian 55/20 (Long-Only)',
    });

    await user.click(screen.getByRole('button', { name: /7 · Bot/i }));
    const ch7 = await screen.findByTestId('chapter-7-bot');

    // Masthead reports real holdout session & trade counts (316 sessions, 8 closed trades — NOT 34 Discovery trades)
    expect(ch7.textContent).toContain('Quarantined Holdout Replay');
    expect(ch7.textContent).toMatch(/316\s+quarantined holdout sessions and\s+8\s+closed trades/);
    expect(ch7.textContent).not.toMatch(/316\s+quarantined holdout sessions and\s+34\s+closed trades/);

    // Jump to Day 1 (2025-09-17): 0 Discovery trades leaked, 0% invested, $100K cash, (split-adjusted) close caption
    await user.click(screen.getByRole('button', { name: /Jump to first bar/i }));
    await waitFor(() => {
      const text = ch7.textContent ?? '';
      expect(text).toContain('Bar 1 / 316 · 2025-09-17');
      expect(text).toContain('0 fills closed to date');
      expect(text).toContain('(split-adjusted)');
      expect(text).toContain('$955.96');
      expect(text).toContain('Cash Shield$100K');
      expect(text).toContain('Invested$0 (0%)');
      expect(text).toContain('Realized $$0.00');
      expect(text).toContain('PositionFlat');
    });

    // Jump to First trade (2025-09-22): real invested ($10.2K) & cash ($90.0K) from holdout_replay.json bars
    await user.click(screen.getByRole('button', { name: /First trade/i }));
    await waitFor(() => {
      const text = ch7.textContent ?? '';
      expect(text).toContain('2025-09-22');
      expect(text).toContain('Cash Shield$90.0K');
      expect(text).toContain('Invested$10.2K (10%)');
      expect(text).toContain('Long · AAPL (+2.91%)');
    });
  });

  it('CRITICAL-2: Ch. 4 Paired Discovery -> Holdout Strip has zero [object Object] or NaN and populates Win Rate / Expectancy', async () => {
    const user = userEvent.setup();
    renderShell('ref_trend_donchian_55_20');
    await screen.findByRole('heading', {
      name: 'Reference Trend Donchian 55/20 (Long-Only)',
    });

    await user.click(screen.getByRole('button', { name: /4 · Proof/i }));
    const ch4 = await screen.findByTestId('chapter-4-proof');
    const text = ch4.textContent ?? '';

    expect(text).not.toContain('[object Object]');
    expect(text).not.toContain('NaN');

    // Verify exact populated Holdout rows in the Paired Discovery -> Holdout table
    expect(text).toContain('Win Rate');
    expect(text).toContain('37.5%');
    expect(text).toContain('Expectancy');
    expect(text).toContain('-0.76%');
    expect(text).toContain('6.4/yr');
    expect(text).toContain('-2.16%');
  });

  it('MAJOR-2: Ch. 1 Donchian prose reflects DSR clearance & wide 48.5x cost headroom, and Hero chart defaults to Same Axis %', async () => {
    const user = userEvent.setup();
    renderShell('ref_trend_donchian_55_20');
    await screen.findByRole('heading', {
      name: 'Reference Trend Donchian 55/20 (Long-Only)',
    });

    await user.click(screen.getByRole('button', { name: /1 · Take/i }));
    const ch1 = await screen.findByTestId('chapter-1-take');
    const text = ch1.textContent ?? '';

    expect(text).not.toMatch(/narrow/i);
    expect(text).not.toContain('does not yet clear');
    expect(text).toContain('clears discovery selection-bias hurdles');
    expect(text).toContain('Pending second-stage holdout verification');
    expect(text).toContain('cost headroom is wide');
    expect(text).toContain('49.3×');

    // Hero chart defaults to Same Axis % and discloses independent scales when Dual Axis is enabled
    const sameAxisBtn = within(ch1).getByRole('button', { name: /Same Axis %/i });
    const dualAxisBtn = within(ch1).getByRole('button', { name: /Dual Axis/i });
    expect(sameAxisBtn).toHaveAttribute('aria-pressed', 'true');
    expect(ch1.textContent).toContain('AAPL Benchmark (same axis)');

    await user.click(dualAxisBtn);
    expect(dualAxisBtn).toHaveAttribute('aria-pressed', 'true');
    expect(ch1.textContent).toContain('AAPL Benchmark (independent right axis)');
  });

  it('MAJOR-2: Ch. 1 retains cautionary selection-bias prose on Connors RSI(2) when DSR < 0.5', async () => {
    const user = userEvent.setup();
    renderShell('ref_mr_connors_rsi2');
    await screen.findByRole('heading', {
      name: 'Reference Mean-Reversion Connors RSI(2) (Long-Only)',
    });

    await user.click(screen.getByRole('button', { name: /1 · Take/i }));
    const ch1 = await screen.findByTestId('chapter-1-take');
    expect(ch1.textContent).toContain(
      'The headline edge does not yet clear institutional selection-bias hurdles.',
    );
  });

  it('MAJOR-5: Ch. 8 renders all 3 strategies (Donchian, Connors, Dual-SMA) and switches active pairwise MBB peer', async () => {
    const user = userEvent.setup();
    renderShell('ref_trend_donchian_55_20');
    await screen.findByRole('heading', {
      name: 'Reference Trend Donchian 55/20 (Long-Only)',
    });

    await user.click(screen.getByRole('button', { name: /8 · Handoff/i }));
    const ch8 = await screen.findByTestId('chapter-8-handoff');

    // All 3 strategies load into Strategy Comparison Table
    await waitFor(() => {
      const text = ch8.textContent ?? '';
      expect(text).toContain('Reference Trend Donchian 55/20 (Long-Only)');
      expect(text).toContain('Reference Mean-Reversion Connors RSI(2) (Long-Only)');
      expect(text).toContain('Reference Momentum Dual SMA 50/200 (Long-Only)');
    });

    // Default MBB peer is Connors (91 trades); switch active pairwise MBB peer to Dual SMA (38 trades)
    expect(ch8.textContent).toContain('35 → 91');
    const peerGroup = within(ch8).getByRole('group', {
      name: /Select pairwise MBB comparison peer/i,
    });
    await user.click(within(peerGroup).getByRole('button', { name: /Dual SMA 50\/200/i }));

    await waitFor(() => {
      const text = ch8.textContent ?? '';
      expect(text).toContain('Candidate: Reference Momentum Dual SMA 50/200 (Long-Only)');
      expect(text).toContain('35 → 38');
    });
  });
});
