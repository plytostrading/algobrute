import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  LoadingFrame,
  ErrorFrame,
  NotYetValidatedFrame,
} from '@/components/v3/validation/PageFrames';

describe('PageFrames smoke', () => {
  it('LoadingFrame renders', () => {
    render(<LoadingFrame />);
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
  });
  it('ErrorFrame renders the error message', () => {
    render(<ErrorFrame error={new Error('boom')} />);
    expect(screen.getByText(/boom/)).toBeInTheDocument();
  });
  it('NotYetValidatedFrame renders the empty-state message', () => {
    render(<NotYetValidatedFrame passportId="pid-1" />);
    expect(screen.getByText(/has not yet been validated/i)).toBeInTheDocument();
  });
});
