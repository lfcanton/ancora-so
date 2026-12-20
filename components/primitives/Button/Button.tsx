'use client';

import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  Ref,
} from 'react';
import { Icon, type IconName } from '../Icon/Icon';
import { Tooltip } from '../Tooltip';
import {
  FOCUS_STATE_RING,
  FOCUS_STATE_RING_BORDERED,
  FOCUS_STATE_RING_BORDERED_CTA,
  FOCUS_VISIBLE_RING,
  FOCUS_VISIBLE_RING_BORDERED,
  FOCUS_VISIBLE_RING_BORDERED_CTA,
} from '../focusRing';

export const BUTTON_VARIANTS = ['primary', 'secondary', 'ghost', 'link'] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];

export const BUTTON_SIZES = ['default', 'small', 'large', 'icon', 'icon-sm'] as const;
export type ButtonSize = (typeof BUTTON_SIZES)[number];

export type ButtonState = 'rest' | 'hover' | 'active' | 'focus';

const BASE_CLASSES = [
  'jb:relative jb:inline-flex jb:items-center jb:justify-center jb:gap-(--jb-inline-icon)',
  'jb:font-medium jb:no-underline jb:select-none jb:whitespace-nowrap jb:cursor-pointer',
  'jb:active:scale-97 jb:data-[state=active]:scale-97',
  'jb:motion-reduce:scale-100 jb:motion-reduce:active:scale-100 jb:motion-reduce:data-[state=active]:scale-100',
  'jb:disabled:pointer-events-none jb:disabled:opacity-56',
].join(' ');

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: [
    'jb:border jb:border-primary jb:bg-primary jb:text-primary-foreground',
    'jb:hover:border-primary-hover jb:hover:bg-primary-hover',
    'jb:data-[state=hover]:border-primary-hover jb:data-[state=hover]:bg-primary-hover',
    'jb:active:border-primary-active jb:active:bg-primary-active',
    'jb:data-[state=active]:border-primary-active jb:data-[state=active]:bg-primary-active',
    FOCUS_VISIBLE_RING_BORDERED_CTA,
    FOCUS_STATE_RING_BORDERED_CTA,
  ].join(' '),
  secondary: [
    'jb:border jb:border-border-hairline jb:bg-surface-raised jb:text-text-primary',
    'jb:hover:border-border-field jb:hover:bg-fill-hover',
    'jb:data-[state=hover]:border-border-field jb:data-[state=hover]:bg-fill-hover',
    'jb:active:border-border-field jb:active:bg-fill-selected',
    'jb:data-[state=active]:border-border-field jb:data-[state=active]:bg-fill-selected',
    FOCUS_VISIBLE_RING_BORDERED,
    FOCUS_STATE_RING_BORDERED,
  ].join(' '),
  ghost: [
    'jb:border jb:border-transparent jb:bg-transparent jb:text-text-secondary',
    'jb:hover:bg-fill-hover jb:hover:text-text-primary',
    'jb:data-[state=hover]:bg-fill-hover jb:data-[state=hover]:text-text-primary',
    'jb:active:bg-fill-selected jb:active:text-text-primary',
    'jb:data-[state=active]:bg-fill-selected jb:data-[state=active]:text-text-primary',
    FOCUS_VISIBLE_RING_BORDERED,
    FOCUS_STATE_RING_BORDERED,
  ].join(' '),
  link: [
    'jb:border-0 jb:bg-transparent jb:text-text-primary jb:underline jb:underline-offset-4',
    'jb:hover:text-primary-hover',
    'jb:data-[state=hover]:text-primary-hover',
    'jb:active:text-primary-active',
    'jb:data-[state=active]:text-primary-active',
    FOCUS_VISIBLE_RING,
    FOCUS_STATE_RING,
  ].join(' '),
};

