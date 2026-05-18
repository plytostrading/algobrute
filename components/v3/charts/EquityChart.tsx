/**
 * EquityChart — bivariate equity curve with OOS divider.
 *
 * Direct TS port of App B's prototype. Single SVG, no chart library.
 * Visualizes strategy vs benchmark with:
 *   - Y axis as return % (mono labels, hairline dashed gridlines)
 *   - Mint strategy line + Pink benchmark line + terminal dots
 *   - Vertical dashed OOS divider with "OOS →" annotation
 *   - Optional legend below with terminal-return %
 */

interface EquityChartProps {
  /** Benchmark equity series (e.g. SPY) — same length as `strategy`. */
  benchmark: number[];
  /** Strategy equity series — same length as `benchmark`. */
  strategy: number[];
  /** Fraction (0..1) of x-axis where OOS validation starts. */
  oosAt?: number;
  height?: number;
  width?: number;
  legend?: boolean;
}

export function EquityChart({
  benchmark,
  strategy,
  oosAt = 0.7,
  height = 180,
  width = 760,
  legend = true,
}: EquityChartProps) {
  if (benchmark.length === 0 || strategy.length === 0) {
    return null;
  }

  const all = [...benchmark, ...strategy];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const startVal = benchmark[0] || 100;
  const PAD_L = 44;
  const innerW = width - PAD_L;

  const path = (data: number[]) =>
    data
      .map((v, i) => {
        const x = PAD_L + (i / (data.length - 1)) * innerW;
        const y = height - ((v - min) / span) * (height - 24) - 12;
        return `${i === 0 ? 'M' : 'L'} ${x} ${y}`;
      })
      .join(' ');

  const yOf = (v: number) =>
    height - ((v - min) / span) * (height - 24) - 12;
  const yTicks = [
    min,
    min + span * 0.25,
    min + span * 0.5,
    min + span * 0.75,
    max,
  ];
  const toRetPct = (v: number) => (v / startVal - 1) * 100;

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height }}>
        {yTicks.map((v, i) => (
          <g key={i}>
            <line
              x1={PAD_L}
              x2={width}
              y1={yOf(v)}
              y2={yOf(v)}
              stroke="var(--hairline)"
              strokeDasharray="2 4"
              strokeOpacity="0.5"
            />
            <text
              x={PAD_L - 4}
              y={yOf(v) + 3.5}
              textAnchor="end"
              fontFamily="var(--f-mono)"
              fontSize="10"
              fill="var(--text-3)"
            >
              {toRetPct(v) >= 0 ? '+' : ''}
              {toRetPct(v).toFixed(0)}%
            </text>
          </g>
        ))}
        <line
          x1={PAD_L + innerW * oosAt}
          x2={PAD_L + innerW * oosAt}
          y1="0"
          y2={height}
          stroke="rgba(255,255,255,0.25)"
          strokeDasharray="3,4"
        />
        <text
          x={PAD_L + innerW * oosAt + 4}
          y={14}
          fontFamily="var(--f-mono)"
          fontSize="9.5"
          fill="var(--text-3)"
        >
          OOS →
        </text>
        <path d={path(benchmark)} fill="none" stroke="var(--pink)" strokeWidth="1.6" />
        <path d={path(strategy)} fill="none" stroke="var(--mint)" strokeWidth="2" />
        {[
          { data: benchmark, color: 'var(--pink)' },
          { data: strategy, color: 'var(--mint)' },
        ].map(({ data, color }) => {
          const last = data[data.length - 1];
          const x = PAD_L + innerW;
          const y = yOf(last);
          return <circle key={color} cx={x} cy={y} r={3} fill={color} />;
        })}
      </svg>
      {legend && (
        <div
          style={{
            display: 'flex',
            gap: 16,
            justifyContent: 'center',
            marginTop: 6,
          }}
        >
          {[
            { color: 'var(--mint)', label: 'Strategy', data: strategy },
            { color: 'var(--pink)', label: 'Benchmark', data: benchmark },
          ].map(({ color, label, data }) => {
            const ret = toRetPct(data[data.length - 1]);
            return (
              <div
                key={label}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
              >
                <div
                  style={{
                    width: 16,
                    height: 2,
                    background: color,
                    borderRadius: 999,
                  }}
                />
                <span
                  style={{
                    fontFamily: 'var(--f-mono)',
                    fontSize: 10,
                    color: 'var(--text-2)',
                  }}
                >
                  {label}
                </span>
                <span
                  style={{
                    fontFamily: 'var(--f-mono)',
                    fontSize: 10,
                    fontWeight: 600,
                    color: ret >= 0 ? color : 'var(--alert)',
                  }}
                >
                  {ret >= 0 ? '+' : ''}
                  {ret.toFixed(1)}%
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
