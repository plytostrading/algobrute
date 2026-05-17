import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ValidationReplayProvider } from '@/contexts/ValidationReplayContext';
import { generateMockReplay } from '@/lib/validation-mock-data';
import { ReliabilityScaleBar } from '@/components/v3/validation/ReliabilityScaleBar';
import type { ReactNode } from 'react';

const REPLAY = generateMockReplay('p-reliability');

function withProvider(node: ReactNode) {
  return <ValidationReplayProvider replay={REPLAY}>{node}</ValidationReplayProvider>;
}

describe('ReliabilityScaleBar smoke', () => {
  it('renders the numeric reliability score', () => {
    render(withProvider(<ReliabilityScaleBar />));
    const score = REPLAY.reliability_score.toFixed(2);
    expect(screen.getByText(score)).toBeInTheDocument();
  });
});
