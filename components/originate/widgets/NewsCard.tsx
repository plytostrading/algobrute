'use client';

/**
 * NewsCard — Slice C.2 v2 Task 6.3.
 *
 * Radix Collapsible card that lists up to ``limit`` recent news
 * articles for ``ticker``, fetched via ``useGetNewsQuery`` (Task 3.1 →
 * Slice B ``/api/market/news/{ticker}``).  Default-collapsed so the
 * per-ticker stack stays compact until the user opts in; the trigger
 * header shows a count badge once data has loaded so users can decide
 * whether expanding is worthwhile.
 *
 * Self-contained loading / error / empty branches — the parent
 * (``TickerPanel`` after the follow-up wire-up commit) drops this in
 * unconditionally and doesn't need to thread query state through.
 *
 * External links open in a new tab with ``rel="noopener noreferrer"``
 * so headlines can't reach back into the host window.
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - bg-surface-2, bg-surface-3 (card body / hover background)
 *   - border-hairline (1px subtle border)
 *   - text-text-3, text-mint (muted scale + brand accent on links)
 */

import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useGetNewsQuery } from '@/lib/marketApi';

interface Props {
  ticker: string;
  limit?: number;
  defaultCollapsed?: boolean;
}

export function NewsCard({
  ticker,
  limit = 5,
  defaultCollapsed = true,
}: Props) {
  const [open, setOpen] = useState(!defaultCollapsed);
  const { data, isLoading, isError } = useGetNewsQuery({ ticker, limit });

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className="bg-surface-2 rounded border border-hairline"
      data-testid="news-card"
    >
      <Collapsible.Trigger
        className="w-full px-2 py-1 flex items-center justify-between text-xs hover:bg-surface-3"
        aria-label={open ? 'Collapse news' : 'Expand news'}
      >
        <div className="flex items-center gap-1">
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span className="font-semibold">News</span>
        </div>
        {data && <span className="text-text-3">{data.items.length}</span>}
      </Collapsible.Trigger>
      <Collapsible.Content className="px-2 py-2 border-t border-hairline space-y-2">
        {isLoading && <p className="text-xs text-text-3">Loading…</p>}
        {isError && (
          <p className="text-xs text-text-3" data-testid="news-error">
            No news available
          </p>
        )}
        {data?.items.length === 0 && (
          <p className="text-xs text-text-3">No news available</p>
        )}
        {data?.items.map((item, i) => (
          <article key={`${item.url}-${i}`} className="space-y-0.5">
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-medium text-mint hover:underline block"
            >
              {item.headline}
            </a>
            <p className="text-xs text-text-3">{item.source}</p>
          </article>
        ))}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
