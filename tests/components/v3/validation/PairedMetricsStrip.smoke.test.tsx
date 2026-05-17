import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ValidationReplayProvider } from '@/contexts/ValidationReplayContext';
import { generateMockReplay } from '@/lib/validation-mock-data';
import { PairedMetricsStrip } from '@/components/v3/validation/PairedMetricsStrip';
import type { ReactNode } from 'react';

const REPLAY = generateMockReplay('p-metrics');

function withProvider(node: ReactNode) {
  return <ValidationReplayProvider replay={REPLAY}>{node}</ValidationReplayProvider>;
}

describe('PairedMetricsStrip smoke', () => {
  it('renders at least 6 KPI labels', () => {
    render(withProvider(<PairedMetricsStrip />));
    expect(screen.getByText(/sharpe/i)).toBeInTheDocument();
    expect(screen.getByText(/win rate/i)).toBeInTheDocument();
    expect(screen.getByText(/max dd/i)).toBeInTheDocument();
    expect(screen.getByText(/trades/i)).toBeInTheDocument();
    expect(screen.getByText(/avg hold/i)).toBeInTheDocument();
    expect(screen.getByText(/drift/i)).toBeInTheDocument();
  });
});
