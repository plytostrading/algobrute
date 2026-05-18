/**
 * Waterfall — P&L attribution chart diverging from zero center line.
 *
 * Direct TS port of App B's prototype. Each row is a labeled value;
 * positive values bar right of center in mint, negative left in alert.
 * Row widths are proportional to abs(value) / max(abs(values)).
 */

interface WaterfallRow {
  label: string;
  /** Signed value — positive bars right in mint, negative bars left in alert. */
  val: number;
}

interface WaterfallProps {
  rows: WaterfallRow[];
  width?: number;
}

export function Waterfall({ rows }: WaterfallProps) {
  if (rows.length === 0) {
    return null;
  }
  const maxAbs = Math.max(...rows.map((r) => Math.abs(r.val))) || 1;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
      {rows.map((r, i) => {
        const pct = (Math.abs(r.val) / maxAbs) * 45;
        const pos = r.val >= 0;
        return (
          <div key={i} className="waterfall-row">
            <span className="label">{r.label}</span>
            <div
              style={{
                position: 'relative',
                height: 14,
                background: 'var(--surface-2)',
                borderRadius: 4,
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: 0,
                  bottom: 0,
                  width: 1,
                  background: 'var(--hairline-strong)',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: 2,
                  bottom: 2,
                  [pos ? 'left' : 'right']: '50%',
                  width: `${pct}%`,
                  background: pos ? 'var(--mint)' : 'var(--alert)',
                  borderRadius: 2,
                }}
              />
            </div>
            <span
              className="val"
              style={{ color: pos ? 'var(--mint)' : 'var(--alert)' }}
            >
              {pos ? '+' : '−'}${Math.abs(r.val).toLocaleString()}
            </span>
          </div>
        );
      })}
    </div>
  );
}
