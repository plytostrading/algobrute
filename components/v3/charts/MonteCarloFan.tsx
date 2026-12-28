/**
 * MonteCarloFan — percentile-band fan chart for Monte Carlo paths.
 *
 * Direct port of App B's MonteCarloPaths design (montecarlo.jsx). Shows:
 *   - All individual simulated paths as thin low-opacity mint lines
 *   - p25–p75 inner band (16% opacity) and p5–p95 outer band (8% opacity)
 *   - Dashed median (p50) line in mint-3
 *   - Solid observed line in mint, 2.2px wide
 *   - Endpoint dot + italic display "observed +X.X%" label
 *   - Mono % gridlines on Y, "start/25%/50%/75%/end" on X
 *
 * Pure presentation — consumers pass in path arrays + observed series.
 * Works with normalized values where 1.0 = start; toRetPct converts.
 */

interface MonteCarloFanProps {
  /** N_PATHS × N_STEPS+1 — each row is one simulated equity path. */
  paths: number[][];
  /** Observed equity series, length N_STEPS+1. */
  observed: number[];
  /** Final observed return in % (for the endpoint label). */
  observedFinalPct: number;
  /** Pre-computed percentile bands. Each entry has p5/p25/p50/p75/p95. */
  percentiles: Array<{
    p5: number;
    p25: number;
    p50: number;
    p75: number;
    p95: number;
  }>;
  /** Display label for n_paths (defaults to paths.length). */
  pathsShown?: number;
  /** Total simulations the bands were computed from (for legend copy). */
  nSimulations?: number;
  width?: number;
  height?: number;
}

export function MonteCarloFan({
  paths,
  observed,
  observedFinalPct,
  percentiles,
  pathsShown,
  nSimulations = 5000,
  width = 700,
  height = 320,
}: MonteCarloFanProps) {
  if (observed.length === 0 || percentiles.length === 0) return null;

  const PAD = { l: 44, r: 16, t: 18, b: 28 };
  const innerW = width - PAD.l - PAD.r;
  const innerH = height - PAD.t - PAD.b;
  const N_STEPS = observed.length - 1;

  const allHi = percentiles.map((p) => p.p95).concat(observed);
  const allLo = percentiles.map((p) => p.p5).concat(observed);
  const yMin = Math.min(...allLo) * 0.985;
  const yMax = Math.max(...allHi) * 1.015;
  const span = yMax - yMin || 1;

  const xOf = (i: number) => PAD.l + (i / N_STEPS) * innerW;
  const yOf = (v: number) =>
    PAD.t + (1 - (v - yMin) / span) * innerH;

  const pathStr = (arr: number[]) =>
    arr
      .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`)
      .join(' ');

  const bandStr = (lo: number[], hi: number[]) => {
    const top = lo
      .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`)
      .join(' ');
    const bot = hi
      .map((v, i) => `L ${xOf(N_STEPS - i).toFixed(1)} ${yOf(v).toFixed(1)}`)
      .join(' ');
    return `${top} ${bot} Z`;
  };

  const p5 = percentiles.map((p) => p.p5);
  const p25 = percentiles.map((p) => p.p25);
  const p50 = percentiles.map((p) => p.p50);
  const p75 = percentiles.map((p) => p.p75);
  const p95 = percentiles.map((p) => p.p95);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const v = yMin + t * span;
    return { y: yOf(v), pct: (v - 1) * 100 };
  });

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    x: PAD.l + t * innerW,
    pct: Math.round(t * 100),
  }));

  const pathCount = pathsShown ?? paths.length;
  const endpointX = xOf(N_STEPS);
  const endpointY = yOf(observed[N_STEPS]);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="mc-svg"
      style={{
        width: '100%',
        height: 'auto',
        aspectRatio: `${width} / ${height}`,
        display: 'block',
      }}
    >
      {yTicks.map((t, i) => (
        <g key={`y${i}`}>
          <line
            x1={PAD.l}
            x2={width - PAD.r}
            y1={t.y}
            y2={t.y}
            stroke="var(--hairline)"
            strokeDasharray="1 3"
          />
          <text
            x={PAD.l - 6}
            y={t.y + 3}
            textAnchor="end"
            fontSize={9.5}
            fontFamily="var(--f-mono)"
            fill="var(--text-3)"
          >
            {t.pct >= 0 ? '+' : ''}
            {t.pct.toFixed(0)}%
          </text>
        </g>
      ))}

      {/* Zero line — shows where the observed series starts (value 1.0) */}
      <line
        x1={PAD.l}
        x2={width - PAD.r}
        y1={yOf(1)}
        y2={yOf(1)}
        stroke="var(--hairline-strong)"
        strokeWidth={0.8}
      />

      {xTicks.map((t, i) => (
        <text
          key={`x${i}`}
          x={t.x}
          y={height - 8}
          textAnchor="middle"
          fontSize={9.5}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          {t.pct === 0 ? 'start' : t.pct === 100 ? 'end' : `${t.pct}%`}
        </text>
      ))}

      {/* Percentile bands */}
      <path d={bandStr(p5, p95)} fill="var(--mint)" fillOpacity={0.08} stroke="none" />
      <path d={bandStr(p25, p75)} fill="var(--mint)" fillOpacity={0.16} stroke="none" />

      {/* Individual paths */}
      {paths.map((p, i) => (
        <path
          key={i}
          d={pathStr(p)}
          fill="none"
          stroke="var(--mint)"
          strokeOpacity={0.06}
          strokeWidth={0.6}
        />
      ))}

      {/* Median line */}
      <path
        d={pathStr(p50)}
        fill="none"
        stroke="var(--mint-3)"
        strokeWidth={1.2}
        strokeDasharray="3 3"
      />

      {/* Observed line */}
      <path
        d={pathStr(observed)}
        fill="none"
        stroke="var(--mint)"
        strokeWidth={2.2}
      />

      {/* Endpoint dot */}
      <circle
        cx={endpointX}
        cy={endpointY}
        r={5}
        fill="var(--mint)"
        stroke="var(--bg)"
        strokeWidth={2}
      />

      {/* Endpoint label */}
      <text
        x={endpointX - 8}
        y={endpointY - 10}
        textAnchor="end"
        fontSize={11}
        fontFamily="var(--f-display)"
        fontStyle="italic"
        fill="var(--mint)"
      >
        observed {observedFinalPct >= 0 ? '+' : ''}
        {observedFinalPct.toFixed(1)}%
      </text>

      {/* Path count annotation (bottom-right) */}
      <text
        x={width - PAD.r}
        y={PAD.t + 12}
        textAnchor="end"
        fontSize={9}
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        {pathCount} of {nSimulations.toLocaleString()} paths shown
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// SkillRadar — radar chart for skill-axis visualization
// ---------------------------------------------------------------------------

