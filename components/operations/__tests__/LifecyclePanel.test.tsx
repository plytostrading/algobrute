import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import LifecyclePanel from '../LifecyclePanel';
import type { BotLifecycleSummary } from '@/types/api';

// ---------------------------------------------------------------------------
// Test design — visual scenario coverage for Lane 3B
//
// The Lane 3B contract (docs/devplan/qualification-lifecycle/FRONTEND_CONTRACT.md)
// asks for ten Storybook scenarios.  This codebase does not host
// Storybook (the canonical visual surface here is Vitest + RTL —
// see components/settings/__tests__/AutonomySettingsCard.test.tsx).
//
// We deliver the scenario coverage as ten focused tests, one per
// contract-listed scenario, plus a CTA-click test and a 404-fallback
// test.  Each test mocks the lifecycle endpoint at the lib/api boundary
// so the visual output matches what a Storybook story would show.
// ---------------------------------------------------------------------------

interface MockResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  headers: { get: (k: string) => string | null };
  text: () => Promise<string>;
}

const apiFetchMock = vi.fn<(path: string, init?: RequestInit) => Promise<MockResponse>>();

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    apiFetch: (path: string, init?: RequestInit) => apiFetchMock(path, init),
  };
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function ok<T>(body: T): MockResponse {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
    headers: { get: () => 'application/json' },
    text: () => Promise.resolve(JSON.stringify(body)),
  };
}

function fail(status: number, detail: string): MockResponse {
  return {
    ok: false,
    status,
    json: () => Promise.resolve({ detail }),
    headers: { get: () => 'application/json' },
    text: () => Promise.resolve(detail),
  };
}

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
}

const BOT_ID = '11111111-1111-1111-1111-111111111111';
const PASSPORT_ID = '22222222-2222-2222-2222-222222222222';

function makeSummary(overrides: Partial<BotLifecycleSummary> = {}): BotLifecycleSummary {
  return {
    bot_id: BOT_ID,
    passport_id: PASSPORT_ID,
    overall_level: 'qualified',
    harness_mode: 'active',
    overall_display: {
      short_label: 'Active',
      caption: 'Active across all observed regimes.',
      suggested_action: null,
      is_actionable: false,
    },
    mode_display: {
      short_label: 'Active',
      caption: 'Trading live in qualified regimes.',
      suggested_action: null,
      is_actionable: false,
    },
    per_regime_levels: {
      LOW_VOL: 'qualified',
      NORMAL: 'qualified',
      ELEVATED_VOL: 'qualified',
      CRISIS: 'qualified',
    },
    per_regime_short_labels: {
      LOW_VOL: 'Active',
      NORMAL: 'Active',
      ELEVATED_VOL: 'Active',
      CRISIS: 'Active',
    },
    capability_phrase: 'Active in LOW_VOL, NORMAL, ELEVATED_VOL, and CRISIS.',
    expired_regimes: [],
    warning_regimes: [],
    passport_age_days: 14,
    ...overrides,
  };
}

beforeEach(() => {
  apiFetchMock.mockReset();
});

// ---------------------------------------------------------------------------
// Scenario tests — one per Storybook scenario in the contract
// ---------------------------------------------------------------------------

