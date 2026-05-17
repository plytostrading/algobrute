import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ValidationReplayProvider } from '@/contexts/ValidationReplayContext';
import { generateMockReplay } from '@/lib/validation-mock-data';
import { Scrubber } from '@/components/v3/validation/Scrubber';
import type { ReactNode } from 'react';

const REPLAY = generateMockReplay('p-scrubber');

function withProvider(node: ReactNode) {
  return <ValidationReplayProvider replay={REPLAY}>{node}</ValidationReplayProvider>;
}

describe('Scrubber smoke', () => {
  it('renders a range input at position 0', () => {
    render(withProvider(<Scrubber />));
    const slider = screen.getByRole('slider');
    expect(slider).toHaveValue('0');
  });

  it('updates position when user drags', async () => {
    const user = userEvent.setup();
    render(withProvider(<Scrubber />));
    const slider = screen.getByRole('slider') as HTMLInputElement;
    await user.click(slider);
    await user.keyboard('{ArrowRight>5/}');
    expect(Number(slider.value)).toBeGreaterThan(0);
  });
});
