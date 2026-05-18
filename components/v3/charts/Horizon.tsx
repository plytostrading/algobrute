/**
 * Horizon — tiny stacked-area sparkline-like time chart.
 *
 * Even smaller than Sparkline — designed for inline use in cards or
 * table rows. Same hand-rolled SVG pattern with mint by default.
 */

interface HorizonProps {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
}

export function Horizon({
  values,
  width = 200,
  height = 38,
  color = 'var(--mint)',
}: HorizonProps) {
  if (values.length < 2) {
    return null;
  }
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - ((v - min) / span) * (height - 2) - 1;
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <svg className="horizon" viewBox={`0 0 ${width} ${height}`}>
      <polyline
        points={`0,${height} ${pts} ${width},${height}`}
        fill={color + '22'}
        stroke={color}
        strokeWidth="1.4"
      />
    </svg>
  );
}
