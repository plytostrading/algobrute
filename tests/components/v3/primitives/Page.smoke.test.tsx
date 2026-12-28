import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { V3Page } from '@/components/v3/primitives/Page';

describe('V3Page smoke', () => {
  it('renders with v3-page className', () => {
    const { container } = render(<V3Page>content</V3Page>);
    const el = container.firstChild as HTMLElement;
    expect(el.className).toContain('v3-page');
  });

  it('preserves children', () => {
    const { getByText } = render(
      <V3Page>
        <span>hello</span>
      </V3Page>,
    );
    expect(getByText('hello')).toBeInTheDocument();
  });

  it('appends extra className when provided', () => {
    const { container } = render(<V3Page className="extra">x</V3Page>);
    const el = container.firstChild as HTMLElement;
    expect(el.className).toContain('extra');
  });
});
