import type { HTMLAttributes, ReactNode } from 'react';
import { Surface } from '../Surface';

export const PAGE_WIDTHS = ['full', 'reading'] as const;
export type PageWidth = (typeof PAGE_WIDTHS)[number];

export interface PageProps
  extends Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'> {
  /** Full available width, or the 640 px reading measure centered in the frame. */
  width?: PageWidth;
  className?: string;
  children?: ReactNode;
}

export function Page({ width = 'full', className, children, ...rest }: PageProps) {
  return (
    <main
      data-page=""
      data-width={width}
      {...rest}
      className={[
        'jb:w-full',
        width === 'reading' ? 'jb:mx-auto jb:max-w-(--jb-measure-reading)' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Surface
        tone="raised"
        className={[
          'jb:min-h-[calc(100vh-var(--jb-header-height)-var(--jb-page-top))]',
          'jb:max-[760px]:min-h-[0px] jb:max-[760px]:rounded-[0px] jb:max-[760px]:[box-shadow:none]',
          'jb:pt-(--jb-page-top) jb:px-(--jb-page-gutter) jb:pb-32',
        ].join(' ')}
      >
        {children}
      </Surface>
    </main>
  );
}
