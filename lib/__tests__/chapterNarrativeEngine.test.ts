import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildChapterNarrative,
  DEFAULT_NARRATIVE_SCENARIO,
  EXHIBIT_ANCHORS_BY_CHAPTER,
  type NarrativeChapterId,
} from '@/lib/chapterNarrativeEngine';
import {
  BACKEND_TO_FRONTEND_EXHIBIT_IDS,
  fetchAB413Bundle,
  fetchLiveChapterNarrative,
  mergeChapterNarrative,
} from '@/lib/equityReportApi';
import {
  buildBotFrames,
  buildDsrCurve,
  buildFixturePeerPacket,
  buildWeatherSeries,
  computeCapacity,
  computeCostWaterfall,
  computeCusum,
  computeRegimeMetrics,
  computeSetupFunnel,
  computeSprt,
  computeTotalTradeNotionalUsd,
  diagnoseGrid,
  resolveSizing,
  scaleCapital,
} from '@/lib/equityReportAnalytics';
import { runLocalJitQuery } from '@/lib/jitLayoutEngine';
import {
  buildGateRows,
  renderChapter1Verdict,
  renderChapter2Narrative,
  renderChapter3Narrative,
  renderChapter4Narrative,
  renderChapter5Narrative,
  renderChapter6Narrative,
  renderChapter7Narrative,
  renderChapter8Narrative,
  renderPromotionStatusLabel,
  V8_RELABELS,
} from '@/lib/speed1Prose';
import type { EquityReportBundle } from '@/types/equityReport';

const STRATEGIES = [
  'ref_trend_donchian_55_20',
  'ref_mr_connors_rsi2',
  'ref_mom_dual_sma_50_200',
] as const;

const ALL_CHAPTERS: readonly NarrativeChapterId[] = [1, 2, 3, 4, 5, 6, 7, 8];

function wordCount(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length > 0).length;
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

