/**
 * Bullet — target vs actual horizontal bar with 3-band quality background.
 *
 * Direct TS port of App B prototype. Quality bands (q1=alert, q2=warn,
 * q3=mint) at 18% opacity show acceptable / marginal / good zones; a
 * solid foreground bar shows current value; a vertical marker shows target.
 */

interface BulletProps {
  value: number;
  target?: number;
  max?: number;
  /** Right edge of "low" band (default 33). */
  q1?: number;
  /** Right edge of "marginal" band (default 66). */
  q2?: number;
  color?: string;
}

export function Bullet({
  value,
  target,
  max = 100,
  q1 = 33,
  q2 = 66,
  color = 'var(--mint)',
}: BulletProps) {
  const pct = (n: number) =>
    Math.max(0, Math.min(100, (n / max) * 100));

  return (
    <div className="bullet">
      <div className="qual q1" style={{ left: 0, width: `${q1}%` }} />
      <div className="qual q2" style={{ left: `${q1}%`, width: `${q2 - q1}%` }} />
      <div className="qual q3" style={{ left: `${q2}%`, width: `${100 - q2}%` }} />
      <div className="bar" style={{ width: `${pct(value)}%`, background: color }} />
      {target != null && (
        <div className="target" style={{ left: `${pct(target)}%` }} />
      )}
    </div>
  );
}
