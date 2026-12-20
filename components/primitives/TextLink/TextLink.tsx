import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { Icon } from '../Icon/Icon';
import { FOCUS_VISIBLE_RING } from '../focusRing';

export interface TextLinkProps
  extends Omit<
    AnchorHTMLAttributes<HTMLAnchorElement>,
    'href' | 'className' | 'children' | 'rel' | 'target'
  > {
  href: string;
  /** Outward link: adds the ↗ icon, target="_blank" and rel="noopener noreferrer". */
  leaves?: boolean;
  children: ReactNode;
  className?: string;
  rel?: string;
  target?: string;
}

export function TextLink({
  href,
  leaves = false,
  children,
  className,
  rel,
  target,
  ...rest
}: TextLinkProps) {
  const relTokens = (rel ?? '')
    .split(/\s+/)
    .filter(Boolean);
  const resolvedRel = leaves
    ? Array.from(new Set([...relTokens, 'noopener', 'noreferrer'])).join(' ')
    : rel;
  const resolvedTarget = leaves ? '_blank' : target;

  return (
    <a
      href={href}
      target={resolvedTarget}
      rel={resolvedRel}
      {...rest}
      className={[
        'jb:relative jb:inline jb:text-link jb:underline jb:underline-offset-4',
        FOCUS_VISIBLE_RING,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
      {leaves ? (
        <>
          <span className="jb:sr-only"> (opens in a new tab)</span>
          <span className="jb:ml-2 jb:inline-block jb:align-middle">
            <Icon name="arrow-up-right" size={12} />
          </span>
        </>
      ) : null}
    </a>
  );
}
