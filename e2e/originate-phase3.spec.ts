import { expect, test, type Page } from '@playwright/test';

/**
 * Slice C.2 v2 Phase 3+4 happy-path E2E spec.
 *
 * Walks the full customer-facing /originate surface end-to-end:
 *   1. Pre-flight cockpit modal renders and accepts constraints.
 *   2. Submitting the cockpit closes the dialog and populates the
 *      <ConstraintStrip>.
 *   3. The composer accepts a user message that drives the dialogue
 *      hook through the engine WebSocket.
 *   4. <BChecklist> renders per-agent progress.
 *   5. <TickerRail> appears once tickers enter scope (cockpit-seeded
 *      or Detective-extracted).
 *
 * Requirements (NOT met inside this sandbox):
 *   - Real Next.js frontend running on http://localhost:5173 via
 *     ``npm run dev`` (see ``playwright.config.ts``).
 *   - Real engine reachable through ``NEXT_PUBLIC_API_URL`` (default
 *     staging: ``https://protodev.algobrute.com``) — provides
 *     ``/auth/refresh``, the ``/api/dialogue`` WebSocket, Detective
 *     ``ticker_extracted`` emissions, and the BChecklist event stream.
 *   - Test credentials configured (the ``logged_in`` cookie + a valid
 *     bearer from ``/auth/refresh``).
 *
 * Run command (deploy-gate / manual only):
 *     ``npx playwright test e2e/originate-phase3.spec.ts``
 *
 * NOT runnable in sandbox/CI without engine connectivity.  The existing
 * ``e2e/originate.spec.ts`` (WS-stubbed) covers engine-less verification.
 */

async function withAuth(page: Page) {
  await page.context().addCookies([
    {
      name: 'logged_in',
      value: 'true',
      url: 'http://localhost:5173',
    },
  ]);
  await page.route('**/auth/refresh', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ access_token: 'stub-bearer-token' }),
    });
  });
}

test.describe('Slice C.2 Phase 3+4 happy path (deploy-gate only)', () => {
  test('cockpit → strip → chat → BChecklist → ticker rail', async ({
    page,
  }) => {
    await withAuth(page);
    await page.goto('/originate');

    // 1. Page mounts and the cockpit modal is visible.
    await expect(page.getByTestId('originate-page')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Pre-flight constraints' }),
    ).toBeVisible();

    // 2. Fill all five cockpit fields.
    await page.getByLabel('Tickers').fill('PLTR');
    await page.getByLabel('Holding period').selectOption('swing');
    await page
      .getByLabel('Strategy class', { exact: true })
      .fill('momentum');
    await page.getByLabel('Position sizing').selectOption('fixed_pct');
    await page.getByLabel('Position size %').fill('5');
    await page.getByLabel('Risk tolerance').selectOption('moderate');

    // 3. Submit closes the cockpit and reveals the strip with pills.
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(
      page.getByRole('heading', { name: 'Pre-flight constraints' }),
    ).not.toBeVisible();

    const strip = page.getByTestId('constraint-strip');
    await expect(strip).toBeVisible();
    await expect(strip).toContainText('PLTR');
    await expect(strip).toContainText('Swing');
    await expect(strip).toContainText('Moderate');

    // 4. Send a chat message that drives the dialogue hook.
    await page
      .getByTestId('originate-input')
      .fill('Design a swing-momentum strategy on PLTR');
    await page.getByTestId('originate-send').click();
    await expect(
      page.getByTestId('originate-message-user').first(),
    ).toBeVisible();

    // 5. BChecklist surfaces per-agent progress once the engine emits
    //    the first step status event.
    await expect(page.getByTestId('b-checklist').first()).toBeVisible({
      timeout: 20_000,
    });

    // 6. Ticker rail is populated (PLTR was seeded via cockpit).
    await expect(page.getByLabel('Select ticker PLTR')).toBeVisible({
      timeout: 20_000,
    });
  });
});
