'use client';

import {
  createContext,
  useContext,
  useId,
  type AriaRole,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { CheckboxControl } from '../Checkbox/Checkbox';
import {
  FOCUS_VISIBLE_HAS_BUTTON_RING_BORDERED,
  FOCUS_VISIBLE_HAS_LINK_RING,
  FOCUS_VISIBLE_HAS_LINK_RING_BORDERED,
  FOCUS_VISIBLE_RING,
} from '../focusRing';

export const ROW_DENSITIES = ['list', 'compact'] as const;
export type RowDensity = (typeof ROW_DENSITIES)[number];

export const ROW_IN = ['panel', 'page'] as const;
export type RowIn = (typeof ROW_IN)[number];

export const ROW_CHECKBOX_PLACEMENTS = ['leading', 'trailing'] as const;
export type RowCheckboxPlacement = (typeof ROW_CHECKBOX_PLACEMENTS)[number];

export type RowCheckboxConfig = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'className' | 'children' | 'placeholder' | 'title'
> & {
  indeterminate?: boolean;
  /** Leading puts the box before the row label (menu items); trailing after it (rail). */
  placement?: RowCheckboxPlacement;
};

export interface RowContextValue {
  in: RowIn;
  rowRole?: AriaRole;
}

export const RowContext = createContext<RowContextValue>({ in: 'panel' });

export interface RowProps {
  density?: RowDensity;
  /** Leading Mark slot (a Mark of source, initial or status). */
  lead?: ReactNode;
  title?: ReactNode;
  /** Optional second line under the title. */
  subtitle?: ReactNode;
  /** Meta cells with fixed column widths (col-* roles). */
  col?: ReactNode;
  /** Meta cells as children, matching the col slot. */
  children?: ReactNode;
  /** Trailing slot, for example the Checkbox of a job row. */
  actions?: ReactNode;
  selected?: boolean;
  /** Removes hover entirely. */
  still?: boolean;
  /** Zero-count option: muted text, no hover, action at 56 %. */
  muted?: boolean;
  /** Marks a button row as pressed or not (aria-pressed on the stretched button). */
  pressed?: boolean;
  /** Disclosure button row: aria-expanded on the stretched button. */
  expanded?: boolean;
  /** Disclosure button row: aria-controls on the stretched button. */
  controls?: string;
  /** Static skeleton at the real row height, no animation. */
  loading?: boolean;
  /** Link row: the title is a stretched real link over the whole row. */
  href?: string;
  /**
   * Button row (a stretched real button) or an action on a link row. On a link
   * row only unmodified primary clicks call the handler, so it can
   * preventDefault to open an in-place panel while new tabs and modified
   * clicks keep navigating through href.
   */
  onClick?: (event: ReactMouseEvent<HTMLElement>) => void;
  /** The stretched title link node, for focus return from an opened panel. */
  linkRef?: Ref<HTMLAnchorElement>;
  /**
   * Filter option: one native checkbox whose label is the whole row. Reuses
   * the compact row styling; no stretched button or actions checkbox needed.
   */
  checkbox?: RowCheckboxConfig;
  role?: AriaRole;
  className?: string;
}

export interface RowRaisedProps extends HTMLAttributes<HTMLSpanElement> {
  children?: ReactNode;
}

/**
 * Raises a specific meta trigger (for example a tooltip trigger in the Posted
 * cell) above the stretched title link, while the rest of the cell stays
 * clickable as part of the row link.
 */
export function RowRaised({ children, className, ...rest }: RowRaisedProps) {
  return (
    <span
      {...rest}
      data-row-raised=""
      className={[
        'jb:relative jb:z-(--jb-z-index-sticky) jb:inline-flex jb:items-center',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </span>
  );
}

function checkboxInputProps(config: RowCheckboxConfig) {
  const { placement: _placement, indeterminate: _indeterminate, ...rest } = config;
  void _placement;
  void _indeterminate;
  return rest;
}

function isModifiedClick(event: ReactMouseEvent<HTMLElement>) {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

export function Row({
  density = 'list',
  lead,
  title,
  subtitle,
  col,
  children,
  actions,
  selected = false,
  still = false,
  muted = false,
  pressed,
  expanded,
  controls,
  loading = false,
  href,
  onClick,
  linkRef,
  checkbox,
  role,
  className,
}: RowProps) {
  const context = useContext(RowContext);
  const placement = context.in;
  const inPage = placement === 'page';
  const isCheckboxRow = Boolean(checkbox);
  const checkboxPlacement = checkbox?.placement ?? 'trailing';
  const checkboxDisabled = Boolean(checkbox?.disabled);
  const isList = density === 'list' && !isCheckboxRow;
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const titleId = `row-title-${reactId}`;
  const hasAction = !isCheckboxRow && Boolean(href || onClick);
  const interactive = hasAction && !muted && !loading;

  const selectedClasses = selected
    ? inPage
      ? 'jb:bg-surface-raised jb:ring-1 jb:ring-border-hairline'
      : 'jb:bg-fill-selected'
    : '';
  const canHover =
    !selected &&
    !still &&
    !muted &&
    !loading &&
    !(isCheckboxRow && checkboxDisabled);
  const hoverClasses = canHover
    ? inPage
      ? 'jb:hover:bg-surface-well'
      : 'jb:hover:bg-fill-hover'
    : '';
  const toneClasses = muted
    ? 'jb:text-text-tertiary'
    : selected
      ? 'jb:text-text-primary'
      : isList
        ? 'jb:text-text-primary'
        : isCheckboxRow
          ? [
              'jb:text-text-secondary',
              'jb:has-[input:checked]:text-text-primary',
              checkbox?.indeterminate ? 'jb:text-text-primary' : '',
            ]
              .filter(Boolean)
              .join(' ')
          : 'jb:text-text-secondary';
  const cursorClass = muted
    ? 'jb:cursor-default'
    : isCheckboxRow
      ? checkboxDisabled
        ? 'jb:cursor-not-allowed'
        : 'jb:cursor-pointer'
      : interactive
        ? 'jb:cursor-pointer'
        : 'jb:cursor-default';
  const focusRingClasses =
    interactive && href
      ? selected && inPage
        ? FOCUS_VISIBLE_HAS_LINK_RING_BORDERED
        : FOCUS_VISIBLE_HAS_LINK_RING
      : interactive && onClick && !href && selected && inPage
        ? FOCUS_VISIBLE_HAS_BUTTON_RING_BORDERED
        : '';

  const classes = [
    'jb:group jb:relative jb:flex jb:w-full jb:gap-(--jb-stack-related) jb:rounded-row',
    isList
      ? 'jb:min-h-(--jb-row-height-list) jb:items-start jb:px-16 jb:py-(--jb-inset-row) jb:text-ui'
      : [
          'jb:min-h-(--jb-row-height-compact) jb:max-[760px]:min-h-(--jb-row-height-list)',
          isCheckboxRow ? 'jb:items-stretch' : 'jb:items-center',
          'jb:px-8 jb:py-4 jb:text-button-label',
        ].join(' '),
    toneClasses,
    selectedClasses,
    hoverClasses,
    cursorClass,
    focusRingClasses,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const handleLinkClick = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (isModifiedClick(event)) return;
    onClick?.(event);
  };

  const cols = col ?? children;
  const renderedRole = role ?? context.rowRole;
  const Root = renderedRole ? 'div' : 'li';

  const checkboxControl = checkbox ? (
    <span
      data-row-checkbox-control=""
      className={[
        'jb:inline-flex jb:shrink-0 jb:items-center',
        checkboxDisabled ? 'jb:opacity-56' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <CheckboxControl
        indeterminate={checkbox.indeterminate}
        {...checkboxInputProps(checkbox)}
      />
    </span>
  ) : null;

  const checkboxLabel = checkbox ? (
    <label
      data-row-label=""
      className={[
        'jb:relative jb:flex jb:w-[calc(100%+var(--jb-spacing-16))] jb:-mx-8 jb:-my-4 jb:shrink-0 jb:items-center',
        'jb:gap-(--jb-stack-related) jb:rounded-row jb:px-8 jb:py-4 jb:text-button-label',
      ].join(' ')}
    >
      {checkboxPlacement === 'leading' ? checkboxControl : null}
      {lead ? (
        <span
          data-row-lead=""
          className="jb:relative jb:inline-flex jb:shrink-0 jb:items-center"
        >
          {lead}
        </span>
      ) : null}
      <span
        data-row-content=""
        className="jb:flex jb:min-w-0 jb:flex-1 jb:flex-col jb:gap-2"
      >
        {title !== undefined ? (
          <span className="jb:block jb:break-words">{title}</span>
        ) : null}
        {subtitle ? (
          <span
            data-row-subtitle=""
            className={[
              'jb:text-xs',
              muted ? 'jb:text-text-tertiary' : 'jb:text-text-secondary',
            ].join(' ')}
          >
            {subtitle}
          </span>
        ) : null}
      </span>
      {cols ? (
        <span
          data-row-cols=""
          className="jb:flex jb:shrink-0 jb:items-center jb:gap-(--jb-stack-related)"
        >
          {cols}
        </span>
      ) : null}
      {checkboxPlacement === 'trailing' ? checkboxControl : null}
    </label>
  ) : null;

  const content = loading ? (
    <span
      data-row-skeleton=""
      aria-hidden="true"
      className="jb:flex jb:min-w-0 jb:flex-1 jb:flex-col jb:gap-2"
    >
      <span className="jb:flex jb:h-(--jb-text-ui--line-height) jb:items-center">
        <span className="jb:block jb:h-12 jb:w-1/2 jb:rounded-tooltip jb:bg-surface-well" />
      </span>
      {isList ? (
        <span className="jb:flex jb:h-(--jb-text-button-label--line-height) jb:items-center">
          <span className="jb:block jb:h-12 jb:w-1/3 jb:rounded-tooltip jb:bg-surface-well" />
        </span>
      ) : null}
    </span>
  ) : isCheckboxRow ? (
    checkboxLabel
  ) : (
    <>
      {lead ? (
        <span
          data-row-lead=""
          className={[
            'jb:relative jb:inline-flex jb:shrink-0 jb:items-center',
            isList ? 'jb:mt-2' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {lead}
        </span>
      ) : null}
      <div
        data-row-content=""
        className="jb:flex jb:min-w-0 jb:flex-1 jb:flex-col jb:gap-2"
      >
        {interactive && href ? (
          <a
            ref={linkRef}
            href={href}
            data-row-link=""
            onClick={handleLinkClick}
            className={[
              'jb:block jb:break-words jb:no-underline jb:hover:underline',
              'jb:after:absolute jb:after:inset-[0px] jb:after:content-[""]',
              'jb:focus-visible:outline-none',
              isList ? 'jb:font-medium' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {title}
          </a>
        ) : (
          <span
            id={titleId}
            className={[
              'jb:block jb:break-words',
              isList ? 'jb:font-medium' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {title}
          </span>
        )}
        {subtitle ? (
          <span
            data-row-subtitle=""
            className={[
              isList ? 'jb:text-button-label' : 'jb:text-xs',
              muted ? 'jb:text-text-tertiary' : 'jb:text-text-secondary',
            ].join(' ')}
          >
            {subtitle}
          </span>
        ) : null}
      </div>
      {cols ? (
        <div
          data-row-cols=""
          className="jb:flex jb:shrink-0 jb:items-start jb:gap-(--jb-stack-related)"
        >
          {cols}
        </div>
      ) : null}
      {actions ? (
        <div
          data-row-actions=""
          className={[
            'jb:relative jb:z-(--jb-z-index-sticky) jb:inline-flex jb:shrink-0 jb:items-center',
            muted ? 'jb:opacity-56' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {actions}
        </div>
      ) : null}
      {interactive && onClick && !href ? (
        <button
          type="button"
          data-row-button=""
          aria-labelledby={titleId}
          aria-pressed={pressed}
          aria-expanded={expanded}
          aria-controls={controls}
          onClick={(event) => onClick(event)}
          className={[
            'jb:absolute jb:inset-[0px] jb:rounded-row jb:bg-transparent jb:p-[0px]',
            selected && inPage ? '' : FOCUS_VISIBLE_RING,
          ]
            .filter(Boolean)
            .join(' ')}
        />
      ) : null}
    </>
  );

  return (
    <Root
      data-row=""
      data-density={density}
      data-selected={selected ? 'true' : undefined}
      data-still={still ? 'true' : undefined}
      data-muted={muted ? 'true' : undefined}
      data-loading={loading ? 'true' : undefined}
      aria-current={selected ? 'true' : undefined}
      aria-busy={loading || undefined}
      role={renderedRole}
      className={classes}
    >
      {content}
    </Root>
  );
}
