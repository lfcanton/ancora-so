import type { HTMLAttributes, ReactNode } from 'react';

export const LINE_TONES = ['quiet', 'notice'] as const;
export type LineTone = (typeof LINE_TONES)[number];

export interface LineProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children'> {
  tone?: LineTone;
  /** Optional leading slot rendered before the sentence (after the notice dot). */
  mark?: ReactNode;
  /** Optional trailing slot aligned to the end of the line. */
  action?: ReactNode;
  /** Allow the sentence to wrap instead of staying on one line. */
  wraps?: boolean;
  children: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<LineTone, string> = {
  quiet: 'jb:text-text-secondary',
  notice:
    'jb:rounded-row jb:bg-transparent jb:px-12 jb:py-8 jb:text-text-secondary jb:ring-1 jb:ring-border-hairline',
};

export function Line({
  tone = 'quiet',
  mark,
  action,
  wraps = false,
  children,
  className,
  ...rest
}: LineProps) {
  const classes = [
    'jb:flex jb:min-w-[0px] jb:gap-(--jb-inline-icon)',
    wraps ? 'jb:items-start' : 'jb:items-center',
    'jb:text-button-label',
    TONE_CLASSES[tone],
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div data-line="" data-tone={tone} {...rest} className={classes}>
      {tone === 'notice' ? (
        <span
          aria-hidden="true"
          className="jb:flex jb:h-(--jb-text-button-label--line-height) jb:shrink-0 jb:items-center"
        >
          <span
            aria-hidden="true"
            data-line-dot=""
            className="jb:block jb:size-6 jb:shrink-0 jb:rounded-pill jb:bg-status-amber"
          />
        </span>
      ) : null}
      {mark ? (
        <span
          data-line-mark=""
          className="jb:inline-flex jb:h-(--jb-text-button-label--line-height) jb:shrink-0 jb:items-center"
        >
          {mark}
        </span>
      ) : null}
      <span
        data-line-text=""
        className={[
          'jb:min-w-[0px] jb:flex-1',
          wraps ? '' : 'jb:whitespace-nowrap',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {children}
      </span>
      {action ? (
        <span
          data-line-action=""
          className="jb:inline-flex jb:shrink-0 jb:items-center"
        >
          {action}
        </span>
      ) : null}
    </div>
  );
}
