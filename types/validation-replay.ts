/**
 * 1:1 TypeScript mirror of backend src/algobrute/contracts/backtest_replay.py.
 * Hand-maintained for v1. If the pattern recurs, consider OpenAPI/Zod codegen.
 */

export type EntryExitSide = 'long_entry' | 'long_exit' | 'short_entry' | 'short_exit';

export interface DecisionState {
  regime_label: string;          // composite key, e.g. "bull.calm"
  kelly_fraction: number;
  stop_pct: number | null;
  sizing_decision: string;
}

export interface EntryExit {
  day_index: number;             // 0..149
  side: EntryExitSide;
  price: number;
  pnl_pct: number | null;        // null for entries
}

export interface DayReplayRow {
  day_index: number;             // 0..149
  date: string;                  // ISO date
  ohlcv: [number, number, number, number, number];
  regime_label: string;
  decision_state: DecisionState;
  is_oos: boolean;
}

export interface BacktestReplayResponse {
  job_id: string;                // UUID
  passport_id: string | null;
  discovery_window: [string, string];   // [start, end] ISO dates
  holdout_window: [string, string];
  days: DayReplayRow[];                 // length 150
  entries_exits: EntryExit[];
  regime_transitions: Array<[number, string, string]>;  // (day_index, from, to)
  paired_metrics: Record<string, [number, number]>;
  reliability_score: number;
}
