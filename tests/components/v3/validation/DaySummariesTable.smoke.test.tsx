import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { ValidationReplayProvider } from '@/contexts/ValidationReplayContext';
import { generateMockReplay } from '@/lib/validation-mock-data';
import { DaySummariesTable } from '@/components/v3/validation/DaySummariesTable';
import type { ReactNode } from 'react';

const REPLAY = generateMockReplay('p-days');

function withProvider(node: ReactNode) {
  return <ValidationReplayProvider replay={REPLAY}>{node}</ValidationReplayProvider>;
}

describe('DaySummariesTable smoke', () => {
  it('renders 150 data rows', () => {
    const { container } = render(withProvider(<DaySummariesTable />));
    const tbody = container.querySelector('tbody');
    expect(tbody).not.toBeNull();
    expect(tbody!.querySelectorAll('tr').length).toBe(150);
  });
});
