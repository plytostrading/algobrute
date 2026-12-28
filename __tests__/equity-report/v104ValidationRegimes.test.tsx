import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  DEFAULT_SCENARIO_STATE,
  EquityReportScenarioProvider,
} from '@/components/equity-report/EditorialPrimitives';
import {
  Chapter3Weather,
  EPISODE_PAGE_SIZE,
} from '@/components/equity-report/chapters/Chapter3Weather';
import { Chapter4Proof } from '@/components/equity-report/chapters/Chapter4Proof';
import {
  computeBootstrapDistributions,
  computeInPeriodMcSamplePaths,
  computePerRegimePathWinRates,
  computeRegimeEpisodesAndMetrics,
  computeSequentialWindowOos,
  dailyReturns,
  formatGuardedWfoRatio,
  GLOSSARY_BY_KEY,
  GLOSSARY_TERMS,
  MBB_BOOTSTRAP_DRAWS,
  normalizeWalkForwardOpt,
  resolveBundlePbo,
  resolveParameterDrift,
} from '@/lib/equityReportAnalytics';
import {
  buildComputedWall,
  buildGateRows,
  renderChapter4Narrative,
} from '@/lib/speed1Prose';
import {
  fetchAB413Bundle,
  fetchLiveEquityReportBundle,
} from '@/lib/equityReportApi';
import type { NullBenchmarkSnapshot } from '@/types/equityReport';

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

/**
 * Checks prose/labels for banned shorthand leaks (`pp`, `fwd-adj`, `leg-2`, `p01`, `B&H`,
 * bare `SR`, bare `PF`, bare `MTM`). Allows explicit engine calibration strings where
 * validated separately.
 */
function assertNoBannedShorthand(text: string, allowEngineP01Warning = false) {
  const cleaned = allowEngineP01Warning
    ? text.replace(/Raw p01 hazard score, uncalibrated \(v2\.5 Shadow — not live authority\)/g, '')
    : text;
  expect(cleaned).not.toMatch(/\b\d+(?:\.\d+)?\s*pp\b/);
  expect(cleaned).not.toMatch(/\bfwd-adj\b/i);
  expect(cleaned).not.toMatch(/\bleg-2\b/i);
  expect(cleaned).not.toMatch(/\bp01\b/i);
  expect(cleaned).not.toContain('B&H');
  expect(cleaned).not.toMatch(/\bSR\b/);
  expect(cleaned).not.toMatch(/\bPF\b/);
  expect(cleaned).not.toMatch(/\bMTM\b/);
  expect(cleaned).not.toContain('opportunity_id');
}

