import type { ReactNode } from 'react';

export function V3Page({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`v3-page${className ? ` ${className}` : ''}`}>{children}</div>;
}
