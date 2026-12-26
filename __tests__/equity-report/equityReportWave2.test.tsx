import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EquityReportShell } from '@/components/equity-report/EquityReportShell';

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

describe('EquityReportShell (Wave 2 — Chapters 3–8, AB-417..AB-422)', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.stubGlobal('fetch', createFixtureFetchMock());
    // Stub canvas 2D context gracefully in jsdom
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

  it('navigates Chapters 3-5 with Donchian 3D surface default, 12-cell shadow matrix, multi-reason exits, and setup dedupe', async () => {
    const user = userEvent.setup();
    renderShell('ref_trend_donchian_55_20');
    await screen.findByRole('heading', {
      name: 'Reference Trend Donchian 55/20 (Long-Only)',
    });

    // Ch. 3 · The Weather
    await user.click(screen.getByRole('button', { name: /3 · Weather/i }));
    expect(await screen.findByTestId('chapter-3-weather')).toBeInTheDocument();
    expect(screen.getAllByText(/v2\.5 Shadow, not used by live bots/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Raw stress-transition hazard score, uncalibrated/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Uncalibrated v2\.5 hazard reading/i)).toBeInTheDocument();
    expect(screen.getAllByText(/bear\.normal/i).length).toBeGreaterThan(0);

    // Ch. 4 · The Proof — Donchian Tier 1 has NO inert axis so 3D surface renders by default
    await user.click(screen.getByRole('button', { name: /4 · Proof/i }));
    expect(await screen.findByTestId('chapter-4-proof')).toBeInTheDocument();
    expect(screen.getAllByText(/exit_band_atr/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Bailey & López de Prado 2014/i)).toBeInTheDocument();
    expect(screen.getByText(/Resampled equity fan/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Not evaluated/i).length).toBeGreaterThanOrEqual(2);
    expect(await screen.findByTestId('surface-3d-canvas')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Show 2D Slice/i })).toBeInTheDocument();

    // Ch. 5 · The Trade — waterfall, deduplicated funnel, multi-reason exits, what-if
    await user.click(screen.getByRole('button', { name: /5 · Trade/i }));
    expect(await screen.findByTestId('chapter-5-trade')).toBeInTheDocument();
    expect(screen.getAllByText(/HoldingHorizon/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/StopLoss/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/SignalExit/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/TakeProfit/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Linear Ex-Post Preview/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/59 of 59/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$8,993\.52/).length).toBeGreaterThan(0);
  });

  it('loads Dual SMA 50/200 and enforces the Ch. 4 flat-axis guard on inert exit_spread_pct', async () => {
    const user = userEvent.setup();
    renderShell('ref_mom_dual_sma_50_200');
    await screen.findByRole('heading', {
      name: 'Reference Momentum Dual SMA 50/200 (Long-Only)',
    });

    await user.click(screen.getByRole('button', { name: /4 · Proof/i }));
    expect(await screen.findByTestId('chapter-4-proof')).toBeInTheDocument();
    expect(screen.getAllByText(/exit_spread_pct/i).length).toBeGreaterThan(0);
    const toggle3d = screen.getByRole('button', { name: /Show 3D Surface/i });
    await user.click(toggle3d);
    expect(await screen.findByTestId('surface-3d-canvas')).toBeInTheDocument();
  });

  it('renders Connors 3D surface by default, interactive Ch. 6 scaling, Ch. 7 cockpit, and Ch. 8 peer handoff & exports', async () => {
    const user = userEvent.setup();
    renderShell('ref_mr_connors_rsi2');
    await screen.findByRole('heading', {
      name: 'Reference Mean-Reversion Connors RSI(2) (Long-Only)',
    });

    // Connors has NO inert axis → 3D surface mounts directly
    await user.click(screen.getByRole('button', { name: /4 · Proof/i }));
    expect(await screen.findByTestId('surface-3d-canvas')).toBeInTheDocument();

    // Ch. 6 · The Size — interactive sizing modes & capital step button
    await user.click(screen.getByRole('button', { name: /6 · Size/i }));
    expect(await screen.findByTestId('chapter-6-size')).toBeInTheDocument();
    expect(
      screen.getAllByText(/Capacity not established: the edge interval includes zero/i).length,
    ).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Half-Kelly', pressed: false }));
    expect(screen.getByTestId('ch6-applied-notional')).toHaveTextContent(/100%/);
    await user.click(screen.getByRole('button', { name: '$25M' }));
    expect(screen.getAllByText(/Modeled/i).length).toBeGreaterThan(0);

    // Ch. 7 · The Bot — playback step button, circuit breakers, SH map
    await user.click(screen.getByRole('button', { name: /7 · Bot/i }));
    expect(await screen.findByTestId('chapter-7-bot')).toBeInTheDocument();
    expect(
      screen.getAllByText(/Permanent latch: halts until an operator acts/i).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('SH-002')).toBeInTheDocument();
    expect(screen.getByText('SH-003')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Step forward/i }));

    // Ch. 8 · The Handoff — peer DeltaPacket, distinct Sharpe labels, disabled sign-off, exports
    await user.click(screen.getByRole('button', { name: /8 · Handoff/i }));
    expect(await screen.findByTestId('chapter-8-handoff')).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.getAllByText(/OOS Aligned Sharpe \(MBB 95% CI\)/i).length,
      ).toBeGreaterThan(0);
    });
    expect(
      screen.getAllByText(/Mean CPCV Path Sharpe \(point delta\)/i).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Sign & Approve/i })).toBeDisabled();

    // Exports trigger cleanly without jsdom navigation noise; URL revocation is deferred
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createSpy = vi.fn(() => 'blob:mock-url');
    const revokeSpy = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    Object.defineProperty(URL, 'createObjectURL', { value: createSpy, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeSpy, configurable: true });
    try {
      await user.click(screen.getByRole('button', { name: /Export JSON/i }));
      await user.click(screen.getByRole('button', { name: /Export CSV/i }));
      await user.click(screen.getByRole('button', { name: /Export Markdown/i }));
      expect(createSpy).toHaveBeenCalledTimes(3);
      expect(clickSpy).toHaveBeenCalledTimes(3);
      expect(revokeSpy).not.toHaveBeenCalled();
      await waitFor(() => expect(revokeSpy).toHaveBeenCalledTimes(3), { timeout: 2500 });
    } finally {
      clickSpy.mockRestore();
      Object.defineProperty(URL, 'createObjectURL', { value: origCreate, configurable: true });
      Object.defineProperty(URL, 'revokeObjectURL', { value: origRevoke, configurable: true });
    }
  });
});