function sizeClasses(variant: ButtonVariant, size: ButtonSize): string {
  const iconOnly = size === 'icon' || size === 'icon-sm';
  const box =
    size === 'icon'
      ? 'jb:size-(--jb-control-height)'
      : size === 'icon-sm'
        ? 'jb:size-(--jb-control-height-small)'
        : size === 'large'
          ? 'jb:h-(--jb-control-height-large)'
          : size === 'small'
            ? 'jb:h-(--jb-control-height-small)'
            : 'jb:h-(--jb-control-height)';
  const text = size === 'large' ? 'jb:text-ui' : 'jb:text-button-label';

  if (iconOnly) return `${box} jb:rounded-pill jb:p-[0px]`;
  if (variant === 'link') return `${box} ${text} jb:px-[0px]`;
  const padding = size === 'small' ? 'jb:px-8' : size === 'large' ? 'jb:px-16' : 'jb:px-12';
  return `${box} ${text} jb:rounded-pill ${padding}`;
}

type ButtonOwnProps = {
  variant?: ButtonVariant;
  icon?: IconName;
  loading?: boolean;
  className?: string;
  children?: ReactNode;
  /**
   * Icon-only tooltip text when it differs from the accessible name, for
   * example a shortcut hint ("Previous (K)") beside the role name. Ignored on
   * text buttons.
   */
  tooltip?: ReactNode;
  /** Catalogue-only forced state. Real hover, active and focus-visible are CSS-driven. */
  'data-state'?: ButtonState;
};

type ClickHandler<T extends Element> = (event: ReactMouseEvent<T>) => void;

function guardClick<T extends Element>(
  loading: boolean,
  onClick: ClickHandler<T> | undefined,
): ClickHandler<T> | undefined {
  if (!loading && !onClick) return undefined;
  return (event) => {
    if (loading) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onClick?.(event);
  };
}

type ButtonLabelProps =
  | { size: 'icon' | 'icon-sm'; 'aria-label': string }
  | { size?: Exclude<ButtonSize, 'icon' | 'icon-sm'>; 'aria-label'?: string }
  | { size: ButtonSize; 'aria-label': string };

type ButtonAsButton = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'className' | 'children' | 'aria-label'
> & { href?: undefined; ref?: Ref<HTMLButtonElement> };

type ButtonAsAnchor = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  'className' | 'children' | 'aria-label' | 'href'
> & { href: string; ref?: Ref<HTMLAnchorElement> };

export type ButtonProps = ButtonOwnProps &
  ButtonLabelProps &
  (ButtonAsButton | ButtonAsAnchor);

export function Button(props: ButtonProps) {
  const {
    variant = 'secondary',
    size = 'default',
    icon,
    loading = false,
    className,
    children,
    tooltip,
    'data-state': dataState,
    ref,
    ...rest
  } = props;

  const iconOnly = size === 'icon' || size === 'icon-sm';
  const label = rest['aria-label'];
  const classes = [
    BASE_CLASSES,
    VARIANT_CLASSES[variant],
    sizeClasses(variant, size),
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const leading = loading ? (
    <span
      className="jb:inline-grid jb:shrink-0 jb:place-items-center jb:animate-spin jb:motion-reduce:animate-none"
      aria-hidden="true"
    >
      <Icon name="rotate-cw" size={14} />
    </span>
  ) : icon ? (
    <span
      className="jb:inline-grid jb:shrink-0 jb:place-items-center"
      aria-hidden="true"
    >
      <Icon name={icon} size={14} />
    </span>
  ) : null;

  const content = (
    <>
      {leading}
      {iconOnly ? null : children}
    </>
  );

  const shared = {
    className: classes,
    'data-state': dataState,
    'aria-busy': loading || undefined,
    'aria-disabled': loading || undefined,
  } as const;

  let control;
  if ('href' in rest && typeof rest.href === 'string') {
    const { href, onClick, ...anchorRest } = rest as ButtonAsAnchor;
    control = (
      <a
        ref={ref as Ref<HTMLAnchorElement>}
        href={href}
        {...anchorRest}
        onClick={guardClick<HTMLAnchorElement>(loading, onClick)}
        {...shared}
      >
        {content}
      </a>
    );
  } else {
    const { disabled, type, onClick, ...buttonRest } = rest as ButtonAsButton;
    control = (
      <button
        ref={ref as Ref<HTMLButtonElement>}
        type={type ?? 'button'}
        disabled={disabled}
        {...buttonRest}
        onClick={guardClick<HTMLButtonElement>(loading, onClick)}
        {...shared}
      >
        {content}
      </button>
    );
  }

  if (iconOnly && label) {
    return <Tooltip content={tooltip ?? label}>{control}</Tooltip>;
  }
  return control;
}
