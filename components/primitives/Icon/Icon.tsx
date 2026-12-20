import {
  ArrowDown,
  ArrowUpRight,
  Bell,
  ChevronDown,
  ChevronUp,
  PanelLeft,
  Plus,
  RotateCw,
  Search,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from 'lucide-react';

export const ICON_NAMES = [
  'search',
  'x',
  'chevron-up',
  'chevron-down',
  'arrow-up-right',
  'arrow-down',
  'panel-left',
  'sliders-horizontal',
  'plus',
  'rotate-cw',
  'bell',
] as const;

export type IconName = (typeof ICON_NAMES)[number];

export const ICON_SIZES = [12, 14, 16, 32] as const;

export type IconSize = (typeof ICON_SIZES)[number];

const ICONS: Record<IconName, LucideIcon> = {
  search: Search,
  x: X,
  'chevron-up': ChevronUp,
  'chevron-down': ChevronDown,
  'arrow-up-right': ArrowUpRight,
  'arrow-down': ArrowDown,
  'panel-left': PanelLeft,
  'sliders-horizontal': SlidersHorizontal,
  plus: Plus,
  'rotate-cw': RotateCw,
  bell: Bell,
};

export interface IconProps {
  name: IconName;
  size?: IconSize;
  /** Accessible name. When absent the icon is decorative and aria-hidden. */
  label?: string;
}

export function Icon({ name, size = 16, label }: IconProps) {
  const Glyph = ICONS[name];
  const strokeWidth = size <= 14 ? 2 : 1.75;

  if (label) {
    return (
      <Glyph
        size={size}
        strokeWidth={strokeWidth}
        color="currentColor"
        role="img"
        aria-label={label}
      />
    );
  }

  return (
    <Glyph
      size={size}
      strokeWidth={strokeWidth}
      color="currentColor"
      aria-hidden="true"
      focusable="false"
    />
  );
}
