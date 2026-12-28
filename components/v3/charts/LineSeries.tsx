'use client';

/**
 * LineSeries — single-series equity-style line chart with optional regime
 * band coloring of the x-axis background.
 *
 * Hand-rolled SVG in the App B vocabulary (mono labels, hairline dashed
 * gridlines, mint line). Companion to EquityChart (bivariate). Used for
 * live portfolio equity curves where there's no benchmark comparison.
 *
 * Applies the four chart patterns extracted from the Insights →
 * Performance regime-equity chart iteration:
 *
 *   1. Aspect-ratio sizing — the SVG fills 100% of its container's
 *      width with `height: auto` + `aspectRatio: W / H`, so the chart
 *      never letterboxes when the parent is narrower / wider than the
 *      native viewBox. `height` prop now controls the native viewBox
 *      height (aspect anchor); the rendered pixel height scales with
 *      container width.
 *
 *   3. Dashed regime-coloured band borders — regime bands use
 *      `fillOpacity={0.12}` + `stroke` + `strokeOpacity={0.25}` +
 *      `strokeDasharray="2 4"`, matching `RegimeBandedChart`. A flat
 *      6% fill is too faint to read; the dashed frame keeps the band
 *      boundary legible while the soft fill avoids fighting the line.
 *
 *   4. Hover crosshair + tooltip — vertical crosshair at the hovered
 *      index, highlight dot on the curve, absolutely-positioned
 *      tooltip with date + value (+ regime dot/name when a regime is
 *      present on the point). Tooltip flips to the left of the cursor
 *      when it would overflow the parent right edge.
 */

import {
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';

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
  /**
   * Native viewBox height in user units. Combined with `width`, defines
   * the aspect ratio of the chart; the rendered pixel height scales
   * with container width.
   */
  height?: number;
  /**
   * Native viewBox width in user units. Combined with `height`, defines
   * the aspect ratio of the chart.
   */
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

function formatTooltipDate(d: string | Date): string {
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) {
    return typeof d === 'string' ? d : '—';
  }
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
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
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const reactId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(
    null,
  );

  const PAD_L = 56;
  const PAD_B = 22;
  const PAD_T = 12;
  const PAD_R = 16;
  const innerW = width - PAD_L - PAD_R;
  const innerH = height - PAD_T - PAD_B;

  // Memoise the value-range and bands so hover-driven re-renders don't
  // recompute geometry. Hooks must run before any early return.
  const geometry = useMemo(() => {
    if (data.length < 2) {
      return null;
    }
    const values = data.map((d) => d.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;

    const xOf = (i: number) =>
      PAD_L + (i / (data.length - 1)) * innerW;
    const yOf = (v: number) =>
      PAD_T + innerH - ((v - min) / span) * innerH;

    const linePath = data
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i)} ${yOf(d.value)}`)
      .join(' ');
    const fillPath =
      `M ${xOf(0)} ${PAD_T + innerH} ` +
      data.map((d, i) => `L ${xOf(i)} ${yOf(d.value)}`).join(' ') +
      ` L ${xOf(data.length - 1)} ${PAD_T + innerH} Z`;

    const yTicks = [
      min,
      min + span * 0.25,
      min + span * 0.5,
      min + span * 0.75,
      max,
    ];

    const tickCount = Math.min(6, data.length);
    const tickStride = Math.max(1, Math.floor(data.length / tickCount));
    const xTicks: number[] = [];
    for (let i = 0; i < data.length; i += tickStride) {
      xTicks.push(i);
    }
    if (xTicks[xTicks.length - 1] !== data.length - 1) {
      xTicks.push(data.length - 1);
    }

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
      bands.push({
        x1: bandStart,
        x2: data.length - 1,
        regime: currentRegime!,
      });
    }

    return { xOf, yOf, linePath, fillPath, yTicks, xTicks, bands };
  }, [data, innerH, innerW]);

  if (data.length < 2 || !geometry) {
    return null;
  }

  const { xOf, yOf, linePath, fillPath, yTicks, xTicks, bands } = geometry;

  const formatDate = (d: string | Date) => {
    const date = d instanceof Date ? d : new Date(d);
    return date.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
  };

  const terminalIdx = data.length - 1;
  const terminalX = xOf(terminalIdx);
  const terminalY = yOf(data[terminalIdx].value);

  const hoverPoint = hoverIdx != null ? data[hoverIdx] : null;
  const hoverRegimeColor = hoverPoint?.regime
    ? regimeColors[hoverPoint.regime] ?? color
    : color;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    const wrap = wrapRef.current;
    if (!svg || !wrap) return;
    const rect = svg.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const clientX = e.clientX - rect.left;
    const vbX = (clientX / rect.width) * width;
    if (vbX < PAD_L || vbX > width - PAD_R) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.round(((vbX - PAD_L) / innerW) * (data.length - 1));
    setHoverIdx(Math.max(0, Math.min(data.length - 1, idx)));
    setHoverPos({
      x: e.clientX - wrapRect.left,
      y: e.clientY - wrapRect.top,
    });
  };

  return (
    <div className="ls-chart-wrap" ref={wrapRef}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        style={
          {
            width: '100%',
            height: 'auto',
            aspectRatio: `${width} / ${height}`,
            display: 'block',
          } satisfies CSSProperties
        }
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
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
              fillOpacity={0.12}
              stroke={fill}
              strokeOpacity={0.25}
              strokeWidth={1}
              strokeDasharray="2 4"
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

        {/* Hover crosshair + highlight dot — drawn last so they sit on
            top of bands, gridlines, fill and line. */}
        {hoverIdx != null && hoverPoint && (
          <>
            <line
              x1={xOf(hoverIdx)}
              x2={xOf(hoverIdx)}
              y1={PAD_T}
              y2={height - PAD_B}
              stroke="var(--text-3)"
              strokeWidth={1}
              strokeDasharray="2 3"
              opacity={0.55}
              pointerEvents="none"
            />
            <circle
              cx={xOf(hoverIdx)}
              cy={yOf(hoverPoint.value)}
              r={5}
              fill={hoverRegimeColor}
              stroke="var(--bg)"
              strokeWidth={2}
              pointerEvents="none"
            />
          </>
        )}
      </svg>

      {/* Tooltip — flips to left when too close to the right edge of
          the wrap. Reuses the `.rbc-tooltip` visual contract so the
          hover affordance is consistent across the chart family. */}
      {hoverIdx != null && hoverPoint && hoverPos && (() => {
        const wrapWidth = wrapRef.current?.offsetWidth ?? width;
        const TIP_W = 220;
        const leftOf =
          hoverPos.x + 16 + TIP_W > wrapWidth
            ? hoverPos.x - 16 - TIP_W
            : hoverPos.x + 16;
        const valuePositive = hoverPoint.value >= 0;
        return (
          <div
            className="rbc-tooltip"
            key={`ls-tip-${reactId}`}
            style={{
              left: Math.max(0, leftOf),
              top: Math.max(0, hoverPos.y - 12),
            }}
          >
            <div className="head">
              <span className="date">{formatTooltipDate(hoverPoint.date)}</span>
              <span className={`val ${valuePositive ? 'pos' : 'neg'}`}>
                {formatY(hoverPoint.value)}
              </span>
            </div>
            {hoverPoint.regime && (
              <div className="body">
                <span
                  className="dot"
                  style={{ background: hoverRegimeColor }}
                />
                <div className="info">
                  <div className="scope">Regime</div>
                  <div className="label">{hoverPoint.regime}</div>
                </div>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
