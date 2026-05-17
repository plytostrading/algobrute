'use client';

import { useMemo } from 'react';
import { useValidationReplayCtx } from '@/contexts/ValidationReplayContext';

type EventRow =
  | { kind: 'transition'; day_index: number; from: string; to: string }
  | { kind: 'entry_exit'; day_index: number; side: string; price: number; pnl_pct: number | null };

export function EventLog({ className }: { className?: string }) {
  const { replay, setScrubberPos } = useValidationReplayCtx();

  const events = useMemo<EventRow[]>(() => {
    const out: EventRow[] = [];
    for (const [dayIdx, from, to] of replay.regime_transitions) {
      out.push({ kind: 'transition', day_index: dayIdx, from, to });
    }
    for (const ev of replay.entries_exits) {
      out.push({
        kind: 'entry_exit',
        day_index: ev.day_index,
        side: ev.side,
        price: ev.price,
        pnl_pct: ev.pnl_pct,
      });
    }
    out.sort((a, b) => a.day_index - b.day_index);
    return out;
  }, [replay.regime_transitions, replay.entries_exits]);

  return (
    <div
      className={`v3-card ${className ?? ''}`}
      style={{ padding: 12, maxHeight: 360, overflowY: 'auto' }}
      role="region"
      aria-label="Event log"
    >
      <div style={{ opacity: 0.55, fontSize: '0.75em', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 }}>
        Event log
      </div>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, fontSize: '0.85em' }}>
        {events.map((ev, idx) => {
          const label =
            ev.kind === 'transition'
              ? `Day ${ev.day_index + 1}: ${ev.from} → ${ev.to}`
              : ev.kind === 'entry_exit' && ev.side.endsWith('_entry')
              ? `Day ${ev.day_index + 1}: ${ev.side.replace('_', ' ')} @ $${ev.price.toFixed(2)}`
              : `Day ${ev.day_index + 1}: ${ev.side.replace('_', ' ')} @ $${ev.price.toFixed(2)} (${
                  (ev.pnl_pct ?? 0) >= 0 ? '+' : ''
                }${(ev.pnl_pct ?? 0).toFixed(2)}%)`;
          return (
            <li key={idx} style={{ marginBottom: 4 }}>
              <button
                type="button"
                onClick={() => setScrubberPos(ev.day_index)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'inherit',
                  textAlign: 'left',
                  cursor: 'pointer',
                  padding: '4px 6px',
                  width: '100%',
                  borderRadius: 3,
                }}
              >
                {label}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
