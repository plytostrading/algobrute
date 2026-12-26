import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  DEFAULT_SCENARIO_STATE,
  EquityReportScenarioProvider,
  GlossaryTerm,
} from '@/components/equity-report/EditorialPrimitives';
import { GlossaryDrawer } from '@/components/equity-report/GlossaryDrawer';
import { GLOSSARY_TERMS } from '@/lib/equityReportAnalytics';

describe('GlossaryTerm 4-part concept overlay & GlossaryDrawer (v10.3)', () => {
  it('opens 4-part concept overlay on hover and click, wires Open in Glossary, and closes on Escape', async () => {
    const user = userEvent.setup();
    const openGlossary = vi.fn();

    const { container } = render(
      <EquityReportScenarioProvider
        value={{
          scenario: DEFAULT_SCENARIO_STATE,
          isModified: false,
          defaultTrialsN: 13,
          setScenario: vi.fn(),
          resetScenario: vi.fn(),
          evidenceMode: false,
          openGlossary,
        }}
      >
        <p>
          Inspect{' '}
          <GlossaryTerm
            termKey="dsr"
            label="Deflated Sharpe Ratio (DSR)"
            liveValue="0.614"
          />
        </p>
      </EquityReportScenarioProvider>,
    );

    const trigger = screen.getByRole('button', {
      name: /Explain Deflated Sharpe Ratio \(DSR\)/i,
    });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');

    // Hover opens the 4-part overlay
    fireEvent.mouseEnter(trigger.parentElement!);
    const dialog = screen.getByRole('dialog', { name: /Deflated Sharpe Ratio \(DSR\)/i });
    expect(dialog).toBeInTheDocument();
    expect(dialog.className).toContain('max-h-[calc(100vh-24px)]');
    expect(dialog.className).toContain('overflow-y-auto');
    expect(dialog.textContent).toContain('What it is');
    expect(dialog.textContent).toContain('Why it matters');
    expect(dialog.textContent).toContain('How it is used');
    expect(dialog.textContent).toContain('How it affects your decision');
    expect(dialog.textContent).toContain('0.614');

    // Warm Paper discipline inside popover
    expect(container.innerHTML).not.toContain('rounded-full');
    expect(container.innerHTML).not.toContain('border-l-4');
    expect(container.innerHTML).not.toContain('border-l-[3px]');

    // Open in Glossary button routes the exact key and closes the overlay
    await user.click(screen.getByRole('button', { name: /Open in Glossary →/i }));
    expect(openGlossary).toHaveBeenCalledWith('dsr');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Click pins open; moving focus inside popover and hitting Escape restores focus to trigger
    await user.click(trigger);
    const closeBtn = screen.getByRole('button', {
      name: /Close Deflated Sharpe Ratio \(DSR\) definition/i,
    });
    closeBtn.focus();
    expect(document.activeElement).toBe(closeBtn);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);

    // Close button × also restores focus to trigger
    await user.click(trigger);
    await user.click(
      screen.getByRole('button', {
        name: /Close Deflated Sharpe Ratio \(DSR\) definition/i,
      }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it('renders all 51 glossary entries with modal dialog semantics, category aria-pressed, search, highlight, and focus restoration', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onJumpToChapter = vi.fn();

    const { rerender } = render(
      <>
        <button type="button">Launch Glossary</button>
        <GlossaryDrawer
          open={false}
          onOpenChange={onOpenChange}
          onJumpToChapter={onJumpToChapter}
          focusTermKey={null}
        />
      </>,
    );

    const launchBtn = screen.getByRole('button', { name: 'Launch Glossary' });
    launchBtn.focus();
    expect(document.activeElement).toBe(launchBtn);

    rerender(
      <>
        <button type="button">Launch Glossary</button>
        <GlossaryDrawer
          open
          onOpenChange={onOpenChange}
          onJumpToChapter={onJumpToChapter}
          focusTermKey={null}
        />
      </>,
    );

    const drawerEl = screen.getByTestId('glossary-drawer');
    expect(drawerEl).toHaveAttribute('role', 'dialog');
    expect(drawerEl).toHaveAttribute('aria-modal', 'true');

    expect(screen.getByTestId('glossary-entry-list').children).toHaveLength(
      GLOSSARY_TERMS.length,
    );
    expect(screen.getByRole('button', { name: 'All (51)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const weatherBtn = screen.getByRole('button', { name: 'Market Weather (6)' });
    expect(weatherBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Returns & Risk (12)' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Statistical Proof (13)' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Execution & Costs (10)' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Sizing & Live Bot (10)' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    // Category filter narrows to exact count and flips aria-pressed
    await user.click(weatherBtn);
    expect(weatherBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All (51)' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByTestId('glossary-entry-list').children).toHaveLength(6);

    // Live search matches across abbreviations & 4-part prose
    await user.click(screen.getByRole('button', { name: 'All (51)' }));
    const searchInput = screen.getByLabelText('Search glossary concepts');
    await user.type(searchInput, 'basis points');
    expect(screen.getByText('Basis Points (bps)')).toBeInTheDocument();

    // Re-opening with a focusTermKey outside the current search resets filters and highlights target
    rerender(
      <>
        <button type="button">Launch Glossary</button>
        <GlossaryDrawer
          open
          onOpenChange={onOpenChange}
          onJumpToChapter={onJumpToChapter}
          focusTermKey="cusum"
        />
      </>,
    );
    expect(searchInput).toHaveValue('');
    expect(screen.getByTestId('glossary-entry-list').children).toHaveLength(51);
    const cusumArticle = document.getElementById('glossary-entry-cusum');
    expect(cusumArticle).not.toBeNull();
    expect(cusumArticle).toHaveAttribute('data-highlighted', 'true');

    // Escape invokes onOpenChange(false); closing restores focus to previously focused button
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    rerender(
      <>
        <button type="button">Launch Glossary</button>
        <GlossaryDrawer
          open={false}
          onOpenChange={onOpenChange}
          onJumpToChapter={onJumpToChapter}
          focusTermKey={null}
        />
      </>,
    );
    expect(document.activeElement).toBe(launchBtn);

    // Reopen and verify Jump to Chapter navigates cleanly and closes drawer
    onOpenChange.mockClear();
    rerender(
      <>
        <button type="button">Launch Glossary</button>
        <GlossaryDrawer
          open
          onOpenChange={onOpenChange}
          onJumpToChapter={onJumpToChapter}
          focusTermKey={null}
        />
      </>,
    );
    const jumpButtons = screen.getAllByRole('button', { name: /Jump to Ch\./i });
    await user.click(jumpButtons[0]);
    expect(onJumpToChapter).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
