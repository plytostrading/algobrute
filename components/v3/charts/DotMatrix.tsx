/**
 * DotMatrix — 2D isotype grid visualizing a count as filled dots.
 *
 * Direct TS port of App B prototype. `value` of `total` dots are filled
 * with `tone`; the rest are dim (or hidden if out-of-bounds).
 */

interface DotMatrixProps {
  value: number;
  total: number;
  cols?: number;
  tone?: 'on' | 'warn' | 'alert';
  size?: number;
  gap?: number;
  /** If false, unfilled dots are invisible rather than dim. */
  dimRest?: boolean;
}

export function DotMatrix({
  value,
  total,
  cols = 10,
  tone = 'on',
  size = 10,
  gap = 3,
  dimRest = true,
}: DotMatrixProps) {
  const rows = Math.ceil(total / cols);
  const cells = Array.from({ length: rows * cols });

  return (
    <div
      className="dot-matrix"
      style={{
        gridTemplateColumns: `repeat(${cols}, ${size}px)`,
        gap,
        width: cols * size + (cols - 1) * gap,
      }}
    >
      {cells.map((_, i) => {
        const filled = i < value;
        const oob = i >= total;
        const cls = filled ? tone : oob ? '' : dimRest ? 'dim' : '';
        return (
          <span
            key={i}
            className={`dot ${cls}`}
            style={{ visibility: oob ? 'hidden' : 'visible' }}
          />
        );
      })}
    </div>
  );
}
