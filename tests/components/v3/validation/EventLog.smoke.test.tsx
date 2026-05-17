import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ValidationReplayProvider } from '@/contexts/ValidationReplayContext';
import { generateMockReplay } from '@/lib/validation-mock-data';
import { EventLog } from '@/components/v3/validation/EventLog';
import type { ReactNode } from 'react';

const REPLAY = generateMockReplay('p-events');

function withProvider(node: ReactNode) {
  return <ValidationReplayProvider replay={REPLAY}>{node}</ValidationReplayProvider>;
}

describe('EventLog smoke', () => {
  it('renders at least 5 event buttons (transitions + entries/exits)', () => {
    render(withProvider(<EventLog />));
    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBeGreaterThanOrEqual(5);
  });
});