interface SkillAxis {
  label: string;
  v: number; // 0..100
}

interface SkillRadarProps {
  axes: SkillAxis[];
  size?: number;
  color?: string;
  /** Threshold at which a single axis is "passing" (default 70). */
  threshold?: number;
  showLabels?: boolean;
}

/**
 * SkillRadar — N-axis radar with concentric rings and a threshold ring at
 * `threshold/100 * R`. Polygon fill at 25% opacity, stroke at 1.4px.
 */
export function SkillRadar({
  axes,
  size = 280,
  color = 'var(--mint)',
  threshold = 70,
  showLabels = true,
}: SkillRadarProps) {
  if (axes.length === 0) return null;
  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2 - (showLabels ? 24 : 8);
  const angle = (i: number) => (i / axes.length) * Math.PI * 2 - Math.PI / 2;

  const ringRadii = [0.25, 0.5, 0.75, 1].map((t) => t * R);

  const polygonPath = (radii: number[]) =>
    axes
      .map((_, i) => {
        const a = angle(i);
        const r = radii[i] ?? R;
        return `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
      })
      .join(' ');

  const dataPolygon = polygonPath(
    axes.map((ax) => (Math.max(0, Math.min(100, ax.v)) / 100) * R),
  );
  const threshPolygon = polygonPath(
    axes.map(() => (threshold / 100) * R),
  );

  return (
    <svg viewBox={`0 0 ${size} ${size}`} style={{ width: size, height: size }}>
      {/* Concentric rings */}
      {ringRadii.map((r, i) => (
        <polygon
          key={i}
          points={axes
            .map((_, j) => {
              const a = angle(j);
              return `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
            })
            .join(' ')}
          fill="none"
          stroke="var(--hairline)"
          strokeWidth={i === ringRadii.length - 1 ? 0.8 : 0.4}
        />
      ))}
      {/* Spokes */}
      {axes.map((_, i) => {
        const a = angle(i);
        return (
          <line
            key={i}
            x1={cx}
            y1={cy}
            x2={cx + Math.cos(a) * R}
            y2={cy + Math.sin(a) * R}
            stroke="var(--hairline)"
            strokeWidth={0.5}
          />
        );
      })}
      {/* Threshold ring */}
      <polygon
        points={threshPolygon}
        fill="none"
        stroke="var(--warn)"
        strokeWidth={0.6}
        strokeDasharray="3 3"
        opacity={0.6}
      />
      {/* Data polygon */}
      <polygon
        points={dataPolygon}
        fill={color}
        fillOpacity={0.22}
        stroke={color}
        strokeWidth={1.6}
      />
      {/* Vertices */}
      {axes.map((ax, i) => {
        const a = angle(i);
        const r = (Math.max(0, Math.min(100, ax.v)) / 100) * R;
        return (
          <circle
            key={i}
            cx={cx + Math.cos(a) * r}
            cy={cy + Math.sin(a) * r}
            r={2.8}
            fill={color}
          />
        );
      })}
      {/* Labels */}
      {showLabels &&
        axes.map((ax, i) => {
          const a = angle(i);
          const lx = cx + Math.cos(a) * (R + 12);
          const ly = cy + Math.sin(a) * (R + 12);
          return (
            <text
              key={i}
              x={lx}
              y={ly + 3.5}
              textAnchor={Math.cos(a) > 0.2 ? 'start' : Math.cos(a) < -0.2 ? 'end' : 'middle'}
              fontSize={10}
              fontFamily="var(--f-mono)"
              fill="var(--text-3)"
            >
              {ax.label}
            </text>
          );
        })}
    </svg>
  );
}
