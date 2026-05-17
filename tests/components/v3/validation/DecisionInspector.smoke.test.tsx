import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ValidationReplayProvider } from '@/contexts/ValidationReplayContext';
import { generateMockReplay } from '@/lib/validation-mock-data';
import { DecisionInspector } from '@/components/v3/validation/DecisionInspector';
import type { ReactNode } from 'react';

const REPLAY = generateMockReplay('p-decision');

function withProvider(node: ReactNode) {
  return <ValidationReplayProvider replay={REPLAY}>{node}</ValidationReplayProvider>;
}

describe('DecisionInspector smoke', () => {
  it('renders the current regime label', () => {
    render(withProvider(<DecisionInspector />));
    // day 0's regime label should appear in the rendered DOM
    expect(screen.getByText(REPLAY.days[0].regime_label)).toBeInTheDocument();
  });

  it('renders the four labelled fields', () => {
    render(withProvider(<DecisionInspector />));
    expect(screen.getByText(/regime/i)).toBeInTheDocument();
    expect(screen.getByText(/kelly fraction/i)).toBeInTheDocument();
    expect(screen.getByText(/stop/i)).toBeInTheDocument();
    expect(screen.getByText(/sizing/i)).toBeInTheDocument();
  });
});
