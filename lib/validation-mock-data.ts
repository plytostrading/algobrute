import type {
  BacktestReplayResponse,
  DayReplayRow,
  EntryExit,
} from '@/types/validation-replay';

/** Seeded PRNG so mock data is deterministic per-passport. */
function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return (s >>> 0) / 4294967296;
  };
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const REGIMES = ['bull.calm', 'bull.normal', 'neutral.normal', 'bear.stress', 'bear.crisis'];

export function generateMockReplay(passportId: string): BacktestReplayResponse {
  const r = rng(hashStr(passportId));
  const startDate = new Date('2024-01-01');

  const days: DayReplayRow[] = [];
  let price = 100;
  let regime = REGIMES[Math.floor(r() * REGIMES.length)];
  const transitions: Array<[number, string, string]> = [];

  for (let i = 0; i < 150; i++) {
    const date = new Date(startDate);
    date.setDate(date.getDate() + i);

    // Occasional regime flips (~5% per day after day 0)
    if (i > 0 && r() < 0.05) {
      const next = REGIMES[Math.floor(r() * REGIMES.length)];
      if (next !== regime) {
        transitions.push([i, regime, next]);
        regime = next;
      }
    }

    const drift = regime.startsWith('bull') ? 0.06 : regime.startsWith('bear') ? -0.04 : 0.01;
    const vol = regime.includes('crisis') ? 2.5 : regime.includes('stress') ? 1.4 : 0.7;
    const change = (r() - 0.45) * vol + drift;
    price += change;

    days.push({
      day_index: i,
      date: date.toISOString().slice(0, 10),
      ohlcv: [price - 0.3, price + 0.6, price - 0.5, price, 1_000_000 + Math.floor(r() * 500_000)],
      regime_label: regime,
      decision_state: {
        regime_label: regime,
        kelly_fraction: regime.includes('crisis') ? 0 : 0.12 + r() * 0.18,
        stop_pct: 0.03 + r() * 0.04,
        sizing_decision: regime.includes('crisis') ? 'abstain' : 'half-kelly',
      },
      is_oos: i >= 90,
    });
  }

  // ~6 entries + exits sprinkled across the 150 days
  const entries_exits: EntryExit[] = [];
  for (let k = 0; k < 6; k++) {
    const idx = 10 + Math.floor(r() * 130);
    const isEntry = k % 2 === 0;
    entries_exits.push({
      day_index: idx,
      side: isEntry ? 'long_entry' : 'long_exit',
      price: days[idx].ohlcv[3],
      pnl_pct: isEntry ? null : (r() - 0.4) * 4,
    });
  }
  entries_exits.sort((a, b) => a.day_index - b.day_index);

  return {
    job_id: passportId, // mock — in real, this is the validating backtest job_id
    passport_id: passportId,
    discovery_window: [days[0].date, days[89].date],
    holdout_window: [days[90].date, days[149].date],
    days,
    entries_exits,
    regime_transitions: transitions,
    paired_metrics: {
      sharpe: [1.5 + r(), 1.4 + r() * 0.9],
      win_rate: [0.55 + r() * 0.15, 0.5 + r() * 0.15],
      max_dd: [-0.04 - r() * 0.04, -0.04 - r() * 0.04],
      trades: [180 + Math.floor(r() * 30), 30 + Math.floor(r() * 20)],
      avg_hold_days: [10 + Math.floor(r() * 4), 9 + Math.floor(r() * 4)],
      drift_sigma: [0, 0.05 + r() * 0.1],
    },
    reliability_score: 0.55 + r() * 0.4,
  };
}
