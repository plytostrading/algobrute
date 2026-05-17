'use client';

import { useValidationReplayCtx } from '@/contexts/ValidationReplayContext';

/**
 * SVG fragment intended to be composed INTO a parent <svg> (e.g. EquityChart).
 * Renders one vertical line per regime transition.
 */
export function RegimeTransitionFlags({ width, height }: { width: number; height: number }) {
  const { replay } = useValidationReplayCtx();
  const last = replay.days.length - 1;
  return (
    <g>
      {replay.regime_transitions.map(([dayIdx], i) => {
        const x = (dayIdx / last) * width;
        return (
          <line
            key={i}
            x1={x}
            y1={0}
            x2={x}
            y2={height}
            stroke="rgba(255, 213, 79, 0.45)"
            strokeWidth={1}
            strokeDasharray="2 3"
          />
        );
      })}
    </g>
  );
}
