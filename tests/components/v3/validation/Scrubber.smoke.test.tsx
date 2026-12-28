import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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

  it('updates position when slider value changes', () => {
    // jsdom doesn't simulate range-input keyboard stepping, so we test
    // the change handler directly via fireEvent.change — same essential
    // behavior (slider → setScrubberPos → re-render).
    render(withProvider(<Scrubber />));
    const slider = screen.getByRole('slider') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '42' } });
    expect(Number(slider.value)).toBe(42);
  });
});
