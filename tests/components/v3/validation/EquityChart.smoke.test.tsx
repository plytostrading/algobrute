import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { ValidationReplayProvider } from '@/contexts/ValidationReplayContext';
import { generateMockReplay } from '@/lib/validation-mock-data';
import { EquityChart } from '@/components/v3/validation/EquityChart';
import type { ReactNode } from 'react';

const REPLAY = generateMockReplay('p-equity');

function withProvider(node: ReactNode) {
  return <ValidationReplayProvider replay={REPLAY}>{node}</ValidationReplayProvider>;
}

describe('EquityChart smoke', () => {
  it('renders an SVG with at least one path (strategy line)', () => {
    const { container } = render(withProvider(<EquityChart />));
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg!.querySelectorAll('path').length).toBeGreaterThan(0);
  });
});
