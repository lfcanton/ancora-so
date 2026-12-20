import type { ReactNode } from 'react';

export interface CountProps {
  as?: 'number' | 'dot';
  /** Optional screen-reader text: labels a dot, or qualifies a number ("Roles 27"). */
  label?: string;
  children?: ReactNode;
  className?: string;
}

export function Count({ as = 'number', label, children, className }: CountProps) {
  if (as === 'dot') {
    return (
      <span
        className={[
          'jb:inline-flex jb:items-center jb:justify-center jb:text-text-tertiary',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        aria-hidden={label ? undefined : true}
      >
        <span
          aria-hidden="true"
          className="jb:block jb:size-6 jb:shrink-0 jb:rounded-pill jb:bg-current"
        />
        {label ? <span className="jb:sr-only">{label}</span> : null}
      </span>
    );
  }

  return (
    <span
      className={['jb:tabular-nums jb:text-text-tertiary', className]
        .filter(Boolean)
        .join(' ')}
    >
      {label ? <span className="jb:sr-only">{label} </span> : null}
      {children}
    </span>
  );
}
