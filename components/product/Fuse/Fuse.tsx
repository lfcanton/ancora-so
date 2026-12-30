import type { CSSProperties, ReactNode } from 'react';

export const FUSE_VARIANTS = ['column', 'receipt'] as const;
export type FuseVariant = (typeof FUSE_VARIANTS)[number];

export const FUSE_TONES = ['default', 'best', 'late'] as const;
export type FuseTone = (typeof FUSE_TONES)[number];

export interface FuseProps {
  /**
   * Age since the last healthy check, in hours (fractions are allowed:
   * 10 minutes is 10 / 60). Null or omitted renders the SSR fallback.
   * Fuse is pure: no clock or Date is read here; callers pass the age.
   */
  age?: number | null;
  /** Column: "{age} ago" under the Checked header. Receipt: "checked {age} ago". */
  variant?: FuseVariant;
  /**
   * Absolute time label used instead of a relative age when `age` is not
   * available (SSR fallback), for example "Dec 20, 10:42 UTC". Never relative.
   */
  fallback?: string;
  /**
   * Receipt only: inline text that follows the age before the bar line, for
   * example " at Lever". It stays part of the receipt sentence, so the words
   * around the Fuse read as one inline run with ordinary spaces.
   */
  suffix?: ReactNode;
  className?: string;
}

const HOURS_TO_FULL_BAR = 8;

/** Prototype age formatting: "10 min", "3 h", "7 h", then days. */
export function formatFuseAge(ageHours: number): string {
  if (!Number.isFinite(ageHours)) return '';
  const hours = Math.max(0, ageHours);
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.ceil(hours)} h`;
  return `${Math.round(hours / 24)} d`;
}

export function fuseTone(ageHours: number): FuseTone {
  if (ageHours < 1) return 'best';
  if (ageHours > 6) return 'late';
  return 'default';
}

const TEXT_TONE_CLASSES: Record<FuseTone, string> = {
  default: 'jb:text-text-secondary',
  best: 'jb:text-accent-moment',
  late: 'jb:text-status-amber',
};

const FILL_TONE_CLASSES: Record<FuseTone, string> = {
  default: 'jb:bg-freshness-fill',
  best: 'jb:bg-accent-moment',
  late: 'jb:bg-status-amber',
};

export function Fuse({
  age,
  variant = 'column',
  fallback = '',
  suffix,
  className,
}: FuseProps) {
  const hasAge = typeof age === 'number' && Number.isFinite(age);
  const tone: FuseTone = hasAge ? fuseTone(age as number) : 'default';
  const ageLabel = hasAge ? `${formatFuseAge(age as number)} ago` : fallback;
  const ratio = hasAge
    ? Math.min(Math.max(age as number, 0) / HOURS_TO_FULL_BAR, 1)
    : 0;
  const fillStyle = { '--jb-fuse-ratio': String(ratio) } as CSSProperties;
  const isReceipt = variant === 'receipt';

  // The receipt has no column header, so it keeps the visible "checked"
  // prefix. The column layout relies on JobRow's one sr-only "Checked: "
  // prefix, so a screen reader hears "Checked: 5 h ago" once, not twice.
  const prefix = isReceipt ? (
    <span data-fuse-prefix="">checked </span>
  ) : null;

  const bar = (
    <span
      data-fuse-bar=""
      data-fuse-label={isReceipt ? ageLabel : undefined}
      aria-hidden="true"
      className={[
        'jb:block jb:h-[calc(var(--jb-spacing-6)/2)] jb:overflow-hidden jb:rounded-pill jb:bg-surface-well',
        isReceipt ? '' : 'jb:w-full',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span
        data-fuse-fill=""
        style={fillStyle}
        className={[
          'jb:block jb:h-full jb:rounded-pill jb:w-[calc(var(--jb-fuse-ratio,0)*100%)]',
          FILL_TONE_CLASSES[tone],
        ].join(' ')}
      />
    </span>
  );

  return (
    <span
      data-fuse={variant}
      data-fuse-tone={tone}
      className={[
        isReceipt
          ? 'jb:contents'
          : 'jb:inline-grid jb:w-max jb:justify-items-stretch jb:gap-(--jb-inline-icon)',
        'jb:text-button-label jb:tabular-nums',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span
        data-fuse-text=""
        className={[
          'jb:whitespace-nowrap',
          isReceipt ? 'jb:text-left' : 'jb:text-right',
          TEXT_TONE_CLASSES[tone],
        ].join(' ')}
      >
        {prefix}
        <span data-fuse-age="">{ageLabel}</span>
      </span>
      {isReceipt ? (
        <>
          {suffix}
          <span
            data-fuse-bar-line=""
            aria-hidden="true"
            className="jb:mt-(--jb-inline-icon) jb:flex jb:w-full jb:items-center"
          >
            {bar}
          </span>
        </>
      ) : (
        bar
      )}
    </span>
  );
}
