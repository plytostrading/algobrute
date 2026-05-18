import type { ReactNode } from 'react';

interface V3SectionHeaderProps {
  eyebrow?: string;
  title: string;
  sub?: string;
  right?: ReactNode;
}

export function V3SectionHeader({ eyebrow, title, sub, right }: V3SectionHeaderProps) {
  return (
    <div className="v3-section-head">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h2 className="v3-h2">{title}</h2>
        {sub && <div className="v3-h2-sub">{sub}</div>}
      </div>
      {right && <div className="v3-toolbar">{right}</div>}
    </div>
  );
}
