'use client';

/**
 * FundamentalsCard — Slice C.2 v2 Task 6.4.
 *
 * Radix Collapsible card surfacing six fundamentals metrics for a
 * single ticker via ``useGetFundamentalsQuery`` (Task 3.1):
 *
 *   - Market cap   (formatted $-with-suffix)
 *   - P/E TTM      (2-decimal float)
 *   - P/B          (2-decimal float)
 *   - EV/EBITDA    (2-decimal float)
 *   - EPS TTM      (2-decimal float)
 *   - Dividend yield (percentage, 2 decimals)
 *
 * Null fields render as ``—`` (em-dash) per Slice B's "honest partial
 * data" stance: ``revenue_ttm`` is always null because FMP's
 * key-metrics endpoint does not expose total revenue, so the card
 * must not pretend.  Other fields are field-level null when the
 * upstream provider returns a missing value rather than failing the
 * whole request.
 *
 * Composition: built on ``@radix-ui/react-collapsible`` for keyboard +
 * a11y primitives (Enter/Space toggle, ``aria-expanded`` on trigger,
 * ``data-state`` on content).  Mirrors the DReasoning (Task 5.2)
 * collapsible pattern already in the originate tree.
 *
 * Default state is collapsed: the trigger row carries a tiny summary
 * (``$15.0B · P/E 25.0``) so the user sees the two headline numbers
 * without expanding.  Callers pass ``defaultCollapsed={false}`` only
 * when fundamentals are the focus surface (e.g. originate-detail
 * deep-dive view).
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - bg-surface-2, bg-surface-3 (panel + hover background)
 *   - border-hairline           (1-px subtle border)
 *   - text-text, text-text-3    (foreground scale)
 *
 * The widget renders inside the placeholder slot
 * ``fundamentals-slot`` exposed by ``TickerPanel`` (Task 6.1).  A
 * follow-up "wire widgets" commit will swap the slot for
 * ``<FundamentalsCard ticker={ticker} />``.  Task 6.4 is scoped to
 * building the widget; placement integration is deferred so the
 * three sibling widget tasks (6.2 OHLCVChart, 6.3 NewsCard, 6.4
 * FundamentalsCard) can land in parallel without merge conflicts on
 * TickerPanel.tsx.
 */

import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

import { useGetFundamentalsQuery } from '@/lib/marketApi';

interface Props {
  ticker: string;
  defaultCollapsed?: boolean;
}

/**
 * Format a monetary value with the most readable unit suffix:
 *   - $X.YB for >= 1e9
 *   - $X.YM for >= 1e6
 *   - $X.YK for >= 1e3
 *   - $X.YY otherwise (two decimals)
 *
 * Returns ``—`` for null so callers do not need a null-check at each
 * call site.
 */
function fmtMoney(n: number | null): string {
  if (n === null) return '—';
  if (Math.abs(n) >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(1)}B`;
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

/** Format a number to ``digits`` decimal places; ``—`` for null. */
function fmtNum(n: number | null, digits = 2): string {
  return n === null ? '—' : n.toFixed(digits);
}

/**
 * Format a fraction-of-1 as a percentage with two decimals.  The
 * upstream ``dividend_yield`` field is a fraction (0.015 == 1.50%),
 * matching FMP's key-metrics emission.
 */
function fmtPct(n: number | null): string {
  return n === null ? '—' : `${(n * 100).toFixed(2)}%`;
}

export function FundamentalsCard({ ticker, defaultCollapsed = true }: Props) {
  const [open, setOpen] = useState(!defaultCollapsed);
  const { data, isLoading, isError } = useGetFundamentalsQuery({ ticker });

  // Trigger-row summary: surface the two headline numbers (market cap
  // + P/E TTM) so the user does not have to expand for the most
  // requested data points.  Empty string when no data is loaded yet
  // suppresses the rendering branch below.
  const summary = data
    ? `${fmtMoney(data.market_cap)} · P/E ${fmtNum(data.pe_ttm, 1)}`
    : '';

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className="bg-surface-2 rounded border border-hairline"
      data-testid="fundamentals-card"
    >
      <Collapsible.Trigger
        className="hover:bg-surface-3 flex w-full items-center justify-between px-2 py-1 text-xs"
        aria-label={open ? 'Collapse fundamentals' : 'Expand fundamentals'}
      >
        <div className="flex items-center gap-1">
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span className="font-semibold">Fundamentals</span>
        </div>
        {data && (
          <span className="text-text-3 text-[10px]">{summary}</span>
        )}
      </Collapsible.Trigger>
      <Collapsible.Content className="border-hairline border-t px-2 py-2">
        {isLoading && <p className="text-text-3 text-xs">Loading…</p>}
        {isError && (
          <p
            className="text-text-3 text-xs"
            data-testid="fundamentals-error"
          >
            No fundamentals available
          </p>
        )}
        {data && (
          <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs">
            <dt className="text-text-3">Market cap</dt>
            <dd className="text-text">{fmtMoney(data.market_cap)}</dd>
            <dt className="text-text-3">P/E TTM</dt>
            <dd className="text-text">{fmtNum(data.pe_ttm)}</dd>
            <dt className="text-text-3">P/B</dt>
            <dd className="text-text">{fmtNum(data.pb)}</dd>
            <dt className="text-text-3">EV/EBITDA</dt>
            <dd className="text-text">{fmtNum(data.ev_to_ebitda)}</dd>
            <dt className="text-text-3">EPS TTM</dt>
            <dd className="text-text">{fmtNum(data.eps_ttm)}</dd>
            <dt className="text-text-3">Div yield</dt>
            <dd className="text-text">{fmtPct(data.dividend_yield)}</dd>
          </dl>
        )}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
