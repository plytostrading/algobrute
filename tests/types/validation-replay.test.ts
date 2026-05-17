import { describe, it, expectTypeOf } from 'vitest';
import type {
  DecisionState,
  EntryExit,
  DayReplayRow,
  BacktestReplayResponse,
} from '@/types/validation-replay';

describe('validation-replay types', () => {
  it('DecisionState has required shape', () => {
    const v: DecisionState = {
      regime_label: 'bull.calm',
      kelly_fraction: 0.18,
      stop_pct: 0.04,
      sizing_decision: 'half-kelly',
    };
    expectTypeOf(v).toMatchTypeOf<DecisionState>();
  });

  it('BacktestReplayResponse composes the day-level types', () => {
    const v: BacktestReplayResponse = {
      job_id: '00000000-0000-0000-0000-000000000000',
      passport_id: null,
      discovery_window: ['2024-01-01', '2024-03-31'],
      holdout_window: ['2024-04-01', '2024-04-30'],
      days: [],
      entries_exits: [],
      regime_transitions: [],
      paired_metrics: { sharpe: [1.74, 1.62] },
      reliability_score: 0.74,
    };
    expectTypeOf(v).toMatchTypeOf<BacktestReplayResponse>();
  });
});
