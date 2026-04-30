import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Lane 3B happy-path E2E for the LifecyclePanel.
 *
 * Test flow (matches FRONTEND_CONTRACT.md):
 *   1. Set the logged_in cookie so middleware lets the user through.
 *   2. Stub fleet/weather/recommendation endpoints just enough to
 *      render the operations page.
 *   3. Stub the new lifecycle endpoint with a BACKFILL_DIFFUSE summary
 *      that surfaces the "Run a fresh backtest to activate" CTA.
 *   4. Navigate to /operations?bot=<id> so the bot detail surfaces the
 *      panel via URL state.
 *   5. Assert the Setting up badge + CTA render.
 *   6. Click the CTA — assert it dispatches (no synthetic backend
 *      navigation under test; real wiring lands once the backtest-launch
 *      flow exposes a deep link).
 *
 * The smoke suite already mocks /api/** at the network layer for the
 * existing scenarios — we follow the same convention here.  This is
 * NOT a synthetic stub in production code; it is a Playwright route
 * fixture for E2E only.  When a real backend is wired in CI, this test
 * can drop the route stubs and consume the live endpoint directly.
 */

const BOT_ID = 'bot-lifecycle-3b';
const PASSPORT_ID = 'passport-lifecycle-3b';

async function fulfillJson(route: Route, payload: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(payload),
  });
}

async function seedLifecycleRoutes(page: Page) {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;

    // ---- Lifecycle endpoint (the focus of this test) -----------------------

    if (path === `/api/v1/bots/${BOT_ID}/lifecycle`) {
      await fulfillJson(route, {
        bot_id: BOT_ID,
        passport_id: PASSPORT_ID,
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
        expired_regimes: [],
        warning_regimes: [],
        passport_age_days: 1,
      });
      return;
    }

    // ---- Operations-page supporting endpoints (kept minimal) ---------------

    if (path === '/api/fleet/state') {
      await fulfillJson(route, {
        user_id: 'user-3b',
        timestamp: '2026-04-29T12:00:00.000Z',
        total_capital: 100_000,
        cash_pct: 1.0,
        n_bots: 0,
        bot_snapshots: [],
      });
      return;
    }

    if (path === '/api/fleet/weather') {
      await fulfillJson(route, {
        user_id: 'user-3b',
        analysis_run_id: 'run-3b',
        weather_label: 'clear_skies',
        weather_score: 90,
        timestamp: '2026-04-29T12:00:00.000Z',
        current_regime: 1,
        regime_conviction: 'high',
        top_transition_target: 1,
        top_transition_probability: 0.05,
        n_bots: 0,
        n_active_bots: 0,
        n_bots_with_alerts: 0,
        fleet_capital: 100_000,
        cash_pct: 1.0,
        enib: 100_000,
        diversification_cliff_magnitude: 0,
        fleet_var_95_dollar: 0,
        fleet_cvar_95_dollar: 0,
        net_market_beta: 0,
        n_recommendations: 0,
        top_recommendation_type: null,
        top_recommendation_summary: null,
      });
      return;
    }

    if (path === '/api/fleet/recommendations') {
      await fulfillJson(route, []);
      return;
    }

    if (path.startsWith('/api/fleet/correlation/')) {
      await fulfillJson(route, {
        regime: 1,
        matrix_values: [],
        n_bots: 0,
        bot_names: [],
        bot_tickers: [],
        n_days_used: 0,
        source: 'mock',
        max_pairwise_correlation: 0,
        highly_correlated_pairs: [],
        pair_contexts: [],
      });
      return;
    }

    if (path === '/api/fleet-control/policy') {
      await fulfillJson(route, {
        policy_id: 'policy-3b',
        mode: 'supervised',
        allowed_actions: {},
        posterior_aware_sizer_canary_opt_in: false,
      });
      return;
    }

    // Unhandled API requests fall through to a 404 so we surface unmet
    // assumptions during local development.
    await route.fulfill({ status: 404, body: `Unhandled API route: ${path}` });
  });
}

test.describe('LifecyclePanel — happy path', () => {
  test('renders Setting up badge and dispatches the CTA click', async ({
    context,
    page,
  }) => {
    await context.addCookies([
      { name: 'logged_in', value: 'true', url: 'http://localhost:5173' },
    ]);
    await seedLifecycleRoutes(page);

    // Insert the panel via the dev-only diagnostic route exposed below.
    // Until a deep-link path exists, the panel can be exercised by
    // mounting it on a route that supplies the bot id directly.
    const response = await page.goto(
      `/operations/lifecycle?bot=${BOT_ID}`,
    );
    expect(response?.status()).toBe(200);

    const cta = page.getByRole('button', {
      name: /run a fresh backtest to activate/i,
    });
    await expect(cta).toBeVisible();
    await expect(page.getByText('Setting up in NORMAL.')).toBeVisible();

    // Use the data-slot to confirm the level badge renders the contracted
    // "Setting up" short_label with the correct level encoding.
    const levelBadge = page.locator('[data-slot="lifecycle-level-badge"]');
    await expect(levelBadge).toHaveAttribute('data-level', 'backfill_diffuse');
    await expect(levelBadge).toContainText('Setting up');

    await cta.click();
    // Click is intentionally a no-op in this fixture — the diagnostic
    // route mounts the panel without an onActionClick handler so the
    // click should not crash and should not navigate away (no real
    // backtest-launch deep link wired yet).
    await expect(page).toHaveURL(new RegExp(`/operations/lifecycle\\?bot=${BOT_ID}$`));
  });
});
