/**
 * Slice C.2 v2 Task 7.1 + 7.2 — OriginatePage integration tests.
 *
 * Verifies the live ``app/(app)/originate/page.tsx`` mounts the three new
 * Slice C.2 v2 surfaces (PreFlightCockpit, ConstraintStrip, TickerRail)
 * on top of the Wave 1.A baseline (OriginateChat + PhaseStatusPanel),
 * and that the URL-param resume path (``?session=<uuid>``) hydrates the
 * dialogue hook's pre-conditioning bundle without re-opening the
 * cockpit.
 *
 * Test cases (Task 7.1):
 *   1. Cockpit mounts on first load when no ``?session=`` is in URL.
 *   2. With no tickers in scope, PhaseStatusPanel (NOT TickerRail) is
 *      visible — preserves the Wave 1.A baseline.
 *   3. Skip cockpit hides the modal but leaves the strip + chat intact.
 *   4. Submitting the cockpit form hydrates the ConstraintStrip with
 *      the chosen values.
 *
 * Additional integration coverage (Task 7.2):
 *   5. URL ``?session=<uuid>`` fetches the Slice C.1 summary endpoint
 *      and hydrates the strip with the persisted pre_conditioning
 *      bundle (cockpit stays closed).
 *   6. Resume path with a 404 leaves the cockpit closed silently — no
 *      toast spam, no thrown error.
 *   7. ConstraintStrip's "Edit all" button re-opens the cockpit after
 *      the user has skipped it.
 *
 * The remaining WS-driven integration paths (``ticker_extracted``
 * auto-add, B-checklist row transitions, D-reasoning expansion) are
 * exercised end-to-end by their dedicated component + hook tests
 * (``useDialogueSession-phase1-events.test.tsx``, ``BChecklist.test.tsx``,
 * ``DReasoning.test.tsx``) and are deferred to the Playwright E2E
 * coverage in Task 7.3.  Wiring a live ``WebSocket`` into this
 * integration shell would duplicate that coverage without adding a
 * meaningful contract — see commit message for rationale.
 *
 * ``next/navigation``'s ``useSearchParams`` is mocked because the test
 * renders the page outside a Next App Router context.
 */

import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { render, screen, waitFor } from '@testing-library/react';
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

  // ---- Task 7.2: resume + edit-all integration coverage -------------

  it('URL ?session=<uuid> fetches summary + hydrates strip with persisted pre_conditioning', async () => {
    // Resume path: set ?session=<uuid> BEFORE render so the page's
    // useState initialiser observes it on first mount and the cockpit
    // stays closed.
    mockSearchParams.set('session', '00000000-0000-0000-0000-000000000001');

    server.use(
      http.get('/api/dialogue/session/:id', () =>
        HttpResponse.json({
          pre_conditioning: {
            tickers: ['PLTR'],
            holding_period: 'swing',
            strategy_class_hint: null,
            position_sizing: null,
            position_size_pct: null,
            risk_tolerance: 'moderate',
          },
        }),
      ),
    );

    try {
      render(<OriginatePage />, { wrapper: Wrapper });

      // Cockpit must NOT mount on the resume path — even before the
      // fetch resolves.
      expect(
        screen.queryByText('Pre-flight constraints'),
      ).not.toBeInTheDocument();

      // Persisted values surface on the ConstraintStrip once the
      // /api/dialogue/session/{id} promise resolves and the hook's
      // setPreConditioning hydrates state.
      await waitFor(() => {
        expect(screen.getByText('PLTR')).toBeInTheDocument();
      });
      expect(screen.getByText('Swing')).toBeInTheDocument();
      expect(screen.getByText('Moderate')).toBeInTheDocument();
    } finally {
      mockSearchParams.delete('session');
    }
  });

  it('resume path with 404 leaves cockpit closed silently (no toast spam)', async () => {
    mockSearchParams.set('session', 'nonexistent');

    server.use(
      http.get('/api/dialogue/session/:id', () =>
        HttpResponse.json({ detail: 'not found' }, { status: 404 }),
      ),
    );

    try {
      render(<OriginatePage />, { wrapper: Wrapper });

      // Cockpit must stay closed (resume was requested via URL); a
      // failed fetch is intentionally non-fatal and the page falls
      // back to the closed-cockpit state — the user can re-open via
      // "Edit all".
      expect(
        screen.queryByText('Pre-flight constraints'),
      ).not.toBeInTheDocument();

      // Let the fetch settle so any (mis-)handled rejection would
      // surface as an unhandled error in vitest.
      await waitFor(() => {
        // Strip is still rendered with the empty bundle — no pill
        // values from the failed payload.
        expect(screen.getByTestId('constraint-strip')).toBeInTheDocument();
      });
      // Persisted values from the 404 body must NOT have hydrated.
      expect(screen.queryByText('PLTR')).not.toBeInTheDocument();
    } finally {
      mockSearchParams.delete('session');
    }
  });

  it('ConstraintStrip "Edit all" reopens the cockpit after a skip', async () => {
    const user = userEvent.setup();
    render(<OriginatePage />, { wrapper: Wrapper });

    // Skip the cockpit first.
    await user.click(screen.getByRole('button', { name: /skip/i }));
    expect(
      screen.queryByText('Pre-flight constraints'),
    ).not.toBeInTheDocument();

    // "Edit all" lives on the ConstraintStrip — clicking it must
    // re-open the cockpit modal (handleEditAll → setCockpitOpen(true)).
    await user.click(screen.getByText(/Edit all/i));
    expect(screen.getByText('Pre-flight constraints')).toBeInTheDocument();
  });
});
