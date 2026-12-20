import type { ReactNode } from 'react';

export const TAG_TONES = ['default', 'quiet', 'overdue', 'moment'] as const;
export type TagTone = (typeof TAG_TONES)[number];

const TONE_CLASSES: Record<TagTone, string> = {
  default: 'jb:text-text-secondary',
  quiet: 'jb:text-text-tertiary',
  overdue: 'jb:text-status-amber',
  moment: 'jb:text-accent-moment',
};

export interface TagProps {
  tone?: TagTone;
  children: ReactNode;
  className?: string;
}

export function Tag({ tone = 'default', children, className }: TagProps) {
  return (
    <span
      className={[
        'jb:inline-flex jb:items-center jb:gap-(--jb-inline-icon) jb:py-2',
        'jb:text-xs jb:font-medium jb:whitespace-nowrap',
        TONE_CLASSES[tone],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {tone === 'overdue' ? (
        <span
          aria-hidden="true"
          className="jb:block jb:size-6 jb:shrink-0 jb:rounded-pill jb:bg-current"
        />
      ) : null}
      {children}
    </span>
  );
}
