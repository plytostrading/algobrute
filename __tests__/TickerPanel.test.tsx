/**
 * Slice C.2 v2 Task 6.1 — TickerPanel container tests.
 *
 * Verifies the per-ticker widget stack scaffold.  Task 6.1 ships
 * placeholder slots only; widget bodies land in Tasks 6.2 (OHLCVChart),
 * 6.3 (NewsCard), 6.4 (FundamentalsCard).
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TickerPanel } from '@/components/originate/TickerPanel';

describe('TickerPanel', () => {
  it('renders header with ticker symbol', () => {
    render(<TickerPanel ticker="PLTR" />);
    expect(screen.getByTestId('ticker-panel-header')).toHaveTextContent('PLTR');
  });

  it('renders 3 widget slots as placeholders', () => {
    render(<TickerPanel ticker="PLTR" />);
    expect(screen.getByTestId('ohlcv-slot')).toBeInTheDocument();
    expect(screen.getByTestId('news-slot')).toBeInTheDocument();
    expect(screen.getByTestId('fundamentals-slot')).toBeInTheDocument();
  });
});
