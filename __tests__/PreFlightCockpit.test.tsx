/**
 * Slice C.2 v2 Task 4.1 — PreFlightCockpit modal tests.
 *
 * Verifies the Radix Dialog modal captures the five pre-flight
 * constraints (tickers, holding period, strategy class hint, position
 * sizing + size, risk tolerance), validates input inline, and submits
 * a ``PreConditioningBundle`` to the parent on click.  Skip closes
 * via ``onSkip``.
 *
 * The enum literals exercised here ('positional', 'vol_targeted')
 * MUST match the engine-side StrEnum values (see commit be59851 —
 * HoldingPeriod/PositionSizingPolicy literal fix in
 * ``types/originate.ts``).
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PreFlightCockpit } from '@/components/originate/PreFlightCockpit';

function setup(isOpen = true) {
  const onSubmit = vi.fn();
  const onSkip = vi.fn();
  const utils = render(
    <PreFlightCockpit isOpen={isOpen} onSubmit={onSubmit} onSkip={onSkip} />,
  );
  return { ...utils, onSubmit, onSkip };
}

describe('PreFlightCockpit', () => {
  it('renders 5 form fields when isOpen=true', () => {
    setup(true);
    expect(screen.getByLabelText(/tickers/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/holding period/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/strategy class/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/position sizing/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/risk tolerance/i)).toBeInTheDocument();
  });

  it('does not render when isOpen=false', () => {
    setup(false);
    expect(screen.queryByLabelText(/tickers/i)).not.toBeInTheDocument();
  });

  it('submitting calls onSubmit with the filled bundle', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup(true);
    await user.type(screen.getByLabelText(/tickers/i), 'PLTR,NVDA');
    await user.selectOptions(screen.getByLabelText(/holding period/i), 'swing');
    await user.click(screen.getByRole('button', { name: /start/i }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        tickers: ['PLTR', 'NVDA'],
        holding_period: 'swing',
      }),
    );
  });

  it('skip button calls onSkip', async () => {
    const user = userEvent.setup();
    const { onSkip } = setup(true);
    await user.click(screen.getByRole('button', { name: /skip/i }));
    expect(onSkip).toHaveBeenCalled();
  });

  it('shows ticker validation error for lowercase input', async () => {
    const user = userEvent.setup();
    setup(true);
    await user.type(screen.getByLabelText(/tickers/i), 'pltr');
    expect(screen.getByText(/uppercase, 2-5 chars/i)).toBeInTheDocument();
  });

  it('shows pct validation error for >100%', async () => {
    const user = userEvent.setup();
    setup(true);
    await user.type(screen.getByLabelText(/position size %/i), '150');
    expect(screen.getByText(/between 0% and 100%/i)).toBeInTheDocument();
  });

  it('positional/vol_targeted enum values present in selects', () => {
    setup(true);
    expect(
      screen.getByRole('option', { name: 'Positional' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: 'Vol Targeted' }),
    ).toBeInTheDocument();
  });
});
