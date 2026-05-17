'use client';

import { useEffect, useRef } from 'react';
import { useValidationReplayCtx } from '@/contexts/ValidationReplayContext';

export function DaySummariesTable({ className }: { className?: string }) {
  const { replay, scrubberPos } = useValidationReplayCtx();
  const currentRowRef = useRef<HTMLTableRowElement | null>(null);

  useEffect(() => {
    const node = currentRowRef.current;
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [scrubberPos]);

  return (
    <div
      className={`v3-card ${className ?? ''}`}
      style={{ padding: 12, maxHeight: 360, overflowY: 'auto' }}
      role="region"
      aria-label="Day summaries"
    >
      <table style={{ width: '100%', fontSize: '0.85em', borderCollapse: 'collapse' }}>
        <thead style={{ position: 'sticky', top: 0, background: 'var(--surface-1, #14181c)' }}>
          <tr>
            <th style={{ textAlign: 'left', padding: '6px 8px', opacity: 0.6 }}>Day</th>
            <th style={{ textAlign: 'left', padding: '6px 8px', opacity: 0.6 }}>Date</th>
            <th style={{ textAlign: 'left', padding: '6px 8px', opacity: 0.6 }}>Regime</th>
            <th style={{ textAlign: 'left', padding: '6px 8px', opacity: 0.6 }}>Decision</th>
            <th style={{ textAlign: 'right', padding: '6px 8px', opacity: 0.6 }}>Close</th>
          </tr>
        </thead>
        <tbody>
          {replay.days.map((d) => {
            const isCurrent = d.day_index === scrubberPos;
            return (
              <tr
                key={d.day_index}
                ref={isCurrent ? currentRowRef : null}
                style={{
                  background: isCurrent ? 'rgba(255,213,79,0.08)' : 'transparent',
                  borderLeft: isCurrent ? '2px solid rgba(255,213,79,0.7)' : '2px solid transparent',
                }}
              >
                <td style={{ padding: '4px 8px', opacity: 0.7 }}>{d.day_index + 1}</td>
                <td style={{ padding: '4px 8px' }}>{d.date}</td>
                <td style={{ padding: '4px 8px' }}>{d.regime_label}</td>
                <td style={{ padding: '4px 8px' }}>{d.decision_state.sizing_decision}</td>
                <td style={{ padding: '4px 8px', textAlign: 'right' }}>{d.ohlcv[3].toFixed(2)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
