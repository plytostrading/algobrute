'use client';

import { useValidationReplayCtx } from '@/contexts/ValidationReplayContext';

const MIN_THRESHOLD = 0.65;

export function ReliabilityScaleBar({ className }: { className?: string }) {
  const { replay } = useValidationReplayCtx();
  const score = replay.reliability_score;
  const passesMin = score >= MIN_THRESHOLD;

  return (
    <div className={`v3-card ${className ?? ''}`} style={{ padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
        <span style={{ opacity: 0.6, fontSize: '0.75em', textTransform: 'uppercase', letterSpacing: 1 }}>
          Reliability score
        </span>
        <span style={{ fontFamily: 'var(--f-mono, monospace)', fontSize: '1.1em' }}>{score.toFixed(2)}</span>
      </div>
      <div
        style={{
          position: 'relative',
          height: 8,
          background: 'rgba(255,255,255,0.08)',
          borderRadius: 4,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${Math.max(0, Math.min(1, score)) * 100}%`,
            height: '100%',
            background: passesMin ? 'rgb(120, 230, 180)' : 'rgb(240, 180, 100)',
            transition: 'width 0.25s ease',
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: `${MIN_THRESHOLD * 100}%`,
            top: -2,
            bottom: -2,
            width: 1,
            background: 'rgba(255,255,255,0.5)',
          }}
          title="MIN threshold"
        />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: '0.75em', opacity: 0.5 }}>
        <span>0</span>
        <span>MIN ({MIN_THRESHOLD.toFixed(2)})</span>
        <span>1</span>
      </div>
    </div>
  );
}
