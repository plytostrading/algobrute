/**
 * Slice C.2 v2 Task 5.2 — DReasoning collapsible component tests.
 *
 * Verifies the Radix Collapsible that hides/shows the extended-thinking
 * ``reasoning`` string emitted by ``agent_response`` events.  When
 * ``reasoning`` is ``null`` the component renders nothing; otherwise it
 * surfaces a "Show reasoning" trigger that toggles an inline panel
 * containing the full text (whitespace preserved).
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DReasoning } from '@/components/originate/DReasoning';

describe('DReasoning', () => {
  it('renders nothing when reasoning is null', () => {
    const { container } = render(<DReasoning reasoning={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders collapsed by default when reasoning is set', () => {
    render(<DReasoning reasoning="my reasoning here" />);
    expect(screen.getByText('Show reasoning')).toBeInTheDocument();
    expect(screen.queryByText('my reasoning here')).not.toBeInTheDocument();
  });

  it('expands on click; shows full content', async () => {
    const user = userEvent.setup();
    render(<DReasoning reasoning="step-by-step thinking..." />);
    await user.click(
      screen.getByRole('button', { name: /show reasoning/i }),
    );
    expect(screen.getByText('step-by-step thinking...')).toBeInTheDocument();
    expect(screen.getByText('Hide reasoning')).toBeInTheDocument();
  });

  it('preserves whitespace (newlines render via whitespace-pre-wrap)', async () => {
    const user = userEvent.setup();
    render(<DReasoning reasoning={'line1\n\nline2'} />);
    await user.click(
      screen.getByRole('button', { name: /show reasoning/i }),
    );
    const content = screen.getByTestId('d-reasoning-content');
    expect(content.textContent).toContain('line1');
    expect(content.textContent).toContain('line2');
    expect(content.className).toContain('whitespace-pre-wrap');
  });

  it('toggles back to collapsed on second click', async () => {
    const user = userEvent.setup();
    render(<DReasoning reasoning="content" />);
    await user.click(
      screen.getByRole('button', { name: /show reasoning/i }),
    );
    expect(screen.getByText('Hide reasoning')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: /hide reasoning/i }),
    );
    expect(screen.getByText('Show reasoning')).toBeInTheDocument();
  });
});
