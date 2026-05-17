'use client';

import { useValidationReplayCtx } from '@/contexts/ValidationReplayContext';

export function Scrubber({ className }: { className?: string }) {
  const { replay, scrubberPos, setScrubberPos, currentDay } = useValidationReplayCtx();
  const last = replay.days.length - 1;
  return (
    <div className={`v3-scrubber ${className ?? ''}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
        <span style={{ opacity: 0.65, fontSize: '0.85em' }}>
          Day {scrubberPos + 1} of {replay.days.length} · {currentDay.date}
        </span>
        <span style={{ opacity: 0.65, fontSize: '0.85em' }}>
          {currentDay.is_oos ? 'HOLDOUT' : 'DISCOVERY'}
        </span>
      </div>
      <input
        type="range"
        role="slider"
        min={0}
        max={last}
        value={scrubberPos}
        onChange={(e) => setScrubberPos(Number(e.target.value))}
        style={{ width: '100%' }}
      />
    </div>
  );
}
