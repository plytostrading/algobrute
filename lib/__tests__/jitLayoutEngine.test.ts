import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  chapterStarterQuestions,
  queryJitSection,
  runLocalJitQuery,
  serializeJitSectionMarkdown,
  type JitReportSectionSpec,
  type JitToolId,
} from '@/lib/jitLayoutEngine';
import {
  ChapterJitComposer,
  JitLayoutEngine,
} from '@/components/equity-report/JitLayoutEngine';
import type { BacktestJobSummary, CPCVChartData, EquityFanPoint } from '@/types/api';
import type {
  AB413Receipt,
  BacktestDiagnosticsSnapshot,
  EquityReportBundle,
  EquityTradeRecord,
  HoldoutSummarySnapshot,
  Passport12CellMatrix,
  ReportChapterId,
  SensitivityGridData,
  SetupAttributionEntry,
  StrategyPassportSnapshot,
} from '@/types/equityReport';

function loadBundle(strategyId: string): EquityReportBundle {
  const root = path.resolve(process.cwd(), 'public/fixtures/ab413');
  const receipt = JSON.parse(
    fs.readFileSync(path.join(root, 'ab413_receipt.json'), 'utf8'),
  ) as AB413Receipt;
  const dir = path.join(root, strategyId);
  const read = <T,>(file: string): T =>
    JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as T;
  const passport = read<StrategyPassportSnapshot>('passport.json');
  const summary = read<BacktestJobSummary>('by_passport.json');
  const diagnostics = read<BacktestDiagnosticsSnapshot>('diagnostics.json');
  const receiptStrategy =
    receipt.strategies.find((s) => s.strategy_id === strategyId) ?? null;

  return {
    dataSource: 'fixture',
    summary,
    passport,
    trades: read<EquityTradeRecord[]>('trades.json'),
    chartData: read<CPCVChartData>('chart_data.json'),
    mcFan: read<EquityFanPoint[]>('mc_fan.json'),
    diagnostics,
    setupAttribution: read<SetupAttributionEntry[]>('setup_attribution.json'),
    setupAttributionTotal:
      receiptStrategy?.setup_attributions ??
      diagnostics?.output_summary?.setup_attributions ??
      null,
    sensitivityGrid: read<SensitivityGridData>('sensitivity_grid.json'),
    matrix12: read<Passport12CellMatrix>('passport_12cell_matrix.json'),
    holdoutSummary: read<HoldoutSummarySnapshot>('holdout_summary.json'),
    receiptStrategy,
    receipt,
    holdoutStatus: {
      job_id: summary.job_id,
      strategy_id: summary.strategy_id,
      status: 'pristine',
      cumulative_trials: receiptStrategy?.dsr_trials ?? 0,
      abandoned_trials: 0,
      blind_hunt: false,
      parent_passport_id: passport.parent_passport_id,
      passport_version: passport.passport_version,
      abandoned_at: null,
      abandon_lesson: null,
      recent_lessons: [],
    },
  };
}

function assertCleanSection(section: JitReportSectionSpec): void {
  expect(section.blocks.length).toBeGreaterThanOrEqual(2);
  const json = JSON.stringify(section);
  expect(json).not.toContain('NaN');
  expect(json).not.toContain('Infinity');
  expect(json).not.toContain('undefined');

  const md = serializeJitSectionMarkdown(section);
  expect(md).toContain(`# ${section.title}`);
  expect(md).not.toContain('NaN');
  expect(md).not.toContain('undefined');
}

