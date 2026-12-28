'use client';

/**
 * TickerTabs — Slice C.2 v2 Task 6.1.
 *
 * Tab strip rendered at the top of ``TickerRail``.  Renders one tab per
 * ticker (with active styling on ``activeTicker``), an X-remove button
 * inside each tab, and a "+ Add" affordance that opens an inline input.
 * The input validates against ``/^[A-Z]{2,5}$/`` on Enter (with a
 * visible error message on invalid input) and cancels on Escape or
 * empty-blur.
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - bg-surface-2 (input background + tab hover)
 *   - bg-mint/15, text-mint (active tab accent)
 *   - text-text-2, text-text-3 (inactive tab + +Add affordance)
 *   - text-alert (clear-button hover)
 *   - border-hairline (1px subtle border)
 */

import { useState } from 'react';
import { Plus, X } from 'lucide-react';

interface Props {
  tickers: string[];
  activeTicker: string | null;
  addTicker: (ticker: string) => void;
  removeTicker: (ticker: string) => void;
  setActiveTicker: (ticker: string | null) => void;
}

export function TickerTabs({
  tickers,
  activeTicker,
  addTicker,
  removeTicker,
  setActiveTicker,
}: Props) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  function commitDraft() {
    const t = draft.trim().toUpperCase();
    if (!t.match(/^[A-Z]{2,5}$/)) {
      setError('2-5 uppercase letters required');
      return;
    }
    addTicker(t);
    setDraft('');
    setAdding(false);
    setError(null);
  }

  return (
    <div
      className="flex items-center gap-1 px-2 py-1 border-b border-hairline"
      data-testid="ticker-tabs"
    >
      <div className="flex items-center gap-1 overflow-x-auto flex-1">
        {tickers.map((t) => (
          <div
            key={t}
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded ${
              activeTicker === t
                ? 'bg-mint/15 text-mint font-semibold'
                : 'text-text-2 hover:bg-surface-2'
            }`}
          >
            <button
              type="button"
              onClick={() => setActiveTicker(t)}
              aria-label={`Select ticker ${t}`}
              className="px-1"
            >
              {t}
            </button>
            <button
              type="button"
              onClick={() => removeTicker(t)}
              aria-label={`Remove ticker ${t}`}
              className="text-text-3 hover:text-alert"
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
      {adding ? (
        <div className="flex items-center gap-1">
          <input
            autoFocus
            aria-label="Add ticker"
            className="border border-hairline rounded px-1 py-0.5 text-xs w-16 bg-surface-2"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value.toUpperCase());
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitDraft();
              if (e.key === 'Escape') {
                setAdding(false);
                setDraft('');
                setError(null);
              }
            }}
            onBlur={() => {
              if (draft.trim()) {
                commitDraft();
              } else {
                setAdding(false);
                setError(null);
              }
            }}
          />
          {error && (
            <span className="text-alert text-xs" role="alert">
              {error}
            </span>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          aria-label="Add ticker"
          className="text-text-3 hover:text-text px-1"
        >
          <Plus size={14} />
        </button>
      )}
    </div>
  );
}
