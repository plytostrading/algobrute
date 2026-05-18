/**
 * ScaleBar — linear scale with markers and threshold annotations.
 *
 * Direct TS port of App B prototype. Useful for showing where a value
 * sits between min/max with quality thresholds (e.g. Sharpe vs gate
 * thresholds, P-value vs significance, regime fit score vs floor).
 */

import type { CSSProperties } from 'react';

interface Threshold {
  /** Where this threshold sits on the value axis. */
  at: number;
  label?: string;
  color?: string;
}

interface ScaleBarProps {
  value: number;
  min?: number;
  max?: number;
  /** Tick labels to display under the bar. Defaults to [min, max]. */
  markers?: string[];
  thresholds?: Threshold[];
  color?: string;
  /** Optional label displayed below the thumb. */
  label?: string;
}

export function ScaleBar({
  value,
  min = 0,
  max = 100,
  markers = [],
  thresholds = [],
  color = 'var(--mint)',
  label,
}: ScaleBarProps) {
  const pct = (n: number) =>
    Math.max(0, Math.min(100, ((n - min) / (max - min)) * 100));

  return (
    <div style={{ position: 'relative', padding: '20px 0 22px' }}>
      <div
        style={{
          position: 'relative',
          height: 6,
          background: 'var(--surface-3)',
          borderRadius: 999,
        }}
      >
        {thresholds.map((th, i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: `${pct(th.at)}%`,
              top: -6,
              bottom: -6,
              width: 1,
              background: th.color || 'var(--warn)',
            }}
          >
            {th.label && (
              <div
                style={{
                  position: 'absolute',
                  top: -16,
                  left: -20,
                  width: 40,
                  textAlign: 'center',
                  fontFamily: 'var(--f-mono)',
                  fontSize: 9.5,
                  color: th.color || 'var(--warn)',
                }}
              >
                {th.label}
              </div>
            )}
          </div>
        ))}
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: `${pct(value)}%`,
            background: color,
            borderRadius: 999,
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: `calc(${pct(value)}% - 6px)`,
            top: -3,
            width: 12,
            height: 12,
            borderRadius: 999,
            background: color,
            border: '2px solid var(--bg)',
          }}
        />
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          marginTop: 8,
          fontFamily: 'var(--f-mono)',
          fontSize: 10,
          color: 'var(--text-3)',
        }}
      >
        {markers.length > 0 ? (
          markers.map((m, i) => <span key={i}>{m}</span>)
        ) : (
          <>
            <span>{min}</span>
            <span>{max}</span>
          </>
        )}
      </div>
      {label && (
        <div
          style={
            {
              position: 'absolute',
              left: `calc(${pct(value)}% - 24px)`,
              bottom: -2,
              width: 48,
              textAlign: 'center',
              fontFamily: 'var(--f-mono)',
              fontSize: 10,
              color,
            } as CSSProperties
          }
        >
          {label}
        </div>
      )}
    </div>
  );
}
