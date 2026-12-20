import type { ReactNode } from 'react';
import { Surface } from '../../primitives/Surface';

export interface FactItem {
  label: string;
  value?: ReactNode | null;
}

export interface FactListProps {
  items: readonly FactItem[];
  /** Copy for a missing value; muted text, never blank (AC-D5, AC-K11). */
  emptyLabel?: string;
  className?: string;
}

function isAbsent(value: ReactNode | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length === 0 || trimmed === 'Not stated';
  }
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

const CELL_CLASSES =
  'jb:min-w-[0px] jb:break-words jb:py-(--jb-stack-related) jb:px-(--jb-inset-card) jb:text-button-label';

const DIVIDER_CLASSES =
  'jb:[box-shadow:inset_0_calc(var(--jb-spacing-2)/2)_0_0_var(--jb-color-divider)]';

/**
 * AC-K11: a hairline card of label/value pairs with a semantic <dl>. The hairline
 * ring is Surface's shadow (no layout pixel); row dividers are 1 px inset
 * shadows, so they never add a pixel either.
 */
export function FactList({
  items,
  emptyLabel = 'Not stated',
  className,
}: FactListProps) {
  return (
    <Surface
      tone="raised"
      as="dl"
      data-fact-list=""
      className={[
        'jb:m-[0px] jb:grid jb:grid-cols-[minmax(0,9em)_minmax(0,1fr)] jb:overflow-hidden',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {items.map((item, index) => {
        const absent = isAbsent(item.value);
        const divider = index > 0 ? DIVIDER_CLASSES : '';
        return (
          <div key={`${item.label}-${index}`} data-fact-row="" className="jb:contents">
            <dt
              data-fact-label=""
              className={[
                CELL_CLASSES,
                'jb:text-text-secondary',
                divider,
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {item.label}
            </dt>
            <dd
              data-fact-value=""
              className={[
                CELL_CLASSES,
                absent ? 'jb:text-text-tertiary' : 'jb:text-text-primary',
                divider,
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {absent ? (
                <span data-not-stated="">{emptyLabel}</span>
              ) : (
                item.value
              )}
            </dd>
          </div>
        );
      })}
    </Surface>
  );
}