describe('chapterNarrativeEngine (v10.2) — All 8 Chapters × All 3 AB-413 Strategies', () => {
  const bundles = new Map<(typeof STRATEGIES)[number], EquityReportBundle>();

  beforeAll(async () => {
    vi.stubGlobal('fetch', createFixtureFetchMock());
    try {
      for (const strategyId of STRATEGIES) {
        const bundle = await fetchAB413Bundle(strategyId);
        bundles.set(strategyId, bundle);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('produces substantive, self-referential, token-clean prose for every exhibit across all 8 chapters × all 3 strategies', () => {
    const allBundleList = STRATEGIES.map((id) => bundles.get(id)!);

    for (const strategyId of STRATEGIES) {
      const bundle = bundles.get(strategyId)!;
      const peers = allBundleList.filter((b) => b.summary.strategy_id !== strategyId);

      for (const chapterId of ALL_CHAPTERS) {
        const spec = buildChapterNarrative(chapterId, bundle, DEFAULT_NARRATIVE_SCENARIO, peers);
        const expectedAnchors = EXHIBIT_ANCHORS_BY_CHAPTER[chapterId];

        expect(spec.chapter_id).toBe(chapterId);
        expect(spec.strategy_id).toBe(strategyId);
        expect(spec.source).toBe('deterministic_local');
        expect(spec.exhibit_order).toEqual([...expectedAnchors]);

        // Chapter synthesis & next bridge
        expect(wordCount(spec.chapter_synthesis)).toBeGreaterThanOrEqual(30);
        expect(spec.next_chapter_bridge.trim().length).toBeGreaterThan(20);

        const chapterTextParts: string[] = [spec.chapter_synthesis, spec.next_chapter_bridge];

        for (const anchor of expectedAnchors) {
          const slot = spec.exhibits[anchor];
          expect(slot, `${strategyId} Ch.${chapterId} missing ${anchor}`).toBeDefined();
          expect(slot.exhibit_id).toBe(anchor);
          expect(wordCount(slot.setup), `${strategyId} Ch.${chapterId} ${anchor} setup`).toBeGreaterThanOrEqual(15);
          expect(wordCount(slot.reading), `${strategyId} Ch.${chapterId} ${anchor} reading`).toBeGreaterThanOrEqual(25);
          expect(
            wordCount(slot.cross_reference),
            `${strategyId} Ch.${chapterId} ${anchor} cross_reference`,
          ).toBeGreaterThanOrEqual(18);
          expect(
            slot.collateralLinks.length,
            `${strategyId} Ch.${chapterId} ${anchor} collateralLinks`,
          ).toBeGreaterThanOrEqual(1);

          for (const edge of slot.collateralLinks) {
            expect(edge.label.trim().length).toBeGreaterThan(3);
            const targetChapter = edge.targetChapter as NarrativeChapterId;
            expect(ALL_CHAPTERS).toContain(targetChapter);
            expect(
              EXHIBIT_ANCHORS_BY_CHAPTER[targetChapter],
              `${strategyId} Ch.${chapterId} ${anchor} dangling target ${edge.targetAnchor}`,
            ).toContain(edge.targetAnchor);
          }

          chapterTextParts.push(slot.setup, slot.reading, slot.cross_reference);
        }

        const joined = chapterTextParts.join('\n');
        expect(joined).not.toMatch(/\bNaN\b/);
        expect(joined).not.toMatch(/\bundefined\b/);
        expect(joined).not.toContain('[object Object]');
        expect(joined).not.toMatch(/\{\{[^}]*\}\}/);
      }
    }
  });

  it('preserves strict epistemic honesty across Donchian, Connors, and Dual-SMA', () => {
    const donchian = bundles.get('ref_trend_donchian_55_20')!;
    const connors = bundles.get('ref_mr_connors_rsi2')!;
    const dualSma = bundles.get('ref_mom_dual_sma_50_200')!;

    // Ch. 1 Donchian: Same Axis %, Second-Stage Holdout Certification Pending, ZERO /narrow/i
    const dCh1 = buildChapterNarrative(1, donchian, DEFAULT_NARRATIVE_SCENARIO);
    const dCh1All = JSON.stringify(dCh1);
    expect(dCh1All).toContain('Same Axis %');
    expect(dCh1All).toContain('Second-Stage Holdout Certification Pending');
    expect(dCh1All).not.toMatch(/narrow/i);

    // Ch. 3: v2.5 Shadow (not live authority) and n < 30 cautions
    for (const bundle of [donchian, connors, dualSma]) {
      const ch3 = buildChapterNarrative(3, bundle, DEFAULT_NARRATIVE_SCENARIO);
      const ch3All = JSON.stringify(ch3);
      expect(ch3All).toContain('v2.5 Shadow (not live authority)');
      expect(ch3All).toContain('n < 30');
    }

    // Ch. 4 Dual-SMA: calls out inert axis honesty
    const smaCh4 = buildChapterNarrative(4, dualSma, DEFAULT_NARRATIVE_SCENARIO);
    expect(smaCh4.exhibits.ch4_param_surface.reading).toContain('inert');

    // Ch. 7: notes raw_unbraked baseline parity when max DD < 10%
    for (const bundle of [donchian, connors, dualSma]) {
      const ch7 = buildChapterNarrative(7, bundle, DEFAULT_NARRATIVE_SCENARIO);
      expect(ch7.exhibits.ch7_brake_counterfactual.reading).toContain('raw_unbraked baseline parity');
    }

    // Ch. 7 Donchian forward fan: 100x percentage-point units (+6.44%, +1.97%, +11.04%, -1.33%)
    const donchianCh7 = buildChapterNarrative(7, donchian, DEFAULT_NARRATIVE_SCENARIO);
    const fanReading = donchianCh7.exhibits.ch7_forward_fan.reading;
    expect(fanReading).toContain('+6.44%');
    expect(fanReading).toContain('+1.97%');
    expect(fanReading).toContain('+11.04%');
    expect(fanReading).toContain('-1.33%');
    expect(fanReading).not.toContain('+0.06%');
    expect(fanReading).not.toContain('-0.01%');
  });

  it('is 100% deterministic and reacts cleanly to ScenarioBar overrides', () => {
    const donchian = bundles.get('ref_trend_donchian_55_20')!;

    const base1 = buildChapterNarrative(1, donchian, DEFAULT_NARRATIVE_SCENARIO);
    const base2 = buildChapterNarrative(1, donchian, DEFAULT_NARRATIVE_SCENARIO);
    expect(JSON.stringify(base1)).toBe(JSON.stringify(base2));

    const stressed = buildChapterNarrative(1, donchian, {
      ...DEFAULT_NARRATIVE_SCENARIO,
      capitalUsd: 500_000,
      trialsN: 50,
      dropTop3: true,
    });
    expect(stressed.exhibits.ch1_equity_drawdown.reading).toContain('$500K');
    expect(stressed.exhibits.ch1_equity_drawdown.reading).toContain('top 3 winners removed');
    expect(stressed.exhibits.ch1_gate_clearance.reading).toContain('N=50');
    expect(stressed.exhibits.ch1_gate_clearance.reading).not.toBe(
      base1.exhibits.ch1_gate_clearance.reading,
    );

    // Ch. 1 time_in_market_pct scale guard handles both [0..1] fraction and [0..100] percent
    if (donchian.passport) {
      const fracBundle: EquityReportBundle = {
        ...donchian,
        passport: { ...donchian.passport, time_in_market_pct: 0.14 },
      };
      const pctBundle: EquityReportBundle = {
        ...donchian,
        passport: { ...donchian.passport, time_in_market_pct: 14.2 },
      };
      expect(
        buildChapterNarrative(1, fracBundle, DEFAULT_NARRATIVE_SCENARIO).exhibits
          .ch1_equity_drawdown.reading,
      ).toContain('14% invested');
      expect(
        buildChapterNarrative(1, pctBundle, DEFAULT_NARRATIVE_SCENARIO).exhibits
          .ch1_equity_drawdown.reading,
      ).toContain('14% invested');
    }

    // Ch. 4 synthesis reflects overridden trial-adjusted DSR (not static passport DSR)
    const ch4Base = buildChapterNarrative(4, donchian, DEFAULT_NARRATIVE_SCENARIO);
    const ch4N50 = buildChapterNarrative(4, donchian, {
      ...DEFAULT_NARRATIVE_SCENARIO,
      trialsN: 50,
    });
    expect(ch4N50.chapter_synthesis).toContain('at N=50');
    expect(ch4N50.chapter_synthesis).not.toBe(ch4Base.chapter_synthesis);
    const dsrDecayMatch = ch4N50.exhibits.ch4_dsr_decay.reading.match(/DSR (\d+\.\d{3}) at N=50/);
    expect(dsrDecayMatch).not.toBeNull();
    expect(ch4N50.chapter_synthesis).toContain(`DSR (${dsrDecayMatch![1]} at N=50)`);

    const ch6Shock = buildChapterNarrative(6, donchian, {
      ...DEFAULT_NARRATIVE_SCENARIO,
      capitalUsd: 1_000_000,
      shockMult: 2.0,
    });
    expect(ch6Shock.exhibits.ch6_capital_curve.reading).toContain('$1M');
    expect(ch6Shock.exhibits.ch6_shock_breaking.reading).toContain('2.0×');
  });

  it('maps all 45 backend exhibit IDs, hydrates real Pydantic ChapterNarrativeSpec shapes, and safely merges over localSpec', async () => {
    // Every single one of the 45 backend exhibit IDs maps strictly to valid frontend anchors
    const allFrontendAnchors = new Set<string>(
      ALL_CHAPTERS.flatMap((ch) => [...EXHIBIT_ANCHORS_BY_CHAPTER[ch]]),
    );
    const backendIds = Object.keys(BACKEND_TO_FRONTEND_EXHIBIT_IDS);
    expect(backendIds).toHaveLength(45);
    for (const backendId of backendIds) {
      const mapped = BACKEND_TO_FRONTEND_EXHIBIT_IDS[backendId];
      expect(mapped.length, `Backend ID ${backendId} has empty mapping`).toBeGreaterThanOrEqual(1);
      for (const feAnchor of mapped) {
        expect(
          allFrontendAnchors.has(feAnchor),
          `Backend ID ${backendId} mapped to unknown anchor ${feAnchor}`,
        ).toBe(true);
      }
    }

    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        requestedUrls.push(url);
        if (url.includes('/chapter-narrative/1')) {
          // Real backend Pydantic ChapterNarrativeSpec wire shape
          return new Response(
            JSON.stringify({
              chapter_id: 1,
              chapter_title: 'Executive Overview & Deployment Verdict',
              expertise: 'intermediate',
              narration_source: 'deterministic_grounded',
              opening_thesis: 'Live backend opening thesis for Donchian on AAPL.',
              exhibits: [
                {
                  exhibit_id: 'hero_equity',
                  exhibit_title: 'Hero Equity Curve and Drawdown',
                  setup: 'Backend setup for the cumulative equity path and underwater drawdown.',
                  reading:
                    'Backend hydrated reading: compounded performance reached +18.2% with controlled drawdown.',
                  cross_reference:
                    'Pair these path swings with the Risk and Ratio Scorecard and Regime-Banded Equity Curve.',
                  collateral_refs: ['risk_scorecard', 'regime_banded_equity'],
                },
                {
                  exhibit_id: 'gate_dumbbell',
                  exhibit_title: 'Validation Gate Dumbbell',
                  setup: 'Backend setup for discovery evidence gates.',
                  reading: 'Backend reading for gate clearance with zero collateral_refs.',
                  cross_reference: 'Cross-reference DSR decay curve.',
                  collateral_refs: [],
                },
              ],
              chapter_synthesis: 'All live backend Chapter 1 exhibits align around disciplined discovery.',
              next_chapter_bridge: 'Proceed to Chapter 2 from live API.',
              payload_hash: 'sha256:abc123',
              prompt_version: 'v1',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/chapter-narrative/7')) {
          return new Response(
            JSON.stringify({
              chapter_id: 7,
              chapter_title: 'Out-of-Sample Replay, Live Brakes & Forward Fan',
              expertise: 'intermediate',
              narration_source: 'llm_validated',
              opening_thesis: 'Live Chapter 7 operational telemetry.',
              exhibits: [
                {
                  exhibit_id: 'holdout_replay',
                  exhibit_title: 'Holdout Walk-Forward Replay',
                  setup: 'Holdout replay setup.',
                  reading: 'Holdout replay live reading.',
                  cross_reference: 'Corroborates Discovery and Holdout Strip.',
                  collateral_refs: ['discovery_holdout_strip', 'guardrail_meters'],
                },
                {
                  exhibit_id: 'guardrail_meters',
                  exhibit_title: 'Live Guardrail Meters',
                  setup: 'Guardrail setup.',
                  reading: 'Guardrail secondary reading.',
                  cross_reference: 'Quantifies Circuit-Breaker Counterfactual.',
                  collateral_refs: ['brake_counterfactual', 'cusum_sprt'],
                },
                {
                  exhibit_id: 'cusum_sprt',
                  exhibit_title: 'CUSUM and SPRT Drift Monitor',
                  setup: 'Sequential CUSUM and SPRT setup.',
                  reading: 'Live CUSUM and SPRT drift reading across closed fills.',
                  cross_reference: 'Corroborates Rolling Feature and Return Drift PSI.',
                  collateral_refs: ['rolling_drift_psi', 'guardrail_meters'],
                },
                {
                  exhibit_id: 'rolling_drift_psi',
                  exhibit_title: 'Rolling Feature and Return Drift PSI',
                  setup: 'Rolling drift and PSI setup.',
                  reading: 'Live rolling drift and PSI occupancy reading.',
                  cross_reference: 'Tensions Three-Year Forward Projection Fan.',
                  collateral_refs: ['cusum_sprt', 'forward_fan_3y'],
                },
              ],
              chapter_synthesis: 'Live Chapter 7 synthesis.',
              next_chapter_bridge: 'Finally, Chapter 8.',
              payload_hash: 'sha256:ch7',
              prompt_version: 'v1',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/chapter-narrative/8')) {
          return new Response(
            JSON.stringify({
              chapter_id: 8,
              chapter_title: 'Peer Benchmarking, Concentration & Cutover Governance',
              expertise: 'intermediate',
              narration_source: 'deterministic_grounded',
              opening_thesis: 'Live Chapter 8 handoff.',
              exhibits: [
                {
                  exhibit_id: 'peer_frontier',
                  exhibit_title: 'Peer Risk-Return Frontier',
                  setup: 'Live frontier setup.',
                  reading: 'Live peer frontier reading.',
                  cross_reference: 'Quantifies Moving-Block Bootstrap Peer Comparison.',
                  collateral_refs: ['mbb_peer_diff', 'risk_scorecard'],
                },
                {
                  exhibit_id: 'lorenz_gini',
                  exhibit_title: 'Profit Concentration Lorenz and Gini',
                  setup: 'Lorenz setup.',
                  reading: 'Lorenz secondary reading.',
                  cross_reference: 'Corroborates Drop-Best-K Fragility Strip.',
                  collateral_refs: ['drop_best_k', 'peer_frontier'],
                },
                {
                  exhibit_id: 'soak_cutover_gate',
                  exhibit_title: 'Shadow Soak and Cutover Gate',
                  setup: 'Cutover setup.',
                  reading: 'Live cutover gate reading.',
                  cross_reference: 'Corroborates Deployment Readiness Ladder.',
                  collateral_refs: ['deployment_ladder'],
                },
              ],
              chapter_synthesis: 'Live Chapter 8 synthesis.',
              next_chapter_bridge: null,
              payload_hash: 'sha256:ch8',
              prompt_version: 'v1',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/chapter-narrative/2')) {
          return new Response(JSON.stringify({ detail: 'Not Found' }), { status: 404 });
        }
        throw new Error('Network offline');
      }),
    );

    const donchian = bundles.get('ref_trend_donchian_55_20')!;
    const okCh1 = await fetchLiveChapterNarrative('job-123', 1, true);
    expect(requestedUrls[0]).toContain('/api/backtest/job-123/chapter-narrative/1?use_llm=true');
    expect(okCh1).not.toBeNull();
    expect(okCh1?.source).toBe('live_api');
    expect(okCh1?.exhibits.ch1_equity_drawdown.reading).toContain(
      'Backend hydrated reading: compounded performance reached +18.2%',
    );
    expect(okCh1?.exhibits.ch1_equity_drawdown.collateralLinks).toEqual([
      {
        label: 'Ch. 1 · 10-KPI Scorecard',
        targetChapter: 1,
        targetAnchor: 'ch1_risk_scorecard',
      },
      {
        label: 'Ch. 3 · Four Stress Regimes',
        targetChapter: 3,
        targetAnchor: 'ch3_price_equity_regimes',
      },
    ]);

    // Safe merge over localSpec preserves unmapped exhibits & local collateralLinks when live links empty
    const localCh1 = buildChapterNarrative(1, donchian, DEFAULT_NARRATIVE_SCENARIO);
    const mergedCh1 = mergeChapterNarrative(localCh1, okCh1!);
    expect(mergedCh1.source).toBe('live_api');
    expect(mergedCh1.strategy_id).toBe(localCh1.strategy_id);
    expect(mergedCh1.ticker).toBe(localCh1.ticker);
    expect(mergedCh1.exhibits.ch1_equity_drawdown.reading).toBe(
      okCh1!.exhibits.ch1_equity_drawdown.reading,
    );
    expect(mergedCh1.exhibits.ch1_equity_drawdown.collateralLinks).toEqual(
      okCh1!.exhibits.ch1_equity_drawdown.collateralLinks,
    );
    // gate_dumbbell had collateral_refs: [] -> falls back to local ch1_gate_clearance links
    expect(mergedCh1.exhibits.ch1_gate_clearance.reading).toContain(
      'Backend reading for gate clearance',
    );
    expect(mergedCh1.exhibits.ch1_gate_clearance.collateralLinks).toEqual(
      localCh1.exhibits.ch1_gate_clearance.collateralLinks,
    );
    // Unsent Ch. 1 exhibits preserve localSpec cleanly
    expect(mergedCh1.exhibits.ch1_drop_best_k).toEqual(localCh1.exhibits.ch1_drop_best_k);

    // Ch. 7: 1-to-2 expansion (cusum_sprt -> ch7_cusum + ch7_sprt; rolling_drift_psi -> ch7_rolling_drift + ch7_psi)
    // + many-to-one merge (holdout_replay primary + guardrail_meters links, no self-links)
    // + frontend-only ch7_edge_decay preserved from localSpec
    const okCh7 = await fetchLiveChapterNarrative('job-123', 7, false);
    const localCh7 = buildChapterNarrative(7, donchian, DEFAULT_NARRATIVE_SCENARIO);
    const mergedCh7 = mergeChapterNarrative(localCh7, okCh7!);
    expect(mergedCh7.exhibits.ch7_cusum.reading).toContain('Live CUSUM and SPRT drift reading');
    expect(mergedCh7.exhibits.ch7_sprt.reading).toContain('Live CUSUM and SPRT drift reading');
    expect(mergedCh7.exhibits.ch7_rolling_drift.reading).toContain('Live rolling drift and PSI');
    expect(mergedCh7.exhibits.ch7_psi.reading).toContain('Live rolling drift and PSI');
    expect(mergedCh7.exhibits.ch7_replay_cockpit.reading).toBe('Holdout replay live reading.');
    expect(
      mergedCh7.exhibits.ch7_replay_cockpit.collateralLinks.map((e) => e.targetAnchor),
    ).toEqual(['ch4_discovery_holdout', 'ch7_brake_counterfactual', 'ch7_cusum']);
    expect(mergedCh7.exhibits.ch7_edge_decay).toEqual(localCh7.exhibits.ch7_edge_decay);

    // Ch. 8: peer_frontier primary + lorenz_gini links, null bridge preserves localSpec bridge,
    // and frontend-only ch8_trade_diff & ch8_gate_flips preserved from localSpec
    const okCh8 = await fetchLiveChapterNarrative('job-123', 8, false);
    const localCh8 = buildChapterNarrative(8, donchian, DEFAULT_NARRATIVE_SCENARIO);
    const mergedCh8 = mergeChapterNarrative(localCh8, okCh8!);
    expect(mergedCh8.exhibits.ch8_frontier_lorenz.reading).toBe('Live peer frontier reading.');
    expect(
      mergedCh8.exhibits.ch8_frontier_lorenz.collateralLinks.map((e) => e.targetAnchor),
    ).toEqual(['ch8_metric_deltas', 'ch1_risk_scorecard', 'ch1_drop_best_k']);
    expect(mergedCh8.exhibits.ch8_governance_handoff.reading).toBe('Live cutover gate reading.');
    expect(mergedCh8.exhibits.ch8_trade_diff).toEqual(localCh8.exhibits.ch8_trade_diff);
    expect(mergedCh8.exhibits.ch8_gate_flips).toEqual(localCh8.exhibits.ch8_gate_flips);
    expect(mergedCh8.next_chapter_bridge).toBe(localCh8.next_chapter_bridge);

    const notFound = await fetchLiveChapterNarrative('job-123', 2, false);
    expect(notFound).toBeNull();

    const networkErr = await fetchLiveChapterNarrative('job-123', 3, false);
    expect(networkErr).toBeNull();
  });

  it('enforces zero bare cryptic shorthand leaks across all 8 chapters × all 3 strategies', () => {
    const allBundleList = STRATEGIES.map((id) => bundles.get(id)!);
    const forbiddenPatterns: ReadonlyArray<{ name: string; re: RegExp }> = [
      { name: 'bare pp', re: /\bpp\b/ },
      { name: 'fwd-adj', re: /\bfwd-adj\b/i },
      { name: 'B&H', re: /\bB&H\b/ },
      { name: 'leg-2', re: /\bleg-2\b/i },
      { name: 'p01', re: /\bp01\b/i },
      { name: 'standalone SR', re: /\bSR\b/ },
      { name: 'standalone PF', re: /\bPF\b/ },
      { name: 'standalone MTM', re: /\bMTM\b/ },
    ];

    for (const strategyId of STRATEGIES) {
      const bundle = bundles.get(strategyId)!;
      const peers = allBundleList.filter((b) => b.summary.strategy_id !== strategyId);

      for (const chapterId of ALL_CHAPTERS) {
        const spec = buildChapterNarrative(chapterId, bundle, DEFAULT_NARRATIVE_SCENARIO, peers);
        const proseChunks: string[] = [spec.chapter_synthesis, spec.next_chapter_bridge];
        for (const anchor of spec.exhibit_order) {
          const slot = spec.exhibits[anchor];
          proseChunks.push(slot.exhibit_title, slot.setup, slot.reading, slot.cross_reference);
        }
        const combined = proseChunks.join('\n');

        for (const { name, re } of forbiddenPatterns) {
          expect(
            combined,
            `${strategyId} Ch.${chapterId} leaked forbidden shorthand (${name})`,
          ).not.toMatch(re);
        }
      }
    }
  });

  it('enforces zero banned shorthand leaks in speed1Prose.ts and jitLayoutEngine.ts rendered prose', () => {
    const allBundleList = STRATEGIES.map((id) => bundles.get(id)!);
    const forbiddenPatterns: ReadonlyArray<{ name: string; re: RegExp }> = [
      { name: 'bare pp', re: /\bpp\b/ },
      { name: 'fwd-adj', re: /\bfwd-adj\b/i },
      { name: 'B&H', re: /\bB&H\b/ },
      { name: 'leg-2', re: /\bleg-2\b/i },
      { name: 'p01', re: /\bp01\b/i },
      { name: 'standalone SR', re: /\bSR\b/ },
      { name: 'standalone PF', re: /\bPF\b/ },
      { name: 'standalone MTM', re: /\bMTM\b/ },
      { name: 'ann. vol', re: /\bann\.\s*vol\b/i },
      { name: 'max DD', re: /\bmax\s+DD\b/i },
    ];

    // 1. V8_RELABELS & speed1Prose rendered prose across all 3 strategies
    const relabelText = Object.values(V8_RELABELS).join('\n');
    for (const { name, re } of forbiddenPatterns) {
      expect(relabelText, `V8_RELABELS leaked ${name}`).not.toMatch(re);
    }

    for (const strategyId of STRATEGIES) {
      const bundle = bundles.get(strategyId)!;
      const peer = allBundleList.find((b) => b.summary.strategy_id !== strategyId)!;
      const bars = buildWeatherSeries(bundle.chartData);
      const metrics = computeRegimeMetrics(bundle.trades, bundle.passport, bars);
      const grid = bundle.sensitivityGrid ? diagnoseGrid(bundle.sensitivityGrid) : null;
      const dsr =
        bundle.passport && bundle.receiptStrategy
          ? buildDsrCurve(bundle.passport, bundle.receiptStrategy.dsr_trials)
          : null;
      const wf = computeCostWaterfall(bundle.trades);
      const funnel = computeSetupFunnel(
        bundle.setupAttribution,
        bundle.setupAttributionTotal,
        6,
        2,
        bundle.trades.length,
      );
      const cap = wf ? computeCapacity(wf, bundle.trades, 0.1) : null;
      const pt = wf
        ? scaleCapital(wf, computeTotalTradeNotionalUsd(bundle.trades), 100_000, 0.1)
        : null;
      const sizing = bundle.passport ? resolveSizing(bundle.passport, { kind: 'kelly' }) : null;
      const cusum = bundle.passport
        ? computeCusum(bundle.trades, {
            mean: bundle.passport.backtest_avg_return,
            std: bundle.passport.backtest_return_std,
          })
        : [];
      const sprt = bundle.passport
        ? computeSprt(bundle.trades, {
            p0: bundle.passport.backtest_win_rate,
            p1: 1 / (1 + bundle.passport.backtest_payoff_ratio),
            alpha: 0.05,
            beta: 0.1,
          })
        : null;
      const frames = buildBotFrames(bars, bundle.trades, cusum, sprt);
      const packet = buildFixturePeerPacket(bundle, peer);
      const gates = buildGateRows(bundle);
      const verdict = renderChapter1Verdict(bundle);

      const speed1Text = [
        renderPromotionStatusLabel(bundle),
        verdict.headline,
        verdict.body,
        renderChapter2Narrative(bundle),
        renderChapter3Narrative(bundle, bars, metrics),
        renderChapter4Narrative(bundle, grid, dsr),
        renderChapter5Narrative(bundle, wf, funnel),
        renderChapter6Narrative(bundle, pt, cap, sizing),
        renderChapter7Narrative(bundle, frames[frames.length - 1] ?? null, sprt),
        renderChapter8Narrative(bundle, packet, true),
        ...gates.map((g) => `${g.label} ${g.displayValue} ${g.detail}`),
      ].join('\n');

      for (const { name, re } of forbiddenPatterns) {
        expect(speed1Text, `${strategyId} speed1Prose leaked ${name}`).not.toMatch(re);
      }

      // 2. jitLayoutEngine rendered narrative prose & caveats across Tier A + Tier B tools
      const jitPrompts: Array<{ question: string; chapterScope: NarrativeChapterId }> = [
        { question: 'Which months drove our worst drawdown?', chapterScope: 1 },
        { question: 'What if we skipped Crisis and Elevated days?', chapterScope: 3 },
        { question: 'How did it behave in the 2020 COVID Crash?', chapterScope: 3 },
        { question: 'What happens if edge decays 35% or we halt after 3 consecutive losses?', chapterScope: 7 },
        { question: 'Show a 5-year projected return fan.', chapterScope: 4 },
        { question: 'Are returns carried by a few lucky trades or leaving profit on the table?', chapterScope: 5 },
        { question: 'Compare this strategy against peers.', chapterScope: 8 },
        { question: 'How sensitive is net profit to +5 bps extra slippage?', chapterScope: 6 },
        { question: 'What if we tighten stop loss to 1.5% and set profit target to 3%?', chapterScope: 5 },
        { question: 'Cap holding period to 10 bars', chapterScope: 2 },
        { question: 'Change RSI threshold to 15', chapterScope: 2 },
      ];

      for (const jp of jitPrompts) {
        const spec = runLocalJitQuery({
          question: jp.question,
          chapterScope: jp.chapterScope,
          bundle,
          peerBundles: allBundleList.filter((b) => b.summary.strategy_id !== strategyId),
        });
        const jitChunks: string[] = [spec.title, ...spec.caveats];
        for (const block of spec.blocks) {
          if (block.type === 'narrative') {
            jitChunks.push(block.heading ?? '', block.body);
          } else if (block.type === 'tier_b_handoff') {
            jitChunks.push(block.title, block.reason, block.previewCaveat ?? '');
          } else if (block.type === 'appendix') {
            for (const item of block.items) jitChunks.push(item.label, item.detail);
          }
        }
        const jitText = jitChunks.join('\n');
        for (const { name, re } of forbiddenPatterns) {
          expect(
            jitText,
            `${strategyId} jitLayoutEngine (${spec.toolUsed}) leaked ${name}`,
          ).not.toMatch(re);
        }
      }
    }
  });

  it('enforces Warm Paper visual discipline, zero runtime randomness, and 100% DOM anchor wiring', () => {
    const repoRoot = process.cwd();

    // Pure narrative engine has zero Math.random / Date.now
    const engineSrc = fs.readFileSync(path.join(repoRoot, 'lib/chapterNarrativeEngine.ts'), 'utf8');
    expect(engineSrc).not.toMatch(/\bMath\.random\s*\(/);
    expect(engineSrc).not.toMatch(/\bDate\.now\s*\(/);

    // Every canonical anchor is wired in its chapter component & zero forbidden visual patterns
    const chapterFiles: Record<NarrativeChapterId, string> = {
      1: 'components/equity-report/chapters/Chapter1Take.tsx',
      2: 'components/equity-report/chapters/Chapter2Idea.tsx',
      3: 'components/equity-report/chapters/Chapter3Weather.tsx',
      4: 'components/equity-report/chapters/Chapter4Proof.tsx',
      5: 'components/equity-report/chapters/Chapter5Trade.tsx',
      6: 'components/equity-report/chapters/Chapter6Size.tsx',
      7: 'components/equity-report/chapters/Chapter7Bot.tsx',
      8: 'components/equity-report/chapters/Chapter8Handoff.tsx',
    };

    const extraFiles = [
      'components/equity-report/EditorialPrimitives.tsx',
      'components/equity-report/JitLayoutEngine.tsx',
      'components/equity-report/EquityReportShell.tsx',
      'components/equity-report/GlossaryDrawer.tsx',
    ];

    for (const ch of ALL_CHAPTERS) {
      const filePath = path.join(repoRoot, chapterFiles[ch]);
      const src = fs.readFileSync(filePath, 'utf8');
      for (const anchor of EXHIBIT_ANCHORS_BY_CHAPTER[ch]) {
        expect(src, `Missing anchor id="er-exhibit-${anchor}" in ${chapterFiles[ch]}`).toContain(
          `er-exhibit-${anchor}`,
        );
      }
      expect(src, `Forbidden border-l-4 in ${chapterFiles[ch]}`).not.toMatch(/\bborder-l-4\b/);
      expect(src, `Forbidden border-l-[3px] in ${chapterFiles[ch]}`).not.toContain('border-l-[3px]');
      expect(src, `Forbidden rounded-full in ${chapterFiles[ch]}`).not.toMatch(/\brounded-full\b/);
      expect(src, `Forbidden dangerouslySetInnerHTML in ${chapterFiles[ch]}`).not.toContain(
        'dangerouslySetInnerHTML',
      );
    }

    for (const rel of extraFiles) {
      const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(src, `Forbidden border-l-4 in ${rel}`).not.toMatch(/\bborder-l-4\b/);
      expect(src, `Forbidden border-l-[3px] in ${rel}`).not.toContain('border-l-[3px]');
      expect(src, `Forbidden rounded-full in ${rel}`).not.toMatch(/\brounded-full\b/);
      expect(src, `Forbidden dangerouslySetInnerHTML in ${rel}`).not.toContain(
        'dangerouslySetInnerHTML',
      );
    }
  });
});
