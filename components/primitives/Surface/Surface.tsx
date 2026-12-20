import type { ElementType, HTMLAttributes, ReactNode } from 'react';

export const SURFACE_TONES = ['raised', 'well'] as const;
export type SurfaceTone = (typeof SURFACE_TONES)[number];

export interface SurfaceProps
  extends Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'> {
  /** Raised is a card on the ground (radius 12, hairline ring); well is an inset fill with no edge. */
  tone?: SurfaceTone;
  /** Selected inside a panel: fill-selected, the one selected look that never disappears on a white surface. */
  selected?: boolean;
  /** Element rendered as the surface root. */
  as?: ElementType;
  className?: string;
  children?: ReactNode;
}

const BASE = 'jb:rounded-card';

const TONE_CLASSES: Record<SurfaceTone, string> = {
  // The hairline is a ring (a box-shadow), so it never adds a layout pixel.
  raised: 'jb:bg-surface-raised jb:ring-1 jb:ring-border-hairline',
  well: 'jb:bg-surface-well',
};

export function Surface({
  tone = 'raised',
  selected = false,
  as: Component = 'div',
  className,
  children,
  ...rest
}: SurfaceProps) {
  const classes = [
    BASE,
    selected ? 'jb:bg-fill-selected' : TONE_CLASSES[tone],
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Component
      data-surface=""
      data-tone={tone}
      data-selected={selected ? 'true' : undefined}
      {...rest}
      className={classes}
    >
      {children}
    </Component>
  );
}
