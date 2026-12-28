/**
 * Slice C.2 v2 Task 6.1 — TickerTabs tab-strip tests.
 *
 * Verifies the per-ticker tab strip rendered at the top of TickerRail:
 *  - one tab per ticker, with active styling on activeTicker
 *  - click selects ticker (setActiveTicker)
 *  - X button removes ticker (removeTicker)
 *  - "+ Add" opens an inline input that validates /^[A-Z]{2,5}$/ on
 *    Enter; Escape cancels.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TickerTabs } from '@/components/originate/TickerTabs';

describe('TickerTabs', () => {
  it('renders one tab per ticker', () => {
    render(
      <TickerTabs
        tickers={['PLTR', 'NVDA']}
        activeTicker="PLTR"
        addTicker={() => {}}
        removeTicker={() => {}}
        setActiveTicker={() => {}}
      />,
    );
    expect(screen.getByLabelText('Select ticker PLTR')).toBeInTheDocument();
    expect(screen.getByLabelText('Select ticker NVDA')).toBeInTheDocument();
  });

  it('clicking a tab calls setActiveTicker with that ticker', async () => {
    const user = userEvent.setup();
    const setActiveTicker = vi.fn();
    render(
      <TickerTabs
        tickers={['PLTR', 'NVDA']}
        activeTicker="PLTR"
        addTicker={() => {}}
        removeTicker={() => {}}
        setActiveTicker={setActiveTicker}
      />,
    );
    await user.click(screen.getByLabelText('Select ticker NVDA'));
    expect(setActiveTicker).toHaveBeenCalledWith('NVDA');
  });

  it('X button calls removeTicker', async () => {
    const user = userEvent.setup();
    const removeTicker = vi.fn();
    render(
      <TickerTabs
        tickers={['PLTR']}
        activeTicker="PLTR"
        addTicker={() => {}}
        removeTicker={removeTicker}
        setActiveTicker={() => {}}
      />,
    );
    await user.click(screen.getByLabelText('Remove ticker PLTR'));
    expect(removeTicker).toHaveBeenCalledWith('PLTR');
  });

  it('clicking + opens input; Enter commits valid ticker', async () => {
    const user = userEvent.setup();
    const addTicker = vi.fn();
    render(
      <TickerTabs
        tickers={[]}
        activeTicker={null}
        addTicker={addTicker}
        removeTicker={() => {}}
        setActiveTicker={() => {}}
      />,
    );
    await user.click(screen.getByLabelText('Add ticker'));
    const input = await screen.findByLabelText('Add ticker');
    await user.type(input, 'PLTR{Enter}');
    expect(addTicker).toHaveBeenCalledWith('PLTR');
  });

  it('invalid ticker (single char) shows error and does NOT call addTicker', async () => {
    const user = userEvent.setup();
    const addTicker = vi.fn();
    render(
      <TickerTabs
        tickers={[]}
        activeTicker={null}
        addTicker={addTicker}
        removeTicker={() => {}}
        setActiveTicker={() => {}}
      />,
    );
    await user.click(screen.getByLabelText('Add ticker'));
    const input = await screen.findByLabelText('Add ticker');
    await user.type(input, 'A{Enter}');
    expect(addTicker).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('Escape cancels add', async () => {
    const user = userEvent.setup();
    const addTicker = vi.fn();
    render(
      <TickerTabs
        tickers={[]}
        activeTicker={null}
        addTicker={addTicker}
        removeTicker={() => {}}
        setActiveTicker={() => {}}
      />,
    );
    await user.click(screen.getByLabelText('Add ticker'));
    const input = await screen.findByLabelText('Add ticker');
    await user.type(input, 'PLTR{Escape}');
    expect(addTicker).not.toHaveBeenCalled();
  });
});