describe('v10.4 Validation Suites, Regime Accordions & 57-Entry Glossary', () => {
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('57-entry 4-part glossary contains the 6 new canonical keys with zero banned shorthand', () => {
    expect(GLOSSARY_TERMS).toHaveLength(62);
    const newKeys = [
      ['walk_forward_optimization', 'statistical_proof', 4],
      ['walk_forward_efficiency', 'statistical_proof', 4],
      ['parameter_drift', 'statistical_proof', 4],
      ['path_consistency', 'statistical_proof', 4],
      ['martingale_null_benchmark', 'statistical_proof', 4],
      ['regime_episode_span', 'market_weather', 3],
    ] as const;

    for (const [key, category, chapterRef] of newKeys) {
      const entry = GLOSSARY_BY_KEY[key];
      expect(entry).toBeDefined();
      expect(entry.category).toBe(category);
      expect(entry.chapterRef).toBe(chapterRef);
      expect(entry.plainEnglish).toBe(entry.whatItIs);
      const prose = [
        entry.term,
        entry.whatItIs,
        entry.whyItMatters,
        entry.howItIsUsed,
        entry.decisionImpact,
        entry.goodRange,
      ].join(' ');
      assertNoBannedShorthand(prose);
    }
  });

  it('computeRegimeEpisodesAndMetrics joins 4-state and 12-cell episodes, duration spans, and single-counted granular metrics', async () => {
    const donchian = await fetchAB413Bundle('ref_trend_donchian_55_20');
    const res = computeRegimeEpisodesAndMetrics({
      chartData: donchian.chartData,
      dailyReturns: donchian.dailyReturns,
      trades: donchian.trades,
      v25Climate: donchian.v25Climate,
      climateOutlook: donchian.climateOutlook,
      passport: donchian.passport,
      matrix12: donchian.matrix12,
    });

    expect(res.totalSessions).toBe(1686);
    expect(res.fourState).toHaveLength(4);
    expect(res.twelveCell).toHaveLength(12);

    const total4Days = res.fourState.reduce((acc, r) => acc + r.duration.totalDays, 0);
    expect(total4Days).toBe(1686);
    const total4Trades = res.fourState.reduce((acc, r) => acc + r.nTrades, 0);
    expect(total4Trades).toBe(donchian.trades.length);
    expect(total4Trades).toBe(35);

    for (const row of res.fourState) {
      expect(row.duration.episodeCount).toBe(row.episodes.length);
      if (row.episodes.length > 0) {
        expect(row.duration.minDays!).toBeLessThanOrEqual(row.duration.medianDays!);
        expect(row.duration.medianDays!).toBeLessThanOrEqual(row.duration.maxDays!);
        for (const ep of row.episodes) {
          expect(ep.startDate <= ep.endDate).toBe(true);
          expect(ep.consecutiveDays).toBeGreaterThanOrEqual(1);
          expect(ep.episodeMaxDdPct).toBeGreaterThanOrEqual(0);
          expect(ep.peakStressHazard).not.toBeNull();
        }
      }
      if (row.var95Pct != null && row.cvar95Pct != null) {
        expect(row.cvar95Pct).toBeLessThanOrEqual(row.var95Pct + 1e-12);
      }
    }

    // Fee drag must equal single-counted Tier 0-2 + borrow (never double-counted with entry/exit fees)
    const totalFeeDrag = res.fourState.reduce((acc, r) => acc + (r.feeDragUsd ?? 0), 0);
    const expectedTierSum = donchian.trades.reduce(
      (acc, t) =>
        acc +
        (t.tier0_regulatory_usd ?? 0) +
        (t.tier1_spread_usd ?? 0) +
        (t.tier2_impact_usd ?? 0) +
        (t.borrow_cost_usd ?? 0),
      0,
    );
    expect(totalFeeDrag).toBeCloseTo(expectedTierSum, 4);

    // 12-cell composite coverage
    const occupiedCells = res.twelveCell.filter((c) => c.duration.totalDays > 0);
    expect(occupiedCells.length).toBeGreaterThanOrEqual(8);
    expect(res.twelveCell.reduce((acc, c) => acc + c.duration.totalDays, 0)).toBe(1686);
  });

  it('computeInPeriodMcSamplePaths produces deterministic 756-bar paths, histogram, rank, and outside-range alert', async () => {
    const donchian = await fetchAB413Bundle('ref_trend_donchian_55_20');
    const dualSma = await fetchAB413Bundle('ref_mom_dual_sma_50_200');

    const dSeries = donchian.dailyReturns!.map((d) => ({ date: d.date, value: d.daily_return }));
    const run1 = computeInPeriodMcSamplePaths(donchian.mcFan, dSeries);
    const run2 = computeInPeriodMcSamplePaths(donchian.mcFan, dSeries);

    expect(run1.horizonBars).toBe(756);
    expect(run1.startDate).toBe('2019-01-02');
    expect(run1.endDate).toBe('2021-12-30');
    expect(run1.nSamplePaths).toBe(80);
    expect(run1.nTerminalDraws).toBe(MBB_BOOTSTRAP_DRAWS);
    expect(run1.samplePaths).toEqual(run2.samplePaths);
    expect(run1.terminalHistogram).toHaveLength(24);
    expect(run1.terminalHistogram.reduce((s, b) => s + b.count, 0)).toBe(MBB_BOOTSTRAP_DRAWS);
    expect(run1.observedPercentileRank).toBeGreaterThanOrEqual(0);
    expect(run1.observedPercentileRank).toBeLessThanOrEqual(100);
    expect(run1.outsideExpectedRange).toBe(false);

    // Dual SMA 756-bar observed curve tracks cleanly inside P5-P95 on Commit 4; verify outside-range alert on out-of-band tail
    const smaSeries = dualSma.dailyReturns!.map((d) => ({ date: d.date, value: d.daily_return }));
    const smaMc = computeInPeriodMcSamplePaths(dualSma.mcFan, smaSeries);
    expect(smaMc.horizonBars).toBe(756);
    expect(smaMc.outsideExpectedRange).toBe(false);

    const syntheticOutsideFan = dualSma.mcFan.map((pt, idx) =>
      idx === dualSma.mcFan.length - 1 ? { ...pt, observed: pt.p95 + 0.02 } : pt,
    );
    const outsideMc = computeInPeriodMcSamplePaths(syntheticOutsideFan, smaSeries);
    expect(outsideMc.outsideExpectedRange).toBe(true);
  });

  it('computeBootstrapDistributions hydrates real PERCENT-scale Max-DD histograms without <=1 *100 corruption', async () => {
    const donchian = await fetchAB413Bundle('ref_trend_donchian_55_20');
    const connors = await fetchAB413Bundle('ref_mr_connors_rsi2');
    const dualSma = await fetchAB413Bundle('ref_mom_dual_sma_50_200');
    const dSeries = dailyReturns(donchian.chartData);

    // Client fallback when engineBootstrap is null
    const fallbackRes = computeBootstrapDistributions(dSeries, donchian.passport, null);
    expect(fallbackRes.nReplicates).toBe(MBB_BOOTSTRAP_DRAWS);
    expect(fallbackRes.optimalBlockLength).toBe(Math.round(Math.cbrt(dSeries.length)));
    expect(fallbackRes.sharpeHistogram).toHaveLength(24);
    expect(fallbackRes.maxDdHistogram).toHaveLength(24);
    expect(fallbackRes.sharpeHistogram.reduce((s, b) => s + b.fraction, 0)).toBeCloseTo(1.0, 6);
    expect(fallbackRes.maxDdHistogram.reduce((s, b) => s + b.fraction, 0)).toBeCloseTo(1.0, 6);
    expect(fallbackRes.bias).toBeCloseTo(fallbackRes.observedSharpe! - fallbackRes.bootstrapMean!, 10);
    // Uses passport PERCENT-scale bootstrap_max_dd_ci_upper directly (3.2911%, NOT 329.11%)
    expect(fallbackRes.maxDdCiUpper95Pct).toBeCloseTo(3.2911, 3);
    expect(fallbackRes.maxDdSource).toBe('engine');

    // Real Wave 2 engine hydration across all 3 AB-413 strategies (Commit 6 Rust ab-stats PERCENT-scale Max-DD!)
    for (const [bundle, expectedDdUpper] of [
      [donchian, 3.2911],
      [connors, 5.7283],
      [dualSma, 7.1276],
    ] as const) {
      const ser = dailyReturns(bundle.chartData);
      const hydrated = computeBootstrapDistributions(
        ser,
        bundle.passport,
        bundle.exportValidation?.bootstrap ?? null,
      );
      expect(hydrated.source).toBe('engine');
      expect(hydrated.maxDdSource).toBe('engine');
      expect(hydrated.nReplicates).toBe(500);
      expect(hydrated.optimalBlockLength).toBeCloseTo(11.9, 1);
      expect(hydrated.maxDdCiUpper95Pct).toBeCloseTo(expectedDdUpper, 3);
      expect(hydrated.sharpeHistogram).toHaveLength(24);
      expect(hydrated.maxDdHistogram).toHaveLength(24);
      expect(hydrated.probSharpeLeZero).not.toBeNull();
      expect(hydrated.pValueOneSidedGt).not.toBeNull();
      // CRITICAL Carbon #689 guard: Donchian/Connors bin_start MUST stay in PERCENT (< 2%, NEVER > 90%!)
      expect(hydrated.maxDdHistogram[0].binStart).toBeGreaterThan(0);
      expect(hydrated.maxDdHistogram[0].binStart).toBeLessThan(2.0);
      expect(hydrated.maxDdHistogram[0].binStart).toBeLessThan(hydrated.maxDdHistogram[0].binEnd);
      expect(hydrated.maxDdHistogram[23].binEnd).toBeLessThan(25);
    }

    // Explicit sub-1% PERCENT bin guard ([0.9673%, 1.1426%] MUST stay 0.9673..1.1426, never 96.73%!)
    const subOnePct = computeBootstrapDistributions(dSeries, donchian.passport, {
      n_replicates: 500,
      optimal_block_length: 11.9,
      observed_sharpe: 1.05,
      bootstrap_mean: 1.08,
      bootstrap_std: 0.39,
      ci_lower: 0.31,
      ci_upper: 1.87,
      bootstrap_max_dd_ci_upper: 0.98,
      sharpe_histogram: [
        { bin_start: -0.5, bin_end: 0.5, count: 100, fraction: 0.2 },
        { bin_start: 0.5, bin_end: 2.0, count: 400, fraction: 0.8 },
      ],
      max_dd_histogram: [
        { bin_start: 0.9673, bin_end: 1.1426, count: 250, fraction: 0.5 },
        { bin_start: 1.1426, bin_end: 1.5, count: 250, fraction: 0.5 },
      ],
    });
    expect(subOnePct.maxDdCiUpper95Pct).toBeCloseTo(0.98, 4);
    expect(subOnePct.maxDdHistogram[0].binStart).toBeCloseTo(0.9673, 4);
    expect(subOnePct.maxDdHistogram[0].binEnd).toBeCloseTo(1.1426, 4);
  });

  it('computeSequentialWindowOos isolates 6 discovery windows from quarantined holdout and computePerRegimePathWinRates hydrates Wave 2 pre-dedup folds', async () => {
    const donchian = await fetchAB413Bundle('ref_trend_donchian_55_20');
    const seq = computeSequentialWindowOos({
      chartData: donchian.chartData,
      dailyReturns: donchian.dailyReturns,
      trades: donchian.trades,
      holdoutReplay: donchian.holdoutReplay,
      holdoutSummary: donchian.holdoutSummary,
    });

    expect(seq.windows).toHaveLength(6);
    for (let i = 0; i < seq.windows.length; i++) {
      expect(seq.windows[i].isHoldout).toBe(false);
      // Zero holdout leakage: all discovery dates strictly <= 2025-09-16
      expect(seq.windows[i].endDate <= '2025-09-16').toBe(true);
      if (i > 0) {
        expect(seq.windows[i].startDate > seq.windows[i - 1].endDate).toBe(true);
      }
      expect(['Strong', 'Survived', 'Weak', 'Failed']).toContain(seq.windows[i].assessment);
    }
    expect(seq.holdoutWindow).not.toBeNull();
    expect(seq.holdoutWindow?.isHoldout).toBe(true);
    expect(seq.holdoutWindow?.startDate).toBe('2025-09-17');
    expect(seq.regimeSpans.reduce((s, sp) => s + sp.fraction, 0)).toBeCloseTo(1.0, 5);

    // Real Wave 2 fixture hydrates directly from export_validation.json#cpcv.per_regime_path_win_rates
    const hydratedWr = computePerRegimePathWinRates({
      trades: donchian.trades,
      chartData: donchian.chartData,
      exportValidation: donchian.exportValidation,
    });
    expect(hydratedWr.isFallback).toBe(false);
    expect(hydratedWr.source).toBe('engine_pre_dedup_folds');
    expect(hydratedWr.rows[0].nPathsObserved).toBe(15); // CALM across all 15 folds
    expect(hydratedWr.rows[2].nPathsObserved).toBeGreaterThan(0); // ELEVATED omits null folds cleanly

    // Fallback when neither exportValidation nor per_fold_curves carry pre-dedup telemetry
    const strippedChart = {
      ...donchian.chartData!,
      per_fold_curves: null,
      fold_curves: null,
      per_regime_path_win_rates: null,
      regime_path_win_rates: null,
    };
    const fallbackWr = computePerRegimePathWinRates({
      trades: donchian.trades,
      chartData: strippedChart,
      exportValidation: null,
    });
    expect(fallbackWr.isFallback).toBe(true);
    expect(fallbackWr.source).toBe('deduped_trades_fallback');

    // Verify WalkForwardOptBundle normalizer & guarded ratios on live Commit 4 Dual SMA
    const dualSma = await fetchAB413Bundle('ref_mom_dual_sma_50_200');
    const normWfo = normalizeWalkForwardOpt(dualSma.walkForwardOpt);
    expect(normWfo).not.toBeNull();
    expect(normWfo!.defaultMode).toBe('rolling');
    expect(normWfo!.rolling?.folds).toHaveLength(6);
    expect(normWfo!.anchored?.folds).toHaveLength(6);
    expect(normWfo!.distinctGridEvaluationsAcrossModes).toBe(275);
    const drift = resolveParameterDrift(normWfo!.rolling!.parameter_drift);
    expect(drift.score).toBeCloseTo(0.175, 3);
    expect(drift.verdict).toBe('Moderate Drift');
    expect(drift.uniqueParamSets).toBe(4);
    // Near-zero / negative IS ratio guard (-17.2346 and -120.4663 must be guarded, never blow up!)
    expect(formatGuardedWfoRatio(null)).toBe('Undefined (non-positive / near-zero IS)');
    expect(formatGuardedWfoRatio(-17.2346)).toBe('Undefined (non-positive / near-zero IS)');
    expect(formatGuardedWfoRatio(-120.4663)).toBe('Undefined (non-positive / near-zero IS)');
    expect(formatGuardedWfoRatio(0.4)).toBe('40%');
  });

  it('Chapter 3 expands/collapses both 4-state and 12-cell regime accordions with traded-only episodes (0 zero-trade rows), empty active-span note, and 10-row pagination', async () => {
    const user = userEvent.setup();
    const donchian = await fetchAB413Bundle('ref_trend_donchian_55_20');
    const connors = await fetchAB413Bundle('ref_mr_connors_rsi2');

    const { container, rerender } = render(
      withScenario(
        <Chapter3Weather
          bundle={donchian}
          viewMode="story"
          lensOn={false}
          onInspectLens={vi.fn()}
        />,
      ),
    );

    const acc4 = screen.getByTestId('ch3-regime-4state-accordion');
    const normalBtn = within(acc4).getByRole('button', { name: /N · NORMAL/i });
    expect(normalBtn).toHaveAttribute('aria-expanded', 'false');

    await user.click(normalBtn);
    expect(normalBtn).toHaveAttribute('aria-expanded', 'true');

    const detailNormal = screen.getByTestId('ch3-4state-detail-normal');
    expect(detailNormal.textContent).toContain('Granular Performance & Behavior Scorecard');
    expect(detailNormal.textContent).toContain('Profit Factor / Payoff');
    expect(detailNormal.textContent).toContain('Fee Drag (Tier 0–2)');
    expect(detailNormal.textContent).toContain('Exit Reason Mix');
    expect(detailNormal.textContent).toContain('Entry-to-Exit Regime Drift');
    expect(detailNormal.textContent).toContain('Consecutive-Day Spans & Contiguous Active Episodes');
    expect(detailNormal.textContent).toContain('Peak Stress Hazard');
    expect(detailNormal.textContent).toMatch(/Showing \d+ traded episodes? \(\d+ zero-trade spans? omitted\)/);

    const getEpisodeBodyRows = (testId: string): HTMLTableRowElement[] => {
      const table = screen.getByTestId(testId) as HTMLTableElement;
      return Array.from(table.tBodies[0]?.rows ?? []);
    };

    // Every rendered episode row in NORMAL must have >= 1 trade (zero 0-trade rows)
    const normalRows = getEpisodeBodyRows('ch3-episode-table-4state-normal');
    expect(normalRows.length).toBeGreaterThan(0);
    expect(normalRows.length).toBeLessThanOrEqual(EPISODE_PAGE_SIZE);
    for (const tr of normalRows) {
      const cells = tr.querySelectorAll('td');
      const nTradesCell = Number(cells[4]?.textContent?.trim());
      expect(nTradesCell).toBeGreaterThanOrEqual(1);
    }

    // Collapse NORMAL row
    await user.click(normalBtn);
    expect(normalBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('ch3-4state-detail-normal')).not.toBeInTheDocument();

    // Expand Donchian CALM (60 total spans, 16 traded episodes -> 2 pages) to verify 10-row pagination
    const calmBtn = within(acc4).getByRole('button', { name: /C · CALM/i });
    await user.click(calmBtn);
    const detailCalm = screen.getByTestId('ch3-4state-detail-calm');
    expect(detailCalm.textContent).toContain('778 total trading days');
    expect(detailCalm.textContent).toMatch(/Showing \d+ traded episodes \(\d+ zero-trade spans omitted\)/);

    const page1Rows = getEpisodeBodyRows('ch3-episode-table-4state-calm');
    expect(page1Rows.length).toBe(EPISODE_PAGE_SIZE);
    for (const tr of page1Rows) {
      expect(Number(tr.querySelectorAll('td')[4]?.textContent?.trim())).toBeGreaterThanOrEqual(1);
    }

    const prevBtn = within(detailCalm).getByRole('button', { name: /← Previous/i });
    const nextBtn = within(detailCalm).getByRole('button', { name: /Next →/i });
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();
    expect(detailCalm.textContent).toMatch(/Page 1 of \d+ \(showing 1–10 of \d+ traded episodes\)/);

    // Navigate to Page 2 and back to Page 1
    await user.click(nextBtn);
    expect(prevBtn).toBeEnabled();
    expect(detailCalm.textContent).toMatch(/Page 2 of \d+ \(showing 11–\d+ of \d+ traded episodes\)/);
    const page2Rows = getEpisodeBodyRows('ch3-episode-table-4state-calm');
    expect(page2Rows.length).toBeGreaterThan(0);
    expect(page2Rows.length).toBeLessThanOrEqual(EPISODE_PAGE_SIZE);
    for (const tr of page2Rows) {
      expect(Number(tr.querySelectorAll('td')[4]?.textContent?.trim())).toBeGreaterThanOrEqual(1);
    }
    await user.click(prevBtn);
    expect(detailCalm.textContent).toMatch(/Page 1 of \d+/);

    // Expand 12-cell accordion row with >10 traded episodes (bull.calm) & 0-trade active spans (bear.normal)
    const acc12 = screen.getByTestId('ch3-regime-12cell-accordion');
    const bullCalmBtn = within(acc12).getByRole('button', { name: /bull\.calm/i });
    expect(bullCalmBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(bullCalmBtn);
    expect(bullCalmBtn).toHaveAttribute('aria-expanded', 'true');
    const detailBullCalm = screen.getByTestId('ch3-12cell-detail-bull-calm');
    expect(detailBullCalm.textContent).toContain(
      'v2.5 Shadow (Research Preview — Not Live Trading Authority)',
    );
    expect(detailBullCalm.textContent).toMatch(/Showing \d+ traded episodes \(\d+ zero-trade spans omitted\)/);
    const bullCalmRows = getEpisodeBodyRows('ch3-episode-table-12cell-bull-calm');
    expect(bullCalmRows.length).toBe(EPISODE_PAGE_SIZE);
    for (const tr of bullCalmRows) {
      expect(Number(tr.querySelectorAll('td')[4]?.textContent?.trim())).toBeGreaterThanOrEqual(1);
    }
    await user.click(within(detailBullCalm).getByRole('button', { name: /Next →/i }));
    expect(detailBullCalm.textContent).toMatch(/Page 2 of \d+ \(showing 11–\d+ of \d+ traded episodes\)/);
    const bullCalmPage2Rows = getEpisodeBodyRows('ch3-episode-table-12cell-bull-calm');
    expect(bullCalmPage2Rows.length).toBeGreaterThan(0);
    expect(bullCalmPage2Rows.length).toBeLessThanOrEqual(EPISODE_PAGE_SIZE);
    for (const tr of bullCalmPage2Rows) {
      expect(Number(tr.querySelectorAll('td')[4]?.textContent?.trim())).toBeGreaterThanOrEqual(1);
    }

    const bearNormalBtn = within(acc12).getByRole('button', { name: /bear\.normal/i });
    await user.click(bearNormalBtn);
    const detailBearNormal = screen.getByTestId('ch3-12cell-detail-bear-normal');
    expect(detailBearNormal.textContent).toMatch(
      /No closed trades entered across these \d+ active spans?\./,
    );
    expect(screen.queryByTestId('ch3-episode-table-12cell-bear-normal')).not.toBeInTheDocument();

    // Advance page on Donchian CALM, then switch strategy to Connors RSI(2) -> page resets to Page 1
    await user.click(within(detailCalm).getByRole('button', { name: /Next →/i }));
    expect(detailCalm.textContent).toMatch(/Page 2 of \d+/);

    rerender(
      withScenario(
        <Chapter3Weather
          bundle={connors}
          viewMode="story"
          lensOn={false}
          onInspectLens={vi.fn()}
        />,
      ),
    );
    const connorsCalmDetail = screen.getByTestId('ch3-4state-detail-calm');
    expect(connorsCalmDetail.textContent).toMatch(/Page 1 of \d+/);
    const connorsPage1Rows = getEpisodeBodyRows('ch3-episode-table-4state-calm');
    expect(connorsPage1Rows.length).toBe(EPISODE_PAGE_SIZE);
    for (const tr of connorsPage1Rows) {
      expect(Number(tr.querySelectorAll('td')[4]?.textContent?.trim())).toBeGreaterThanOrEqual(1);
    }

    // Warm Paper & zero-banned-shorthand checks
    expect(container.innerHTML).not.toContain('rounded-full');
    expect(container.innerHTML).not.toContain('border-l-4');
    expect(container.innerHTML).not.toContain('border-l-[3px]');
    assertNoBannedShorthand(screen.getByTestId('chapter-3-weather').textContent ?? '', true);
  });

  it('Chapter 4 hydrates live Commit 4 Wave 2 fixtures (nested Rolling|Anchored WFO, PERCENT Max-DD, circular-shift null + non-inferential guard, CPCV 15 folds / 5 paths, isolated holdout)', async () => {
    const user = userEvent.setup();
    const donchian = await fetchAB413Bundle('ref_trend_donchian_55_20');
    const dualSma = await fetchAB413Bundle('ref_mom_dual_sma_50_200');

    const { container, rerender } = render(
      withScenario(
        <Chapter4Proof
          bundle={donchian}
          viewMode="story"
          lensOn={false}
          onInspectLens={vi.fn()}
        />,
      ),
    );

    const ch4 = screen.getByTestId('chapter-4-proof');
    const text = ch4.textContent ?? '';

    // Stale 252-bar / 2019-only bug & 37-checkpoint title/table-header bug fixed to exact 756 bars
    expect(text).toContain('756 trading bars');
    expect(text).not.toContain('37 trading bars');
    expect(text).not.toContain('first 252 bars');
    expect(text).not.toContain('2019 only');
    expect(text).not.toContain('NaN');
    expect(text).not.toContain('Infinity');

    const fanExhibit = ch4.querySelector('#er-exhibit-ch4_equity_fan');
    expect(fanExhibit).not.toBeNull();
    expect(fanExhibit!.textContent ?? '').toContain('Resampled equity fan — 756 trading bars');
    expect(fanExhibit!.textContent ?? '').not.toContain('37 trading bars');
    const fanTableBtn = within(fanExhibit as HTMLElement).getByRole('button', {
      name: /View as table/i,
    });
    await user.click(fanTableBtn);
    expect(fanExhibit!.textContent ?? '').toContain('Bar (0–756)');
    expect(fanExhibit!.textContent ?? '').not.toContain('Bar (0–36)');
    await user.click(
      within(fanExhibit as HTMLElement).getByRole('button', { name: /View as chart/i }),
    );

    // Isolated holdout replay disclosure
    expect(text).toContain('Isolated post-freeze single-pass causal replay (2025-09-17 → 2026-12-17');

    // All 4 additive legacy validation suites present beside v10.3 exhibits
    const bootEl = screen.getByTestId('ch4-bootstrap-distributions');
    const mcEl = screen.getByTestId('ch4-mc-multipath');
    const nullEl = screen.getByTestId('ch4-null-vs-stress');
    const cpcvEl = screen.getByTestId('ch4-cpcv-multipath');
    const frozenEl = screen.getByTestId('ch4-walk-forward-frozen');
    const wfoEl = screen.getByTestId('ch4-walk-forward-opt');
    expect(mcEl).toBeInTheDocument();

    // 1. Bootstrap PERCENT-scale Max-DD & honest Percentile 1-sided 95% label (never BCa; dynamic Rust ab-stats method_note)
    expect(bootEl.textContent).toContain('-3.29%');
    expect(bootEl.textContent).toContain('0.90%');
    expect(bootEl.textContent).toContain('Percentile 1-sided 95% (P5/P95 = central 90%)');
    expect(bootEl.textContent).toContain('L = 11.9 bars');
    expect(bootEl.textContent).toContain('HAC 1-sided p = 0.0080');
    expect(bootEl.textContent).not.toContain('BCa');
    expect(text).toContain('Rust ab-stats float64');
    expect(text).not.toContain('NumPy');

    // 2. Strategy Circular-Shift Timing Null hydrated from real null_benchmark.json + retired generic coin-flip notice
    expect(nullEl.textContent).toContain('strategy_circular_shift_timing');
    expect(nullEl.textContent).toContain('0.1294');
    expect(nullEl.textContent).toContain('87.5th pct');
    expect(nullEl.textContent).toContain('generic_coin_flip_audit');
    expect(nullEl.textContent).toContain('Not Significant');

    // 3. CPCV Multi-Path: 15 pre-dedup folds vs 5 combinatorial paths + requested->effective purge + block invariance=false
    expect(cpcvEl.textContent).toContain('15/15 folds > 0');
    expect(cpcvEl.textContent).toContain('5 stitched paths');
    expect(cpcvEl.textContent).toContain('5d requested → 21d effective');
    expect(cpcvEl.textContent).toContain('15 Engine Fold Curves Hydrated');
    expect(cpcvEl.textContent).toContain('Frozen-parameter block invariance (false):');
    expect(cpcvEl.textContent).toContain('Pre-Dedup Folds');

    const stitchedBtn = screen.getByRole('button', {
      name: /5 Stitched Combinatorial Paths/i,
    });
    await user.click(stitchedBtn);
    expect(stitchedBtn).toHaveAttribute('aria-pressed', 'true');
    expect(cpcvEl.textContent).toContain('5 Engine Stitched Paths Hydrated');

    // 4. Frozen Sequential Windows strictly segregates Quarantined Holdout
    expect(frozenEl.textContent).toContain('Holdout (Quarantined)');

    // 5. Nested WalkForwardOptBundle: Rolling | Anchored interactive toggle + trials + parameter drift verdict
    expect(wfoEl.textContent).toContain('40%'); // Rolling aggregate_wfe_ratio = 0.4
    expect(wfoEl.textContent).toContain('0.200'); // Rolling normalized_drift_score = 0.2
    expect(wfoEl.textContent).toContain('Moderate Drift');
    expect(wfoEl.textContent).toContain('+150');
    expect(wfoEl.textContent).toContain('275 distinct grid evaluations across Rolling + Anchored');

    const anchoredBtn = within(wfoEl).getByRole('button', { name: /Anchored \(Expanding IS\)/i });
    await user.click(anchoredBtn);
    expect(anchoredBtn).toHaveAttribute('aria-pressed', 'true');
    expect(wfoEl.textContent).toContain('34%'); // Anchored aggregate_wfe_ratio = 0.3398
    expect(wfoEl.textContent).toContain('0.275'); // Anchored normalized_drift_score = 0.275

    // Warm Paper & zero-banned-shorthand checks
    expect(container.innerHTML).not.toContain('rounded-full');
    expect(container.innerHTML).not.toContain('border-l-4');
    expect(container.innerHTML).not.toContain('border-l-[3px]');
    assertNoBannedShorthand(text);

    // 6. Dual SMA live Commit 4 WFO verifies guarded null / near-zero IS ratios (0 NaN / -12,047% / -1,723%)
    rerender(
      withScenario(
        <Chapter4Proof
          bundle={dualSma}
          viewMode="story"
          lensOn={false}
          onInspectLens={vi.fn()}
        />,
      ),
    );
    const smaWfoText = screen.getByTestId('ch4-walk-forward-opt').textContent ?? '';
    expect(smaWfoText).toContain('Undefined (non-positive / near-zero IS)');
    expect(smaWfoText).not.toContain('-12047');
    expect(smaWfoText).not.toContain('-1723');
    expect(smaWfoText).not.toContain('NaN');
    expect(screen.getByTestId('ch4-cpcv-multipath').textContent).toContain(
      '5d requested → 41d effective',
    );
    expect(screen.getByTestId('ch4-bootstrap-distributions').textContent).toContain('-7.13%');

    // 7. Commit 5 forward-compat: non-inferential null benchmark (`p_value: null`, `inferential: false`) shows zero fake p-value / significance badge
    const nonInferentialNull: NullBenchmarkSnapshot = {
      benchmark_type: 'strategy_circular_shift_timing',
      n_simulations: 200,
      observed_sharpe: 1.04,
      null_sharpe_mean: null,
      null_sharpe_std: null,
      null_sharpe_95th: null,
      p_value: null,
      z_score: null,
      significant_at_95pct: null,
      inferential: false,
      non_inferential: true,
      production_fitting_bias_note:
        'Non-inferential diagnostic: parameters were selected post-hoc on the same window.',
    };
    rerender(
      withScenario(
        <Chapter4Proof
          bundle={{ ...donchian, nullBenchmark: nonInferentialNull }}
          viewMode="story"
          lensOn={false}
          onInspectLens={vi.fn()}
        />,
      ),
    );
    const nonInfText = screen.getByTestId('ch4-null-vs-stress').textContent ?? '';
    expect(nonInfText).toContain('Non-Inferential (Diagnostic Only)');
    expect(nonInfText).toContain('Non-inferential');
    expect(nonInfText).not.toContain('Significant (p < 0.05)');
    expect(nonInfText).not.toContain('Not Significant');

    // 8. Commit 7 M6 nullable pbo_probability guard: null renders "—" / "Insufficient paired folds" (never NaN or fabricated 0%)
    rerender(
      withScenario(
        <Chapter4Proof
          bundle={{
            ...donchian,
            passport: donchian.passport ? { ...donchian.passport, pbo: null } : null,
            chartData: donchian.chartData ? { ...donchian.chartData, pbo_probability: null } : null,
            exportValidation: donchian.exportValidation
              ? {
                  ...donchian.exportValidation,
                  cpcv: donchian.exportValidation.cpcv
                    ? { ...donchian.exportValidation.cpcv, pbo_probability: null }
                    : null,
                }
              : null,
          }}
          viewMode="story"
          lensOn={false}
          onInspectLens={vi.fn()}
        />,
      ),
    );
    const nullPboCpcv = screen.getByTestId('ch4-cpcv-multipath').textContent ?? '';
    expect(nullPboCpcv).toContain('Overfit Risk (PBO)—Insufficient paired folds');
    expect(nullPboCpcv).not.toContain('Overfit Risk (PBO)0%');
    expect(screen.getByTestId('chapter-4-proof').textContent ?? '').not.toContain('NaN');
  });

  it('resolveBundlePbo, buildGateRows, and renderChapter4Narrative treat nullable PBO safely with strict !== undefined precedence (no null <= 0.3 false PASS or 0%)', async () => {
    const donchian = await fetchAB413Bundle('ref_trend_donchian_55_20');
    const dualSma = await fetchAB413Bundle('ref_mom_dual_sma_50_200');
    expect(dualSma.passport?.pbo).toBeCloseTo(0.2, 4);

    // Case A: all PBO sources are null (passport.pbo, chartData.pbo_probability, exportValidation.cpcv.pbo_probability)
    const allNullBundle = {
      ...donchian,
      passport: donchian.passport ? { ...donchian.passport, pbo: null } : null,
      chartData: donchian.chartData ? { ...donchian.chartData, pbo_probability: null } : null,
      exportValidation: donchian.exportValidation
        ? {
            ...donchian.exportValidation,
            cpcv: donchian.exportValidation.cpcv
              ? { ...donchian.exportValidation.cpcv, pbo_probability: null }
              : null,
          }
        : null,
    };
    expect(resolveBundlePbo(allNullBundle)).toBeNull();
    const allNullGates = buildGateRows(allNullBundle);
    const allNullPboGate = allNullGates.find((g) => g.id === 'ev_pbo');
    expect(allNullPboGate).toBeDefined();
    expect(allNullPboGate?.passed).toBeNull();
    expect(allNullPboGate?.displayValue).toBe('—');
    expect(allNullPboGate?.displayValue).not.toBe('0%');

    const ch4NullProse = renderChapter4Narrative(allNullBundle, null, null);
    expect(ch4NullProse).toContain('Probability of Backtest Overfitting (PBO) is — (insufficient paired folds)');
    expect(ch4NullProse).not.toContain('Probability of Backtest Overfitting (PBO) is 0%');

    const baseWallEv = buildComputedWall(donchian).find((m) => m.id === 'wall_evidence');
    const nullWallEv = buildComputedWall(allNullBundle).find((m) => m.id === 'wall_evidence');
    expect(baseWallEv).toBeDefined();
    expect(nullWallEv).toBeDefined();
    // Donchian normally passes ev_pbo; setting PBO to null must decrement evidence passes by 1 (never count null as PASS)
    const baseEvPassed = buildGateRows(donchian).filter((g) => g.group === 'evidence' && g.passed === true).length;
    const nullEvPassed = allNullGates.filter((g) => g.group === 'evidence' && g.passed === true).length;
    expect(nullEvPassed).toBe(baseEvPassed - 1);
    expect(nullWallEv?.value).toBe(`${nullEvPassed} / 10`);

    // Case B: explicit exportValidation.cpcv.pbo_probability = null MUST override non-null passport.pbo (0.20)
    const exportNullOverride = {
      ...dualSma,
      exportValidation: dualSma.exportValidation
        ? {
            ...dualSma.exportValidation,
            cpcv: dualSma.exportValidation.cpcv
              ? { ...dualSma.exportValidation.cpcv, pbo_probability: null }
              : { pbo_probability: null },
          }
        : { cpcv: { pbo_probability: null } },
    };
    expect(resolveBundlePbo(exportNullOverride)).toBeNull();
    const overrideGate = buildGateRows(exportNullOverride).find((g) => g.id === 'ev_pbo');
    expect(overrideGate?.passed).toBeNull();
    expect(overrideGate?.displayValue).toBe('—');

    // Case C: explicit chartData.pbo_probability = null (when exportValidation absent) overrides non-null passport.pbo (0.20)
    const chartNullOverride = {
      ...dualSma,
      exportValidation: null,
      chartData: dualSma.chartData ? { ...dualSma.chartData, pbo_probability: null } : null,
    };
    expect(resolveBundlePbo(chartNullOverride)).toBeNull();
    expect(buildGateRows(chartNullOverride).find((g) => g.id === 'ev_pbo')?.passed).toBeNull();
  });

  it('fetchLiveEquityReportBundle calls Wave 2 /export, /null-benchmark, and /walk-forward-opt endpoints 404-tolerantly', async () => {
    const donchian = await fetchAB413Bundle('ref_trend_donchian_55_20');
    const seenUrls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        seenUrls.push(url);
        if (url.endsWith('/null-benchmark')) {
          return new Response(
            JSON.stringify({
              n_simulations: 250,
              observed_sharpe: 1.0,
              null_sharpe_mean: 0.0,
              null_sharpe_std: 0.3,
              null_sharpe_95th: 0.5,
              p_value: 0.012,
              z_score: 3.33,
              significant_at_95pct: true,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
      }),
    );

    const liveBundle = await fetchLiveEquityReportBundle(donchian.summary);
    const jobId = donchian.summary.job_id;
    expect(seenUrls).toContain(`/api/backtest/${jobId}/export`);
    expect(seenUrls).toContain(`/api/backtest/${jobId}/null-benchmark`);
    expect(seenUrls).toContain(`/api/backtest/${jobId}/walk-forward-opt`);
    expect(liveBundle.nullBenchmark?.p_value).toBeCloseTo(0.012, 6);
    expect(liveBundle.walkForwardOpt).toBeNull();
    expect(liveBundle.exportValidation).toBeNull();
  });
});
