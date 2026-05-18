/**
 * V3FaultPanel — v3 patterned error / unavailable-data card.
 *
 * Used in place of bare "Failed to load X" text. Follows the App B
 * editorial-fault pattern: mono uppercase eyebrow + italic display title
 * + grey descriptive sub + optional action slot.
 */

import type { ReactNode } from 'react';

interface V3FaultPanelProps {
  /** Mono uppercase tag — e.g. "BACKEND UNREACHABLE", "PROFILE UNAVAILABLE" */
  eyebrow: string;
  /** Italic display title — e.g. "Fleet data didn't load" */
  title: string;
  /** Grey descriptive sub — what to try next */
  sub?: string;
  /** Optional action slot — typically a retry or settings button */
  action?: ReactNode;
  /** Tonal accent — defaults to neutral; "alert" pulls a left mint→alert hairline */
  tone?: 'neutral' | 'alert';
}

export function V3FaultPanel({
  eyebrow,
  title,
  sub,
  action,
  tone = 'neutral',
}: V3FaultPanelProps) {
  const borderClass =
    tone === 'alert' ? 'border-l-2 border-l-alert' : '';

  return (
    <div className={`v3-card ${borderClass}`}>
      <div className="v3-card-body flex flex-col gap-2">
        <span className="eyebrow">{eyebrow}</span>
        <h3 className="v3-h2" style={{ fontSize: 24 }}>
          {title}
        </h3>
        {sub && <p className="v3-h2-sub">{sub}</p>}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}
