/**
 * Slice C.2 v2 Task 4.2 — ConstraintPill leaf component tests.
 *
 * Verifies the Radix Popover-wrapped pill that displays a single
 * constraint value and opens inline edit content (children) on click.
 * Unset state shows a "Set <label> →" affordance; set state shows the
 * value plus an optional X clear button whose click stops propagation
 * so the popover does not open.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConstraintPill } from '@/components/originate/ConstraintPill';

describe('ConstraintPill', () => {
  it('renders "Set <label> →" affordance when value is null', () => {
    render(
      <ConstraintPill
        label="holding period"
        value={null}
        isEditing={false}
        onEditStart={() => {}}
        onEditEnd={() => {}}
      >
        <span />
      </ConstraintPill>,
    );
    expect(screen.getByText(/Set holding period →/i)).toBeInTheDocument();
  });

  it('renders the value when set', () => {
    render(
      <ConstraintPill
        label="holding period"
        value="Swing"
        isEditing={false}
        onEditStart={() => {}}
        onEditEnd={() => {}}
      >
        <span />
      </ConstraintPill>,
    );
    expect(screen.getByText('Swing')).toBeInTheDocument();
  });

  it('calls onEditStart when clicked', async () => {
    const user = userEvent.setup();
    const onEditStart = vi.fn();
    render(
      <ConstraintPill
        label="holding period"
        value="Swing"
        isEditing={false}
        onEditStart={onEditStart}
        onEditEnd={() => {}}
      >
        <span />
      </ConstraintPill>,
    );
    await user.click(screen.getByRole('button'));
    expect(onEditStart).toHaveBeenCalled();
  });

  it('clear X button fires onClear when value is set', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    const onEditStart = vi.fn();
    render(
      <ConstraintPill
        label="ticker"
        value="PLTR"
        isEditing={false}
        onEditStart={onEditStart}
        onEditEnd={() => {}}
        onClear={onClear}
      >
        <span />
      </ConstraintPill>,
    );
    await user.click(screen.getByLabelText(/Clear ticker/i));
    expect(onClear).toHaveBeenCalled();
    // Clear click stopPropagation should prevent onEditStart
    expect(onEditStart).not.toHaveBeenCalled();
  });

  it('no clear button when value is null', () => {
    render(
      <ConstraintPill
        label="ticker"
        value={null}
        isEditing={false}
        onEditStart={() => {}}
        onEditEnd={() => {}}
        onClear={() => {}}
      >
        <span />
      </ConstraintPill>,
    );
    expect(screen.queryByLabelText(/Clear ticker/i)).not.toBeInTheDocument();
  });

  it('renders children inside Popover.Content when isEditing=true', () => {
    render(
      <ConstraintPill
        label="holding period"
        value="Swing"
        isEditing={true}
        onEditStart={() => {}}
        onEditEnd={() => {}}
      >
        <div data-testid="popover-content">Edit form</div>
      </ConstraintPill>,
    );
    expect(screen.getByTestId('popover-content')).toBeInTheDocument();
  });
});
