import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EquityReportShell } from '@/components/equity-report/EquityReportShell';

// Stub ResizeObserver for Recharts ResponsiveContainer in jsdom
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

function renderShell() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <EquityReportShell forceFixture />
    </QueryClientProvider>,
  );
}

describe('EquityReportShell (Wave 1 — AB-415 & AB-416)', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.stubGlobal('fetch', createFixtureFetchMock());
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders AB-413 wall, keeps Reality Lens off by default, navigates Ch 1-2, and toggles Story/Evidence', async () => {
    const user = userEvent.setup();
    renderShell();

    // Header trust badges & Donchian default
    expect(
      await screen.findByText('Reference Trend Donchian 55/20 (Long-Only)'),
    ).toBeInTheDocument();
    expect(screen.getByText('Fixture Preview · AB-413')).toBeInTheDocument();
    expect(screen.getByTestId('trust-pill')).toHaveTextContent(
      'Draft · Pending leg-2 replay',
    );
    expect(screen.getByTestId('holdout-badge')).toHaveTextContent(
      'Holdout Pristine · 37 trials',
    );

    // 8 wall tiles rendered
    const wall = screen.getByLabelText('Computed answer wall');
    expect(wall.children).toHaveLength(8);

    // Reality Lens starts OFF
    const lensToggle = screen.getByLabelText('Reality Lens');
    expect(lensToggle).toHaveAttribute('data-state', 'unchecked');
    await user.click(lensToggle);
    expect(lensToggle).toHaveAttribute('data-state', 'checked');
    expect(screen.getByText('GREEN · T1')).toBeInTheDocument();

    // Navigate to Chapter 1 · The Take
    await user.click(screen.getByRole('button', { name: '1 · Take' }));
    expect(await screen.findByTestId('chapter-1-take')).toBeInTheDocument();
    expect(
      screen.getByText('9 promotion gates, separate from evidence checks'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Not evaluated').length).toBeGreaterThanOrEqual(8);

    // Toggle Story -> Evidence reveals extra column + raw stats
    expect(screen.queryByText('Removed Trades')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Evidence' }));
    expect(screen.getByText('Removed Trades')).toBeInTheDocument();
    expect(screen.getByText(/sharpe_mean=0\.2251/)).toBeInTheDocument();

    // Navigate to Chapter 2 · The Idea
    await user.click(screen.getByRole('button', { name: '2 · Idea' }));
    expect(await screen.findByTestId('chapter-2-idea')).toBeInTheDocument();
    expect(screen.getByText('RefTrendDonchianStrategy')).toBeInTheDocument();
    expect(screen.getByText('TouchDiagnostic')).toBeInTheDocument();
    expect(screen.getAllByText(/entry_band_atr/).length).toBeGreaterThanOrEqual(1);
  });

  it('opens Reality Lens inspector and Draft Shortlist drawer with server knob schema', async () => {
    const user = userEvent.setup();
    renderShell();

    await screen.findByText('Reference Trend Donchian 55/20 (Long-Only)');

    // Reality Lens inspector
    await user.click(screen.getByRole('button', { name: 'Open Reality Lens inspector' }));
    expect(await screen.findByText('Reality Lens Inspector')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close Reality Lens inspector' }));

    // Draft Shortlist drawer
    await user.click(screen.getByRole('button', { name: /Draft Shortlist/i }));
    expect(await screen.findByText('Draft Shortlist & Resubmit')).toBeInTheDocument();
    expect(screen.getByText('Backtest Depth Profile')).toBeInTheDocument();
    expect(screen.getByText('Wait Overlap Policy')).toBeInTheDocument();

    await user.type(
      screen.getByLabelText('Shortlist Label & Hypothesis Note'),
      'Higher capital check',
    );
    await user.click(screen.getByRole('button', { name: /Save to Shortlist/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Saved "Higher capital check" to local Draft Shortlist.',
    );

    // Abandon with lesson validation (fixture preview)
    await user.click(screen.getByRole('button', { name: 'Abandon…' }));
    await user.type(
      screen.getByLabelText('Abandon lesson'),
      'Edge collapsed after cost stress',
    );
    await user.click(
      screen.getByRole('button', { name: /Confirm Abandon & Retain Trial/i }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Fixture Preview');

    // Wave 2 placeholder chapter
    await user.click(screen.getByRole('button', { name: 'Close Draft Shortlist drawer' }));
    await user.click(screen.getByRole('button', { name: /3 · Weather/i }));
    expect(await screen.findByText('Wave 2 — In Progress')).toBeInTheDocument();
    expect(screen.getByText('YouTrack AB-417')).toBeInTheDocument();

    // Ensure switch control exists for strategy switcher (Wait for Radix select)
    expect(screen.getByLabelText('Select strategy')).toBeInTheDocument();
    const wallCheck = within(document.body);
    await waitFor(() => {
      expect(wallCheck.getAllByText(/AB-417/).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('loads Connors RSI2 snapshot cleanly when initialStrategyId is provided', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <EquityReportShell
          forceFixture
          initialStrategyId="ref_mr_connors_rsi2"
        />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole('heading', {
        name: 'Reference Mean-Reversion Connors RSI(2) (Long-Only)',
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('holdout-badge')).toHaveTextContent('37 trials');
    // Chapter 2 shows Connors parameters
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '2 · Idea' }));
    expect(await screen.findByText('RefMeanReversionConnorsStrategy')).toBeInTheDocument();
    expect(screen.getAllByText(/rsi_entry_threshold/).length).toBeGreaterThanOrEqual(1);
  });
});
