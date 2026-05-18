/**
 * Sparkline — minimal line+fill chart with App B aesthetic.
 *
 * Hand-rolled SVG (NOT Recharts) to match v3 prototype's chart vocabulary:
 * 1.8px stroke, 12% fill opacity, butted line caps, mint by default.
 */

interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  /** CSS color override for fill. Defaults to color at 0.12 opacity. */
  fillColor?: string;
  strokeWidth?: number;
}

export function Sparkline({
  values,
  width = 140,
  height = 44,
  color = 'var(--mint)',
  fillColor,
  strokeWidth = 1.8,
}: SparklineProps) {
  if (values.length < 2) {
    return null;
  }
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - ((v - min) / span) * (height - 4) - 2;
      return `${x},${y}`;
    })
    .join(' ');
  const fillPts = `0,${height} ${pts} ${width},${height}`;
  const computedFill = fillColor ?? color;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <polyline points={fillPts} fill={computedFill} fillOpacity="0.12" />
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
