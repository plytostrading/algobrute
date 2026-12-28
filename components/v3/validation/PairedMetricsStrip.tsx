'use client';

import { useValidationReplayCtx } from '@/contexts/ValidationReplayContext';

const FORMAT: Record<string, (v: number) => string> = {
  sharpe: (v) => v.toFixed(2),
  win_rate: (v) => `${(v * 100).toFixed(0)}%`,
  max_dd: (v) => `${(v * 100).toFixed(1)}%`,
  trades: (v) => v.toFixed(0),
  avg_hold_days: (v) => `${v.toFixed(0)}d`,
  drift_sigma: (v) => `${v.toFixed(2)}σ`,
};

const LABEL: Record<string, string> = {
  sharpe: 'Sharpe',
  win_rate: 'Win rate',
  max_dd: 'Max DD',
  trades: 'Trades',
  avg_hold_days: 'Avg hold',
  drift_sigma: 'Drift',
};

export function PairedMetricsStrip({ className }: { className?: string }) {
  const { replay } = useValidationReplayCtx();
  const entries = Object.entries(replay.paired_metrics);
  return (
    <div
      className={`v3-card ${className ?? ''}`}
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${entries.length}, 1fr)`,
        gap: 12,
        padding: 16,
      }}
    >
      {entries.map(([key, [disc, hold]]) => {
        const fmt = FORMAT[key] ?? ((v: number) => v.toFixed(2));
        return (
          <div key={key}>
            <div style={{ opacity: 0.6, fontSize: '0.75em', textTransform: 'uppercase', letterSpacing: 1 }}>
              {LABEL[key] ?? key}
            </div>
            <div style={{ fontFamily: 'var(--f-mono, monospace)', fontSize: '1em', marginTop: 4 }}>
              {fmt(disc)} → {fmt(hold)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
