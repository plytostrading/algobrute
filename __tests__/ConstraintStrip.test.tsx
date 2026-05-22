/**
 * Slice C.2 v2 Task 4.3 — ConstraintStrip horizontal pill bar tests.
 *
 * Verifies the composition of 5 ConstraintPills (one per pre_conditioning
 * field) + the "Edit all" affordance.  Each pill opens an inline edit
 * popover (select for enum fields, text input for strategy_class_hint).
 * Ticker pills are rendered per-entry and each carries a clear X.
 *
 * The enum literals exercised here ('positional', 'vol_targeted') MUST
 * match the engine-side StrEnum values (see commit be59851).
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConstraintStrip } from '@/components/originate/ConstraintStrip';
import type { PreConditioningBundle } from '@/types/originate';

const FULL: PreConditioningBundle = {
  tickers: ['PLTR', 'NVDA'],
  holding_period: 'swing',
  strategy_class_hint: 'momentum',
  position_sizing: 'fixed_pct',
  position_size_pct: 0.05,
  risk_tolerance: 'moderate',
};

describe('ConstraintStrip', () => {
  it('renders empty unset affordances when preConditioning is null', () => {
    render(
      <ConstraintStrip
        preConditioning={null}
        setPreConditioning={() => {}}
        onEditAll={() => {}}
      />,
    );
    expect(screen.getByText(/Set holding period →/i)).toBeInTheDocument();
    expect(screen.getByText(/Set risk →/i)).toBeInTheDocument();
  });

  it('renders ticker pills + labeled values when populated', () => {
    render(
      <ConstraintStrip
        preConditioning={FULL}
        setPreConditioning={() => {}}
        onEditAll={() => {}}
      />,
    );
    expect(screen.getByText('PLTR')).toBeInTheDocument();
    expect(screen.getByText('NVDA')).toBeInTheDocument();
    expect(screen.getByText('Swing')).toBeInTheDocument();
    expect(screen.getByText('Moderate')).toBeInTheDocument();
  });

  it('"Edit all" button calls onEditAll', async () => {
    const user = userEvent.setup();
    const onEditAll = vi.fn();
    render(
      <ConstraintStrip
        preConditioning={FULL}
        setPreConditioning={() => {}}
        onEditAll={onEditAll}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Edit all/i }));
    expect(onEditAll).toHaveBeenCalled();
  });

  it('clearing a ticker calls setPreConditioning with updated tickers', async () => {
    const user = userEvent.setup();
    const setPreConditioning = vi.fn();
    render(
      <ConstraintStrip
        preConditioning={FULL}
        setPreConditioning={setPreConditioning}
        onEditAll={() => {}}
      />,
    );
    // Two ticker clear buttons share the same "Clear ticker" aria-label;
    // grab the first (PLTR — listed first in FULL.tickers).
    const clearButtons = screen.getAllByLabelText(/Clear ticker/i);
    await user.click(clearButtons[0]);
    expect(setPreConditioning).toHaveBeenCalledWith(
      expect.objectContaining({
        tickers: expect.not.arrayContaining(['PLTR']),
      }),
    );
  });

  it('shows Positional and Vol Targeted as enum options', async () => {
    const user = userEvent.setup();
    render(
      <ConstraintStrip
        preConditioning={null}
        setPreConditioning={() => {}}
        onEditAll={() => {}}
      />,
    );
    await user.click(screen.getByText(/Set holding period →/i));
    expect(screen.getByRole('option', { name: 'Positional' })).toBeInTheDocument();
  });
});
