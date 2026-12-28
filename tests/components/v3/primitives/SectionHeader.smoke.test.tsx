import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { V3SectionHeader } from '@/components/v3/primitives/SectionHeader';

describe('V3SectionHeader smoke', () => {
  it('renders title in an h2.v3-h2', () => {
    render(<V3SectionHeader title="My Title" />);
    const h2 = screen.getByText('My Title');
    expect(h2.tagName).toBe('H2');
    expect(h2.className).toContain('v3-h2');
  });

  it('renders eyebrow when provided', () => {
    render(<V3SectionHeader eyebrow="01 — Section" title="t" />);
    expect(screen.getByText('01 — Section')).toBeInTheDocument();
  });

  it('renders sub when provided', () => {
    render(<V3SectionHeader title="t" sub="subtitle text" />);
    expect(screen.getByText('subtitle text')).toBeInTheDocument();
  });

  it('renders right slot when provided', () => {
    render(<V3SectionHeader title="t" right={<span>right-content</span>} />);
    expect(screen.getByText('right-content')).toBeInTheDocument();
  });
});
