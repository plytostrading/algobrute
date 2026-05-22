import { describe, it, expect, expectTypeOf } from 'vitest';
import type {
  PreConditioningBundle,
  AgentProgress,
  PipelineStepName,
  PipelineStepStatus,
  HoldingPeriod,
  PositionSizingPolicy,
  RiskTolerance,
} from '@/types/originate';

describe('types/originate Slice C.2 additions', () => {
  it('PreConditioningBundle is structurally complete', () => {
    const bundle: PreConditioningBundle = {
      tickers: ['PLTR'],
      holding_period: 'swing',
      strategy_class_hint: null,
      position_sizing: 'fixed_pct',
      position_size_pct: 0.05,
      risk_tolerance: 'moderate',
    };
    expectTypeOf(bundle.tickers).toEqualTypeOf<string[]>();
    expect(bundle.holding_period).toBe('swing');
  });

  it('HoldingPeriod accepts the 4 enum-equivalent string literals', () => {
    const values: HoldingPeriod[] = ['intraday', 'swing', 'position', 'long_term'];
    expect(values).toHaveLength(4);
  });

  it('AgentProgress carries all 5 pipeline steps', () => {
    const ap: AgentProgress = {
      turnId: 't1',
      steps: {
        pre_process: 'pending',
        render_prompt: 'pending',
        guard: 'pending',
        llm_call: 'pending',
        commit_turn: 'pending',
      },
      duration_ms: null,
    };
    expectTypeOf(ap.steps).toMatchTypeOf<Record<PipelineStepName, PipelineStepStatus>>();
  });

  it('PipelineStepStatus accepts the 3 state literals', () => {
    const values: PipelineStepStatus[] = ['pending', 'active', 'done'];
    expect(values).toHaveLength(3);
  });

  it('PositionSizingPolicy accepts the 4 enum-equivalent literals', () => {
    const values: PositionSizingPolicy[] = [
      'fixed_pct',
      'kelly',
      'volatility_target',
      'equal_weight',
    ];
    expect(values).toHaveLength(4);
  });

  it('RiskTolerance accepts the 3 levels', () => {
    const values: RiskTolerance[] = ['conservative', 'moderate', 'aggressive'];
    expect(values).toHaveLength(3);
  });
});
