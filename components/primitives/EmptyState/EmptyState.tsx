import type { HTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from '../Icon/Icon';
import type { SectionHeading } from '../Section';

export const EMPTY_STATE_KINDS = ['section', 'gone'] as const;
export type EmptyStateKind = (typeof EMPTY_STATE_KINDS)[number];

export interface EmptyStateProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children' | 'title'> {
  /** Section states sit inside a panel; gone is a full-page closed job (h1). */
  kind?: EmptyStateKind;
  /** Decorative 32 px icon name. */
  icon?: IconName;
  title: ReactNode;
  description?: ReactNode;
  /** Actions in reading order: secondary first, primary last. */
  actions?: ReactNode;
  /** Heading element; defaults to h3 for section and h1 for gone. */
  as?: SectionHeading;
  className?: string;
}

export function EmptyState({
  kind = 'section',
  icon,
  title,
  description,
  actions,
  as,
  className,
  ...rest
}: EmptyStateProps) {
  const Heading = as ?? (kind === 'gone' ? 'h1' : 'h3');

  return (
    <div
      data-empty-state=""
      data-kind={kind}
      {...rest}
      className={[
        'jb:mx-auto jb:my-48 jb:flex jb:w-full jb:max-w-(--jb-empty-width)',
        'jb:flex-col jb:items-center jb:gap-(--jb-stack-related) jb:text-center',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {icon ? (
        <span
          aria-hidden="true"
          data-empty-icon=""
          className="jb:mb-4 jb:inline-flex jb:shrink-0 jb:text-text-placeholder"
        >
          <Icon name={icon} size={32} />
        </span>
      ) : null}
      <Heading className="jb:m-[0px] jb:text-section jb:font-medium jb:text-text-primary">
        {title}
      </Heading>
      {description ? (
        <p className="jb:m-[0px] jb:text-ui jb:text-text-secondary">{description}</p>
      ) : null}
      {actions ? (
        <div
          data-empty-actions=""
          className="jb:mt-8 jb:flex jb:flex-wrap jb:items-center jb:justify-center jb:gap-(--jb-stack-related)"
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}
