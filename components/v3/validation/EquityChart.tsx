'use client';

import { useValidationReplayCtx } from '@/contexts/ValidationReplayContext';
import { RegimeTransitionFlags } from '@/components/v3/validation/RegimeTransitionFlags';

const W = 600;
const H = 220;

const REGIME_COLOR: Record<string, string> = {
  'bull.calm': 'rgba(120, 230, 200, 0.15)',
  'bull.normal': 'rgba(120, 230, 180, 0.13)',
  'neutral.normal': 'rgba(180, 180, 200, 0.1)',
  'bear.stress': 'rgba(240, 180, 100, 0.13)',
  'bear.crisis': 'rgba(240, 120, 100, 0.15)',
};

export function EquityChart({ className }: { className?: string }) {
  const { replay, scrubberPos } = useValidationReplayCtx();
  const closes = replay.days.map((d) => d.ohlcv[3]);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const range = max - min || 1;
  const last = replay.days.length - 1;

  const xAt = (i: number) => (i / last) * W;
  const yAt = (price: number) => H - ((price - min) / range) * H;

  // Strategy line path
  const linePath = closes.map((c, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(c)}`).join(' ');

  // Regime bands — group contiguous spans of same regime
  const bands: Array<{ start: number; end: number; regime: string }> = [];
  for (let i = 0; i < replay.days.length; i++) {
    const regime = replay.days[i].regime_label;
    const lastBand = bands[bands.length - 1];
    if (lastBand && lastBand.regime === regime) {
      lastBand.end = i;
    } else {
      bands.push({ start: i, end: i, regime });
    }
  }

  const oosX = xAt(90); // OOS divider at day 90 (90 discovery + 60 holdout)
  const scrubberX = xAt(scrubberPos);

  return (
    <div className={`v3-equity-chart ${className ?? ''}`}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="none" style={{ display: 'block' }}>
        {bands.map((b, idx) => (
          <rect
            key={idx}
            x={xAt(b.start)}
            y={0}
            width={xAt(b.end) - xAt(b.start) + xAt(1)}
            height={H}
            fill={REGIME_COLOR[b.regime] ?? 'rgba(180,180,200,0.08)'}
          />
        ))}
        <line x1={oosX} y1={0} x2={oosX} y2={H} stroke="rgba(255,255,255,0.3)" strokeDasharray="4 4" strokeWidth={1} />
        <path d={linePath} stroke="rgb(120, 230, 180)" strokeWidth={1.5} fill="none" />
        {replay.entries_exits.map((ev, idx) => (
          <circle
            key={idx}
            cx={xAt(ev.day_index)}
            cy={yAt(ev.price)}
            r={3}
            fill={ev.side.endsWith('_entry') ? 'rgb(120, 230, 180)' : 'rgb(240, 120, 100)'}
          />
        ))}
        <line x1={scrubberX} y1={0} x2={scrubberX} y2={H} stroke="rgba(255,213,79,0.7)" strokeWidth={1.5} />
        <RegimeTransitionFlags width={W} height={H} />
      </svg>
    </div>
  );
}
