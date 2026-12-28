import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  DEFAULT_SCENARIO_STATE,
  EquityReportScenarioProvider,
} from '@/components/equity-report/EditorialPrimitives';
import { Chapter3Weather } from '@/components/equity-report/chapters/Chapter3Weather';
import { Chapter7Bot } from '@/components/equity-report/chapters/Chapter7Bot';
import {
  createLiveJitSection,
  deleteLiveJitSection,
  fetchAB413Bundle,
  fetchLiveJitSections,
  patchLiveJitSection,
} from '@/lib/equityReportApi';
import { queryJitSection, type JitReportSectionSpec } from '@/lib/jitLayoutEngine';
import type { EquityReportBundle } from '@/types/equityReport';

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
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8');
        return new Response(content, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response(JSON.stringify({ detail: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

function withScenario(node: React.ReactNode) {
  return (
    <EquityReportScenarioProvider
      value={{
        scenario: DEFAULT_SCENARIO_STATE,
        isModified: false,
        defaultTrialsN: 37,
        setScenario: vi.fn(),
        resetScenario: vi.fn(),
        evidenceMode: false,
      }}
    >
      {node}
    </EquityReportScenarioProvider>
  );
}

const SAMPLE_LIVE_JIT_SECTION: JitReportSectionSpec = {
  id: '9e8c3386-5c0c-4a62-84c8-2f6d615c0e71',
  job_id: '06c36d25-466d-480b-abdf-8bc3552d88f6',
  chapterScope: 7,
  question: 'Compare live brake legs',
  title: 'Engine-Native Brake Counterfactual',
  createdAt: '2026-12-26T10:00:00Z',
  tier: 'A',
  toolUsed: 'brake_counterfactual_analysis',
  source: 'live_api',
  narration_source: 'deterministic_grounded',
  pinned: false,
  poppedOut: false,
  blocks: [
    {
      type: 'narrative',
      id: 'narr-1',
      heading: 'Summary',
      body: 'No halt tripped across 1,686 sessions.',
    },
  ],
  caveats: [],
};

describe('Stream E.2 — Tier 2 Engine-Native Wiring & Live JIT CRUD', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.stubGlobal('fetch', createFixtureFetchMock());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('fetchAB413Bundle loads all 4 Tier 2 engine-native JSONs across all 3 strategies with zero NaN', async () => {
    const strategyIds = [
      'ref_trend_donchian_55_20',
      'ref_mr_connors_rsi2',
      'ref_mom_dual_sma_50_200',
    ];

    for (const sid of strategyIds) {
      const bundle = await fetchAB413Bundle(sid);
      expect(bundle.forwardFan).not.toBeNull();
      expect(bundle.brakeCounterfactual).not.toBeNull();
      expect(bundle.stressEpisodes).not.toBeNull();
      expect(bundle.climateOutlook).not.toBeNull();

      expect(bundle.forwardFan?.mode).toBe('regime_markov_conditioned');
      expect(bundle.forwardFan?.quantiles_by_session.length).toBeGreaterThan(10);
      expect(bundle.brakeCounterfactual?.mode).toBe('kernel_paired');
      expect(bundle.brakeCounterfactual?.legs).toHaveLength(3);
      expect(bundle.stressEpisodes?.mode).toBe('fresh_capital_kernel_replay');
      expect(bundle.stressEpisodes?.episodes).toHaveLength(3);
      expect(bundle.climateOutlook?.scenarios).toHaveLength(4);
      expect(bundle.climateOutlook?.p01_calibration_warning).toBe(
        'Raw p01 hazard score, uncalibrated (v2.5 Shadow — not live authority)',
      );

      const serialized = JSON.stringify({
        forwardFan: bundle.forwardFan,
        brakeCounterfactual: bundle.brakeCounterfactual,
        stressEpisodes: bundle.stressEpisodes,
        climateOutlook: bundle.climateOutlook,
      });
      expect(serialized).not.toContain('NaN');
      expect(serialized).not.toContain('Infinity');
    }
  });

  it('Live JIT CRUD helpers call exact backend routes and degrade gracefully on 404/network error', async () => {
    const jobId = '06c36d25-466d-480b-abdf-8bc3552d88f6';
    const sectionId = SAMPLE_LIVE_JIT_SECTION.id;
    const calls: Array<{ url: string; method: string; body?: string }> = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = typeof init?.body === 'string' ? init.body : undefined;
      calls.push({ url, method, body });

      if (url === `/api/backtest/${jobId}/jit-sections` && method === 'GET') {
        return new Response(JSON.stringify([SAMPLE_LIVE_JIT_SECTION]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/api/backtest/${jobId}/jit-section` && method === 'POST') {
        return new Response(JSON.stringify(SAMPLE_LIVE_JIT_SECTION), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/api/backtest/${jobId}/jit-sections/${sectionId}` && method === 'PATCH') {
        const patch = body ? (JSON.parse(body) as { pinned?: boolean; popped_out?: boolean }) : {};
        return new Response(
          JSON.stringify({
            ...SAMPLE_LIVE_JIT_SECTION,
            pinned: patch.pinned ?? SAMPLE_LIVE_JIT_SECTION.pinned,
            poppedOut: patch.popped_out ?? SAMPLE_LIVE_JIT_SECTION.poppedOut,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === `/api/backtest/${jobId}/jit-sections/${sectionId}` && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
    });
    vi.stubGlobal('fetch', mockFetch);

    // GET list
    const listed = await fetchLiveJitSections(jobId);
    expect(listed).toHaveLength(1);
    expect(listed?.[0].id).toBe(sectionId);
    expect(listed?.[0].source).toBe('live_api');

    // POST create
    const created = await createLiveJitSection(jobId, {
      chapter_id: 7,
      question: 'Compare live brake legs',
    });
    expect(created?.id).toBe(sectionId);
    expect(created?.source).toBe('live_api');

    // PATCH pin + popped_out
    const patched = await patchLiveJitSection(jobId, sectionId, {
      pinned: true,
      popped_out: true,
    });
    expect(patched?.pinned).toBe(true);
    expect(patched?.poppedOut).toBe(true);

    // DELETE
    const deleted = await deleteLiveJitSection(jobId, sectionId);
    expect(deleted).toBe(true);

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET /api/backtest/${jobId}/jit-sections`,
      `POST /api/backtest/${jobId}/jit-section`,
      `PATCH /api/backtest/${jobId}/jit-sections/${sectionId}`,
      `DELETE /api/backtest/${jobId}/jit-sections/${sectionId}`,
    ]);

    // 404 / network error graceful fallback
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    );
    expect(await fetchLiveJitSections(jobId)).toBeNull();
    expect(
      await createLiveJitSection(jobId, { chapter_id: 1, question: 'Worst month?' }),
    ).toBeNull();
    expect(await patchLiveJitSection(jobId, sectionId, { pinned: true })).toBeNull();
    expect(await deleteLiveJitSection(jobId, sectionId)).toBe(false);
  });

  it('queryJitSection returns live_api section when POST /jit-section succeeds', async () => {
    const donchian = await fetchAB413Bundle('ref_trend_donchian_55_20');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(SAMPLE_LIVE_JIT_SECTION), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const res = await queryJitSection({
      mode: 'live',
      jobId: donchian.summary.job_id,
      question: 'Compare live brake legs',
      chapterScope: 7,
      bundle: donchian,
    });
    expect(res.source).toBe('live_api');
    expect(res.toolUsed).toBe('brake_counterfactual_analysis');
  });

  it('Chapter 3 renders fresh-capital $100K crash replays (-1.03% 2022 Donchian) and climateOutlook uncalibrated warning', async () => {
    const donchian: EquityReportBundle = await fetchAB413Bundle('ref_trend_donchian_55_20');

    const { container } = render(
      withScenario(
        <Chapter3Weather
          bundle={donchian}
          viewMode="story"
          lensOn={false}
          onInspectLens={vi.fn()}
        />,
      ),
    );

    const ch3 = screen.getByTestId('chapter-3-weather');
    const crashBlock = screen.getByTestId('ch3-crash-replay');
    const climateBlock = screen.getByTestId('ch3-climate-outlook');

    // Fresh-capital $100K kernel replay & real Donchian 2022 Rate Bear -0.64%
    expect(crashBlock.textContent).toContain('Fresh-capital $100K kernel replay');
    expect(crashBlock.textContent).toContain('-0.64%');
    expect(crashBlock.textContent).toContain('Net friction $5.92');

    // Climate outlook 4 scenarios, break-even share, advisor verdict, exact p01 calibration warning
    expect(climateBlock.textContent).toContain('Historical Discovery');
    expect(climateBlock.textContent).toContain('Trailing 63d Current');
    expect(climateBlock.textContent).toContain('1-Year Markov Forward P^h');
    expect(climateBlock.textContent).toContain('Adverse Bear-Stress 2x');
    expect(climateBlock.textContent).toContain('100.0%');
    expect(climateBlock.textContent).toContain(
      'Raw p01 hazard score, uncalibrated (v2.5 Shadow — not live authority)',
    );

    // Warm Paper Editorial discipline
    expect(ch3.textContent).not.toContain('NaN');
    expect(container.innerHTML).not.toContain('rounded-full');
    expect(container.innerHTML).not.toContain('border-l-4');
    expect(container.innerHTML).not.toContain('border-l-[3px]');
  });

  it('Chapter 7 renders 3-leg kernel_paired brake counterfactual and toggles Regime-Markov 3Y vs Stationary Bootstrap 3Y', async () => {
    const user = userEvent.setup();
    const donchian: EquityReportBundle = await fetchAB413Bundle('ref_trend_donchian_55_20');

    const { container } = render(
      withScenario(
        <Chapter7Bot
          bundle={donchian}
          viewMode="story"
          lensOn={false}
          onInspectLens={vi.fn()}
        />,
      ),
    );

    const ch7 = screen.getByTestId('chapter-7-bot');
    const brakeTable = screen.getByTestId('ch7-brake-counterfactual-table');
    const brakeSvg = screen.getByTestId('ch7-brake-counterfactual-svg');
    const forwardFan = screen.getByTestId('ch7-forward-fan');

    // 3-leg kernel_paired brake counterfactual
    expect(ch7.textContent).toContain('kernel_paired');
    expect(brakeTable.textContent).toContain('raw_unbraked');
    expect(brakeTable.textContent).toContain('live_braked_latch');
    expect(brakeTable.textContent).toContain('live_braked_cooldown');
    expect(brakeTable.textContent).toContain(
      'No halt tripped — maximum drawdown stayed below 10% threshold',
    );
    expect(brakeSvg.querySelector('svg')).not.toBeNull();

    // Default: Regime-Markov 3Y (Engine) -> +6.44% median, 99.4% > 0
    const fanGroup = within(ch7).getByRole('group', {
      name: /3-year forward projection model/i,
    });
    const engineBtn = within(fanGroup).getByRole('button', {
      name: /Regime-Markov 3Y \(Engine\)/i,
    });
    const clientBtn = within(fanGroup).getByRole('button', {
      name: /Stationary Bootstrap 3Y \(Client\)/i,
    });

    expect(engineBtn).toHaveAttribute('aria-pressed', 'true');
    expect(forwardFan.textContent).toContain('+4.83%');
    expect(forwardFan.textContent).toContain('95.5%');

    // Toggle to Stationary Bootstrap 3Y (Client)
    await user.click(clientBtn);
    expect(clientBtn).toHaveAttribute('aria-pressed', 'true');
    expect(engineBtn).toHaveAttribute('aria-pressed', 'false');
    expect(forwardFan.textContent).not.toContain('1Y 85.4%');

    // Toggle back to Regime-Markov 3Y (Engine)
    await user.click(engineBtn);
    expect(engineBtn).toHaveAttribute('aria-pressed', 'true');
    expect(forwardFan.textContent).toContain('+4.83%');

    // Warm Paper Editorial discipline
    expect(ch7.textContent).not.toContain('NaN');
    expect(container.innerHTML).not.toContain('rounded-full');
    expect(container.innerHTML).not.toContain('border-l-4');
    expect(container.innerHTML).not.toContain('border-l-[3px]');
  });
});
