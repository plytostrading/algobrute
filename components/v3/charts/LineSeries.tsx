/**
 * LineSeries — single-series equity-style line chart with optional regime
 * band coloring of the x-axis background.
 *
 * Hand-rolled SVG in the App B vocabulary (mono labels, hairline dashed
 * gridlines, mint line). Companion to EquityChart (bivariate). Used for
 * live portfolio equity curves where there's no benchmark comparison.
 */

import type { ReactNode } from 'react';

interface LineSeriesPoint {
  /** Date in ISO format YYYY-MM-DD or Date object. */
  date: string | Date;
  /** Y value (e.g. equity). */
  value: number;
  /** Optional regime label — bands the X axis background. */
  regime?: string;
}

interface RegimeColorMap {
  [regime: string]: string;
}

interface LineSeriesProps {
  data: LineSeriesPoint[];
  height?: number;
  width?: number;
  color?: string;
  /** Optional regime color overrides for background bands. */
  regimeColors?: RegimeColorMap;
  /** Optional Y-tick formatter (defaults to compact $ format). */
  formatY?: (v: number) => string;
  /** Optional terminal-value annotation rendered to the right of the dot. */
  terminalLabel?: ReactNode;
}

const DEFAULT_REGIME_COLORS: RegimeColorMap = {
  LOW_VOL: 'var(--mint)',
  NORMAL: 'var(--mint-3)',
  HIGH_VOL: 'var(--warn)',
  CRISIS: 'var(--alert)',
};

function defaultFormatY(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (Math.abs(v) >= 1000) return `$${(v / 1000).toFixed(0)}k`;
  return `$${v.toFixed(0)}`;
}

export function LineSeries({
  data,
  height = 300,
  width = 720,
  color = 'var(--mint)',
  regimeColors = DEFAULT_REGIME_COLORS,
  formatY = defaultFormatY,
  terminalLabel,
}: LineSeriesProps) {
  if (data.length < 2) {
    return null;
  }

  const PAD_L = 56;
  const PAD_B = 22;
  const PAD_T = 12;
  const PAD_R = 16;
  const innerW = width - PAD_L - PAD_R;
  const innerH = height - PAD_T - PAD_B;

  const values = data.map((d) => d.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;

  const xOf = (i: number) =>
    PAD_L + (i / (data.length - 1)) * innerW;
  const yOf = (v: number) =>
    PAD_T + innerH - ((v - min) / span) * innerH;

  // Build line path
  const linePath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i)} ${yOf(d.value)}`)
    .join(' ');
  // Build closed fill polygon (under-curve fill)
  const fillPath =
    `M ${xOf(0)} ${PAD_T + innerH} ` +
    data
      .map((d, i) => `L ${xOf(i)} ${yOf(d.value)}`)
      .join(' ') +
    ` L ${xOf(data.length - 1)} ${PAD_T + innerH} Z`;

  // Y-axis tick marks: 5 evenly spaced
  const yTicks = [
    min,
    min + span * 0.25,
    min + span * 0.5,
    min + span * 0.75,
    max,
  ];

  // X-axis tick marks: pick ~6 evenly distributed dates
  const tickCount = Math.min(6, data.length);
  const tickStride = Math.max(1, Math.floor(data.length / tickCount));
  const xTicks: number[] = [];
  for (let i = 0; i < data.length; i += tickStride) {
    xTicks.push(i);
  }
  if (xTicks[xTicks.length - 1] !== data.length - 1) {
    xTicks.push(data.length - 1);
  }

  // Build regime bands by collapsing consecutive same-regime points
  const bands: Array<{ x1: number; x2: number; regime: string }> = [];
  if (data[0]?.regime) {
    let bandStart = 0;
    let currentRegime = data[0].regime;
    for (let i = 1; i < data.length; i++) {
      if (data[i].regime !== currentRegime) {
        bands.push({ x1: bandStart, x2: i - 1, regime: currentRegime! });
        currentRegime = data[i].regime!;
        bandStart = i;
      }
    }
    bands.push({ x1: bandStart, x2: data.length - 1, regime: currentRegime! });
  }

  const formatDate = (d: string | Date) => {
    const date = d instanceof Date ? d : new Date(d);
    return date.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
  };

  const terminalIdx = data.length - 1;
  const terminalX = xOf(terminalIdx);
  const terminalY = yOf(data[terminalIdx].value);

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height }}>
      {bands.map((band, i) => {
        const x1 = xOf(band.x1);
        const x2 = xOf(band.x2);
        const fill = regimeColors[band.regime] ?? 'var(--surface-3)';
        return (
          <rect
            key={i}
            x={x1}
            y={PAD_T}
            width={Math.max(1, x2 - x1)}
            height={innerH}
            fill={fill}
            fillOpacity={0.06}
          />
        );
      })}

      {yTicks.map((v, i) => (
        <g key={`y-${i}`}>
          <line
            x1={PAD_L}
            x2={width - PAD_R}
            y1={yOf(v)}
            y2={yOf(v)}
            stroke="var(--hairline)"
            strokeDasharray="2 4"
            strokeOpacity="0.5"
          />
          <text
            x={PAD_L - 6}
            y={yOf(v) + 3.5}
            textAnchor="end"
            fontFamily="var(--f-mono)"
            fontSize="10"
            fill="var(--text-3)"
          >
            {formatY(v)}
          </text>
        </g>
      ))}

      {xTicks.map((i) => (
        <text
          key={`x-${i}`}
          x={xOf(i)}
          y={height - 6}
          textAnchor="middle"
          fontFamily="var(--f-mono)"
          fontSize="10"
          fill="var(--text-3)"
        >
          {formatDate(data[i].date)}
        </text>
      ))}

      <path d={fillPath} fill={color} fillOpacity={0.08} />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
      />

      <circle cx={terminalX} cy={terminalY} r={3.5} fill={color} />

      {terminalLabel && (
        <foreignObject
          x={terminalX - 80}
          y={terminalY - 28}
          width="80"
          height="22"
        >
          <div
            style={{
              fontFamily: 'var(--f-mono)',
              fontSize: 10,
              color,
              textAlign: 'right',
            }}
          >
            {terminalLabel}
          </div>
        </foreignObject>
      )}
    </svg>
  );
}
