/**
 * Picto — 1D pictogram row visualizing a count out of total.
 *
 * Tiny dots in a horizontal row; first `value` filled with tone, rest grey.
 * Useful for "3 of 5 bots ON", "8 of 16 cells gated", etc.
 */

interface PictoProps {
  value: number;
  total: number;
  tone?: 'on' | 'warn' | 'alert';
}

export function Picto({ value, total, tone = 'on' }: PictoProps) {
  return (
    <div className="picto-row">
      {Array.from({ length: total }).map((_, i) => (
        <span key={i} className={i < value ? tone : ''} />
      ))}
    </div>
  );
}