describe('LifecyclePanel — scenarios', () => {
  it('Scenario 1: Active in all regimes', async () => {
    apiFetchMock.mockResolvedValueOnce(
      ok(
        makeSummary({
          capability_phrase: 'Active in all observed regimes.',
        }),
      ),
    );

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    expect(
      await screen.findByText('Active in all observed regimes.'),
    ).toBeInTheDocument();

    const levelBadge = screen
      .getAllByText('Active', { selector: 'span' })
      .find((node) => node.closest('[data-slot="lifecycle-level-badge"]'));
    expect(levelBadge).toBeDefined();
    expect(
      levelBadge!.closest('[data-slot="lifecycle-level-badge"]'),
    ).toHaveAttribute('data-level', 'qualified');

    const modeChip = document.querySelector('[data-slot="lifecycle-mode-chip"]');
    expect(modeChip).toHaveAttribute('data-mode', 'active');

    // No callouts when there are no expired or warning regimes.
    expect(
      document.querySelector('[data-slot="lifecycle-warning-callout"]'),
    ).toBeNull();
    expect(
      document.querySelector('[data-slot="lifecycle-expired-callout"]'),
    ).toBeNull();
    expect(
      document.querySelector('[data-slot="lifecycle-action-cta"]'),
    ).toBeNull();

    // All four regimes are listed in the breakdown.
    const breakdown = document.querySelector('[data-slot="lifecycle-regime-breakdown"]');
    expect(breakdown).not.toBeNull();
    expect(within(breakdown as HTMLElement).getByText('LOW_VOL')).toBeInTheDocument();
    expect(within(breakdown as HTMLElement).getByText('NORMAL')).toBeInTheDocument();
    expect(within(breakdown as HTMLElement).getByText('ELEVATED_VOL')).toBeInTheDocument();
    expect(within(breakdown as HTMLElement).getByText('CRISIS')).toBeInTheDocument();
  });

  it('Scenario 2: Active with one CRISIS gap', async () => {
    apiFetchMock.mockResolvedValueOnce(
      ok(
        makeSummary({
          capability_phrase: 'Active in NORMAL.  Setting up in CRISIS.',
          per_regime_levels: {
            NORMAL: 'qualified',
            CRISIS: 'backfill_diffuse',
          },
          per_regime_short_labels: {
            NORMAL: 'Active',
            CRISIS: 'Setting up',
          },
        }),
      ),
    );

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    // RTL normalizes consecutive whitespace by default; match on the
    // normalized form (single space) to avoid spurious failures.
    expect(
      await screen.findByText(/active in normal\.\s+setting up in crisis\./i),
    ).toBeInTheDocument();

    const breakdown = document.querySelector('[data-slot="lifecycle-regime-breakdown"]');
    expect(breakdown).not.toBeNull();

    const normalRow = breakdown!.querySelector('[data-regime="NORMAL"]');
    const crisisRow = breakdown!.querySelector('[data-regime="CRISIS"]');
    expect(normalRow).toHaveAttribute('data-level', 'qualified');
    expect(crisisRow).toHaveAttribute('data-level', 'backfill_diffuse');
  });

  it('Scenario 3: Provisional learning', async () => {
    apiFetchMock.mockResolvedValueOnce(
      ok(
        makeSummary({
          overall_level: 'provisional',
          harness_mode: 'observing',
          overall_display: {
            short_label: 'Learning',
            caption: 'Tracking out-of-sample skill before activating.',
            suggested_action: null,
            is_actionable: false,
          },
          mode_display: {
            short_label: 'Observing',
            caption: 'Recording shadow trades, not yet live.',
            suggested_action: null,
            is_actionable: false,
          },
          per_regime_levels: { NORMAL: 'provisional' },
          per_regime_short_labels: { NORMAL: 'Learning' },
          capability_phrase: 'Learning in NORMAL.',
        }),
      ),
    );

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    expect(await screen.findByText('Learning in NORMAL.')).toBeInTheDocument();

    const levelBadge = document.querySelector('[data-slot="lifecycle-level-badge"]');
    expect(levelBadge).toHaveAttribute('data-level', 'provisional');
    expect(within(levelBadge as HTMLElement).getByText('Learning')).toBeInTheDocument();

    const modeChip = document.querySelector('[data-slot="lifecycle-mode-chip"]');
    expect(modeChip).toHaveAttribute('data-mode', 'observing');
    expect(within(modeChip as HTMLElement).getByText('Observing')).toBeInTheDocument();
  });

  it('Scenario 4: Setting up (diffuse) — action button visible', async () => {
    apiFetchMock.mockResolvedValueOnce(
      ok(
        makeSummary({
          overall_level: 'backfill_diffuse',
          harness_mode: 'dormant',
          overall_display: {
            short_label: 'Setting up',
            caption:
              'Awaiting a backtest with sufficient regime coverage to qualify.',
            suggested_action: 'Run a fresh backtest to activate',
            is_actionable: true,
          },
          mode_display: {
            short_label: 'Dormant',
            caption: 'Not trading until qualification clears.',
            suggested_action: null,
            is_actionable: false,
          },
          per_regime_levels: { NORMAL: 'backfill_diffuse' },
          per_regime_short_labels: { NORMAL: 'Setting up' },
          capability_phrase: 'Setting up in NORMAL.',
          passport_age_days: 1,
        }),
      ),
    );

    const onActionClick = vi.fn();
    renderWithClient(
      <LifecyclePanel botId={BOT_ID} onActionClick={onActionClick} />,
    );

    const cta = await screen.findByRole('button', {
      name: /run a fresh backtest to activate/i,
    });
    expect(cta).toBeInTheDocument();
    expect(cta).toHaveAttribute('data-slot', 'lifecycle-action-cta');

    await userEvent.setup().click(cta);
    expect(onActionClick).toHaveBeenCalledWith('Run a fresh backtest to activate');
  });

  it('Scenario 5: Setting up (no passport)', async () => {
    apiFetchMock.mockResolvedValueOnce(
      ok(
        makeSummary({
          overall_level: 'unqualified',
          harness_mode: 'dormant',
          overall_display: {
            short_label: 'Setting up',
            caption: 'No passport on file yet — run a backtest to begin.',
            suggested_action: 'Run a fresh backtest to activate',
            is_actionable: true,
          },
          mode_display: {
            short_label: 'Dormant',
            caption: 'Not trading.',
            suggested_action: null,
            is_actionable: false,
          },
          per_regime_levels: {},
          per_regime_short_labels: {},
          capability_phrase: 'No qualifications recorded yet.',
          passport_age_days: null,
        }),
      ),
    );

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    expect(
      await screen.findByText('No qualifications recorded yet.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No regime-specific qualifications reported.'),
    ).toBeInTheDocument();

    const levelBadge = document.querySelector('[data-slot="lifecycle-level-badge"]');
    expect(levelBadge).toHaveAttribute('data-level', 'unqualified');

    // Passport age is null → no age line should be rendered.
    expect(
      document.querySelector('[data-slot="lifecycle-passport-age"]'),
    ).toBeNull();
  });

  it('Scenario 6: Approaching expiry — warning callout shown', async () => {
    apiFetchMock.mockResolvedValueOnce(
      ok(
        makeSummary({
          warning_regimes: ['NORMAL'],
          capability_phrase: 'Active in NORMAL (approaching refresh window).',
        }),
      ),
    );

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    expect(
      await screen.findByText(
        /your bot's data is approaching expiry/i,
      ),
    ).toBeInTheDocument();

    const breakdown = document.querySelector('[data-slot="lifecycle-regime-breakdown"]');
    expect(breakdown).not.toBeNull();
    expect(
      within(breakdown as HTMLElement).getByText('Approaching expiry'),
    ).toBeInTheDocument();
  });

  it('Scenario 7: Past expiry — partial decay', async () => {
    apiFetchMock.mockResolvedValueOnce(
      ok(
        makeSummary({
          per_regime_levels: {
            NORMAL: 'provisional',
            CRISIS: 'qualified',
          },
          per_regime_short_labels: {
            NORMAL: 'Learning',
            CRISIS: 'Active',
          },
          expired_regimes: ['NORMAL'],
          capability_phrase:
            'Active in CRISIS.  Learning again in NORMAL after decay.',
        }),
      ),
    );

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    expect(
      await screen.findByText(/these regimes have aged out/i),
    ).toBeInTheDocument();

    const breakdown = document.querySelector('[data-slot="lifecycle-regime-breakdown"]');
    expect(breakdown).not.toBeNull();
    const normalRow = breakdown!.querySelector('[data-regime="NORMAL"]');
    expect(normalRow).toHaveAttribute('data-level', 'provisional');
    expect(within(normalRow as HTMLElement).getByText('Expired')).toBeInTheDocument();
  });

  it('Scenario 8: Loading skeleton', () => {
    // Pending promise — never resolves so the skeleton stays mounted.
    apiFetchMock.mockImplementationOnce(() => new Promise(() => {}));

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    expect(
      document.querySelector('[data-slot="lifecycle-skeleton"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-slot="lifecycle-body"]'),
    ).toBeNull();
  });

  it('Scenario 9: Error fallback (403)', async () => {
    apiFetchMock.mockResolvedValueOnce(fail(403, 'forbidden'));

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    expect(
      await screen.findByText(/this bot's lifecycle isn't available right now/i),
    ).toBeInTheDocument();
    // Critical: do NOT leak the auth distinction.
    expect(screen.queryByText(/forbidden/i)).toBeNull();
    expect(
      document.querySelector('[data-slot="lifecycle-error-permission"]'),
    ).not.toBeNull();
  });

  it('Scenario 10: Error fallback (404)', async () => {
    apiFetchMock.mockResolvedValueOnce(fail(404, 'no passport'));

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    expect(
      await screen.findByText(/this bot's lifecycle isn't available right now/i),
    ).toBeInTheDocument();
    // 403 and 404 must render the same fallback per FRONTEND_CONTRACT.
    expect(screen.queryByText(/no passport/i)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Additional behaviour tests beyond the contract scenarios
// ---------------------------------------------------------------------------

describe('LifecyclePanel — behaviour', () => {
  it('5xx renders the retry fallback and triggers refetch on click', async () => {
    // The hook retries once on non-403/404 errors, so every fail step
    // must absorb one initial call + one retry before mounting the
    // error UI.  Default mock answer keeps subsequent retries failing
    // until the user clicks Retry, then ok() is observed.
    apiFetchMock.mockResolvedValue(fail(500, 'backend offline'));

    renderWithClient(<LifecyclePanel botId={BOT_ID} />);

    const retry = await screen.findByRole('button', { name: /retry/i }, {
      timeout: 5_000,
    });
    expect(
      document.querySelector('[data-slot="lifecycle-error-fallback"]'),
    ).not.toBeNull();

    apiFetchMock.mockReset();
    apiFetchMock.mockResolvedValue(ok(makeSummary()));

    await userEvent.setup().click(retry);

    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="lifecycle-body"]'),
      ).not.toBeNull();
    }, { timeout: 5_000 });
  });

  it('passes asof through to the backend query string', async () => {
    apiFetchMock.mockResolvedValueOnce(ok(makeSummary()));

    renderWithClient(<LifecyclePanel botId={BOT_ID} asof="2026-04-29" />);

    await waitFor(() => {
      const paths = apiFetchMock.mock.calls.map(([path]) => path);
      expect(paths).toContain(
        `/api/v1/bots/${BOT_ID}/lifecycle?asof=2026-04-29`,
      );
    });
  });

  it('does not fetch when botId is null', () => {
    renderWithClient(<LifecyclePanel botId={null} />);

    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(
      screen.getByText(/select a bot to view its lifecycle/i),
    ).toBeInTheDocument();
  });

  it('renders the headerLabel when provided', async () => {
    apiFetchMock.mockResolvedValueOnce(ok(makeSummary()));

    renderWithClient(
      <LifecyclePanel botId={BOT_ID} headerLabel="breakout_momentum / SPY" />,
    );

    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="lifecycle-body"]'),
      ).not.toBeNull();
    });
    expect(screen.getByText('breakout_momentum / SPY')).toBeInTheDocument();
  });
});
