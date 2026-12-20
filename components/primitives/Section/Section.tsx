import type { HTMLAttributes, ReactNode } from 'react';
import { Count } from '../Count';

export const SECTION_LEVELS = ['page', 'group', 'label'] as const;
export type SectionLevel = (typeof SECTION_LEVELS)[number];

export const SECTION_HEADINGS = ['h1', 'h2', 'h3', 'h4'] as const;
export type SectionHeading = (typeof SECTION_HEADINGS)[number];

export interface SectionProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children' | 'title'> {
  level?: SectionLevel;
  title: ReactNode;
  description?: ReactNode;
  /** Rendered with the Count primitive in the heading. */
  count?: number;
  actions?: ReactNode;
  /** Quiet drops the group header's inset-row box and hairline. */
  quiet?: boolean;
  /** Heading element; defaults to h1, h2 and h3 for page, group and label. */
  as?: SectionHeading;
  className?: string;
}

const DEFAULT_HEADING: Record<SectionLevel, SectionHeading> = {
  page: 'h1',
  group: 'h2',
  label: 'h3',
};

const HEADING_CLASSES: Record<SectionLevel, string> = {
  page: 'jb:text-page-title jb:font-medium jb:text-text-primary',
  group: 'jb:text-section jb:font-medium jb:text-text-primary',
  label: 'jb:text-xs jb:font-medium jb:text-text-primary',
};

const HEADING_BASE = 'jb:m-[0px] jb:inline-flex jb:items-baseline jb:gap-(--jb-inline-icon)';

function HeadingContent({ title, count }: { title: ReactNode; count?: number }) {
  return (
    <>
      <span>{title}</span>
      {count !== undefined ? (
        <Count as="number" className="jb:font-regular">
          {count}
        </Count>
      ) : null}
    </>
  );
}

export function Section({
  level = 'group',
  title,
  description,
  count,
  actions,
  quiet = false,
  as,
  className,
  ...rest
}: SectionProps) {
  const Heading = as ?? DEFAULT_HEADING[level];
  const headingClass = [HEADING_BASE, HEADING_CLASSES[level]].join(' ');
  const actionsNode = actions ? (
    <div className="jb:ml-auto jb:flex jb:shrink-0 jb:items-center jb:gap-(--jb-stack-related)">
      {actions}
    </div>
  ) : null;

  if (level === 'page') {
    return (
      <div
        data-section="page"
        {...rest}
        className={['jb:flex jb:flex-col jb:gap-(--jb-stack-related)', className]
          .filter(Boolean)
          .join(' ')}
      >
        <div
          data-section-header=""
          className="jb:flex jb:flex-wrap jb:items-center jb:justify-between jb:gap-x-(--jb-stack-related) jb:gap-y-(--jb-inset-row)"
        >
          <Heading className={headingClass}>
            <HeadingContent title={title} count={count} />
          </Heading>
          {actionsNode}
        </div>
        {description ? (
          <p className="jb:m-[0px] jb:text-ui jb:text-text-secondary">{description}</p>
        ) : null}
      </div>
    );
  }

  if (level === 'label') {
    return (
      <div
        data-section="label"
        {...rest}
        className={className}
      >
        <div
          data-section-header=""
          className="jb:flex jb:flex-wrap jb:items-center jb:gap-x-(--jb-stack-related) jb:gap-y-(--jb-inline-pair)"
        >
          <Heading className={headingClass}>
            <HeadingContent title={title} count={count} />
          </Heading>
          {description ? (
            <p className="jb:m-[0px] jb:flex-1 jb:text-xs jb:text-text-secondary">
              {description}
            </p>
          ) : null}
          {actionsNode}
        </div>
      </div>
    );
  }

  return (
    <div
      data-section="group"
      data-quiet={quiet ? 'true' : undefined}
      {...rest}
      className={className}
    >
      <div
        data-section-header=""
        className={[
          'jb:flex jb:flex-wrap jb:items-baseline jb:gap-x-12 jb:gap-y-4',
          quiet
            ? ''
            : 'jb:[box-shadow:inset_0_calc(var(--jb-spacing-2)/-2)_0_0_var(--jb-color-divider)] jb:py-(--jb-inset-row) jb:px-(--jb-inset-card)',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <Heading className={headingClass}>
          <HeadingContent title={title} count={count} />
        </Heading>
        {description ? (
          <p className="jb:m-[0px] jb:flex-1 jb:basis-[calc(var(--jb-col-xl)+var(--jb-col-lg)+var(--jb-col-short))] jb:text-button-label jb:text-text-secondary">
            {description}
          </p>
        ) : null}
        {actionsNode}
      </div>
    </div>
  );
}
