import type { HTMLAttributes, ReactNode } from 'react';

interface V3CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  dense?: boolean;
  className?: string;
}

export function V3Card({ children, dense, className, ...rest }: V3CardProps) {
  return (
    <div className={`v3-card${dense ? ' dense' : ''}${className ? ` ${className}` : ''}`} {...rest}>
      {children}
    </div>
  );
}

export function V3CardHead({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <header className={`v3-card-head${className ? ` ${className}` : ''}`}>{children}</header>;
}

export function V3CardBody({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`v3-card-body${className ? ` ${className}` : ''}`}>{children}</div>;
}
