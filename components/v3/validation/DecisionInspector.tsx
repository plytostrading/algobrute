'use client';

import { useValidationReplayCtx } from '@/contexts/ValidationReplayContext';

export function DecisionInspector({ className }: { className?: string }) {
  const { currentDecisionState } = useValidationReplayCtx();
  const ds = currentDecisionState;
  return (
    <aside className={`v3-card ${className ?? ''}`} style={{ padding: 16 }}>
      <div style={{ opacity: 0.55, fontSize: '0.75em', textTransform: 'uppercase', letterSpacing: 1 }}>
        Decision state at scrubber position
      </div>
      <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px', marginTop: 10, fontSize: '0.9em' }}>
        <dt style={{ opacity: 0.65 }}>Regime</dt>
        <dd>{ds.regime_label}</dd>
        <dt style={{ opacity: 0.65 }}>Kelly fraction</dt>
        <dd>{(ds.kelly_fraction * 100).toFixed(1)}%</dd>
        <dt style={{ opacity: 0.65 }}>Stop</dt>
        <dd>{ds.stop_pct == null ? '—' : `${(ds.stop_pct * 100).toFixed(1)}%`}</dd>
        <dt style={{ opacity: 0.65 }}>Sizing</dt>
        <dd>{ds.sizing_decision}</dd>
      </dl>
    </aside>
  );
}