describe('Option A JIT Layout Engine (Tier A local tools & Tier B handoff)', () => {
  const donchian = loadBundle('ref_trend_donchian_55_20');
  const connors = loadBundle('ref_mr_connors_rsi2');

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('routes all 8 Tier A analytical intents deterministically with grounded outputs', () => {
    const cases: Array<{
      prompt: string;
      chapter: ReportChapterId;
      expectedTool: JitToolId;
    }> = [
      {
        prompt: 'Which months drove our worst drawdown?',
        chapter: 1,
        expectedTool: 'drawdown_months_attribution',
      },
      {
        prompt: 'What if we skipped Crisis and Elevated days?',
        chapter: 3,
        expectedTool: 'regime_crisis_filter',
      },
      {
        prompt: 'How did it behave in the 2020 COVID Crash?',
        chapter: 3,
        expectedTool: 'crash_episode_deep_dive',
      },
      {
        prompt: 'What happens if edge decays 35% or we halt after 3 consecutive losses?',
        chapter: 7,
        expectedTool: 'edge_decay_and_brake_sim',
      },
      {
        prompt: 'Show a 5-year projected return fan.',
        chapter: 4,
        expectedTool: 'custom_horizon_bootstrap_fan',
      },
      {
        prompt: 'Are returns carried by a few lucky trades or leaving profit on the table?',
        chapter: 5,
        expectedTool: 'trade_concentration_and_excursion',
      },
      {
        prompt: 'Compare this strategy against Connors RSI-2.',
        chapter: 8,
        expectedTool: 'strategy_head_to_head_compare',
      },
      {
        prompt: 'How sensitive is net profit to +5 bps extra slippage?',
        chapter: 6,
        expectedTool: 'cost_and_slippage_sensitivity',
      },
    ];

    for (const c of cases) {
      const s1 = runLocalJitQuery({
        question: c.prompt,
        chapterScope: c.chapter,
        bundle: donchian,
        peerBundles: [connors],
      });
      const s2 = runLocalJitQuery({
        question: c.prompt,
        chapterScope: c.chapter,
        bundle: donchian,
        peerBundles: [connors],
      });

      expect(s1).toEqual(s2);
      expect(s1.tier).toBe('A');
      expect(s1.toolUsed).toBe(c.expectedTool);
      expect(s1.source).toBe('local_tier_a');
      expect(s1.blocks.some((b) => b.type === 'tier_b_handoff')).toBe(false);
      assertCleanSection(s1);
    }
  });

  it('detects Tier B rule edits, provides honest preview when applicable, and emits +1 trial handoff', () => {
    const stopTargetSection = runLocalJitQuery({
      question: 'What if we tighten stop loss to 1.5% and set profit target to 3%?',
      chapterScope: 5,
      bundle: donchian,
    });
    expect(stopTargetSection.tier).toBe('B_preview');
    expect(stopTargetSection.toolUsed).toBe('tier_b_rule_change_preview');
    const handoff = stopTargetSection.blocks.find((b) => b.type === 'tier_b_handoff');
    expect(handoff).toBeDefined();
    if (handoff?.type === 'tier_b_handoff') {
      expect(handoff.trialCostDelta).toBe(1);
      expect(handoff.proposedChangeSummary).toContain('1.5%');
      expect(handoff.proposedChangeSummary).toContain('3%');
    }
    expect(stopTargetSection.blocks.some((b) => b.type === 'metric_strip')).toBe(true);
    assertCleanSection(stopTargetSection);

    const rulePrompts = [
      'Change RSI threshold to 15',
      'Adjust moving average period to 100',
      'Cap holding period to 10 bars',
      'Add short side entries to this strategy',
      'Change max_wait_bars to 4',
    ];
    for (const q of rulePrompts) {
      const res = runLocalJitQuery({
        question: q,
        chapterScope: 2,
        bundle: connors,
      });
      expect(res.tier).toBe('B_preview');
      expect(res.blocks.some((b) => b.type === 'tier_b_handoff')).toBe(true);
      assertCleanSection(res);
    }
  });

  it('produces clean zero-NaN outputs for every starter question across chapters 0..8', () => {
    const chapters: ReportChapterId[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    for (const ch of chapters) {
      const starters = chapterStarterQuestions(ch);
      expect(starters.length).toBeGreaterThanOrEqual(3);
      for (const q of starters) {
        const res = runLocalJitQuery({
          question: q,
          chapterScope: ch,
          bundle: connors,
          peerBundles: [donchian],
        });
        assertCleanSection(res);
      }
    }
  });

  it('falls back gracefully to local_tier_a in live mode when /jit-section is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({ detail: 'Not found' }),
      }),
    );

    const res = await queryJitSection({
      mode: 'live',
      jobId: donchian.summary.job_id,
      question: 'Which months drove our worst drawdown?',
      chapterScope: 1,
      bundle: donchian,
    });
    expect(res.source).toBe('local_tier_a');
    expect(res.toolUsed).toBe('drawdown_months_attribution');
    expect(res.caveats.some((c) => c.includes('Live JIT endpoint unavailable'))).toBe(true);
    assertCleanSection(res);
  });

  it('renders JitLayoutEngine controls, all 6 block types, all 6 chart kinds, and ChapterJitComposer cleanly', () => {
    const costSection = runLocalJitQuery({
      question: 'How sensitive is net profit to extra slippage bps?',
      chapterScope: 6,
      bundle: donchian,
    }); // bar + heatmap
    const fanSection = runLocalJitQuery({
      question: 'Show a 2-year projected return fan',
      chapterScope: 4,
      bundle: donchian,
    }); // fan + histogram
    const crashSection = runLocalJitQuery({
      question: 'How did it behave in 2020 COVID Crash?',
      chapterScope: 3,
      bundle: donchian,
    }); // line
    const compareSection = runLocalJitQuery({
      question: 'Compare this strategy against Connors RSI-2',
      chapterScope: 8,
      bundle: donchian,
      peerBundles: [connors],
    }); // scatter
    const tierBSection = runLocalJitQuery({
      question: 'Set stop loss to 2%',
      chapterScope: 5,
      bundle: donchian,
    }); // tier_b_handoff

    const onPin = vi.fn();
    const onPop = vi.fn();
    const onExport = vi.fn();
    const onRemove = vi.fn();
    const onTierB = vi.fn();
    const onSubmit = vi.fn();

    const { container } = render(
      createElement(
        'div',
        null,
        createElement(JitLayoutEngine, {
          section: costSection,
          onTogglePin: onPin,
          onTogglePopOut: onPop,
          onExportMarkdown: onExport,
          onRemove,
        }),
        createElement(JitLayoutEngine, { section: fanSection }),
        createElement(JitLayoutEngine, { section: crashSection }),
        createElement(JitLayoutEngine, { section: compareSection }),
        createElement(JitLayoutEngine, {
          section: tierBSection,
          onRequestTierB: onTierB,
        }),
        createElement(ChapterJitComposer, {
          chapterId: 6,
          chapterTitle: 'The Size',
          onSubmitQuestion: onSubmit,
        }),
      ),
    );

    // Warm Paper Editorial discipline: zero border-l-4 / rounded-full pill spam
    expect(container.innerHTML).not.toContain('border-l-4');
    expect(container.innerHTML).not.toContain('border-l-[3px]');
    expect(container.innerHTML).not.toContain('rounded-full');
    // All SVG charts rendered (bar, fan, histogram, line, scatter, plus tierB bar)
    expect(container.querySelectorAll('svg[role="img"]').length).toBeGreaterThanOrEqual(5);

    fireEvent.click(screen.getByText('Pin to report'));
    expect(onPin).toHaveBeenCalledWith(costSection.id);

    fireEvent.click(screen.getByText('Pop out to tab'));
    expect(onPop).toHaveBeenCalledWith(costSection.id);

    fireEvent.click(screen.getAllByText('Export Markdown')[0]);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(onExport.mock.calls[0][1]).toContain(`# ${costSection.title}`);

    fireEvent.click(screen.getByText('Remove'));
    expect(onRemove).toHaveBeenCalledWith(costSection.id);

    fireEvent.click(screen.getByText('Run full backtest (+1 trial)'));
    expect(onTierB).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText('Ask an analytical question about this chapter');
    fireEvent.change(input, { target: { value: 'Show a 2-year return fan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(onSubmit).toHaveBeenCalledWith('Show a 2-year return fan');

    // Clicking a starter question submits directly
    const starterBtn = screen.getByText(chapterStarterQuestions(6)[0]);
    fireEvent.click(starterBtn);
    expect(onSubmit).toHaveBeenCalledWith(chapterStarterQuestions(6)[0]);
  });
});
