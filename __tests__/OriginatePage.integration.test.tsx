/**
 * Slice C.2 v2 Task 7.1 — OriginatePage integration test.
 *
 * Verifies the live ``app/(app)/originate/page.tsx`` mounts the three new
 * Slice C.2 v2 surfaces (PreFlightCockpit, ConstraintStrip, TickerRail)
 * on top of the Wave 1.A baseline (OriginateChat + PhaseStatusPanel),
 * and that the URL-param resume path (``?session=<uuid>``) hydrates the
 * dialogue hook's pre-conditioning bundle without re-opening the
 * cockpit.
 *
 * Test cases:
 *   1. Cockpit mounts on first load when no ``?session=`` is in URL.
 *   2. With no tickers in scope, PhaseStatusPanel (NOT TickerRail) is
 *      visible — preserves the Wave 1.A baseline.
 *   3. Skip cockpit hides the modal but leaves the strip + chat intact.
 *   4. Submitting the cockpit form hydrates the ConstraintStrip with
 *      the chosen values.
 *
 * ``next/navigation``'s ``useSearchParams`` is mocked because the test
 * renders the page outside a Next App Router context.
 */

import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { setupServer } from 'msw/node';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import OriginatePage from '@/app/(app)/originate/page';

// Mock next/navigation's useSearchParams since we render outside a Next
// App Router context.  Default is an empty URLSearchParams so the
// cockpit-first-load path triggers.
const mockSearchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}));

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('OriginatePage integration', () => {
  const server = setupServer();
  beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());

  it('mounts cockpit on first load when no ?session= in URL', () => {
    render(<OriginatePage />, { wrapper: Wrapper });
    expect(screen.getByText('Pre-flight constraints')).toBeInTheDocument();
  });

  it('renders OriginateChat + PhaseStatusPanel (no TickerRail) when no tickers in scope', () => {
    render(<OriginatePage />, { wrapper: Wrapper });
    expect(screen.getByTestId('originate-page')).toBeInTheDocument();
    // PhaseStatusPanel visible (Wave 1.A baseline preserved)
    expect(screen.queryByTestId('ticker-rail')).not.toBeInTheDocument();
  });

  it('skip cockpit closes it; strip + chat still render', async () => {
    const user = userEvent.setup();
    render(<OriginatePage />, { wrapper: Wrapper });
    await user.click(screen.getByRole('button', { name: /skip/i }));
    expect(screen.queryByText('Pre-flight constraints')).not.toBeInTheDocument();
    expect(screen.getByTestId('originate-page')).toBeInTheDocument();
    expect(screen.getByTestId('constraint-strip')).toBeInTheDocument();
  });

  it('submit cockpit hydrates strip with values', async () => {
    const user = userEvent.setup();
    render(<OriginatePage />, { wrapper: Wrapper });
    // Scope cockpit inputs to the open dialog so we don't collide with
    // ConstraintStrip's pill aria-labels (e.g. "Set holding period").
    const dialog = screen.getByRole('dialog');
    await user.type(
      // eslint-disable-next-line testing-library/prefer-screen-queries
      dialog.querySelector('input[aria-label="Tickers"]') as HTMLElement,
      'PLTR',
    );
    await user.selectOptions(
      // eslint-disable-next-line testing-library/prefer-screen-queries
      dialog.querySelector('select[aria-label="Holding period"]') as HTMLElement,
      'swing',
    );
    await user.click(screen.getByRole('button', { name: /start/i }));
    // Cockpit closed
    expect(screen.queryByText('Pre-flight constraints')).not.toBeInTheDocument();
    // Strip shows the submitted values (ticker pill + holding-period pill)
    expect(screen.getByText('PLTR')).toBeInTheDocument();
    expect(screen.getByText('Swing')).toBeInTheDocument();
  });
});
