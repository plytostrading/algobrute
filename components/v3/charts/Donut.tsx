/**
 * Donut — single or stacked SVG donut chart with optional center labels.
 *
 * Direct TS port of App B prototype. Hand-rolled SVG using stroke-dasharray
 * for slice rendering. Optional `label` (large mono number) + `sub` (micro
 * caption) render in the center hole.
 */

import type { ReactNode } from 'react';

interface DonutSlice {
  /** Percentage 0..100 of the ring this slice should fill. */
  value: number;
  color?: string;
}

interface DonutProps {
  slices: DonutSlice[];
  size?: number;
  thickness?: number;
  label?: ReactNode;
  sub?: ReactNode;
  color?: string;
}

export function Donut({
  slices,
  size = 120,
  thickness = 14,
  label,
  sub,
  color = 'var(--mint)',
}: DonutProps) {
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let off = 0;

  return (
    <div className="donut-wrap" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{ transform: 'rotate(-90deg)' }}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--surface-3)"
          strokeWidth={thickness}
        />
        {slices.map((s, i) => {
          const len = (s.value / 100) * c;
          const dasharray = `${len} ${c - len}`;
          const dashoffset = -off;
          off += len;
          return (
            <circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={s.color || color}
              strokeWidth={thickness}
              strokeDasharray={dasharray}
              strokeDashoffset={dashoffset}
              strokeLinecap="butt"
            />
          );
        })}
      </svg>
      {(label != null || sub != null) && (
        <div className="donut-center">
          {label != null && (
            <div className="num-lg" style={{ color: 'var(--text)' }}>
              {label}
            </div>
          )}
          {sub != null && <div className="micro">{sub}</div>}
        </div>
      )}
    </div>
  );
}
