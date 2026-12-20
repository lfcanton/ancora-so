'use client';

import { useState } from 'react';

export const MARK_OF = ['source', 'initial', 'status'] as const;
export type MarkOf = (typeof MARK_OF)[number];

export const MARK_SIZES = [16, 24, 32, 44] as const;
export type MarkSize = (typeof MARK_SIZES)[number];

export const MARK_STATUSES = ['fresh', 'delayed', 'closed', 'checking'] as const;
export type MarkStatus = (typeof MARK_STATUSES)[number];

const SIZE_CLASSES: Record<MarkSize, string> = {
  16: 'jb:size-16',
  24: 'jb:size-24',
  32: 'jb:size-32',
  // 44 is the shared header/list touch value; the Mark scale has no role of its own.
  44: 'jb:size-(--jb-row-height-list)',
};

const INITIAL_TYPE_CLASSES: Record<MarkSize, string> = {
  16: 'jb:text-xs',
  24: 'jb:text-xs',
  32: 'jb:text-button-label',
  44: 'jb:text-ui',
};

const STATUS_DOT_CLASSES: Record<MarkStatus, string> = {
  fresh: 'jb:bg-status-green',
  delayed: 'jb:bg-status-amber',
  closed: 'jb:bg-status-error',
  // Hollow ring, as the prototype's checking dot.
  checking: 'jb:bg-transparent jb:ring-1 jb:ring-text-tertiary jb:ring-inset',
};

const LOGO_BASE =
  'jb:inline-grid jb:shrink-0 jb:place-items-center jb:overflow-hidden jb:bg-surface-well jb:font-medium jb:text-text-secondary jb:ring-1 jb:ring-border-hairline';

/** Initials for a company name: one letter at 16/24 and two at 32/44. */
export function markInitials(name: string, size: MarkSize): string {
  const count = size >= 32 ? 2 : 1;
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) {
    return Array.from(words[0]).slice(0, count).join('').toUpperCase();
  }
  return words
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .slice(0, count)
    .toUpperCase();
}

type MarkBaseProps = {
  size?: MarkSize;
  className?: string;
};

export type MarkProps =
  | (MarkBaseProps & { of: 'source'; src?: string; name: string })
  | (MarkBaseProps & { of: 'initial'; name: string })
  | (MarkBaseProps & { of: 'status'; status: MarkStatus });

const RADIUS_STYLE = { borderRadius: '22%' } as const;

export function Mark(props: MarkProps) {
  const { size = 24, className } = props;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (props.of === 'status') {
    const dotClass = STATUS_DOT_CLASSES[props.status];
    return (
      <span
        data-mark=""
        data-mark-of="status"
        data-mark-size={size}
        data-mark-status={props.status}
        aria-hidden="true"
        className={[
          'jb:inline-flex jb:shrink-0 jb:items-center jb:justify-center',
          SIZE_CLASSES[size],
          className,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <span
          data-mark-dot=""
          className={['jb:block jb:size-6 jb:rounded-pill', dotClass].join(' ')}
        />
      </span>
    );
  }

  const isSource = props.of === 'source';
  const src = isSource ? props.src : undefined;
  const showImage = Boolean(src) && failedSrc !== src;

  return (
    <span
      data-mark=""
      data-mark-of={isSource ? 'source' : 'initial'}
      data-mark-size={size}
      data-mark-fallback={isSource && !showImage ? 'true' : undefined}
      aria-hidden="true"
      style={RADIUS_STYLE}
      className={[
        LOGO_BASE,
        SIZE_CLASSES[size],
        !showImage ? INITIAL_TYPE_CLASSES[size] : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          aria-hidden="true"
          draggable={false}
          data-mark-image=""
          onError={() => setFailedSrc(src ?? null)}
          className="jb:block jb:size-full jb:object-cover"
        />
      ) : (
        <span data-mark-initials="" className="jb:leading-none">
          {markInitials(props.name, size)}
        </span>
      )}
    </span>
  );
}
