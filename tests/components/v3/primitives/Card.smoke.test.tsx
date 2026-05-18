import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { V3Card, V3CardHead, V3CardBody } from '@/components/v3/primitives/Card';

describe('V3Card primitives smoke', () => {
  it('V3Card renders with v3-card className', () => {
    const { container } = render(<V3Card>hi</V3Card>);
    const el = container.firstChild as HTMLElement;
    expect(el).toBeTruthy();
    expect(el.className).toContain('v3-card');
  });

  it('V3Card with dense prop adds dense class', () => {
    const { container } = render(<V3Card dense>hi</V3Card>);
    const el = container.firstChild as HTMLElement;
    expect(el.className).toContain('dense');
  });

  it('V3CardHead renders as <header> with v3-card-head', () => {
    const { container } = render(<V3CardHead>title</V3CardHead>);
    const el = container.firstChild as HTMLElement;
    expect(el.tagName).toBe('HEADER');
    expect(el.className).toContain('v3-card-head');
  });

  it('V3CardBody renders with v3-card-body', () => {
    const { container } = render(<V3CardBody>body</V3CardBody>);
    const el = container.firstChild as HTMLElement;
    expect(el.className).toContain('v3-card-body');
  });
});
